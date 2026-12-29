// Risk register for a project (Business plan): heat map, list, risk details with actions and reviews,
// and AI-suggested risks to accept or dismiss.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import SafetyPanel from './SafetyPanel.jsx';
import { api, fmtDate, todayISO } from '../api.js';
import { ErrorNote, Field, Modal, Spinner } from '../components/ui.jsx';
import { currencySymbol, formatMoney } from '../currency.js';
const symOf = (c) => currencySymbol(c).trim();

export const ratingOf = (score) => (score >= 15 ? 'critical' : score >= 10 ? 'high' : score >= 5 ? 'medium' : 'low');
export const RATING = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' };
const TREND = { up: ['▲', 'Getting worse'], down: ['▼', 'Improving'], same: ['', ''] };
const addDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

export default function RisksPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'safety' ? 'safety' : 'risks';
  const [prefill, setPrefill] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [blocked, setBlocked] = useState(null);
  const [notice, setNotice] = useState(null);
  const [open, setOpen] = useState(null); // risk id or 'new'
  const [cellFilter, setCellFilter] = useState(null); // {l, i}
  const [filter, setFilter] = useState({ status: 'active', category: '', owner: '', overdue: false });
  const [suggesting, setSuggesting] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api.get(`/api/projects/${id}/risks`));
    } catch (e) {
      if (e.code === 'upgrade') setBlocked(e.message);
      else setError(e.message);
    }
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);
  // Opened from a site issue in a daily report: start a new risk filled in from the issue.
  useEffect(() => {
    const issue = params.get('issue');
    if (!issue) return;
    const [report, index] = issue.split(':');
    api.get(`/api/projects/${id}/risks/from-issue?report=${report}&index=${index}`).then((p) => { setPrefill(p); setOpen('new'); }).catch((e) => setError(e.message));
    setParams({}, { replace: true });
  }, [params, id, setParams]);

  const shown = useMemo(() => {
    if (!data) return [];
    return data.risks.filter(
      (r) =>
        (filter.status === 'all' || (filter.status === 'active' ? r.status !== 'closed' : r.status === filter.status)) &&
        (!filter.category || r.category === filter.category) &&
        (!filter.owner || String(r.owner_user_id) === filter.owner) &&
        (!filter.overdue || r.review_overdue || r.actions_overdue > 0) &&
        (!cellFilter || (r.likelihood === cellFilter.l && r.impact === cellFilter.i))
    );
  }, [data, filter, cellFilter]);

  if (blocked) {
    return (
      <div className="risks-page">
        <nav className="crumbs"><Link to="/">Projects</Link> / <Link to={`/projects/${id}`}>Project</Link> / <span>Risks</span></nav>
        <section className="card upgrade-card">
          <h1 className="no-margin">Risk register <span className="premium-tag">Business</span></h1>
          <p>Score every risk on a 5×5 grid, give it an owner and actions, get reminders when reviews are due, and let AI spot risks in your daily reports.</p>
          <p className="muted">{blocked}</p>
          <Link className="btn primary" to="/billing">See plans</Link>
        </section>
      </div>
    );
  }
  if (error && !data) return <ErrorNote error={error} />;
  if (!data) return <Spinner label="Loading risks…" />;
  const active = data.risks.filter((r) => r.status !== 'closed');
  const count = (k) => active.filter((r) => r.rating === k).length;
  const overdueActions = active.reduce((s, r) => s + r.actions_overdue, 0);
  const overdueReviews = active.filter((r) => r.review_overdue).length;

  const suggest = async () => {
    setSuggesting(true);
    setError(null);
    try {
      const r = await api.post(`/api/projects/${id}/risks/suggest`, {});
      setNotice(r.added ? `AI suggested ${r.added} risk${r.added === 1 ? '' : 's'}. Accept the ones you agree with.` : 'AI found no new risks in the recent data.');
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setSuggesting(false);
    }
  };
  const decide = async (s, accept) => {
    try {
      const out = await api.post(`/api/risk-suggestions/${s.id}/${accept ? 'accept' : 'dismiss'}`, {});
      setNotice(accept ? `${out.code} added to the register. Give it an owner and a review date.` : 'Suggestion dismissed.');
      await load();
      if (accept) setOpen(out.id);
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div className="risks-page">
      <nav className="crumbs"><Link to="/">Projects</Link> / <Link to={`/projects/${id}`}>{data.project.name}</Link> / <span>Risks</span></nav>
      <div className="page-head">
        <div>
          <h1>Risk register</h1>
          <p className="muted">Spot risks early, give each an owner and actions, and review them until they're closed.</p>
        </div>
        <div className="row gap wrap">
          {data.risks.length > 0 && <a className="btn ghost" href={`/api/projects/${id}/risks/register.pdf?inline=1`} target="_blank" rel="noreferrer">Register PDF</a>}
          {data.ai && <button className="btn ghost" disabled={suggesting} onClick={suggest}>{suggesting ? 'Reading your project…' : '✨ Suggest risks'}</button>}
          <button className="btn primary" onClick={() => setOpen('new')}>+ Add risk</button>
        </div>
      </div>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {notice && <div className="note success"><span>{notice}</span><button className="icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss">✕</button></div>}

      <div className="segmented" role="tablist">
        {[['risks', `Risks (${active.length})`], ['safety', 'Safety incidents']].map(([k, label]) => (
          <label key={k} className={tab === k ? 'on' : ''}><input type="radio" name="rtab" checked={tab === k} onChange={() => setParams(k === 'risks' ? {} : { tab: k }, { replace: true })} /> {label}</label>
        ))}
      </div>
      {tab === 'safety' ? <SafetyPanel projectId={id} meta={data} setNotice={setNotice} onRiskRaised={(rid) => { load(); setParams({}, { replace: true }); setOpen(rid); }} /> : (<>
      {data.suggestions.length > 0 && (
        <section className="card suggestions">
          <h2 className="no-margin">Suggested by AI ({data.suggestions.length})</h2>
          <p className="muted small">Based on your recent daily reports, site issues and programme. Nothing is added until you accept it.</p>
          <div className="sugg-list">
            {data.suggestions.map((s) => (
              <div key={s.id} className="sugg">
                <div className="row between gap">
                  <b>{s.title}</b>
                  <span className={`rating-pill ${ratingOf(s.likelihood * s.impact)}`}>{s.likelihood}×{s.impact} {RATING[ratingOf(s.likelihood * s.impact)]}</span>
                </div>
                <p className="small">{[s.cause, s.event, s.effect].filter(Boolean).join(' → ')}</p>
                {s.basis && <p className="muted small">Why: {s.basis}</p>}
                {s.actions?.length > 0 && <ul className="small">{s.actions.map((a, i) => <li key={i}>{a}</li>)}</ul>}
                <div className="row gap">
                  <button className="btn primary sm" onClick={() => decide(s, true)}>Accept</button>
                  <button className="btn ghost sm" onClick={() => decide(s, false)}>Dismiss</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="kpi-row">
        <div className="stat"><div className="stat-label">Critical</div><div className={`stat-value ${count('critical') ? 'bad' : ''}`}>{count('critical')}</div><div className="stat-sub">score 15–25</div></div>
        <div className="stat"><div className="stat-label">High</div><div className="stat-value">{count('high')}</div><div className="stat-sub">score 10–14</div></div>
        <div className="stat"><div className="stat-label">Medium / low</div><div className="stat-value">{count('medium')} / {count('low')}</div><div className="stat-sub">{active.length} open in total</div></div>
        <div className="stat"><div className="stat-label">Overdue</div><div className={`stat-value ${overdueActions + overdueReviews ? 'bad' : ''}`}>{overdueActions + overdueReviews}</div><div className="stat-sub">{overdueActions} actions · {overdueReviews} reviews</div></div>
      </div>

      <div className="risk-top">
        <section className="card heat-card">
          <h2 className="no-margin">Heat map</h2>
          <HeatMap risks={active} selected={cellFilter} onSelect={setCellFilter} />
          {cellFilter && <button className="btn ghost sm" onClick={() => setCellFilter(null)}>Show all</button>}
        </section>
        <section className="card risk-list-card">
          <div className="risk-filters">
            <select value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })} aria-label="Status">
              <option value="active">Open and occurred</option><option value="open">Open</option><option value="occurred">Occurred</option><option value="closed">Closed</option><option value="all">All</option>
            </select>
            <select value={filter.category} onChange={(e) => setFilter({ ...filter, category: e.target.value })} aria-label="Category">
              <option value="">All categories</option>{Object.entries(data.categories).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <select value={filter.owner} onChange={(e) => setFilter({ ...filter, owner: e.target.value })} aria-label="Owner">
              <option value="">All owners</option>{data.team.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
            <label className="check-inline"><input type="checkbox" checked={filter.overdue} onChange={(e) => setFilter({ ...filter, overdue: e.target.checked })} /> Overdue</label>
          </div>
          {shown.length === 0 ? (
            <p className="muted">{data.risks.length ? 'No risks match.' : 'No risks yet. Add the first one, or let AI suggest risks from your daily reports.'}</p>
          ) : (
            <div className="risk-list">
              {shown.map((r) => (
                <button key={r.id} className={`risk-row ${r.status}`} onClick={() => setOpen(r.id)}>
                  <span className={`rating-pill ${r.rating}`} title={`${RATING[r.rating]}: likelihood ${r.likelihood} × impact ${r.impact}`}>{r.score}</span>
                  <span className="risk-main">
                    <b>{r.code} {r.title}</b>
                    {TREND[r.trend][0] && <span className={`trend ${r.trend}`} title={TREND[r.trend][1]}> {TREND[r.trend][0]}</span>}
                    {r.status !== 'open' && <span className="badge sm">{r.status}</span>}
                    <span className="muted small">
                      {[data.categories[r.category], r.owner_name || 'No owner', `${r.actions.length - r.actions_open}/${r.actions.length} actions done`].join(' · ')}
                    </span>
                  </span>
                  <span className={`small nowrap ${r.review_overdue ? 'bad-text' : 'muted'}`}>{r.review_date ? `Review ${fmtDate(r.review_date)}` : 'No review date'}</span>
                  {r.actions_overdue > 0 && <span className="small bad-text nowrap">{r.actions_overdue} overdue</span>}
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      </>)}
      {open && <RiskModal prefill={open === 'new' ? prefill : null} id={open === 'new' ? null : open} projectId={id} meta={data} onClose={() => { setOpen(null); setPrefill(null); }} onChanged={(msg, close) => { if (msg) setNotice(msg); load(); if (close) setOpen(null); }} onCreated={(rid) => setOpen(rid)} />}
    </div>
  );
}

function HeatMap({ risks, selected, onSelect }) {
  return (
    <div className="heat">
      <div className="heat-y">Likelihood</div>
      <div className="heat-grid">
        {[5, 4, 3, 2, 1].map((l) => (
          <div key={l} className="heat-row">
            <span className="heat-axis">{l}</span>
            {[1, 2, 3, 4, 5].map((i) => {
              const n = risks.filter((r) => r.likelihood === l && r.impact === i).length;
              const on = selected?.l === l && selected?.i === i;
              return (
                <button key={i} className={`heat-cell ${ratingOf(l * i)} ${on ? 'on' : ''}`} onClick={() => onSelect(on ? null : { l, i })} aria-label={`Likelihood ${l}, impact ${i}: ${n} risks`} disabled={!n && !on}>
                  {n || ''}
                </button>
              );
            })}
          </div>
        ))}
        <div className="heat-row"><span className="heat-axis" />{[1, 2, 3, 4, 5].map((i) => <span key={i} className="heat-axis x">{i}</span>)}</div>
        <div className="heat-x">Impact</div>
      </div>
    </div>
  );
}

function ScorePicker({ label, value, onChange, labels, disabled }) {
  return (
    <Field label={label}>
      <div className="score-pick" role="radiogroup" aria-label={label}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button type="button" key={n} disabled={disabled} className={Number(value) === n ? 'on' : ''} onClick={() => onChange(n)} title={labels[n]}>
            {n}<span>{labels[n]}</span>
          </button>
        ))}
      </div>
    </Field>
  );
}

function RiskModal({ id, projectId, meta, onClose, onChanged, onCreated, prefill }) {
  const admin = meta.role === 'admin';
  const blank = { title: '', cause: '', event: '', effect: '', category: 'programme', likelihood: 3, impact: 3, residual_likelihood: '', residual_impact: '', response: 'reduce', owner_user_id: meta.me, cost_exposure: '', time_exposure: '', review_date: addDays(14), actions: [], reviews: [], status: 'open' };
  const [r, setR] = useState(id ? null : { ...blank, ...(prefill || {}), actions: [] });
  const [newActions, setNewActions] = useState(id ? [] : prefill?.actions?.length ? prefill.actions : [{ text: '', owner_user_id: '', due_date: '' }]);
  const [review, setReview] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (id) api.get(`/api/risks/${id}`).then((x) => setR({ ...x, residual_likelihood: x.residual_likelihood ?? '', residual_impact: x.residual_impact ?? '', cost_exposure: x.cost_exposure ?? '', time_exposure: x.time_exposure ?? '', owner_user_id: x.owner_user_id ?? '' })).catch((e) => setError(e.message));
  }, [id]);
  const run = async (fn, msg, close) => {
    setBusy(true);
    setError(null);
    try {
      const out = await fn();
      if (out?.id) setR({ ...out, residual_likelihood: out.residual_likelihood ?? '', residual_impact: out.residual_impact ?? '', cost_exposure: out.cost_exposure ?? '', time_exposure: out.time_exposure ?? '', owner_user_id: out.owner_user_id ?? '' });
      onChanged(msg, close);
      return out;
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (!r) return <Modal title="Risk" onClose={onClose}>{error ? <ErrorNote error={error} /> : <Spinner label="Loading…" />}</Modal>;
  const closed = r.status === 'closed';
  const set = (k) => (e) => setR({ ...r, [k]: e.target.value });
  const score = r.likelihood * r.impact;
  const rating = ratingOf(score);
  const body = () => ({
    title: r.title, cause: r.cause || '', event: r.event || '', effect: r.effect || '', category: r.category, likelihood: r.likelihood, impact: r.impact,
    residual_likelihood: r.residual_likelihood, residual_impact: r.residual_impact, response: r.response, owner_user_id: r.owner_user_id === '' ? null : r.owner_user_id,
    time_exposure: r.time_exposure, review_date: r.review_date || '', ...(admin ? { cost_exposure: r.cost_exposure } : {}),
  });
  const save = async () => {
    if (!r.id) {
      const out = await api.post(`/api/projects/${projectId}/risks`, { ...body(), actions: newActions.filter((a) => a.text.trim()).map((a) => ({ ...a, owner_user_id: a.owner_user_id || null })) });
      onCreated(out.id);
      return out;
    }
    return api.put(`/api/risks/${r.id}`, body());
  };
  const status = (s, msg) => run(() => api.post(`/api/risks/${r.id}/status`, { status: s, note: s === 'closed' ? prompt('Why is this risk closed? (optional)') || '' : '' }), msg);
  const toggleAction = (a) => run(() => api.put(`/api/risk-actions/${a.id}`, { done: !a.done_at }), a.done_at ? 'Action reopened.' : 'Action done.');
  const footer = (
    <>
      {r.id && admin && <button className="btn ghost danger-text" disabled={busy} onClick={() => confirm(`Delete ${r.code}? Its history is lost; closing keeps it.`) && run(() => api.del(`/api/risks/${r.id}`), 'Risk deleted.', true)}>Delete</button>}
      {r.id && !closed && r.status === 'open' && <button className="btn ghost" disabled={busy} onClick={() => status('occurred', 'Marked as occurred.')}>It happened</button>}
      {r.id && r.status === 'occurred' && <button className="btn ghost" disabled={busy} onClick={() => status('open', 'Risk reopened.')}>Back to open</button>}
      {r.id && admin && (closed ? <button className="btn ghost" disabled={busy} onClick={() => status('open', 'Risk reopened.')}>Reopen</button> : <button className="btn ghost" disabled={busy} onClick={() => status('closed', 'Risk closed.')}>Close risk</button>)}
      {r.id && !closed && <button className="btn ghost" onClick={() => setReview({ likelihood: r.likelihood, impact: r.impact, note: '', next: addDays(14) })}>Record review</button>}
      {!closed && <button className="btn primary" disabled={busy || !r.title.trim()} onClick={() => run(save, r.id ? 'Risk saved.' : 'Risk added.')}>{r.id ? 'Save' : 'Add risk'}</button>}
    </>
  );
  return (
    <Modal title={r.id ? `${r.code} ${r.title}` : 'Add a risk'} wide onClose={onClose} footer={footer}>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {r.id && (
        <div className="row wrap gap app-meta">
          <span className={`rating-pill ${r.rating}`}>{r.score} {RATING[r.rating]}</span>
          {r.status !== 'open' && <span className="badge sm">{r.status}</span>}
          <span className="muted small">Raised by {r.created_by}{r.source === 'ai' ? ' from an AI suggestion' : ''}</span>
        </div>
      )}
      <fieldset className="var-fields" disabled={closed}>
        <Field label="Risk title"><input value={r.title} onChange={set('title')} maxLength={160} placeholder="e.g. Excavation flooding during the rainy season" /></Field>
        <div className="risk-cause">
          <Field label="Cause"><textarea rows={2} value={r.cause || ''} onChange={set('cause')} placeholder="Rainy season starts in April; high water table" /></Field>
          <Field label="Risk (what could happen)"><textarea rows={2} value={r.event || ''} onChange={set('event')} placeholder="Open excavations flood" /></Field>
          <Field label="Effect"><textarea rows={2} value={r.effect || ''} onChange={set('effect')} placeholder="Substructure delayed 3 weeks; pumping costs" /></Field>
        </div>
        <div className="cost-grid2">
          <Field label="Category"><select value={r.category} onChange={set('category')}>{Object.entries(meta.categories).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Owner"><select value={r.owner_user_id ?? ''} onChange={(e) => setR({ ...r, owner_user_id: e.target.value === '' ? '' : Number(e.target.value) })}><option value="">No owner</option>{meta.team.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
        </div>
        <ScorePicker label="Likelihood" value={r.likelihood} labels={meta.likelihood} onChange={(n) => setR({ ...r, likelihood: n })} disabled={closed} />
        <ScorePicker label="Impact" value={r.impact} labels={meta.impact} onChange={(n) => setR({ ...r, impact: n })} disabled={closed} />
        <p className="small">Score <span className={`rating-pill ${rating}`}>{score} {RATING[rating]}</span> <span className="muted">(likelihood × impact)</span></p>
        <div className="cost-grid2">
          <Field label="Response"><select value={r.response} onChange={set('response')}>{Object.entries(meta.responses).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Next review"><input type="date" value={r.review_date || ''} onChange={set('review_date')} /></Field>
          <Field label="Time exposure (days)" hint="Delay if it happens"><input type="number" min="0" value={r.time_exposure ?? ''} onChange={set('time_exposure')} /></Field>
          {admin && <Field label={`Cost exposure (${symOf(meta.currency)})`} hint="Admins only"><input inputMode="decimal" value={r.cost_exposure ?? ''} onChange={set('cost_exposure')} /></Field>}
          <Field label="Residual likelihood (after actions)"><select value={r.residual_likelihood ?? ''} onChange={set('residual_likelihood')}><option value="">–</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} {meta.likelihood[n]}</option>)}</select></Field>
          <Field label="Residual impact (after actions)"><select value={r.residual_impact ?? ''} onChange={set('residual_impact')}><option value="">–</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} {meta.impact[n]}</option>)}</select></Field>
        </div>
      </fieldset>

      <div className="var-tasks">
        <b>Mitigation actions</b>
        {r.id ? (
          <>
            {r.actions.length === 0 && <p className="muted small">No actions yet.</p>}
            <ul className="action-list">
              {r.actions.map((a) => (
                <li key={a.id} className={a.done_at ? 'done' : a.due_date && a.due_date < todayISO() ? 'overdue' : ''}>
                  <label className="check-inline"><input type="checkbox" checked={Boolean(a.done_at)} disabled={busy || closed} onChange={() => toggleAction(a)} /> {a.text}</label>
                  <span className="muted small">{[a.owner_name, a.due_date && `due ${fmtDate(a.due_date)}`, a.done_at && `done ${fmtDate(a.done_at)} by ${a.done_by}`].filter(Boolean).join(' · ')}</span>
                  {(admin || r.user_id === meta.me) && !closed && <button className="icon-btn" aria-label="Remove action" onClick={() => run(() => api.del(`/api/risk-actions/${a.id}`), 'Action removed.')}>✕</button>}
                </li>
              ))}
            </ul>
            {!closed && <AddAction team={meta.team} onAdd={(a) => run(() => api.post(`/api/risks/${r.id}/actions`, a), 'Action added.')} busy={busy} />}
          </>
        ) : (
          newActions.map((a, i) => (
            <div key={i} className="new-action">
              <input value={a.text} placeholder="e.g. Install dewatering pumps before April" onChange={(e) => setNewActions(newActions.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} aria-label="Action" />
              <select value={a.owner_user_id} onChange={(e) => setNewActions(newActions.map((x, j) => (j === i ? { ...x, owner_user_id: e.target.value } : x)))} aria-label="Action owner"><option value="">Owner</option>{meta.team.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
              <input type="date" value={a.due_date} onChange={(e) => setNewActions(newActions.map((x, j) => (j === i ? { ...x, due_date: e.target.value } : x)))} aria-label="Due date" />
            </div>
          ))
        )}
        {!r.id && <button className="btn ghost sm" onClick={() => setNewActions([...newActions, { text: '', owner_user_id: '', due_date: '' }])}>+ Another action</button>}
      </div>

      {review && (
        <div className="cert-form">
          <h3 className="no-margin">Record a review</h3>
          <ScorePicker label="Likelihood now" value={review.likelihood} labels={meta.likelihood} onChange={(n) => setReview({ ...review, likelihood: n })} />
          <ScorePicker label="Impact now" value={review.impact} labels={meta.impact} onChange={(n) => setReview({ ...review, impact: n })} />
          <div className="cost-grid2">
            <Field label="What changed?"><input value={review.note} onChange={(e) => setReview({ ...review, note: e.target.value })} maxLength={1000} placeholder="e.g. Pumps on site; rains started" /></Field>
            <Field label="Next review"><input type="date" value={review.next} onChange={(e) => setReview({ ...review, next: e.target.value })} /></Field>
          </div>
          <div className="row gap">
            <button className="btn primary sm" disabled={busy} onClick={async () => { const ok = await run(() => api.post(`/api/risks/${r.id}/review`, { likelihood: review.likelihood, impact: review.impact, note: review.note, next_review_date: review.next }), 'Review recorded.'); if (ok) setReview(null); }}>Save review</button>
            <button className="btn ghost sm" onClick={() => setReview(null)}>Cancel</button>
          </div>
        </div>
      )}

      {r.reviews?.length > 0 && (
        <details className="review-history">
          <summary className="small">Score history ({r.reviews.length})</summary>
          <ul className="small">
            {r.reviews.map((v) => (
              <li key={v.id}><span className={`rating-pill ${ratingOf(v.likelihood * v.impact)}`}>{v.likelihood * v.impact}</span> {fmtDate(v.date)} · {v.by_name} · {v.note}</li>
            ))}
          </ul>
        </details>
      )}
    </Modal>
  );
}

function AddAction({ team, onAdd, busy }) {
  const [a, setA] = useState({ text: '', owner_user_id: '', due_date: '' });
  return (
    <form className="new-action" onSubmit={async (e) => { e.preventDefault(); if (!a.text.trim()) return; await onAdd({ ...a, owner_user_id: a.owner_user_id || null }); setA({ text: '', owner_user_id: '', due_date: '' }); }}>
      <input value={a.text} placeholder="Add an action" onChange={(e) => setA({ ...a, text: e.target.value })} aria-label="New action" />
      <select value={a.owner_user_id} onChange={(e) => setA({ ...a, owner_user_id: e.target.value })} aria-label="Owner"><option value="">Owner</option>{team.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
      <input type="date" value={a.due_date} onChange={(e) => setA({ ...a, due_date: e.target.value })} aria-label="Due date" />
      <button className="btn ghost sm" disabled={busy || !a.text.trim()}>Add</button>
    </form>
  );
}
