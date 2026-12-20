import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { api, fmtDate, todayISO } from '../api.js';
import { PeriodPdfModal } from '../components/AttendancePdfModal.jsx';
import { ErrorNote, Field, Modal, Spinner } from '../components/ui.jsx';
import { Icon } from '../components/AppShell.jsx';
import { DayPager, MoreMenu, PageHead, SearchBox } from '../components/SectionPage.jsx';

export const fmtQty = (n) => (n == null ? '–' : (Math.round(n * 1000) / 1000).toLocaleString(undefined, { maximumFractionDigits: 3 }));
const UNITS = ['bags', 'tonnes', 'kg', 'm³', 'm²', 'm', 'litres', 'no.', 'rolls', 'sheets', 'lengths', 'loads', 'trips', 'pairs', 'drums', 'pallets'];

export default function MaterialsPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const date = params.get('date') || todayISO();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [warning, setWarning] = useState(null);
  const [entry, setEntry] = useState(null); // {type, ...} being added/edited
  const [manageOpen, setManageOpen] = useState(false);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [stockQ, setStockQ] = useState('');
  const [showTable, setShowTable] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api.get(`/api/projects/${id}/materials/day/${date}`));
    } catch (e) {
      setError(e.message);
    }
  }, [id, date]);
  useEffect(() => {
    setData(null);
    setWarning(null);
    load();
  }, [load]);

  const goDate = (d) => setParams(d === todayISO() ? {} : { date: d });
  const isToday = date === todayISO();
  const active = (data?.materials || []).filter((m) => m.active);
  const stockShown = useMemo(() => {
    const s = stockQ.trim().toLowerCase();
    return active.filter((m) => !s || m.name.toLowerCase().includes(s)).sort((a, b) => Number(b.low || b.negative) - Number(a.low || a.negative) || a.name.localeCompare(b.name));
  }, [active, stockQ]);

  const remove = async (mv) => {
    if (!confirm(`Delete this ${mv.type === 'delivered' ? 'delivery' : 'entry'} (${fmtQty(mv.quantity)} ${mv.unit} ${mv.material})?`)) return;
    try {
      const res = await api.del(`/api/material-movements/${mv.id}`);
      setWarning(res.warning);
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  if (error && !data) return <ErrorNote error={error} />;
  if (!data) return <Spinner label="Loading materials…" />;
  const day = data.day;

  const low = active.filter((m) => m.low || m.negative);
  const moves = day ? [...day.deliveries, ...day.usage].sort((x, y) => String(x.created_at).localeCompare(String(y.created_at)) || x.id - y.id) : [];
  const n = (t) => moves.filter((m) => m.type === t).length;
  const sub = data.materials.length ? `${active.length} material${active.length === 1 ? '' : 's'}${low.length ? ` · ${low.length} low on stock` : ''}` : 'Deliveries, usage and stock on hand';

  return (
    <div className="register mat-page">
      <PageHead title="Materials" sub={sub}>
        <DayPager date={date} onChange={goDate} />
        <MoreMenu>
          <button onClick={() => setManageOpen(true)}>Manage materials</button>
          {data.materials.length > 0 && <button onClick={() => setPdfOpen(true)}>Download PDF</button>}
          {day && day.movement_count > 0 && <button onClick={() => setShowTable((v) => !v)}>{showTable ? 'Hide' : 'Show'} the day table</button>}
        </MoreMenu>
        {data.materials.length > 0 && (
          <>
            <button className="btn ghost desk-only-flex" onClick={() => setEntry({ type: 'used' })}>Record usage</button>
            <button className="btn primary desk-only-flex" onClick={() => setEntry({ type: 'delivered' })}>+ Record delivery</button>
          </>
        )}
      </PageHead>

      <ErrorNote error={error} onClose={() => setError(null)} />
      {warning && <div className="note warn"><span>{warning}</span><button className="icon-btn" onClick={() => setWarning(null)} aria-label="Dismiss">✕</button></div>}

      {data.materials.length === 0 ? (
        <section className="sp-empty">
          <h2>Add your materials first</h2>
          <p className="muted">List the materials you track on this project (with units and current stock). Then record deliveries and usage each day.</p>
          <button className="btn primary" onClick={() => setManageOpen(true)}>Add materials</button>
        </section>
      ) : (
        <>
          <div className="mat-quick phone-only">
            <button className="btn mat-in" onClick={() => setEntry({ type: 'delivered' })}>+ Delivery</button>
            <button className="btn ghost" onClick={() => setEntry({ type: 'used' })}>− Usage</button>
          </div>

          {low.length > 0 && (
            <div className="sp-warn">
              <span className="dot" aria-hidden="true" />
              <span><b>{low.length === 1 ? '1 material is' : `${low.length} materials are`} {low.some((m) => m.negative) ? 'low or need checking' : 'below the reorder level'}:</b> <span className="sp-warn-more">{low.slice(0, 4).map((m) => m.name).join(', ')}{low.length > 4 ? ` and ${low.length - 4} more` : ''}</span></span>
            </div>
          )}

          <div className="sp-grid mat-grid">
            <section className="card sp-flush mat-stock">
              <div className="sp-card-head">
                <h2>Stock on hand{isToday ? '' : ` at end of ${fmtDate(date, { day: 'numeric', month: 'short' })}`}</h2>
                {active.length > 8 && <SearchBox value={stockQ} onChange={setStockQ} placeholder="Search materials" />}
              </div>
              <div className="mat-row sp-th mat-th" aria-hidden="true"><span>Material</span><span className="num">In stock</span><span>Level</span><span className="num">Reorder at</span><span>Last delivery</span></div>
              {stockShown.map((m) => {
                const scale = m.reorder_level ? Math.max(m.stock, m.reorder_level * 3) : null;
                const bad = m.low || m.negative;
                return (
                  <div key={m.id} className={`mat-row ${bad ? 'bad' : ''}`}>
                    <div className="mat-name"><b>{m.name}</b>{m.negative ? <span className="sp-chip bad">Check records</span> : m.low ? <span className="sp-chip bad">Low</span> : null}</div>
                    <span className="num mat-qty"><b>{fmtQty(m.stock)}</b> <span className="muted">{m.unit}</span></span>
                    <div className="mat-level">
                      {scale ? (
                        <div className="sp-bar" title={`Reorder at ${fmtQty(m.reorder_level)} ${m.unit}`}>
                          <i className={bad ? 'bad' : ''} style={{ width: `${Math.max(0, Math.min(100, (m.stock / scale) * 100))}%` }} />
                          <b style={{ left: `${(m.reorder_level / scale) * 100}%` }} />
                        </div>
                      ) : <span className="muted small">No reorder level</span>}
                    </div>
                    <span className={`num muted mat-reorder ${m.reorder_level == null ? 'none' : ''}`}><span className="phone-only-inline">Reorder at </span>{m.reorder_level != null ? `${fmtQty(m.reorder_level)} ${m.unit}` : '–'}</span>
                    <span className="muted mat-last"><span className="phone-only-inline">Last delivery </span>{m.last_delivery ? fmtDate(m.last_delivery, { weekday: 'short', day: 'numeric', month: 'short' }) : 'None yet'}</span>
                  </div>
                );
              })}
              {!stockShown.length && <p className="muted sp-foot">No material matches.</p>}
            </section>

            <section className="card mat-day">
              <div className="sp-card-head"><h2>{isToday ? 'Today' : fmtDate(date, { weekday: 'short', day: 'numeric', month: 'short' })}</h2><span className="muted">{moves.length ? `${moves.length} entr${moves.length === 1 ? 'y' : 'ies'}` : ''}</span></div>
              {moves.length === 0 && <p className="muted no-margin">Nothing recorded for this day yet.</p>}
              {moves.map((m) => <Move key={m.id} m={m} isToday={isToday} onEdit={setEntry} onDelete={remove} />)}
              {moves.length > 0 && (
                <div className="sp-li mat-tally">
                  <span className="muted">Received <b>{n('delivered')}</b> · used <b>{n('used')}</b>{n('wasted') ? <> · wasted <b>{n('wasted')}</b></> : null}</span>
                  <button className="linkish v" onClick={() => setShowTable((v) => !v)}>{showTable ? 'Hide day table' : 'Day table'}</button>
                </div>
              )}
            </section>
          </div>

          {showTable && day && day.movement_count > 0 && (
            <section className="card sp-flush">
              <div className="sp-card-head"><h2>{isToday ? "Today's" : fmtDate(date, { day: 'numeric', month: 'short' })} movements by material</h2><button className="linkish" onClick={() => setShowTable(false)}>Hide</button></div>
              <div className="table-scroll">
                <table className="table stack-mobile">
                  <thead><tr><th>Material</th><th className="num">Opening</th><th className="num">Received</th><th className="num">Used</th><th className="num">Wasted</th><th className="num">Closing</th></tr></thead>
                  <tbody>
                    {day.rows.map((r) => (
                      <tr key={r.material_id}>
                        <td className="cell-title">{r.name} <span className="muted small">({r.unit})</span></td>
                        <td className="num" data-label="Opening">{fmtQty(r.opening)}</td>
                        <td className="num pos" data-label="Received">{r.delivered ? `+${fmtQty(r.delivered)}` : '–'}</td>
                        <td className="num" data-label="Used">{r.used ? `−${fmtQty(r.used)}` : '–'}</td>
                        <td className="num" data-label="Wasted">{r.wasted ? `−${fmtQty(r.wasted)}` : '–'}</td>
                        <td className="num" data-label="Closing"><b className={r.negative || r.low ? 'neg' : ''}>{fmtQty(r.closing)}</b>{r.negative ? <span className="stock-tag bad">check</span> : r.low ? <span className="stock-tag low">low</span> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      {entry && (
        <EntryModal
          projectId={id}
          date={date}
          entry={entry}
          materials={active}
          activities={data.activities}
          types={data.types}
          onClose={() => setEntry(null)}
          onSaved={(res, again) => {
            setWarning(res.warning);
            load();
            if (!again) setEntry(null);
          }}
          onAddMaterial={() => setManageOpen(true)}
        />
      )}
      {pdfOpen && (
        <PeriodPdfModal
          title="Download materials register"
          description="Stock summary (stock at start, received, used, wasted, stock at end, low stock), every delivery with supplier and delivery note, every usage and wastage entry, and totals used per programme activity."
          hrefBase={`/api/projects/${id}/materials-pdf`}
          maxDays={92}
          day={date}
          defaultPreset="day"
          onClose={() => setPdfOpen(false)}
        />
      )}
      {manageOpen && <MaterialsModal projectId={id} onClose={() => setManageOpen(false)} onChanged={load} />}
    </div>
  );
}

const ICON = { delivered: ['in', 'arrowdown'], used: ['', 'arrowup'], wasted: ['waste', 'trash'] };
const at = (ts) => (ts ? new Date(`${ts.replace(' ', 'T')}Z`).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');

/** One delivery, usage or wastage entry in the day's timeline. */
function Move({ m, isToday, onEdit, onDelete }) {
  const [cls, icon] = ICON[m.type] || ICON.used;
  const sign = m.type === 'delivered' ? '+' : '−';
  const detail = [m.type === 'delivered' && m.supplier, m.type === 'delivered' && m.reference && `Note ${m.reference}`, m.activity_name, m.location, m.notes, m.recorded_by && `by ${m.recorded_by}`, isToday && at(m.created_at)].filter(Boolean).join(' · ');
  return (
    <div className="sp-li mat-move">
      <span className={`sp-ico ${cls}`}><Icon name={icon} size={16} /></span>
      <div className="t">
        <div>{m.material} <span className={`mat-q ${cls}`}>{sign}{fmtQty(m.quantity)} {m.unit}{m.type === 'wasted' ? ' wasted' : ''}</span></div>
        {detail && <div className="muted">{detail}</div>}
      </div>
      <div className="mat-move-act">
        <button className="icon-btn" onClick={() => onEdit(m)} aria-label="Edit entry"><Icon name="edit" size={15} /></button>
        <button className="icon-btn danger" onClick={() => onDelete(m)} aria-label="Delete entry"><Icon name="close" size={15} /></button>
      </div>
    </div>
  );
}

function EntryModal({ projectId, date, entry, materials, activities, types, onClose, onSaved, onAddMaterial }) {
  const editing = Boolean(entry.id);
  const [f, setF] = useState({
    type: entry.type || 'delivered',
    material_id: entry.material_id ? String(entry.material_id) : '',
    quantity: entry.quantity ?? '',
    supplier: entry.supplier || '',
    reference: entry.reference || '',
    activity_id: entry.activity_id ? String(entry.activity_id) : '',
    location: entry.location || '',
    notes: entry.notes || '',
  });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(0);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const mat = materials.find((m) => String(m.id) === f.material_id);
  const isDelivery = f.type === 'delivered';

  const submit = async (again) => {
    setBusy(true);
    setError(null);
    try {
      const body = { ...f, date, material_id: Number(f.material_id), activity_id: f.activity_id ? Number(f.activity_id) : null };
      const res = editing ? await api.put(`/api/material-movements/${entry.id}`, body) : await api.post(`/api/projects/${projectId}/material-movements`, body);
      onSaved(res, again);
      if (again) {
        setSaved((n) => n + 1);
        // Keep the type and supplier (several items often come on one delivery); clear everything else.
        setF((x) => ({ ...x, material_id: '', quantity: '', reference: '', notes: '', activity_id: '', location: '' }));
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={editing ? 'Edit entry' : isDelivery ? 'Record delivery' : 'Record usage'}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>{saved ? 'Done' : 'Cancel'}</button>
          {!editing && <button className="btn ghost" disabled={busy} onClick={() => submit(true)}>Save & add another</button>}
          <button className="btn primary" disabled={busy} onClick={() => submit(false)}>{busy ? 'Saving…' : 'Save'}</button>
        </>
      }
    >
      <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(false); }}>
        <ErrorNote error={error} />
        {saved > 0 && <div className="note success small"><span>{saved} saved. Add the next one.</span></div>}
        <div className="segmented" role="radiogroup" aria-label="Type">
          {Object.entries(types).map(([k, v]) => (
            <label key={k} className={f.type === k ? 'on' : ''}><input type="radio" checked={f.type === k} onChange={() => setF((x) => ({ ...x, type: k }))} /> {v}</label>
          ))}
        </div>
        <Field label="Material *">
          <div className="row gap">
            <select value={f.material_id} onChange={set('material_id')} required autoFocus>
              <option value="">Choose material…</option>
              {materials.map((m) => <option key={m.id} value={m.id}>{m.name} ({fmtQty(m.stock)} {m.unit} in stock)</option>)}
            </select>
            <button type="button" className="btn ghost sm" onClick={onAddMaterial} title="Add a material to the list">New</button>
          </div>
        </Field>
        <Field label={`Quantity *${mat ? ` (${mat.unit})` : ''}`}>
          <input type="number" min="0" step="any" inputMode="decimal" value={f.quantity} onChange={set('quantity')} required />
        </Field>
        {isDelivery ? (
          <div className="grid-2">
            <Field label="Supplier"><input value={f.supplier} onChange={set('supplier')} /></Field>
            <Field label="Delivery note / waybill no."><input value={f.reference} onChange={set('reference')} /></Field>
          </div>
        ) : (
          <div className="grid-2">
            <Field label="Used on (programme activity)">
              <select value={f.activity_id} onChange={set('activity_id')}>
                <option value="">—</option>
                {activities.map((a) => <option key={a.id} value={a.id}>{a.code ? `${a.code} · ` : ''}{a.name}</option>)}
              </select>
            </Field>
            <Field label="Location / area"><input value={f.location} onChange={set('location')} placeholder="e.g. Grid A1–A4" /></Field>
          </div>
        )}
        <Field label="Notes"><input value={f.notes} onChange={set('notes')} placeholder={isDelivery ? 'Condition on arrival, shortages…' : f.type === 'wasted' ? 'What happened?' : ''} /></Field>
      </form>
    </Modal>
  );
}

export function MaterialsModal({ projectId, onClose, onChanged }) {
  const [materials, setMaterials] = useState(null);
  const [tab, setTab] = useState('list');
  const [form, setForm] = useState({ name: '', unit: 'bags', opening_stock: '', reorder_level: '' });
  const [lines, setLines] = useState('');
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  useEffect(() => {
    api.get(`/api/projects/${projectId}/materials`).then((d) => {
      setMaterials(d.materials);
      if (!d.materials.length) setTab('paste');
    }).catch((e) => setError(e.message));
  }, [projectId]);

  const run = async (fn, msg) => {
    setError(null);
    setNotice(null);
    try {
      const res = await fn();
      setMaterials(res.materials);
      if (msg) setNotice(typeof msg === 'function' ? msg(res) : msg);
      onChanged();
      return res;
    } catch (e) {
      setError(e.message);
      return null;
    }
  };
  const active = (materials || []).filter((m) => m.active);
  const archived = (materials || []).filter((m) => !m.active);

  return (
    <Modal title="Materials" wide onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Done</button>}>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {notice && <div className="note success"><span>{notice}</span></div>}
      <div className="segmented" role="tablist">
        <label className={tab === 'list' ? 'on' : ''}><input type="radio" checked={tab === 'list'} onChange={() => setTab('list')} /> Materials ({active.length})</label>
        <label className={tab === 'add' ? 'on' : ''}><input type="radio" checked={tab === 'add'} onChange={() => setTab('add')} /> Add one</label>
        <label className={tab === 'paste' ? 'on' : ''}><input type="radio" checked={tab === 'paste'} onChange={() => setTab('paste')} /> Paste a list</label>
      </div>
      <datalist id="mat-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>

      {!materials ? <Spinner label="Loading…" /> : tab === 'add' ? (
        <form
          className="grid-2 wf-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await run(() => api.post(`/api/projects/${projectId}/materials`, form), (res) => (res.added ? `${form.name} added.` : `${form.name} is already on the list.`));
            if (r) setForm({ name: '', unit: form.unit, opening_stock: '', reorder_level: '' });
          }}
        >
          <Field label="Material name *" className="span-2"><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus placeholder="e.g. Cement 42.5R" /></Field>
          <Field label="Unit *"><input list="mat-units" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} required /></Field>
          <Field label="Stock on site now" hint="Leave empty if none."><input type="number" min="0" step="any" value={form.opening_stock} onChange={(e) => setForm({ ...form, opening_stock: e.target.value })} /></Field>
          <Field label="Reorder level" hint="Warn when stock falls to this." className="span-2"><input type="number" min="0" step="any" value={form.reorder_level} onChange={(e) => setForm({ ...form, reorder_level: e.target.value })} /></Field>
          <div className="span-2"><button className="btn primary">Add material</button></div>
        </form>
      ) : tab === 'paste' ? (
        <div className="stack">
          <p className="muted small">One material per line: <b>Name, Unit, Stock on site now, Reorder level</b>. Only the name is required. You can also copy rows from Excel.</p>
          <textarea rows={8} value={lines} onChange={(e) => setLines(e.target.value)} placeholder={'Cement 42.5R, bags, 120, 50\nSharp sand, tonnes, 20, 5\nY16 rebar, tonnes, 2, 1\nHollow blocks 9", no., 0, 500'} />
          <div>
            <button
              className="btn primary"
              disabled={!lines.trim()}
              onClick={async () => {
                const r = await run(
                  () => api.post(`/api/projects/${projectId}/materials`, { lines }),
                  (res) => `${res.added} added${res.skipped.length ? `; ${res.skipped.length} already on the list (${res.skipped.slice(0, 5).join(', ')})` : ''}.`
                );
                if (r) {
                  setLines('');
                  setTab('list');
                }
              }}
            >
              Add these materials
            </button>
          </div>
        </div>
      ) : (
        <>
          {active.length === 0 ? (
            <p className="muted">No materials yet. Use <b>Add one</b> or <b>Paste a list</b>.</p>
          ) : (
            <div className="table-scroll">
              <table className="table compact stack-mobile">
                <thead><tr><th>Material</th><th>Unit</th><th className="num">Opening stock</th><th className="num">Reorder at</th><th className="num">In stock</th><th /></tr></thead>
                <tbody>
                  {active.map((m) => <MaterialRow key={m.id} m={m} editing={editing === m.id} setEditing={setEditing} run={run} />)}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted small">Opening stock is what was on site before you started recording. Changing it recalculates all balances.</p>
          {archived.length > 0 && (
            <details className="wf-left">
              <summary className="small">Archived materials ({archived.length})</summary>
              <ul className="plain-list">
                {archived.map((m) => (
                  <li key={m.id}>{m.name} <button className="btn ghost sm" onClick={() => run(() => api.put(`/api/materials/${m.id}`, { active: true }), `${m.name} restored.`)}>Restore</button></li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </Modal>
  );
}

function MaterialRow({ m, editing, setEditing, run }) {
  const [f, setF] = useState({ name: m.name, unit: m.unit, opening_stock: m.opening_stock, reorder_level: m.reorder_level ?? '' });
  if (editing) {
    return (
      <tr className="editing">
        <td data-label="Material"><input className="cell-input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Name" /></td>
        <td data-label="Unit"><input className="cell-input" list="mat-units" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} aria-label="Unit" /></td>
        <td data-label="Opening stock"><input className="cell-input num" type="number" step="any" value={f.opening_stock} onChange={(e) => setF({ ...f, opening_stock: e.target.value })} aria-label="Opening stock" /></td>
        <td data-label="Reorder at"><input className="cell-input num" type="number" step="any" value={f.reorder_level} onChange={(e) => setF({ ...f, reorder_level: e.target.value })} aria-label="Reorder level" /></td>
        <td />
        <td className="right nowrap">
          <button className="btn primary sm" onClick={async () => (await run(() => api.put(`/api/materials/${m.id}`, f), 'Saved.')) && setEditing(null)}>Save</button>{' '}
          <button className="btn ghost sm" onClick={() => setEditing(null)}>Cancel</button>
        </td>
      </tr>
    );
  }
  return (
    <tr>
      <td className="cell-title">{m.name}</td>
      <td data-label="Unit">{m.unit}</td>
      <td className="num" data-label="Opening stock">{fmtQty(m.opening_stock)}</td>
      <td className="num" data-label="Reorder at">{m.reorder_level != null ? fmtQty(m.reorder_level) : '–'}</td>
      <td className="num" data-label="In stock"><b className={m.low || m.negative ? 'neg' : ''}>{fmtQty(m.stock)}</b></td>
      <td className="right nowrap">
        <button className="btn ghost sm" onClick={() => setEditing(m.id)}>Edit</button>{' '}
        <button
          className="btn ghost sm danger-text"
          onClick={() =>
            confirm(m.movement_count ? `Archive ${m.name}? Its history is kept.` : `Remove ${m.name}?`) &&
            run(() => api.del(`/api/materials/${m.id}`), (res) => (res.archived ? `${m.name} archived; history kept.` : `${m.name} removed.`))
          }
        >
          {m.movement_count ? 'Archive' : 'Remove'}
        </button>
      </td>
    </tr>
  );
}
