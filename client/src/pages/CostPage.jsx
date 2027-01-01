// Cost control for a project: overview (budget, value of work done, cost, forecast, S-curve), costs, budget set-up.
// Admins see everything; members only add costs and see the costs they recorded.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, fmtDate, todayISO } from '../api.js';
import { useAuth } from '../App.jsx';
import { ErrorNote, Field, Modal, ProgressBar, Spinner } from '../components/ui.jsx';
import { Icon } from '../components/AppShell.jsx';
import { PageHead, UTabs } from '../components/SectionPage.jsx';
import { APP_STATUS, ApplicationFigures, forCertifying } from '../components/PaymentApplication.jsx';
import VariationsPanel from './VariationsPanel.jsx';
import { SignedBy, SignHere, useSignConfirm } from '../components/Signature.jsx';
import { currencyOptions, currencySymbol, formatMoney } from '../currency.js';
import { shrinkPhotos } from '../images.js';
const symOf = (c) => currencySymbol(c).trim();

export const fmtMoney = (n, cur) => formatMoney(n, cur);
const fmtShort = (n, cur) => {
  if (n == null) return '–';
  const a = Math.abs(n), s = n < 0 ? '−' : '';
  const v = a >= 1e9 ? `${+(a / 1e9).toFixed(2)}bn` : a >= 1e6 ? `${+(a / 1e6).toFixed(a >= 1e8 ? 0 : 1)}m` : a >= 1e4 ? `${+(a / 1e3).toFixed(0)}k` : a.toLocaleString(undefined, { maximumFractionDigits: 0 });
  return `${s}${currencySymbol(cur)}${v}`;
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
        <PageHead title={<>Cost control <span className="premium-tag">Pro</span></>} sub="Budget, value of work done, cost to date and forecast final cost for every project." />
        <section className="sp-empty">
          <h2>Cost control is part of the Pro plan</h2>
          <p className="muted">Set a budget from your BOQ, record costs from site, and see the value of work done, cost to date and forecast final cost for every project.</p>
          <p className="muted small">{blocked}</p>
          <Link className="btn primary" to="/billing">See plans</Link>
        </section>
      </div>
    );
  }
  if (error && !data) return <ErrorNote error={error} />;
  if (!data) return <Spinner label="Loading costs…" />;
  const cur = data.currency;
  const admin = data.role === 'admin';
  const variations = admin ? data.lines.filter((l) => l.kind === 'variation').length : 0;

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

  const sub = !admin
    ? 'Record costs from site with a photo of the receipt. Your admins see the budget and totals.'
    : data.lines.length
      ? `Budget ${fmtShort(data.totals.budget, cur)}${variations ? ` · ${variations} approved variation${variations === 1 ? '' : 's'}` : ''} · ${data.costs.length} cost${data.costs.length === 1 ? '' : 's'} recorded`
      : 'No budget yet';

  return (
    <div className="cost-page">
      <PageHead title={admin ? 'Cost control' : 'Costs & variations'} sub={sub}>
        <button className="btn primary sp-soft" onClick={() => setEdit({})}>+ Add cost</button>
      </PageHead>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {notice && <div className="note success"><span>{notice}</span><button className="icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss">✕</button></div>}

      {admin && (
        <UTabs
          tabs={[['overview', 'Overview'], ['costs', 'Costs', data.costs.length], ['variations', 'Variations', variations || null], ['payments', 'Payments', data.applications.length || null], ['budget', 'Budget']]}
          value={tab}
          onChange={setTab}
        />
      )}

      {admin && tab === 'overview' && <Overview data={data} onSetup={() => setTab('budget')} onTab={setTab} />}
      {admin && tab === 'variations' && <VariationsPanel projectId={id} admin setNotice={(m) => { setNotice(m); load(); }} />}
      {admin && tab === 'payments' && <Applications data={data} reload={load} setNotice={setNotice} />}
      {admin && tab === 'budget' && <BudgetEditor data={data} onSaved={(msg) => { setNotice(msg); load(); }} />}
      {(!admin || tab === 'costs') && <CostList data={data} admin={admin} onEdit={setEdit} onDelete={removeCost} />}
      {!admin && <VariationsPanel projectId={id} admin={false} setNotice={setNotice} />}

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

function Overview({ data, onSetup, onTab }) {
  const cur = data.currency;
  const t = data.totals;
  if (!data.lines.length) {
    return (
      <section className="sp-empty">
        <h2>Set up the budget</h2>
        <p className="muted">Start from your programme's sections, import your BOQ from Excel, or type the amounts. Then record costs from site and Proj4D compares them with the value of work done.</p>
        <button className="btn primary" onClick={onSetup}>Set up the budget</button>
      </section>
    );
  }
  const over = t.variance < 0;
  const ahead = t.cost > t.value * 1.05 && t.cost - t.value > t.budget * 0.01;
  const worst = [...data.lines].filter((l) => l.status !== 'ok' && l.kind !== 'contingency').sort((a, b) => a.variance - b.variance || b.cost - b.value - (a.cost - a.value))[0];
  const lineName = (lid) => data.lines.find((l) => l.id === lid)?.name;
  const recent = data.costs.slice(0, 5);
  return (
    <>
      <section className="card sp-figs" aria-label="Key figures">
        <div className="sp-fig"><span className="lbl">Budget</span><b>{fmtShort(t.budget, cur)}</b><span className="sub">{t.variations ? `${fmtShort(t.original_budget, cur)} + ${fmtShort(t.variations, cur)} variations` : t.contingency ? `incl. ${fmtShort(t.contingency, cur)} contingency` : 'no contingency'}</span></div>
        <div className="sp-fig"><span className="lbl">Value of work done</span><b>{fmtShort(t.value, cur)}</b><span className="sub">{pct(t.progress)} of the work · planned {fmtShort(t.planned_value, cur)}</span></div>
        <div className="sp-fig"><span className="lbl">Cost to date</span><b className={ahead ? 'bad' : ''}>{fmtShort(t.cost, cur)}</b><span className="sub">{pct(t.spent_pct)} of the budget</span></div>
        <div className="sp-fig"><span className="lbl">Forecast final cost</span><b className={over ? 'bad' : ''}>{fmtShort(t.forecast, cur)}</b><span className={`sub ${over ? 'bad' : ''}`}>{over ? `${fmtShort(-t.variance, cur)} over budget` : t.variance > 0 ? `${fmtShort(t.variance, cur)} under budget` : 'on budget'}</span></div>
      </section>
      {data.applications.length > 0 && <PaymentStrip data={data} />}
      {ahead && (
        <div className="sp-warn">
          <span className="dot" aria-hidden="true" />
          <span><b>Cost is running ahead of the work done.</b> <span className="sp-warn-more">{fmtShort(t.cost, cur)} spent for {fmtShort(t.value, cur)} of work{worst ? `, mostly on ${worst.name}` : ''}.</span></span>
          <a href="#cost-lines">See the lines</a>
        </div>
      )}
      <div className="sp-grid">
        <section className="card">
          <div className="sp-card-head"><h2>Planned value, value of work done and cost</h2></div>
          <CostChart data={data.curve} cur={cur} asOf={data.as_of} />
          <p className="muted small no-margin">Planned value follows the programme dates. Value of work done is each line's budget × its progress from the daily reports.</p>
        </section>
        <section className="card">
          <div className="sp-card-head"><h2>Latest costs</h2>{data.costs.length > 0 && <button className="linkish" onClick={() => onTab('costs')}>All {data.costs.length}</button>}</div>
          {recent.length === 0 && <p className="muted no-margin">No costs recorded yet. Use “+ Add cost” for invoices, plant hire, labour and materials bought on site.</p>}
          {recent.map((c) => (
            <div key={c.id} className="sp-li">
              <span className="sp-ico"><Icon name="receipt" size={16} /></span>
              <div className="t"><div>{c.description}</div><div className="muted">{lineName(c.line_id) || 'No budget line'} · {fmtDate(c.date, { weekday: 'short', day: 'numeric', month: 'short' })}</div></div>
              <span className="v">{fmtShort(c.amount, cur)}</span>
            </div>
          ))}
        </section>
      </div>
      <section className="card sp-flush" id="cost-lines">
        <div className="sp-card-head"><h2>By budget line</h2><span className="muted desk-only-inline">Forecast = cost to date + the budget for the work still to do</span></div>
        <div className="cost-cards-wrap"><LineCards data={data} /></div>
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
                    <div className="muted small">{l.kind === 'variation' ? (l.budget < 0 ? 'Approved omission' : `Approved variation · ${l.activity_count} task${l.activity_count === 1 ? '' : 's'}`) : l.kind === 'contingency' ? 'Contingency' : l.kind === 'section' ? `Programme section · ${l.activity_count} tasks` : 'Follows overall progress'}</div>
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
        <p className="muted small sp-foot">A line only shows a saving once its work is complete.</p>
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
  const sym = symOf(data.currency);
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
          <input type="file" accept="image/jpeg,image/png,application/pdf" capture="environment" onChange={async (e) => { const f = e.target.files[0]; setFile(f ? (await shrinkPhotos([f]))[0] : null); }} />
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
  const curOpts = useMemo(() => currencyOptions(data.currencies || [cur0], data.suggested || [cur0]), [data.currencies, data.suggested, cur0]);
  const [lines, setLines] = useState(() =>
    (data.lines.some((l) => l.kind !== 'variation') ? data.lines.filter((l) => l.kind !== 'variation') : data.suggested || []).map((l) => ({ key: l.id || `n${++tmpId}`, id: l.id || null, name: l.name, kind: l.kind, section: l.section, budget: l.budget ? String(l.budget) : '' }))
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
              <optgroup label="Suggested">
                {curOpts.top.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
              </optgroup>
              <optgroup label="All currencies">
                {curOpts.rest.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
              </optgroup>
            </select>
          </div>
        </div>
        {currency !== cur0 && (data.lines.length > 0 || data.totals?.cost > 0) && (
          <p className="note warn small">Changing the currency doesn't convert amounts. Budget lines, costs, variations and payments keep their figures and show in {currency}.</p>
        )}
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
            <thead><tr><th>Line</th><th>Value of work follows</th><th className="num">Budget ({symOf(currency)})</th><th /></tr></thead>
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
          <thead><tr><th>Material</th><th className="num">Price per unit ({symOf(data.currency)})</th><th>Budget line</th></tr></thead>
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

// ------------------------------------------------------------------ payment applications and certificates

function PaymentStrip({ data }) {
  const cur = data.currency;
  const done = data.applications.filter((v) => v.cert_due != null);
  const due = done.reduce((s, v) => s + v.cert_due, 0);
  const paid = done.reduce((s, v) => s + (v.paid_amount || 0), 0);
  const waiting = data.applications.find((v) => v.status === 'submitted');
  return (
    <div className="pay-strip small">
      <span>Certified for payment <b>{fmtMoney(due, cur)}</b></span>
      <span>Paid <b>{fmtMoney(paid, cur)}</b></span>
      <span className={due - paid > 0 ? 'warn-text' : ''}>Outstanding <b>{fmtMoney(due - paid, cur)}</b></span>
      {waiting && <span>Application No. {waiting.number} awaiting certification: <b>{fmtMoney(waiting.applied_due, cur)}</b></span>}
    </div>
  );
}

const METHOD = { portal: 'in the client portal', recorded: 'recorded from their certificate', self: 'by us, as certifier' };

function Applications({ data, reload, setNotice }) {
  const cur = data.currency;
  const [openId, setOpenId] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [share, setShare] = useState(data.share_certificates);
  const [self, setSelf] = useState(data.self_certify);
  const open = data.applications.find((v) => ['draft', 'submitted'].includes(v.status));
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const v = await api.post(`/api/projects/${data.project.id}/applications`, {});
      await reload();
      setOpenId(v.id);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const setting = async (patch, msg) => {
    try {
      await api.put(`/api/projects/${data.project.id}/cost-sharing`, patch);
      setNotice(msg);
      reload();
    } catch (e) {
      setError(e.message);
    }
  };
  if (!data.lines.length) {
    return (
      <section className="card empty-state">
        <h2>Payment applications</h2>
        <p className="muted">Set up the budget first. Each application values the work done on every budget line.</p>
      </section>
    );
  }
  return (
    <>
      <section className="card">
        <div className="row between wrap gap">
          <div>
            <h2 className="no-margin">Payment applications and certificates</h2>
            <p className="muted small">
              Prepare an application from the progress in your daily reports and submit it. {self ? 'You certify on this project, so you can certify it yourself.' : "The client's certifier (QS or consultant) certifies the amount, in the client portal or on their own certificate, which you record here."}
            </p>
          </div>
          {!open && <button className="btn primary" disabled={busy} onClick={create}>{busy ? 'Preparing…' : `+ Application No. ${(data.applications[0]?.number || 0) + 1}`}</button>}
        </div>
        <ErrorNote error={error} onClose={() => setError(null)} />
        {!self && (
          <div className="note info small-note">
            <span>
              {data.certifiers.length
                ? <>Certifier{data.certifiers.length > 1 ? 's' : ''} on this project: <b>{data.certifiers.map((c) => c.name).join(', ')}</b>. They're emailed when you submit an application.</>
                : <>No certifier yet. Invite the client's QS or consultant on the <Link to={`/projects/${data.project.id}/clients`}>Client portal</Link> page as a <b>certifier</b> so they can certify online, or record their certificate here when it arrives.</>}
            </span>
          </div>
        )}
        {data.applications.length > 0 && (
          <div className="table-scroll">
            <table className="table stack-mobile">
              <thead><tr><th>No.</th><th>Valued to</th><th>Status</th><th className="num">Applied for</th><th className="num">Certified</th><th>Paid</th><th /></tr></thead>
              <tbody>
                {data.applications.map((v) => (
                  <tr key={v.id}>
                    <td className="cell-title"><b>Application No. {v.number}</b>{v.cert_by && <div className="muted small">Certified by {v.cert_by}</div>}</td>
                    <td data-label="Valued to">{fmtDate(v.date)}</td>
                    <td data-label="Status"><span className={`status-tag ${APP_STATUS[v.status][1]}`}>{APP_STATUS[v.status][0]}</span></td>
                    <td className="num" data-label="Applied for">{fmtMoney(v.applied_due, cur)}</td>
                    <td className={`num ${v.cert_due != null && Math.round(v.cert_due) < Math.round(v.applied_due) ? 'warn-text' : ''}`} data-label="Certified"><b>{v.cert_due == null ? '–' : fmtMoney(v.cert_due, cur)}</b></td>
                    <td data-label="Paid">{v.paid_amount != null ? `${fmtMoney(v.paid_amount, cur)} · ${fmtDate(v.paid_date)}` : v.cert_due != null ? <span className="warn-text">Not yet</span> : '–'}</td>
                    <td className="nowrap right"><button className="btn ghost sm" onClick={() => setOpenId(v.id)}>{v.status === 'draft' ? 'Edit' : 'Open'}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="cost-settings">
          <label className="check">
            <input type="checkbox" checked={self} onChange={(e) => { setSelf(e.target.checked); setting({ self_certify: e.target.checked }, e.target.checked ? 'You can now certify applications on this project.' : "Applications on this project are certified by the client's certifier."); }} />
            <span><b>We certify on this project</b><br /><span className="muted">For consultants and project managers who are the certifier. Leave off when the client's QS or consultant certifies.</span></span>
          </label>
          <label className="check">
            <input type="checkbox" checked={share} onChange={(e) => { setShare(e.target.checked); setting({ share_certificates: e.target.checked }, e.target.checked ? 'Payment certificates are now shared in the client portal.' : 'Payment certificates are no longer shared in the client portal.'); }} />
            <span><b>Share payment certificates in the client portal</b><br /><span className="muted">Clients see certified amounts and payments, with the certificates. Drafts, your costs, budget and margins are never shared. Certifiers always see applications.</span></span>
          </label>
        </div>
      </section>
      {openId && <ApplicationModal id={openId} cur={cur} selfCertify={self} onClose={() => setOpenId(null)} onChanged={(msg) => { if (msg) setNotice(msg); reload(); }} />}
    </>
  );
}

function ApplicationModal({ id, cur, selfCertify, onClose, onChanged }) {
  const { me } = useAuth() || {};
  const [a, setA] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pay, setPay] = useState(null);
  const [cert, setCert] = useState(null); // {method, by, org, date, notes, file} while certifying / recording
  const [certSign, setCertSign] = useState(false);
  const confirmSign = useSignConfirm();
  useEffect(() => {
    api.get(`/api/applications/${id}`).then(setA).catch((e) => setError(e.message));
  }, [id]);
  const run = async (fn, msg, close) => {
    setBusy(true);
    setError(null);
    try {
      const out = await fn();
      if (out?.id) setA(out);
      onChanged(msg);
      if (close) onClose();
      return true;
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (!a) return <Modal title="Payment application" onClose={onClose}>{error ? <ErrorNote error={error} /> : <Spinner label="Loading…" />}</Modal>;
  const st = a.status;
  const save = () =>
    api.put(`/api/applications/${a.id}`, {
      date: a.date, retention_pct: a.retention_pct, mos: a.mos, advance: a.advance, other_ded: a.other_ded, other_note: a.other_note || '', notes: a.notes || '',
      items: a.items.map((i) => ({ id: i.id, pct: i.pct })),
    });
  const startCert = (method) => {
    setCert({ method, by: method === 'self' ? me?.user?.name || '' : '', org: method === 'self' ? me?.company?.name || '' : '', date: todayISO(), notes: '', file: null });
    setA(forCertifying(a));
  };
  const submitCert = () => {
    const fd = new FormData();
    fd.append('method', cert.method);
    fd.append('cert_by', cert.by);
    fd.append('cert_org', cert.org);
    fd.append('cert_date', cert.date);
    fd.append('cert_notes', cert.notes);
    fd.append('retention_pct', a.cert_retention_pct);
    fd.append('mos', a.cert_mos);
    fd.append('advance', a.cert_advance);
    fd.append('other_ded', a.cert_other_ded);
    fd.append('other_note', a.cert_other_note || '');
    fd.append('items', JSON.stringify(a.items.map((i) => ({ id: i.id, cert_pct: i.cert_pct }))));
    if (cert.file) fd.append('certificate', cert.file);
    if (cert.method === 'self' && certSign) fd.append('sign', 'true');
    return run(async () => { const out = await api.post(`/api/applications/${a.id}/certify`, fd); setCert(null); return out; }, `Application No. ${a.number} certified.`);
  };
  const mode = st === 'draft' ? 'draft' : cert ? 'certify' : 'view';
  const footer = cert ? (
    <>
      <button className="btn ghost" onClick={() => { setCert(null); api.get(`/api/applications/${a.id}`).then(setA); }}>Cancel</button>
      <button className="btn primary" disabled={busy || !cert.by.trim()} onClick={submitCert}>{cert.method === 'self' ? 'Certify' : 'Save certified amounts'}</button>
    </>
  ) : st === 'draft' ? (
    <>
      <button className="btn ghost danger-text" disabled={busy} onClick={() => confirm('Delete this draft application?') && run(() => api.del(`/api/applications/${a.id}`), 'Draft application deleted.', true)}>Delete draft</button>
      <a className="btn ghost" href={`/api/applications/${a.id}/pdf?inline=1`} target="_blank" rel="noreferrer">Preview PDF</a>
      <button className="btn ghost" disabled={busy} onClick={() => run(save, 'Application saved.')}>Save draft</button>
      <button className="btn primary" disabled={busy} onClick={async () => { const ok = await confirmSign({ title: `Submit Application No. ${a.number}?`, text: `${selfCertify ? '' : 'The certifier will be asked to certify it. '}You can withdraw it until it is certified (that removes your signature).`, action: 'Submit', as: 'Submitted by (for the contractor)' }); if (ok) run(async () => { await save(); const out = await api.post(`/api/applications/${a.id}/submit`, { sign: ok.sign }); return out; }, `Application No. ${a.number} submitted.`); }}>Submit</button>
    </>
  ) : st === 'submitted' ? (
    <>
      <button className="btn ghost" disabled={busy} onClick={() => run(() => api.post(`/api/applications/${a.id}/withdraw`), `Application No. ${a.number} withdrawn to draft.`)}>Withdraw</button>
      <a className="btn ghost" href={`/api/applications/${a.id}/pdf?inline=1`} target="_blank" rel="noreferrer">Application PDF</a>
      {selfCertify ? <button className="btn primary" onClick={() => startCert('self')}>Certify</button> : <button className="btn primary" onClick={() => startCert('recorded')}>Record the certificate</button>}
    </>
  ) : (
    <>
      {st === 'certified' && a.cert_method !== 'portal' && <button className="btn ghost" disabled={busy} onClick={() => confirm('Undo the certification? The application goes back to awaiting certification.') && run(() => api.post(`/api/applications/${a.id}/uncertify`), 'Certification removed.')}>Undo certification</button>}
      <a className="btn ghost" href={`/api/applications/${a.id}/pdf?inline=1`} target="_blank" rel="noreferrer">Application PDF</a>
      <a className="btn ghost" href={`/api/applications/${a.id}/certificate?inline=1`} target="_blank" rel="noreferrer">{a.cert_file ? "Certifier's certificate" : 'Certificate PDF'}</a>
      {st === 'certified' && <button className="btn primary" onClick={() => setPay({ amount: String(Math.round(a.certified.due * 100) / 100), date: todayISO(), reference: '' })}>Record payment</button>}
      {st === 'paid' && <button className="btn ghost" disabled={busy} onClick={() => confirm('Remove the recorded payment?') && run(() => api.post(`/api/applications/${a.id}/payment`, { remove: true }), 'Payment removed.')}>Remove payment</button>}
    </>
  );
  return (
    <Modal title={`Payment Application No. ${a.number}`} wide onClose={onClose} footer={footer}>
      <ErrorNote error={error} onClose={() => setError(null)} />
      <div className="row wrap gap app-meta">
        <span className={`status-tag ${APP_STATUS[st][1]}`}>{APP_STATUS[st][0]}</span>
        {a.submitted_at && <span className="muted small">Submitted {fmtDate(a.submitted_at.slice(0, 10))} by {a.submitted_by}</span>}
        {a.certified && <span className="muted small">Certified {fmtDate(a.cert_date)} by {[a.cert_by, a.cert_org].filter(Boolean).join(', ')} ({METHOD[a.cert_method]})</span>}
      </div>
      {cert && (
        <div className="cert-form">
          <h3 className="no-margin">{cert.method === 'self' ? 'Certify this application' : "Record the certifier's certificate"}</h3>
          <p className="muted small">{cert.method === 'self' ? 'Adjust any line you don’t agree with, then certify.' : 'Enter the amounts exactly as certified: change the certified % on any line the certifier adjusted, and any deductions.'}</p>
          <div className="cost-grid2">
            <Field label="Certified by (name)"><input value={cert.by} onChange={(e) => setCert({ ...cert, by: e.target.value })} required maxLength={120} /></Field>
            <Field label="Organisation / role"><input value={cert.org} onChange={(e) => setCert({ ...cert, org: e.target.value })} maxLength={160} placeholder="e.g. Quantity Surveyor, ABC Consultants" /></Field>
            <Field label="Date certified"><input type="date" value={cert.date} max={todayISO()} onChange={(e) => setCert({ ...cert, date: e.target.value })} /></Field>
            {cert.method === 'recorded' && <Field label="Their certificate (PDF or photo)" hint="Recommended: the signed certificate is the governing document."><input type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => setCert({ ...cert, file: e.target.files[0] || null })} /></Field>}
          </div>
          {cert.method === 'self' && <SignHere sign={certSign} setSign={setCertSign} as="Certified by" />}
        </div>
      )}
      {st === 'draft' && (
        <div className="cost-grid2">
          <Field label="Work valued up to"><input type="date" value={a.date} onChange={(e) => setA({ ...a, date: e.target.value })} /></Field>
        </div>
      )}
      <ApplicationFigures a={a} cur={cur} mode={mode} onChange={setA} />
      {st === 'draft' && <Field label="Notes (optional)"><textarea rows={2} value={a.notes || ''} onChange={(e) => setA({ ...a, notes: e.target.value })} maxLength={2000} /></Field>}
      {cert && <Field label="Certifier's notes (optional)"><textarea rows={2} value={cert.notes} onChange={(e) => setCert({ ...cert, notes: e.target.value })} maxLength={2000} /></Field>}
      {!cert && a.cert_notes && <p className="small"><b>Certifier's notes:</b> {a.cert_notes}</p>}
      {!cert && <SignedBy signatures={a.signatures} labels={{ submitted: 'Submitted by', cert_certified: 'Certified by' }} />}
      {st === 'paid' && <p className="good-text small">Paid {fmtMoney(a.paid_amount, cur)} on {fmtDate(a.paid_date)}{a.payment_ref ? ` · ref ${a.payment_ref}` : ''}</p>}
      {pay && (
        <form className="pay-form stack" onSubmit={(e) => { e.preventDefault(); run(() => api.post(`/api/applications/${a.id}/payment`, pay), `Payment recorded for Application No. ${a.number}.`).then((ok) => ok && setPay(null)); }}>
          <h3 className="no-margin">Record payment</h3>
          <div className="cost-grid2">
            <Field label={`Amount received (${symOf(cur)})`}><input inputMode="decimal" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} required /></Field>
            <Field label="Date received"><input type="date" value={pay.date} max={todayISO()} onChange={(e) => setPay({ ...pay, date: e.target.value })} required /></Field>
          </div>
          <Field label="Payment reference (optional)"><input value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} maxLength={80} /></Field>
          <div className="row gap"><button className="btn primary" disabled={busy}>Save payment</button><button type="button" className="btn ghost" onClick={() => setPay(null)}>Cancel</button></div>
        </form>
      )}
    </Modal>
  );
}
