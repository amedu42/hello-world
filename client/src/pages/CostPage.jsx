// Cost control for a project: overview (budget, value of work done, cost, forecast, S-curve), costs, budget set-up.
// Admins see everything; members only add costs and see the costs they recorded.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, fmtDate, todayISO } from '../api.js';
import { ErrorNote, Field, Modal, ProgressBar, Spinner } from '../components/ui.jsx';

const SYM = { NGN: '₦', USD: '$' };
export const fmtMoney = (n, cur = 'NGN') => (n == null ? '–' : `${n < 0 ? '−' : ''}${SYM[cur] || ''}${Math.abs(n).toLocaleString(undefined, { maximumFractionDigits: 0 })}`);
const fmtShort = (n, cur = 'NGN') => {
  if (n == null) return '–';
  const a = Math.abs(n), s = n < 0 ? '−' : '';
  const v = a >= 1e9 ? `${+(a / 1e9).toFixed(2)}bn` : a >= 1e6 ? `${+(a / 1e6).toFixed(a >= 1e8 ? 0 : 1)}m` : a >= 1e4 ? `${+(a / 1e3).toFixed(0)}k` : a.toLocaleString(undefined, { maximumFractionDigits: 0 });
  return `${s}${SYM[cur] || ''}${v}`;
};
const pct = (n) => (n == null ? '–' : `${n}%`);

export default function CostPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [blocked, setBlocked] = useState(null);
  const [notice, setNotice] = useState(null);
  const [edit, setEdit] = useState(null); // cost being added / edited
  const tab = params.get('tab') || 'overview';
  const setTab = (t) => setParams(t === 'overview' ? {} : { tab: t }, { replace: true });

  const load = useCallback(async () => {
    try {
      setData(await api.get(`/api/projects/${id}/costs`));
    } catch (e) {
      if (e.code === 'upgrade') setBlocked(e.message);
      else setError(e.message);
    }
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  if (blocked) {
    return (
      <div className="cost-page">
        <nav className="crumbs"><Link to="/">Projects</Link> / <Link to={`/projects/${id}`}>Project</Link> / <span>Cost control</span></nav>
        <section className="card upgrade-card">
          <h1 className="no-margin">Cost control <span className="premium-tag">Pro</span></h1>
          <p>Set a budget from your BOQ, record costs from site, and see the value of work done, cost to date and forecast final cost for every project.</p>
          <p className="muted">{blocked}</p>
          <Link className="btn primary" to="/billing">See plans</Link>
        </section>
      </div>
    );
  }
  if (error && !data) return <ErrorNote error={error} />;
  if (!data) return <Spinner label="Loading costs…" />;
  const cur = data.currency;
  const admin = data.role === 'admin';

  const removeCost = async (c) => {
    if (!confirm(`Delete “${c.description}” (${fmtMoney(c.amount, cur)})?`)) return;
    try {
      await api.del(`/api/costs/${c.id}`);
      setNotice('Cost deleted.');
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div className="cost-page">
      <nav className="crumbs">
        <Link to="/">Projects</Link> / <Link to={`/projects/${id}`}>{data.project.name}</Link> / <span>Cost control</span>
      </nav>
      <div className="page-head">
        <div>
          <h1>Cost control</h1>
          <p className="muted">
            {admin
              ? 'Budget, value of work done, costs and forecast final cost for this project.'
              : 'Record costs from site with a photo of the receipt. Your admins see the budget and totals.'}
          </p>
        </div>
        <button className="btn primary" onClick={() => setEdit({})}>+ Add cost</button>
      </div>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {notice && <div className="note success"><span>{notice}</span><button className="icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss">✕</button></div>}

      {admin && (
        <div className="segmented" role="tablist">
          {[['overview', 'Overview'], ['costs', `Costs (${data.costs.length})`], ['valuations', `Valuations (${data.valuations.length})`], ['budget', 'Budget']].map(([k, label]) => (
            <label key={k} className={tab === k ? 'on' : ''}>
              <input type="radio" name="tab" checked={tab === k} onChange={() => setTab(k)} /> {label}
            </label>
          ))}
        </div>
      )}

      {admin && tab === 'overview' && <Overview data={data} onSetup={() => setTab('budget')} />}
      {admin && tab === 'valuations' && <Valuations data={data} reload={load} setNotice={setNotice} />}
      {admin && tab === 'budget' && <BudgetEditor data={data} onSaved={(msg) => { setNotice(msg); load(); }} />}
      {(!admin || tab === 'costs') && <CostList data={data} admin={admin} onEdit={setEdit} onDelete={removeCost} />}

      {edit && (
        <CostModal
          projectId={id}
          data={data}
          cost={edit.id ? edit : null}
          onClose={() => setEdit(null)}
          onDone={(msg) => { setEdit(null); setNotice(msg); load(); }}
        />
      )}
    </div>
  );
}

// ------------------------------------------------------------------ overview

function Overview({ data, onSetup }) {
  const cur = data.currency;
  const t = data.totals;
  if (!data.lines.length) {
    return (
      <section className="card empty-state">
        <h2>Set up the budget</h2>
        <p className="muted">Start from your programme's sections, import your BOQ from Excel, or type the amounts. Then record costs from site and Proj4D compares them with the value of work done.</p>
        <button className="btn primary" onClick={onSetup}>Set up the budget</button>
      </section>
    );
  }
  const over = t.variance < 0;
  return (
    <>
      <div className="kpi-row">
        <div className="stat"><div className="stat-label">Budget</div><div className="stat-value">{fmtShort(t.budget, cur)}</div><div className="stat-sub">{t.contingency ? `incl. ${fmtShort(t.contingency, cur)} contingency` : 'no contingency'}</div></div>
        <div className="stat"><div className="stat-label">Value of work done</div><div className="stat-value">{fmtShort(t.value, cur)}</div><div className="stat-sub">{pct(t.progress)} of the work · planned {fmtShort(t.planned_value, cur)}</div></div>
        <div className="stat"><div className="stat-label">Cost to date</div><div className={`stat-value ${t.cost > t.value * 1.05 && t.cost - t.value > t.budget * 0.01 ? 'bad' : ''}`}>{fmtShort(t.cost, cur)}</div><div className="stat-sub">{pct(t.spent_pct)} of the budget</div></div>
        <div className="stat"><div className="stat-label">Forecast final cost</div><div className={`stat-value ${over ? 'bad' : ''}`}>{fmtShort(t.forecast, cur)}</div><div className="stat-sub">{over ? `${fmtShort(-t.variance, cur)} over budget` : t.variance > 0 ? `${fmtShort(t.variance, cur)} under budget` : 'on budget'}</div></div>
      </div>
      {data.valuations.some((v) => v.status !== 'draft') && <PaymentStrip data={data} />}
      {t.cost > t.value * 1.05 && t.cost - t.value > t.budget * 0.01 && (
        <div className="note warn"><span><b>Cost is running ahead of the work done:</b> {fmtMoney(t.cost, cur)} spent for {fmtMoney(t.value, cur)} of work. Check the lines marked below.</span></div>
      )}
      <section className="card">
        <h2 className="no-margin">Planned value, value of work done and cost</h2>
        <p className="muted small">Planned value follows the programme dates. Value of work done is each line's budget × its progress from the daily reports.</p>
        <CostChart data={data.curve} cur={cur} asOf={data.as_of} />
      </section>
      <section className="card">
        <h2 className="no-margin">By budget line</h2>
        <LineCards data={data} />
        <div className="table-scroll cost-lines-wide">
          <table className="table cost-lines">
            <thead>
              <tr><th>Line</th><th className="num">Budget</th><th>Progress</th><th className="num">Value</th><th className="num">Cost</th><th className="num">Forecast</th><th className="num">Variance</th></tr>
            </thead>
            <tbody>
              {data.lines.map((l) => (
                <tr key={l.id} className={l.status === 'over' ? 'row-bad' : l.status !== 'ok' ? 'row-low' : ''}>
                  <td className="cell-title">
                    <b>{l.name}</b>
                    {l.status === 'over' && <span className="status-tag behind sm-tag">Over budget</span>}
                    {l.status === 'forecast' && <span className="status-tag risk sm-tag">Forecast over budget</span>}
                    {l.status === 'watch' && <span className="status-tag risk sm-tag">Cost ahead of work</span>}
                    <div className="muted small">{l.kind === 'contingency' ? 'Contingency' : l.kind === 'section' ? `Programme section · ${l.activity_count} tasks` : 'Follows overall progress'}</div>
                  </td>
                  <td className="num" data-label="Budget">{fmtMoney(l.budget, cur)}</td>
                  <td data-label="Progress">{l.kind === 'contingency' ? <span className="muted small">{l.budget ? `${Math.round((l.cost / l.budget) * 100)}% used` : '–'}</span> : <div className="cost-prog"><ProgressBar value={l.progress} planned={l.planned} size="sm" /><span className="small">{pct(l.progress)}</span></div>}</td>
                  <td className="num" data-label="Value">{l.kind === 'contingency' ? '–' : fmtMoney(l.value, cur)}</td>
                  <td className="num" data-label="Cost">{fmtMoney(l.cost, cur)}</td>
                  <td className="num" data-label="Forecast">{fmtMoney(l.forecast, cur)}</td>
                  <td className={`num ${l.variance < 0 ? 'bad-text' : ''}`} data-label="Variance">{fmtMoney(l.variance, cur)}</td>
                </tr>
              ))}
              {t.unallocated > 0 && (
                <tr className="row-low">
                  <td className="cell-title"><b>Not on a budget line</b><div className="muted small">Costs without a line. Edit them to choose one.</div></td>
                  <td className="num" data-label="Budget">–</td><td data-label="Progress" /><td className="num" data-label="Value">–</td>
                  <td className="num" data-label="Cost">{fmtMoney(t.unallocated, cur)}</td><td className="num" data-label="Forecast">{fmtMoney(t.unallocated, cur)}</td>
                  <td className="num bad-text" data-label="Variance">{fmtMoney(-t.unallocated, cur)}</td>
                </tr>
              )}
              <tr className="total">
                <td>Total</td><td className="num" data-label="Budget">{fmtMoney(t.budget, cur)}</td><td data-label="Progress">{pct(t.progress)}</td>
                <td className="num" data-label="Value">{fmtMoney(t.value, cur)}</td><td className="num" data-label="Cost">{fmtMoney(t.cost, cur)}</td>
                <td className="num" data-label="Forecast">{fmtMoney(t.forecast, cur)}</td><td className={`num ${t.variance < 0 ? 'bad-text' : ''}`} data-label="Variance">{fmtMoney(t.variance, cur)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="muted small">Forecast = cost to date + the budget for the work still to do. A line only shows a saving once its work is complete.</p>
      </section>
    </>
  );
}

/** Phones: one compact card per budget line instead of the wide table. */
function LineCards({ data }) {
  const cur = data.currency, t = data.totals;
  const tag = (l) =>
    l.status === 'over' ? <span className="status-tag behind sm-tag">Over budget</span>
    : l.status === 'forecast' ? <span className="status-tag risk sm-tag">Forecast over</span>
    : l.status === 'watch' ? <span className="status-tag risk sm-tag">Cost ahead</span> : null;
  const rows = [...data.lines, ...(t.unallocated > 0 ? [{ id: 'u', name: 'Not on a budget line', kind: 'none', budget: null, cost: t.unallocated, forecast: t.unallocated, variance: -t.unallocated, status: 'watch' }] : [])];
  return (
    <div className="cost-cards">
      {rows.map((l) => (
        <div key={l.id} className={`cost-card ${l.status === 'over' ? 'bad' : l.status !== 'ok' ? 'warn' : ''}`}>
          <div className="cc-head"><b>{l.name}</b>{tag(l)}</div>
          {l.kind !== 'contingency' && l.kind !== 'none' && <div className="cost-prog"><ProgressBar value={l.progress} planned={l.planned} size="sm" /><span className="small">{pct(l.progress)}</span></div>}
          <dl>
            <div><dt>Budget</dt><dd>{fmtShort(l.budget, cur)}</dd></div>
            <div><dt>Cost</dt><dd>{fmtShort(l.cost, cur)}</dd></div>
            <div><dt>Forecast</dt><dd>{fmtShort(l.forecast, cur)}</dd></div>
            <div><dt>Variance</dt><dd className={l.variance < 0 ? 'bad-text' : ''}>{fmtShort(l.variance, cur)}</dd></div>
          </dl>
        </div>
      ))}
      <div className="cost-card total">
        <div className="cc-head"><b>Total</b><span className="small muted">{pct(t.progress)} of the work done</span></div>
        <dl>
          <div><dt>Budget</dt><dd>{fmtShort(t.budget, cur)}</dd></div>
          <div><dt>Cost</dt><dd>{fmtShort(t.cost, cur)}</dd></div>
          <div><dt>Forecast</dt><dd>{fmtShort(t.forecast, cur)}</dd></div>
          <div><dt>Variance</dt><dd className={t.variance < 0 ? 'bad-text' : ''}>{fmtShort(t.variance, cur)}</dd></div>
        </dl>
      </div>
    </div>
  );
}

function CostChart({ data, cur, asOf }) {
  const wrap = useRef(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState(null);
  useEffect(() => {
    if (!wrap.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, e.contentRect.width)));
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);
  if (!data?.length) return <div ref={wrap} className="chart-empty muted">The chart appears once the project has programme dates or costs.</div>;
  const H = 240, m = { t: 12, r: 16, b: 28, l: 58 };
  const iw = width - m.l - m.r, ih = H - m.t - m.b;
  const ts = data.map((d) => Date.parse(d.date));
  const t0 = Math.min(...ts), t1 = Math.max(...ts);
  const x = (ms) => m.l + (t1 === t0 ? iw / 2 : ((ms - t0) / (t1 - t0)) * iw);
  const peak = Math.max(1, ...data.flatMap((d) => [d.planned || 0, d.value || 0, d.cost || 0]));
  const mag = 10 ** Math.floor(Math.log10(peak));
  const yMax = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((k) => k * mag).find((v) => v >= peak * 1.04) ?? 10 * mag;
  const y = (v) => m.t + ih - (v / yMax) * ih;
  const path = (k) => data.filter((d) => d[k] != null).map((d, i) => `${i ? 'L' : 'M'}${x(Date.parse(d.date)).toFixed(1)},${y(d[k]).toFixed(1)}`).join('');
  const ticks = [0, 1, 2, 3, 4].map((i) => (yMax / 4) * i);
  const months = [];
  for (let d = new Date(t0); d.getTime() <= t1; d.setUTCMonth(d.getUTCMonth() + 1, 1)) months.push(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const every = Math.ceil(months.length / Math.max(2, Math.floor(iw / 70)));
  const nowX = x(Date.parse(asOf));
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    let best = 0;
    data.forEach((d, i) => Math.abs(x(Date.parse(d.date)) - px) < Math.abs(x(Date.parse(data[best].date)) - px) && (best = i));
    setHover(best);
  };
  const h = hover != null ? data[hover] : null;
  return (
    <div ref={wrap} className="cost-chart">
      <div className="chart-legend small">
        <span><i className="lg planned" /> Planned value</span>
        <span><i className="lg value" /> Value of work done</span>
        <span><i className="lg cost" /> Cost to date</span>
      </div>
      <svg width={width} height={H} onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img" aria-label="Cost S-curve">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={m.l + iw} y1={y(v)} y2={y(v)} className="grid" />
            <text x={m.l - 6} y={y(v) + 4} textAnchor="end" className="axis">{fmtShort(v, cur)}</text>
          </g>
        ))}
        {months.filter((_, i) => i % every === 0).map((mt) => (
          mt >= t0 && <text key={mt} x={x(mt)} y={H - 8} textAnchor="middle" className="axis">{new Date(mt).toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' })}</text>
        ))}
        {nowX >= m.l && nowX <= m.l + iw && <line x1={nowX} x2={nowX} y1={m.t} y2={m.t + ih} className="today" />}
        <path d={path('planned')} className="ln planned" />
        <path d={path('value')} className="ln value" />
        <path d={path('cost')} className="ln cost" />
        {h && <line x1={x(Date.parse(h.date))} x2={x(Date.parse(h.date))} y1={m.t} y2={m.t + ih} className="hover-line" />}
      </svg>
      {h && (
        <div className="chart-tip small">
          <b>{fmtDate(h.date)}</b> · Planned {fmtMoney(h.planned, cur)}
          {h.value != null && <> · Value {fmtMoney(h.value, cur)}</>}
          {h.cost != null && <> · Cost {fmtMoney(h.cost, cur)}</>}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ costs

function CostList({ data, admin, onEdit, onDelete }) {
  const cur = data.currency;
  const lineName = (lid) => data.lines.find((l) => l.id === lid)?.name;
  if (!data.costs.length) {
    return (
      <section className="card empty-state">
        <h2>No costs yet</h2>
        <p className="muted">
          {admin
            ? 'Add costs as they come in: subcontractor invoices, plant hire, labour, materials bought on site. Price your materials on the Budget tab and deliveries count automatically.'
            : 'Use “+ Add cost” to record a cost with a photo of the receipt.'}
        </p>
      </section>
    );
  }
  return (
    <section className="card">
      {!admin && <h2 className="no-margin">Costs you recorded</h2>}
      <div className="table-scroll">
        <table className="table stack-mobile">
          <thead><tr><th>Date</th><th>Cost</th>{admin && <th>Budget line</th>}<th className="num">Amount</th>{admin && <th>Recorded by</th>}<th /></tr></thead>
          <tbody>
            {data.costs.map((c) => (
              <tr key={c.id}>
                <td className="nowrap" data-label="Date">{fmtDate(c.date)}</td>
                <td className="cell-title">
                  <b>{c.description}</b>
                  <div className="muted small">
                    {[data.categories[c.category], c.supplier, c.reference && `Ref ${c.reference}`].filter(Boolean).join(' · ')}
                    {c.source === 'material' && <span className="badge sm">from materials register</span>}
                  </div>
                </td>
                {admin && <td data-label="Budget line">{lineName(c.line_id) || <span className="warn-text">Not on a line</span>}</td>}
                <td className="num" data-label="Amount">{fmtMoney(c.amount, cur)}</td>
                {admin && <td className="muted" data-label="Recorded by">{c.recorded_by || '–'}</td>}
                <td className="nowrap right">
                  {c.receipt_filename && <a className="btn ghost sm" href={`/api/costs/${c.id}/receipt`} target="_blank" rel="noreferrer">Receipt</a>}{' '}
                  {c.source === 'manual' ? (
                    <>
                      <button className="btn ghost sm" onClick={() => onEdit(c)}>Edit</button>{' '}
                      <button className="btn ghost sm danger-text" onClick={() => onDelete(c)}>Delete</button>
                    </>
                  ) : (
                    <Link className="btn ghost sm" to={`/projects/${data.project.id}/materials?date=${c.date}`}>Open register</Link>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function CostModal({ projectId, data, cost, onClose, onDone }) {
  const [f, setF] = useState(() => ({
    date: cost?.date || todayISO(),
    description: cost?.description || '',
    amount: cost?.amount != null ? String(cost.amount) : '',
    category: cost?.category || 'materials',
    line_id: cost?.line_id ?? '',
    supplier: cost?.supplier || '',
    reference: cost?.reference || '',
  }));
  const [file, setFile] = useState(null);
  const [removeReceipt, setRemoveReceipt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      Object.entries(f).forEach(([k, v]) => fd.append(k, v ?? ''));
      if (file) fd.append('receipt', file);
      if (removeReceipt) fd.append('remove_receipt', '1');
      if (cost) await api.put(`/api/costs/${cost.id}`, fd);
      else await api.post(`/api/projects/${projectId}/costs`, fd);
      onDone(cost ? 'Cost updated.' : 'Cost added.');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  const sym = SYM[data.currency];
  return (
    <Modal
      title={cost ? 'Edit cost' : 'Add cost'}
      onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" form="cost-form" disabled={busy}>{busy ? 'Saving…' : cost ? 'Save' : 'Add cost'}</button></>}
    >
      <form id="cost-form" className="stack" onSubmit={submit}>
        <ErrorNote error={error} />
        <div className="cost-grid2">
          <Field label="Date"><input type="date" value={f.date} max={todayISO()} onChange={set('date')} required /></Field>
          <Field label={`Amount (${sym})`}><input inputMode="decimal" value={f.amount} onChange={set('amount')} placeholder="0" required /></Field>
        </div>
        <Field label="What is it for?"><input value={f.description} onChange={set('description')} maxLength={200} required placeholder="e.g. Blockwork subcontractor – valuation 2" /></Field>
        <div className="cost-grid2">
          <Field label="Type">
            <select value={f.category} onChange={set('category')}>
              {Object.entries(data.categories).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="Budget line">
            <select value={f.line_id} onChange={set('line_id')}>
              <option value="">{data.lines.length ? 'Choose…' : 'No budget lines yet'}</option>
              {data.lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </Field>
        </div>
        <div className="cost-grid2">
          <Field label="Supplier / paid to"><input value={f.supplier} onChange={set('supplier')} maxLength={120} /></Field>
          <Field label="Invoice / receipt no."><input value={f.reference} onChange={set('reference')} maxLength={80} /></Field>
        </div>
        <Field label="Receipt or invoice" hint="A photo or PDF, up to 10 MB.">
          <input type="file" accept="image/jpeg,image/png,application/pdf" capture="environment" onChange={(e) => setFile(e.target.files[0] || null)} />
        </Field>
        {cost?.receipt_filename && !file && (
          <label className="check"><input type="checkbox" checked={removeReceipt} onChange={(e) => setRemoveReceipt(e.target.checked)} /> Remove the current receipt</label>
        )}
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ budget

const KIND_OPTS = (sections) => [
  { v: 'overall', label: 'Follows overall progress' },
  ...sections.map((s) => ({ v: `section:${s.name}`, label: `Section: ${s.name}` })),
  { v: 'contingency', label: 'Contingency' },
];
const kindValue = (l) => (l.kind === 'section' ? `section:${l.section}` : l.kind);
let tmpId = 0;

function BudgetEditor({ data, onSaved }) {
  const cur0 = data.currency;
  const [currency, setCurrency] = useState(cur0);
  const [lines, setLines] = useState(() =>
    (data.lines.length ? data.lines : data.suggested || []).map((l) => ({ key: l.id || `n${++tmpId}`, id: l.id || null, name: l.name, kind: l.kind, section: l.section, budget: l.budget ? String(l.budget) : '' }))
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [preview, setPreview] = useState(null);
  const fileRef = useRef(null);
  const opts = KIND_OPTS(data.sections);
  const num = (v) => Number(String(v).replace(/[,\s]/g, '')) || 0;
  const total = lines.reduce((s, l) => s + num(l.budget), 0);
  const upd = (key, patch) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const move = (i, d) => setLines((ls) => { const a = [...ls]; const [x] = a.splice(i, 1); a.splice(i + d, 0, x); return a; });

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.put(`/api/projects/${data.project.id}/cost-budget`, {
        currency,
        lines: lines.map((l) => ({ id: l.id, name: l.name, kind: l.kind, section: l.section, budget: l.budget === '' ? 0 : l.budget })),
      });
      onSaved('Budget saved.');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const importFile = async (file, fromProgramme) => {
    if (!file && !fromProgramme) return;
    setError(null);
    setBusy(/\.pdf$/i.test(file?.name || fromProgramme?.name || '') ? 'ai' : true);
    try {
      const fd = new FormData();
      if (file) fd.append('file', file);
      else fd.append('from_programme', fromProgramme.id);
      const got = await api.post(`/api/projects/${data.project.id}/cost-budget/import`, fd);
      if (got.currency && got.currency !== currency) setCurrency(got.currency);
      setPreview(got);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };
  const usePreview = (replace) => {
    const add = preview.lines.map((l) => ({ key: `n${++tmpId}`, id: null, name: l.name, kind: l.kind, section: l.section, budget: String(l.budget) }));
    setLines((ls) => (replace ? add : [...ls, ...add]));
    setPreview(null);
  };

  return (
    <>
      <section className="card">
        <div className="row between wrap gap">
          <h2 className="no-margin">Budget</h2>
          <div className="row gap wrap">
            <input ref={fileRef} type="file" accept={data.ai ? '.xlsx,.xlsm,.csv,.pdf' : '.xlsx,.xlsm,.csv'} hidden onChange={(e) => importFile(e.target.files[0])} />
            <button className="btn ghost sm" disabled={!!busy} onClick={() => fileRef.current?.click()}>{busy === 'ai' ? 'Reading the BOQ with AI…' : data.ai ? 'Import BOQ (Excel, CSV or PDF)' : 'Import BOQ (Excel/CSV)'}</button>
            <select className="inline-select" value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label="Currency">
              {data.currencies.map((c) => <option key={c} value={c}>{c === 'NGN' ? '₦ Naira' : '$ US dollars'}</option>)}
            </select>
          </div>
        </div>
        <p className="muted small">
          One line per bill or programme section works best. Link a line to a programme section so its value of work done follows that section's progress;
          other lines follow the project's overall progress. {!data.lines.length && data.suggested && 'We started you off with your programme sections.'}
        </p>
        {data.programme_boqs?.length > 0 && (
          <p className="small">
            Or use the BOQ you gave the AI programme generator:{' '}
            {data.programme_boqs.map((f) => (
              <button key={f.id} className="link-btn" disabled={!!busy} onClick={() => importFile(null, f)}>{f.name}</button>
            ))}
          </p>
        )}
        <ErrorNote error={error} onClose={() => setError(null)} />
        <div className="table-scroll">
          <table className="table budget-table">
            <thead><tr><th>Line</th><th>Value of work follows</th><th className="num">Budget ({SYM[currency]})</th><th /></tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.key}>
                  <td><input className="cell-input" value={l.name} onChange={(e) => upd(l.key, { name: e.target.value })} maxLength={120} placeholder="e.g. Substructure" aria-label="Line name" /></td>
                  <td>
                    <select className="cell-input" value={kindValue(l)} aria-label="Follows" onChange={(e) => {
                      const v = e.target.value;
                      upd(l.key, v.startsWith('section:') ? { kind: 'section', section: v.slice(8) } : { kind: v, section: null });
                    }}>
                      {opts.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
                      {l.kind === 'section' && !data.sections.some((s) => s.name === l.section) && <option value={kindValue(l)}>Section: {l.section} (not in programme)</option>}
                    </select>
                  </td>
                  <td className="num"><input className="cell-input num" inputMode="decimal" value={l.budget} onChange={(e) => upd(l.key, { budget: e.target.value })} placeholder="0" aria-label="Budget" /></td>
                  <td className="nowrap right">
                    <button className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">↑</button>
                    <button className="icon-btn" disabled={i === lines.length - 1} onClick={() => move(i, 1)} aria-label="Move down">↓</button>
                    <button className="icon-btn" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label="Remove line">✕</button>
                  </td>
                </tr>
              ))}
              <tr className="total"><td>Total</td><td /><td className="num">{fmtMoney(total, currency)}</td><td /></tr>
            </tbody>
          </table>
        </div>
        <div className="row between wrap gap budget-actions">
          <button className="btn ghost sm" onClick={() => setLines((ls) => [...ls, { key: `n${++tmpId}`, id: null, name: '', kind: 'overall', section: null, budget: '' }])}>+ Add line</button>
          <button className="btn primary" disabled={busy || lines.some((l) => !l.name.trim())} onClick={save}>{busy ? 'Saving…' : 'Save budget'}</button>
        </div>
        {data.lines.length > 0 && <p className="muted small">Removing a line keeps its costs; they show as “not on a budget line”.</p>}
      </section>
      <MaterialPrices data={data} onSaved={onSaved} />
      {preview && (
        <Modal
          title="Lines found in the file"
          wide
          onClose={() => setPreview(null)}
          footer={<><button className="btn ghost" onClick={() => setPreview(null)}>Cancel</button>{lines.length > 0 && <button className="btn ghost" onClick={() => usePreview(false)}>Add to my lines</button>}<button className="btn primary" onClick={() => usePreview(true)}>{lines.length ? 'Replace my lines' : 'Use these lines'}</button></>}
        >
          <p className="muted small">{preview.lines.length} lines, total {fmtMoney(preview.total, currency)}{preview.truncated ? ' (only the first 300 rows were read)' : ''}. Check them, then save the budget.</p>
          {preview.method === 'ai' && <div className="note info"><span>Read from the PDF by AI. Check the names and amounts against your BOQ before saving.</span></div>}
          <div className="table-scroll tall">
            <table className="table compact">
              <thead><tr><th>Line</th><th>Follows</th><th className="num">Budget</th></tr></thead>
              <tbody>{preview.lines.map((l, i) => <tr key={i}><td>{l.name}</td><td className="muted small">{l.kind === 'section' ? `Section: ${l.section}` : l.kind === 'contingency' ? 'Contingency' : 'Overall progress'}</td><td className="num">{fmtMoney(l.budget, currency)}</td></tr>)}</tbody>
            </table>
          </div>
        </Modal>
      )}
    </>
  );
}

function MaterialPrices({ data, onSaved }) {
  const [rows, setRows] = useState(() => data.materials.map((m) => ({ ...m, unit_price: m.unit_price != null ? String(m.unit_price) : '', cost_line_id: m.cost_line_id ?? '' })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  if (!data.materials.length) {
    return (
      <section className="card">
        <h2 className="no-margin">Material prices</h2>
        <p className="muted small">Add materials in the <Link to={`/projects/${data.project.id}/materials`}>materials register</Link>, then give them a price here so every delivery counts as a cost automatically.</p>
      </section>
    );
  }
  const upd = (id, patch) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.put(`/api/projects/${data.project.id}/cost-materials`, { materials: rows.map((r) => ({ id: r.id, unit_price: r.unit_price, cost_line_id: r.cost_line_id || null })) });
      onSaved('Material prices saved.');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card">
      <h2 className="no-margin">Material prices</h2>
      <p className="muted small">Deliveries in the materials register become costs at these prices: no double entry. Changing a price later doesn't change deliveries already priced.</p>
      <ErrorNote error={error} onClose={() => setError(null)} />
      <div className="table-scroll">
        <table className="table budget-table">
          <thead><tr><th>Material</th><th className="num">Price per unit ({SYM[data.currency]})</th><th>Budget line</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={r.active ? '' : 'dim'}>
                <td><b>{r.name}</b> <span className="muted small">per {r.unit}</span></td>
                <td className="num"><input className="cell-input num" inputMode="decimal" value={r.unit_price} onChange={(e) => upd(r.id, { unit_price: e.target.value })} placeholder="not priced" aria-label={`Price of ${r.name}`} /></td>
                <td>
                  <select className="cell-input" value={r.cost_line_id} onChange={(e) => upd(r.id, { cost_line_id: e.target.value })} aria-label={`Budget line for ${r.name}`}>
                    <option value="">Not on a line</option>
                    {data.lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row end budget-actions"><button className="btn primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save prices'}</button></div>
    </section>
  );
}

// ------------------------------------------------------------------ valuations and payment certificates

const STATUS = { draft: ['Draft', 'risk'], certified: ['Certified', 'ahead'], paid: ['Paid', 'ahead'] };

function PaymentStrip({ data }) {
  const cur = data.currency;
  const done = data.valuations.filter((v) => v.status !== 'draft');
  const due = done.reduce((s, v) => s + v.amount_due, 0);
  const paid = done.reduce((s, v) => s + (v.paid_amount || 0), 0);
  return (
    <div className="pay-strip small">
      <span><b>{done.length}</b> certificate{done.length === 1 ? '' : 's'}</span>
      <span>Gross certified <b>{fmtMoney(done[0]?.gross, cur)}</b></span>
      <span>Paid <b>{fmtMoney(paid, cur)}</b></span>
      <span className={due - paid > 0 ? 'warn-text' : ''}>Outstanding <b>{fmtMoney(due - paid, cur)}</b></span>
    </div>
  );
}

function Valuations({ data, reload, setNotice }) {
  const cur = data.currency;
  const [openId, setOpenId] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [share, setShare] = useState(data.share_certificates);
  const draft = data.valuations.find((v) => v.status === 'draft');
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const v = await api.post(`/api/projects/${data.project.id}/valuations`, {});
      await reload();
      setOpenId(v.id);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const toggleShare = async (on) => {
    setShare(on);
    try {
      await api.put(`/api/projects/${data.project.id}/cost-sharing`, { share_certificates: on });
      setNotice(on ? 'Certified payment certificates are now shared in the client portal.' : 'Payment certificates are no longer shared in the client portal.');
    } catch (e) {
      setShare(!on);
      setError(e.message);
    }
  };
  if (!data.lines.length) {
    return (
      <section className="card empty-state">
        <h2>Valuations</h2>
        <p className="muted">Set up the budget first. Each valuation values the work done on every budget line.</p>
      </section>
    );
  }
  return (
    <>
      <section className="card">
        <div className="row between wrap gap">
          <div>
            <h2 className="no-margin">Valuations and payment certificates</h2>
            <p className="muted small">Each valuation starts from the progress recorded in daily reports. Adjust the percentages, certify it, download the certificate and record the payment.</p>
          </div>
          {!draft && <button className="btn primary" disabled={busy} onClick={create}>{busy ? 'Preparing…' : `+ Valuation No. ${(data.valuations[0]?.number || 0) + 1}`}</button>}
        </div>
        <ErrorNote error={error} onClose={() => setError(null)} />
        {data.valuations.length > 0 && (
          <div className="table-scroll">
            <table className="table stack-mobile">
              <thead><tr><th>No.</th><th>Valued to</th><th>Status</th><th className="num">Gross to date</th><th className="num">Amount due</th><th>Paid</th><th /></tr></thead>
              <tbody>
                {data.valuations.map((v) => (
                  <tr key={v.id}>
                    <td className="cell-title"><b>Valuation No. {v.number}</b></td>
                    <td data-label="Valued to">{fmtDate(v.date)}</td>
                    <td data-label="Status"><span className={`status-tag ${STATUS[v.status][1]}`}>{STATUS[v.status][0]}</span></td>
                    <td className="num" data-label="Gross to date">{fmtMoney(v.gross, cur)}</td>
                    <td className="num" data-label="Amount due"><b>{fmtMoney(v.amount_due, cur)}</b></td>
                    <td data-label="Paid">{v.paid_amount != null ? `${fmtMoney(v.paid_amount, cur)} · ${fmtDate(v.paid_date)}` : v.status === 'draft' ? '–' : <span className="warn-text">Not yet</span>}</td>
                    <td className="nowrap right">
                      <a className="btn ghost sm" href={`/api/valuations/${v.id}/pdf?inline=1`} target="_blank" rel="noreferrer">PDF</a>{' '}
                      <button className="btn ghost sm" onClick={() => setOpenId(v.id)}>{v.status === 'draft' ? 'Edit' : 'Open'}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <label className="check share-cert">
          <input type="checkbox" checked={share} onChange={(e) => toggleShare(e.target.checked)} />
          <span>
            <b>Share certified payment certificates in the client portal</b>
            <br />
            <span className="muted">Clients see certified valuations, amounts due and payments, with the PDFs. Drafts, your costs, budget and margins are never shared.</span>
          </span>
        </label>
      </section>
      {openId && <ValuationModal id={openId} cur={cur} onClose={() => setOpenId(null)} onChanged={(msg) => { if (msg) setNotice(msg); reload(); }} />}
    </>
  );
}

function ValuationModal({ id, cur, onClose, onChanged }) {
  const [v, setV] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pay, setPay] = useState(null);
  useEffect(() => {
    api.get(`/api/valuations/${id}`).then(setV).catch((e) => setError(e.message));
  }, [id]);
  const run = async (fn, msg, close) => {
    setBusy(true);
    setError(null);
    try {
      const out = await fn();
      if (out?.id) setV(out);
      onChanged(msg);
      if (close) onClose();
      return true;
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (!v) return <Modal title="Valuation" onClose={onClose}>{error ? <ErrorNote error={error} /> : <Spinner label="Loading…" />}</Modal>;
  const draft = v.status === 'draft';
  const totalBudget = v.items.reduce((s, i) => s + i.budget, 0);
  // Live figures while editing a draft.
  const gross = v.items.reduce((s, i) => s + (i.budget * (Number(i.pct) || 0)) / 100, 0);
  const retention = (gross * (Number(v.retention_pct) || 0)) / 100;
  const fig = draft ? { gross, retention, previous: v.previous, amount_due: gross - retention - v.previous } : v;
  const save = () =>
    api.put(`/api/valuations/${v.id}`, { date: v.date, retention_pct: Number(v.retention_pct), notes: v.notes || '', items: v.items.map((i) => ({ id: i.id, pct: Number(i.pct) || 0 })) });
  return (
    <Modal
      title={`Valuation No. ${v.number}`}
      wide
      onClose={onClose}
      footer={
        draft ? (
          <>
            <button className="btn ghost danger-text" disabled={busy} onClick={() => confirm('Delete this draft valuation?') && run(() => api.del(`/api/valuations/${v.id}`), 'Draft valuation deleted.', true)}>Delete draft</button>
            <button className="btn ghost" disabled={busy} onClick={() => run(save, 'Valuation saved.')}>Save draft</button>
            <button className="btn primary" disabled={busy} onClick={() => confirm(`Certify Valuation No. ${v.number} for ${fmtMoney(fig.amount_due, cur)}? The figures will be locked.`) && run(async () => { await save(); return api.post(`/api/valuations/${v.id}/certify`); }, `Valuation No. ${v.number} certified.`)}>Certify</button>
          </>
        ) : (
          <>
            {v.status === 'certified' && <button className="btn ghost" disabled={busy} onClick={() => run(() => api.post(`/api/valuations/${v.id}/reopen`), `Valuation No. ${v.number} is a draft again.`)}>Back to draft</button>}
            <a className="btn ghost" href={`/api/valuations/${v.id}/pdf?inline=1`} target="_blank" rel="noreferrer">Certificate PDF</a>
            {v.status === 'certified' && <button className="btn primary" onClick={() => setPay({ amount: String(v.amount_due), date: todayISO(), reference: '' })}>Record payment</button>}
            {v.status === 'paid' && <button className="btn ghost" disabled={busy} onClick={() => confirm('Remove the recorded payment?') && run(() => api.post(`/api/valuations/${v.id}/payment`, { remove: true }), 'Payment removed.')}>Remove payment</button>}
          </>
        )
      }
    >
      <ErrorNote error={error} onClose={() => setError(null)} />
      <div className="cost-grid2">
        <Field label="Work valued up to"><input type="date" value={v.date} disabled={!draft} onChange={(e) => setV({ ...v, date: e.target.value })} /></Field>
        <Field label="Retention (%)"><input inputMode="decimal" value={v.retention_pct} disabled={!draft} onChange={(e) => setV({ ...v, retention_pct: e.target.value })} /></Field>
      </div>
      <div className="table-scroll">
        <table className="table compact val-table">
          <thead><tr><th>Item</th><th className="num">Contract value</th><th className="num">Recorded progress</th><th className="num">% valued</th><th className="num">Value to date</th></tr></thead>
          <tbody>
            {v.items.map((i, k) => (
              <tr key={i.id}>
                <td>{i.name}</td>
                <td className="num">{fmtMoney(i.budget, cur)}</td>
                <td className="num muted">{i.progress == null ? '–' : `${i.progress}%`}</td>
                <td className="num">
                  {draft ? (
                    <input className="cell-input num pct-input" inputMode="decimal" value={i.pct} aria-label={`% valued for ${i.name}`} onChange={(e) => setV({ ...v, items: v.items.map((x, j) => (j === k ? { ...x, pct: e.target.value } : x)) })} />
                  ) : `${i.pct}%`}
                </td>
                <td className="num">{fmtMoney((i.budget * (Number(i.pct) || 0)) / 100, cur)}</td>
              </tr>
            ))}
            <tr className="total"><td>Total</td><td className="num">{fmtMoney(totalBudget, cur)}</td><td /><td className="num">{totalBudget ? `${Math.round((fig.gross / totalBudget) * 1000) / 10}%` : '–'}</td><td className="num">{fmtMoney(fig.gross, cur)}</td></tr>
          </tbody>
        </table>
      </div>
      <table className="table cert-sum">
        <tbody>
          <tr><td>Gross value of work done to date</td><td className="num">{fmtMoney(fig.gross, cur)}</td></tr>
          <tr><td>Less retention ({v.retention_pct}%)</td><td className="num">{fmtMoney(-fig.retention, cur)}</td></tr>
          <tr><td>Less previously certified</td><td className="num">{fmtMoney(-fig.previous, cur)}</td></tr>
          <tr className="total"><td>Amount due</td><td className="num">{fmtMoney(fig.amount_due, cur)}</td></tr>
          {v.status === 'paid' && <tr><td className="good-text">Paid {fmtDate(v.paid_date)}{v.payment_ref ? ` · ref ${v.payment_ref}` : ''}</td><td className="num good-text">{fmtMoney(v.paid_amount, cur)}</td></tr>}
        </tbody>
      </table>
      <Field label="Notes on the certificate (optional)"><textarea rows={2} value={v.notes || ''} disabled={!draft} onChange={(e) => setV({ ...v, notes: e.target.value })} maxLength={2000} /></Field>
      {pay && (
        <form className="pay-form stack" onSubmit={(e) => { e.preventDefault(); run(() => api.post(`/api/valuations/${v.id}/payment`, pay), `Payment recorded for Valuation No. ${v.number}.`).then((ok) => ok && setPay(null)); }}>
          <h3 className="no-margin">Record payment</h3>
          <div className="cost-grid2">
            <Field label={`Amount received (${SYM[cur]})`}><input inputMode="decimal" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} required /></Field>
            <Field label="Date received"><input type="date" value={pay.date} max={todayISO()} onChange={(e) => setPay({ ...pay, date: e.target.value })} required /></Field>
          </div>
          <Field label="Payment reference (optional)"><input value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} maxLength={80} /></Field>
          <div className="row gap"><button className="btn primary" disabled={busy}>Save payment</button><button type="button" className="btn ghost" onClick={() => setPay(null)}>Cancel</button></div>
        </form>
      )}
    </Modal>
  );
}
