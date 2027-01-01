// Quality (Business plan): inspections from checklists (pass / fail / N/A, hold points approved by the client's
// consultant), snag lists (open → fixed → verified) and checklist templates.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, fmtDate, todayISO } from '../api.js';
import { ErrorNote, Field, Modal, Spinner } from '../components/ui.jsx';
import { SignedBy, useSignConfirm } from '../components/Signature.jsx';
import { shrinkPhotos } from '../images.js';

const ISTATUS = { open: ['Open', 'risk'], awaiting_approval: ['Awaiting approval', 'risk'], passed: ['Passed', 'ahead'], failed: ['Failed', 'behind'] };
const SSTATUS = { open: ['Open', 'behind'], fixed: ['Fixed – to verify', 'risk'], closed: ['Closed', 'ahead'] };
const PRIORITY = { low: 'Low', medium: 'Medium', high: 'High' };

export default function QualityPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = ['snags', 'ncrs', 'tests', 'checklists'].includes(params.get('tab')) ? params.get('tab') : 'inspections';
  const setTab = (t) => setParams(t === 'inspections' ? {} : { tab: t }, { replace: true });
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [blocked, setBlocked] = useState(null);
  const [notice, setNotice] = useState(null);
  const [openInsp, setOpenInsp] = useState(null);
  const [openSnag, setOpenSnag] = useState(null);
  const [newInsp, setNewInsp] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api.get(`/api/projects/${id}/quality`));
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
      <div>
        <nav className="crumbs"><Link to="/">Projects</Link> / <Link to={`/projects/${id}`}>Project</Link> / <span>Quality</span></nav>
        <section className="card upgrade-card">
          <h1 className="no-margin">Quality <span className="premium-tag">Business</span></h1>
          <p>Run inspection checklists on site, get hold points approved by the client's consultant online, and track every snag until it's fixed and verified.</p>
          <p className="muted">{blocked}</p>
          <Link className="btn primary" to="/billing">See plans</Link>
        </section>
      </div>
    );
  }
  if (error && !data) return <ErrorNote error={error} />;
  if (!data) return <Spinner label="Loading quality…" />;
  const s = data.summary;
  const admin = data.role === 'admin';
  const changed = (msg, close, which) => {
    if (msg) setNotice(msg);
    load();
    if (close) which(null);
  };

  return (
    <div className="quality-page">
      <nav className="crumbs"><Link to="/">Projects</Link> / <Link to={`/projects/${id}`}>{data.project.name}</Link> / <span>Quality</span></nav>
      <div className="page-head">
        <div>
          <h1>Quality</h1>
          <p className="muted">Inspect the work against checklists, get hold points approved, and close out every snag.</p>
        </div>
        <div className="row gap wrap">
          <button className="btn ghost" onClick={() => setOpenSnag('new')}>+ Snag</button>
          <button className="btn primary" onClick={() => setNewInsp(true)}>+ Inspection</button>
        </div>
      </div>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {notice && <div className="note success"><span>{notice}</span><button className="icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss">✕</button></div>}

      <div className="kpi-row">
        <div className="stat"><div className="stat-label">First-time pass rate</div><div className={`stat-value ${s.first_time_pass != null && s.first_time_pass < 80 ? 'bad' : 'good'}`}>{s.first_time_pass == null ? '–' : `${s.first_time_pass}%`}</div><div className="stat-sub">{s.inspections_done} inspections signed off</div></div>
        <div className="stat"><div className="stat-label">Awaiting approval</div><div className="stat-value">{s.awaiting_approval}</div><div className="stat-sub">hold points with the consultant</div></div>
        <div className="stat"><div className="stat-label">Open snags</div><div className={`stat-value ${s.snags_open ? 'bad' : ''}`}>{s.snags_open}</div><div className="stat-sub">{s.snags_fixed} fixed, to verify</div></div>
        <div className="stat"><div className="stat-label">Overdue</div><div className={`stat-value ${s.snags_overdue + s.overdue_inspections ? 'bad' : ''}`}>{s.snags_overdue + s.overdue_inspections}</div><div className="stat-sub">{s.snags_overdue} snags · {s.overdue_inspections} inspections</div></div>
      </div>

      <div className="segmented" role="tablist">
        {[['inspections', `Inspections (${data.inspections.length})`], ['snags', `Snags (${data.snags.filter((x) => x.status !== 'closed').length})`], ['ncrs', `NCRs (${s.ncrs_open})`], ['tests', 'Tests'], ...(admin ? [['checklists', 'Checklists']] : [])].map(([k, label]) => (
          <label key={k} className={tab === k ? 'on' : ''}><input type="radio" name="qtab" checked={tab === k} onChange={() => setTab(k)} /> {label}</label>
        ))}
      </div>

      {tab === 'inspections' && <Inspections data={data} onOpen={setOpenInsp} projectId={id} onSettings={async (v) => { await api.put(`/api/projects/${id}/quality/settings`, { require_inspection: v }); setNotice(v ? 'Tasks with an inspection now need it passed before they can be reported 100% complete.' : 'Tasks can be reported complete without a passed inspection.'); load(); }} />}
      {tab === 'snags' && <Snags data={data} projectId={id} onOpen={setOpenSnag} />}
      {(tab === 'ncrs' || tab === 'tests') && <Records tab={tab} data={data} projectId={id} setNotice={setNotice} onChanged={load} />}
      {tab === 'checklists' && admin && <Checklists data={data} projectId={id} onSaved={(m) => { setNotice(m); load(); }} />}

      {newInsp && <NewInspection data={data} projectId={id} onClose={() => setNewInsp(false)} onCreated={(i) => { setNewInsp(false); load(); setOpenInsp(i.id); }} />}
      {openInsp && <InspectionModal id={openInsp} data={data} onClose={() => setOpenInsp(null)} onChanged={(m, c) => changed(m, c, setOpenInsp)} onOpenInspection={(nid) => { load(); setOpenInsp(nid); }} />}
      {openSnag && <SnagModal id={openSnag === 'new' ? null : openSnag} data={data} projectId={id} onClose={() => setOpenSnag(null)} onChanged={(m, c) => changed(m, c, setOpenSnag)} onCreated={(sid) => { load(); setOpenSnag(sid); }} />}
    </div>
  );
}

// ------------------------------------------------------------------ inspections
function Inspections({ data, onOpen, onSettings }) {
  const admin = data.role === 'admin';
  return (
    <section className="card">
      {data.inspections.length === 0 ? (
        <p className="muted">No inspections yet. Start one from a checklist before covering up work: reinforcement before a pour, pipes before plastering, and so on.</p>
      ) : (
        <div className="risk-list">
          {data.inspections.map((i) => (
            <button key={i.id} className="risk-row" onClick={() => onOpen(i.id)}>
              <span className={`status-tag ${ISTATUS[i.status][1]}`}>{ISTATUS[i.status][0]}</span>
              <span className="risk-main">
                <b>{i.code} {i.template_name}{i.has_hold && <span className="badge sm">hold point</span>}</b>
                <span className="muted small">{[i.location, i.activity?.name, i.reinspect_of ? 're-inspection' : null].filter(Boolean).join(' · ') || '–'}</span>
              </span>
              <span className="small muted nowrap">{i.status === 'open' ? (i.planned_date ? `Planned ${fmtDate(i.planned_date)}` : 'Not started') : `${i.counts.pass}✓ ${i.counts.fail}✗ ${i.counts.na} N/A`}</span>
            </button>
          ))}
        </div>
      )}
      {admin && (
        <label className="check q-setting">
          <input type="checkbox" checked={data.require_inspection} onChange={(e) => onSettings(e.target.checked)} />
          <span><b>Tasks need a passed inspection before they're 100% complete</b><br /><span className="muted">Applies to programme tasks that have an inspection. Daily reports can't mark them complete until it has passed.</span></span>
        </label>
      )}
      {!data.inspectors.length && <p className="muted small">Hold points are approved by the client's consultant. Invite them on the <Link to={`/projects/${data.project.id}/clients`}>Client portal</Link> page with the <b>Consultant</b> role.</p>}
    </section>
  );
}

function NewInspection({ data, projectId, onClose, onCreated }) {
  const [f, setF] = useState({ template_id: data.templates[0]?.id || '', activity_id: '', location: '', planned_date: todayISO() });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const t = data.templates.find((x) => x.id === Number(f.template_id));
  const submit = async () => {
    setBusy(true);
    try {
      onCreated(await api.post(`/api/projects/${projectId}/inspections`, { ...f, activity_id: f.activity_id || null }));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <Modal title="New inspection" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !f.template_id} onClick={submit}>Start inspection</button></>}>
      <ErrorNote error={error} />
      <div className="stack">
        <Field label="Checklist"><select value={f.template_id} onChange={(e) => setF({ ...f, template_id: e.target.value })}>{data.templates.map((x) => <option key={x.id} value={x.id}>{x.name}{x.category ? ` (${x.category})` : ''}</option>)}</select></Field>
        {t && <p className="muted small">{t.items.length} checks{t.items.some((x) => x.hold) ? `, including ${t.items.filter((x) => x.hold).length} hold point${t.items.filter((x) => x.hold).length === 1 ? '' : 's'}` : ''}.</p>}
        <Field label="Programme task (optional)"><select value={f.activity_id} onChange={(e) => setF({ ...f, activity_id: e.target.value })}><option value="">–</option>{data.activities.map((a) => <option key={a.id} value={a.id}>{a.name}{a.section ? ` · ${a.section}` : ''}</option>)}</select></Field>
        <Field label="Location"><input value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} maxLength={160} placeholder="e.g. Block B, 1st floor slab" /></Field>
        <Field label="Planned date"><input type="date" value={f.planned_date} onChange={(e) => setF({ ...f, planned_date: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function InspectionModal({ id, data, onClose, onChanged, onOpenInspection }) {
  const admin = data.role === 'admin';
  const [i, setI] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [hold, setHold] = useState(null);
  const confirmSign = useSignConfirm();
  const fileRef = useRef(null);
  const [photoFor, setPhotoFor] = useState(null);
  useEffect(() => {
    api.get(`/api/inspections/${id}`).then(setI).catch((e) => setError(e.message));
  }, [id]);
  const run = async (fn, msg, close) => {
    setBusy(true);
    setError(null);
    try {
      const out = await fn();
      if (out?.id === id) setI(out);
      onChanged(msg, close);
      return out;
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (!i) return <Modal title="Inspection" onClose={onClose}>{error ? <ErrorNote error={error} /> : <Spinner label="Loading…" />}</Modal>;
  const open = i.status === 'open';
  const setItem = (k, patch) => setI({ ...i, items: i.items.map((x, j) => (j === k ? { ...x, ...patch } : x)) });
  const save = () => api.put(`/api/inspections/${i.id}`, { location: i.location || '', notes: i.notes || '', items: i.items.map((x) => ({ id: x.id, result: x.result, comment: x.comment || '' })) });
  const todo = i.items.filter((x) => !x.result).length;
  const addPhotos = (files) => {
    const fd = new FormData();
    for (const f of files) fd.append('photos', f);
    if (photoFor) fd.append('item_id', photoFor);
    run(async () => { await save(); return api.post(`/api/inspections/${i.id}/photos`, fd); }, 'Photo added.');
  };
  const footer = (
    <>
      {(open ? admin || i.user_id === data.me : admin && !i.hold_decision) && (
        <button className="btn ghost danger-text" disabled={busy} onClick={() => confirm(open ? `Delete ${i.code}?` : `Delete ${i.code}? It has been signed off, so its results, photos and signatures will be lost.`) && run(() => api.del(`/api/inspections/${i.id}`), 'Inspection deleted.', true)}>Delete</button>
      )}
      {!open && <a className="btn ghost" href={`/api/inspections/${i.id}/pdf?inline=1`} target="_blank" rel="noreferrer">PDF</a>}
      {i.status === 'failed' && <button className="btn ghost" disabled={busy} onClick={async () => { const n = await run(() => api.post(`/api/inspections/${i.id}/reinspect`, {}), 'Re-inspection started.'); if (n?.id) onOpenInspection(n.id); }}>Re-inspect</button>}
      {i.status === 'awaiting_approval' && admin && <button className="btn ghost" onClick={() => setHold({ decision: 'approve', by: '', org: '', note: '' })}>Record approval</button>}
      {open && <button className="btn ghost" disabled={busy} onClick={() => run(save, 'Progress saved.')}>Save</button>}
      {open && (
        <button className="btn primary" disabled={busy || todo > 0} title={todo ? `${todo} items left` : ''} onClick={async () => { const ok = await confirmSign({ title: `Sign off ${i.code}?`, text: i.items.some((x) => x.result === 'fail') ? 'Failed items will become snags.' : i.has_hold ? 'The hold point goes to the client’s consultant for approval.' : 'The inspection will be marked as passed.', action: 'Sign off', as: 'Inspected by' }); if (ok) run(async () => { await save(); const out = await api.post(`/api/inspections/${i.id}/submit`, { sign: ok.sign }); return out; }, 'Inspection signed off.'); }}>
          {todo ? `Sign off (${todo} left)` : 'Sign off'}
        </button>
      )}
    </>
  );
  return (
    <Modal title={`${i.code} ${i.template_name}`} wide onClose={onClose} footer={footer}>
      <ErrorNote error={error} onClose={() => setError(null)} />
      <div className="row wrap gap app-meta">
        <span className={`status-tag ${ISTATUS[i.status][1]}`}>{ISTATUS[i.status][0]}</span>
        {i.activity && <span className="small">Task: <b>{i.activity.name}</b></span>}
        {i.inspected_by && <span className="muted small">Signed off by {i.inspected_by}, {fmtDate(i.inspected_at.slice(0, 10))}</span>}
      </div>
      {i.hold_decision && <div className={`note ${i.hold_decision === 'approved' ? 'success' : 'error'}`}><span>Hold point {i.hold_decision === 'approved' ? 'approved' : 'not approved'} by <b>{[i.hold_by, i.hold_org].filter(Boolean).join(', ')}</b>{i.hold_note ? `: ${i.hold_note}` : ''}</span></div>}
      <SignedBy signatures={i.signatures} labels={{ inspected: 'Inspected by', hold: i.hold_decision === 'rejected' ? 'Hold point not approved by' : 'Hold point approved by' }} />
      {i.status === 'awaiting_approval' && !i.hold_decision && <div className="note info"><span>Waiting for the client's consultant to approve the hold point in the client portal.</span></div>}
      {open ? (
        <Field label="Location"><input value={i.location || ''} onChange={(e) => setI({ ...i, location: e.target.value })} maxLength={160} /></Field>
      ) : (
        i.location && <p className="small no-margin">Location: <b>{i.location}</b></p>
      )}
      <ol className="checklist">
        {i.items.map((it, k) => (
          <li key={it.id} className={it.result || ''}>
            <div className="check-text">{it.text}{it.hold && <span className="badge sm hold">hold point</span>}{it.snag_id && <span className="badge sm">snag raised</span>}</div>
            {open ? (
              <div className="pfn" role="radiogroup" aria-label={`Result for ${it.text}`}>
                {[['pass', 'Pass'], ['fail', 'Fail'], ['na', 'N/A']].map(([v, l]) => (
                  <button key={v} type="button" className={`${v} ${it.result === v ? 'on' : ''}`} onClick={() => setItem(k, { result: it.result === v ? null : v })}>{l}</button>
                ))}
              </div>
            ) : (
              <span className={`pfn-result ${it.result || 'none'}`}>{{ pass: '✓ Pass', fail: '✗ Fail', na: 'N/A' }[it.result] || 'Not checked'}</span>
            )}
            {open ? (
              <input className="check-comment" value={it.comment || ''} placeholder={it.result === 'fail' ? 'What is wrong? (becomes the snag)' : 'Comment (optional)'} onChange={(e) => setItem(k, { comment: e.target.value })} maxLength={1000} />
            ) : (
              it.comment && <p className="check-note small">{it.comment}</p>
            )}
            <div className="row wrap gap">
              {i.photos.filter((p) => p.item_id === it.id).map((p) => <a key={p.id} className="inc-photo" href={`/api/inspections/${i.id}/photos/${p.id}`} target="_blank" rel="noreferrer"><img src={`/api/inspections/${i.id}/photos/${p.id}`} alt="" /></a>)}
              {open && <button type="button" className="link-btn small" onClick={() => { setPhotoFor(it.id); fileRef.current?.click(); }}>+ photo</button>}
            </div>
          </li>
        ))}
      </ol>
      <input ref={fileRef} type="file" hidden multiple accept="image/jpeg,image/png,image/webp" capture="environment" onChange={async (e) => { const fs = [...e.target.files]; e.target.value = ''; addPhotos(await shrinkPhotos(fs)); }} />
      {open ? (
        <Field label="Notes"><textarea rows={2} value={i.notes || ''} onChange={(e) => setI({ ...i, notes: e.target.value })} maxLength={2000} /></Field>
      ) : (
        i.notes && <p className="small prewrap">Notes: {i.notes}</p>
      )}
      {hold && (
        <div className="cert-form">
          <h3 className="no-margin">Record the hold-point decision</h3>
          <p className="muted small">For when the consultant signed off on site or on paper.</p>
          <div className="segmented">{[['approve', 'Approved'], ['reject', 'Not approved']].map(([k, l]) => <label key={k} className={hold.decision === k ? 'on' : ''}><input type="radio" checked={hold.decision === k} onChange={() => setHold({ ...hold, decision: k })} /> {l}</label>)}</div>
          <div className="cost-grid2">
            <Field label="Consultant's name"><input value={hold.by} onChange={(e) => setHold({ ...hold, by: e.target.value })} /></Field>
            <Field label="Organisation / role"><input value={hold.org} onChange={(e) => setHold({ ...hold, org: e.target.value })} /></Field>
          </div>
          <Field label={hold.decision === 'reject' ? 'What needs fixing (required)' : 'Note (optional)'}><input value={hold.note} onChange={(e) => setHold({ ...hold, note: e.target.value })} /></Field>
          <div className="row gap"><button className="btn primary sm" disabled={busy || !hold.by.trim()} onClick={async () => { const ok = await run(() => api.post(`/api/inspections/${i.id}/hold`, hold), 'Hold-point decision recorded.'); if (ok) setHold(null); }}>Save</button><button className="btn ghost sm" onClick={() => setHold(null)}>Cancel</button></div>
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------ snags
function Snags({ data, projectId, onOpen }) {
  const [f, setF] = useState({ status: 'active', group: 'location', trade: '', sub: '' });
  const list = useMemo(() => data.snags.filter((s) => (f.status === 'all' || (f.status === 'active' ? s.status !== 'closed' : s.status === f.status)) && (!f.trade || s.trade === f.trade) && (!f.sub || s.subcontractor === f.sub)), [data, f]);
  const groups = useMemo(() => {
    const m = new Map();
    for (const s of list) {
      const k = (f.group === 'trade' ? s.trade : f.group === 'subcontractor' ? s.subcontractor : s.location) || (f.group === 'location' ? 'No location' : 'Unassigned');
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(s);
    }
    return [...m.entries()];
  }, [list, f.group]);
  const pdf = `/api/projects/${projectId}/snags.pdf?inline=1${f.sub ? `&subcontractor=${encodeURIComponent(f.sub)}` : f.trade ? `&trade=${encodeURIComponent(f.trade)}` : ''}`;
  return (
    <section className="card">
      <div className="risk-filters">
        <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Status"><option value="active">Open and fixed</option><option value="open">Open</option><option value="fixed">Fixed – to verify</option><option value="closed">Closed</option><option value="all">All</option></select>
        <select value={f.group} onChange={(e) => setF({ ...f, group: e.target.value })} aria-label="Group by"><option value="location">By area</option><option value="trade">By trade</option><option value="subcontractor">By subcontractor</option></select>
        {data.trades.length > 0 && <select value={f.trade} onChange={(e) => setF({ ...f, trade: e.target.value })} aria-label="Trade"><option value="">All trades</option>{data.trades.map((t) => <option key={t}>{t}</option>)}</select>}
        {data.subcontractors.length > 0 && <select value={f.sub} onChange={(e) => setF({ ...f, sub: e.target.value })} aria-label="Subcontractor"><option value="">All subcontractors</option>{data.subcontractors.map((t) => <option key={t}>{t}</option>)}</select>}
        <a className="btn ghost sm" href={pdf} target="_blank" rel="noreferrer">{f.sub ? `PDF for ${f.sub}` : f.trade ? `PDF for ${f.trade}` : 'Snag list PDF'}</a>
      </div>
      {list.length === 0 ? <p className="muted">No snags here.</p> : groups.map(([g, rows]) => (
        <div key={g} className="snag-group">
          <h3>{g} <span className="muted small">({rows.length})</span></h3>
          <div className="risk-list">
            {rows.map((s) => (
              <button key={s.id} className={`risk-row ${s.status}`} onClick={() => onOpen(s.id)}>
                <span className={`status-tag ${SSTATUS[s.status][1]}`}>{SSTATUS[s.status][0]}</span>
                <span className="risk-main">
                  <b>{s.code} {s.title}{s.priority === 'high' && <span className="badge sm hold">high</span>}{s.reopened > 0 && <span className="badge sm">reopened</span>}</b>
                  <span className="muted small">{[f.group !== 'location' && s.location, f.group !== 'trade' && s.trade, f.group !== 'subcontractor' && s.subcontractor, s.inspection && `from ${s.inspection.code}`].filter(Boolean).join(' · ')}</span>
                </span>
                <span className={`small nowrap ${s.overdue ? 'bad-text' : 'muted'}`}>{s.due_date ? `Due ${fmtDate(s.due_date)}` : ''}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

function SnagModal({ id, data, projectId, onClose, onChanged, onCreated }) {
  const admin = data.role === 'admin';
  const [s, setS] = useState(id ? null : { title: '', description: '', location: '', trade: '', subcontractor: '', priority: 'medium', due_date: '', photos: [], status: 'open' });
  const [files, setFiles] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [fix, setFix] = useState(null);
  const beforeRef = useRef(null);
  const afterRef = useRef(null);
  useEffect(() => {
    if (id) api.get(`/api/snags/${id}`).then((x) => setS({ ...x, due_date: x.due_date || '' })).catch((e) => setError(e.message));
  }, [id]);
  const run = async (fn, msg, close) => {
    setBusy(true);
    setError(null);
    try {
      const out = await fn();
      if (out?.id && out.code?.startsWith('SN')) setS({ ...out, due_date: out.due_date || '' });
      onChanged(msg, close);
      return out;
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (!s) return <Modal title="Snag" onClose={onClose}>{error ? <ErrorNote error={error} /> : <Spinner label="Loading…" />}</Modal>;
  const set = (k) => (e) => setS({ ...s, [k]: e.target.value });
  const closed = s.status === 'closed';
  const fields = () => ({ title: s.title, description: s.description || '', location: s.location || '', trade: s.trade || '', subcontractor: s.subcontractor || '', priority: s.priority, due_date: s.due_date || '' });
  const save = async () => {
    if (!s.id) {
      const fd = new FormData();
      Object.entries(fields()).forEach(([k, v]) => fd.append(k, v));
      for (const f of files) fd.append('photos', f);
      const out = await api.post(`/api/projects/${projectId}/snags`, fd);
      onCreated(out.id);
      return out;
    }
    return api.put(`/api/snags/${s.id}`, fields());
  };
  const photos = (kind, list) => {
    if (!s.id) return setFiles([...files, ...list]);
    const fd = new FormData();
    fd.append('kind', kind);
    for (const f of list) fd.append('photos', f);
    run(() => api.post(`/api/snags/${s.id}/photos`, fd), 'Photo added.');
  };
  const footer = (
    <>
      {s.id && admin && <button className="btn ghost danger-text" disabled={busy} onClick={() => confirm(`Delete ${s.code}?`) && run(() => api.del(`/api/snags/${s.id}`), 'Snag deleted.', true)}>Delete</button>}
      {s.status === 'open' && s.id && <button className="btn ghost" onClick={() => setFix({ note: '' })}>Mark fixed</button>}
      {s.status === 'fixed' && admin && <button className="btn ghost" disabled={busy} onClick={() => { const note = prompt('What still needs doing?'); if (note) run(() => api.post(`/api/snags/${s.id}/verify`, { decision: 'reopen', note }), 'Snag reopened.'); }}>Not fixed</button>}
      {s.status === 'fixed' && admin && <button className="btn primary" disabled={busy} onClick={() => run(() => api.post(`/api/snags/${s.id}/verify`, {}), 'Snag verified and closed.')}>Verify and close</button>}
      {closed && admin && <button className="btn ghost" disabled={busy} onClick={() => run(() => api.post(`/api/snags/${s.id}/reopen`, { note: prompt('Why reopen it?') || '' }), 'Snag reopened.')}>Reopen</button>}
      {!closed && <button className={`btn ${s.status === 'open' || !s.id ? 'primary' : 'ghost'}`} disabled={busy || !s.title.trim()} onClick={() => run(save, s.id ? 'Snag saved.' : 'Snag added.')}>{s.id ? 'Save' : 'Add snag'}</button>}
    </>
  );
  const before = s.photos.filter((p) => p.kind !== 'after');
  const after = s.photos.filter((p) => p.kind === 'after');
  return (
    <Modal title={s.id ? `${s.code} ${s.title}` : 'New snag'} wide onClose={onClose} footer={footer}>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {s.id && (
        <div className="row wrap gap app-meta">
          <span className={`status-tag ${SSTATUS[s.status][1]}`}>{SSTATUS[s.status][0]}</span>
          <span className="muted small">Raised by {s.raised_by}{s.inspection ? ` from ${s.inspection.code}` : ''}</span>
          {s.fixed_by && <span className="muted small">· fixed by {s.fixed_by}</span>}
          {s.verified_by && <span className="muted small">· verified by {[s.verified_by, s.verified_org].filter(Boolean).join(', ')}{s.verified_method === 'portal' ? ' (client portal)' : ''}</span>}
        </div>
      )}
      {s.reopen_note && s.status === 'open' && <div className="note error"><span><b>Reopened:</b> {s.reopen_note}</span></div>}
      <fieldset className="var-fields" disabled={closed}>
        <Field label="What's wrong?"><input value={s.title} onChange={set('title')} maxLength={160} placeholder="e.g. Cracked floor tile by the lift door" /></Field>
        <Field label="Details"><textarea rows={2} value={s.description || ''} onChange={set('description')} maxLength={2000} /></Field>
        <div className="cost-grid2">
          <Field label="Location"><input value={s.location || ''} onChange={set('location')} maxLength={160} placeholder="e.g. Flat 3B, kitchen" /></Field>
          <Field label="Trade"><input value={s.trade || ''} onChange={set('trade')} maxLength={60} list="qa-trades" placeholder="e.g. Tiling" /></Field>
          <Field label="Subcontractor"><input value={s.subcontractor || ''} onChange={set('subcontractor')} maxLength={120} list="qa-subs" /></Field>
          <Field label="Priority"><select value={s.priority} onChange={set('priority')}>{Object.entries(PRIORITY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Fix by"><input type="date" value={s.due_date || ''} onChange={set('due_date')} /></Field>
        </div>
        <datalist id="qa-trades">{data.trades.map((t) => <option key={t} value={t} />)}</datalist>
        <datalist id="qa-subs">{data.subcontractors.map((t) => <option key={t} value={t} />)}</datalist>
      </fieldset>
      <div className="var-files">
        <b className="small">Photos</b>
        <div className="row wrap gap">
          {before.map((p) => <a key={p.id} className="inc-photo" href={`/api/snags/${s.id}/photos/${p.id}`} target="_blank" rel="noreferrer"><img src={`/api/snags/${s.id}/photos/${p.id}`} alt="Before" /></a>)}
          {files.map((f, k) => <span key={k} className="file-chip">{f.name}</span>)}
          {!closed && <><input ref={beforeRef} type="file" hidden multiple accept="image/jpeg,image/png,image/webp" capture="environment" onChange={async (e) => { const fs = [...e.target.files]; e.target.value = ''; photos('before', await shrinkPhotos(fs)); }} /><button className="btn ghost sm" onClick={() => beforeRef.current?.click()}>+ Photo</button></>}
        </div>
        {(after.length > 0 || fix) && (
          <>
            <b className="small">After the fix</b>
            <div className="row wrap gap">
              {after.map((p) => <a key={p.id} className="inc-photo" href={`/api/snags/${s.id}/photos/${p.id}`} target="_blank" rel="noreferrer"><img src={`/api/snags/${s.id}/photos/${p.id}`} alt="After" /></a>)}
            </div>
          </>
        )}
        {s.fixed_note && <p className="small"><b>Fix:</b> {s.fixed_note}</p>}
      </div>
      {fix && (
        <div className="cert-form">
          <h3 className="no-margin">Mark as fixed</h3>
          <div className="row wrap gap"><input ref={afterRef} type="file" hidden multiple accept="image/jpeg,image/png,image/webp" capture="environment" onChange={async (e) => { const fs = [...e.target.files]; e.target.value = ''; photos('after', await shrinkPhotos(fs)); }} /><button className="btn ghost sm" onClick={() => afterRef.current?.click()}>+ “After” photo</button><span className="muted small">A photo of the fix helps it get verified first time.</span></div>
          <Field label="What was done"><input value={fix.note} onChange={(e) => setFix({ note: e.target.value })} maxLength={1000} placeholder="e.g. Tile replaced and regrouted" /></Field>
          <div className="row gap"><button className="btn primary sm" disabled={busy} onClick={async () => { const ok = await run(() => api.post(`/api/snags/${s.id}/fixed`, { note: fix.note }), 'Marked fixed. It now needs verifying.'); if (ok) setFix(null); }}>Mark fixed</button><button className="btn ghost sm" onClick={() => setFix(null)}>Cancel</button></div>
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------ checklists (admins)
function Checklists({ data, projectId, onSaved }) {
  const [edit, setEdit] = useState(null);
  return (
    <section className="card">
      <div className="row between wrap gap">
        <p className="muted small no-margin">Your company's checklists. Changes apply to new inspections; past inspections keep the checks they were done with.</p>
        <button className="btn ghost sm" onClick={() => setEdit({ name: '', category: '', items: [{ text: '', hold: false }] })}>+ New checklist</button>
      </div>
      <div className="tpl-grid">
        {data.templates.map((t) => (
          <button key={t.id} className="tpl" onClick={() => setEdit({ ...t, items: t.items.map((x) => ({ ...x })) })}>
            <b>{t.name}</b>
            <span className="muted small">{t.category || '–'} · {t.items.length} checks{t.items.some((x) => x.hold) ? ' · hold point' : ''}</span>
          </button>
        ))}
      </div>
      {edit && <TemplateModal t={edit} projectId={projectId} onClose={() => setEdit(null)} onSaved={(m) => { setEdit(null); onSaved(m); }} />}
    </section>
  );
}

function TemplateModal({ t: t0, projectId, onClose, onSaved }) {
  const [t, setT] = useState(t0);
  const [error, setError] = useState(null);
  const upd = (k, patch) => setT({ ...t, items: t.items.map((x, j) => (j === k ? { ...x, ...patch } : x)) });
  const save = async () => {
    try {
      const body = { name: t.name, category: t.category, items: t.items.filter((x) => x.text.trim()) };
      if (t.id) await api.put(`/api/quality/templates/${t.id}`, body);
      else await api.post(`/api/projects/${projectId}/quality/templates`, body);
      onSaved('Checklist saved.');
    } catch (e) {
      setError(e.message);
    }
  };
  return (
    <Modal
      title={t.id ? 'Edit checklist' : 'New checklist'}
      wide
      onClose={onClose}
      footer={<>{t.id && <button className="btn ghost danger-text" onClick={async () => { if (confirm('Remove this checklist? Past inspections keep their copy.')) { await api.del(`/api/quality/templates/${t.id}`); onSaved('Checklist removed.'); } }}>Remove</button>}<button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!t.name.trim()} onClick={save}>Save</button></>}
    >
      <ErrorNote error={error} />
      <div className="cost-grid2">
        <Field label="Name"><input value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} maxLength={120} /></Field>
        <Field label="Category"><input value={t.category || ''} onChange={(e) => setT({ ...t, category: e.target.value })} maxLength={60} placeholder="e.g. Structure" /></Field>
      </div>
      <b className="small">Checks</b>
      {t.items.map((it, k) => (
        <div key={k} className="tpl-item">
          <input value={it.text} onChange={(e) => upd(k, { text: e.target.value })} maxLength={300} aria-label="Check" placeholder="What to check" />
          <label className="check-inline small"><input type="checkbox" checked={it.hold} onChange={(e) => upd(k, { hold: e.target.checked })} /> Hold point</label>
          <button className="icon-btn" aria-label="Remove check" onClick={() => setT({ ...t, items: t.items.filter((_, j) => j !== k) })}>✕</button>
        </div>
      ))}
      <button className="btn ghost sm" onClick={() => setT({ ...t, items: [...t.items, { text: '', hold: false }] })}>+ Add check</button>
      <p className="muted small">A hold point needs the client's consultant to approve it before work continues.</p>
    </Modal>
  );
}

// ------------------------------------------------------------------ NCRs and test results
const NSTATUS = { open: ['Open', 'behind'], awaiting_closeout: ['Awaiting close-out', 'risk'], closed: ['Closed', 'ahead'] };
const TOUT = { pending: ['Awaiting result', ''], pass: ['Pass', 'ahead'], low: ['Low at 7 days', 'risk'], fail: ['Fail', 'behind'] };
const SYM = { NGN: '₦', USD: '$' };

function Records({ tab, data, projectId, setNotice, onChanged }) {
  const [r, setR] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);
  const load = useCallback(() => api.get(`/api/projects/${projectId}/quality/records`).then(setR).catch((e) => setError(e.message)), [projectId]);
  useEffect(() => {
    load();
  }, [load]);
  if (error && !r) return <ErrorNote error={error} />;
  if (!r) return <Spinner label="Loading…" />;
  const changed = (msg, close) => {
    if (msg) setNotice(msg);
    load();
    onChanged();
    if (close) setOpen(null);
  };
  return (
    <section className="card">
      {tab === 'ncrs' ? (
        <>
          <div className="row between wrap gap">
            <p className="muted small no-margin">Work or materials that don't meet the specification. Decide what to do, fix it, and close it out. The client's consultant can raise NCRs from the client portal; a failed test raises one automatically.</p>
            <button className="btn primary sm" onClick={() => setOpen({ kind: 'ncr', id: null })}>+ Raise NCR</button>
          </div>
          {r.ncrs.length === 0 ? <p className="muted">No non-conformances.</p> : (
            <div className="risk-list">
              {r.ncrs.map((n) => (
                <button key={n.id} className={`risk-row ${n.status}`} onClick={() => setOpen({ kind: 'ncr', id: n.id })}>
                  <span className={`status-tag ${NSTATUS[n.status][1]}`}>{NSTATUS[n.status][0]}</span>
                  <span className="risk-main">
                    <b>{n.code} {n.title}<span className={`badge sm ${n.severity === 'critical' ? 'hold' : ''}`}>{r.labels.severity[n.severity]}</span></b>
                    <span className="muted small">{[r.labels.categories[n.category], n.location, n.raised_via === 'portal' ? `raised by ${n.raised_by} (consultant)` : n.raised_via === 'test' ? `from ${n.test?.code}` : `raised by ${n.raised_by}`, n.disposition && r.labels.dispositions[n.disposition]].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="muted small nowrap">{fmtDate(n.created_at.slice(0, 10))}</span>
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="row between wrap gap">
            <p className="muted small no-margin">Concrete cubes, soil, steel and other tests against the specified value. A failed test raises an NCR automatically.</p>
            <button className="btn primary sm" onClick={() => setOpen({ kind: 'test', id: null })}>+ Test</button>
          </div>
          {r.tests.length === 0 ? <p className="muted">No tests recorded.</p> : (
            <div className="table-scroll">
              <table className="table stack-mobile">
                <thead><tr><th>Test</th><th>What</th><th className="num">Specified</th><th className="num">Result</th><th>Outcome</th><th /></tr></thead>
                <tbody>
                  {r.tests.map((t) => (
                    <tr key={t.id}>
                      <td className="cell-title"><b>{t.code}</b><div className="muted small">{r.labels.test_types[t.type]}</div></td>
                      <td data-label="What">{t.element}{t.age_days ? <span className="muted small"> · {t.age_days} days</span> : ''}{t.outcome === 'pending' && t.due_date && <div className={`small ${t.overdue ? 'bad-text' : 'muted'}`}>Result due {fmtDate(t.due_date)}</div>}</td>
                      <td className="num" data-label="Specified">{t.specified != null ? `${t.specified} ${t.unit || ''}` : '–'}</td>
                      <td className="num" data-label="Result">{t.average != null ? `${t.average} ${t.unit || ''}` : '–'}{t.results.length > 1 && <div className="muted small">{t.results.join(', ')}</div>}</td>
                      <td data-label="Outcome"><span className={`status-tag ${TOUT[t.outcome][1]}`}>{TOUT[t.outcome][0]}</span>{t.ncr && <div className="small bad-text">{t.ncr.code} raised</div>}</td>
                      <td className="right nowrap">{t.certificate && <a className="btn ghost sm" href={`/api/tests/${t.id}/certificate`} target="_blank" rel="noreferrer">Certificate</a>} <button className="btn ghost sm" onClick={() => setOpen({ kind: 'test', id: t.id })}>Open</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {open?.kind === 'ncr' && <NcrModal id={open.id} data={data} rec={r} projectId={projectId} onClose={() => setOpen(null)} onChanged={changed} onCreated={(nid) => { load(); setOpen({ kind: 'ncr', id: nid }); }} />}
      {open?.kind === 'test' && <TestModal id={open.id} rec={r} projectId={projectId} onClose={() => setOpen(null)} onChanged={changed} />}
    </section>
  );
}

function NcrModal({ id, data, rec, projectId, onClose, onChanged, onCreated }) {
  const admin = data.role === 'admin';
  const [n, setN] = useState(id ? null : { title: '', location: '', category: 'workmanship', severity: 'major', requirement: '', found: '', activity_id: '', photos: [], status: 'open', raised_via: 'site' });
  const [files, setFiles] = useState([]);
  const [lineId, setLineId] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const confirmSign = useSignConfirm();
  const fileRef = useRef(null);
  useEffect(() => {
    if (id) api.get(`/api/ncrs/${id}`).then((x) => setN({ ...x, cost_to_fix: x.cost_to_fix ?? '' })).catch((e) => setError(e.message));
  }, [id]);
  const run = async (fn, msg, close) => {
    setBusy(true);
    setError(null);
    try {
      const out = await fn();
      if (out?.id && out.code?.startsWith('NCR')) setN({ ...out, cost_to_fix: out.cost_to_fix ?? '' });
      onChanged(msg, close);
      return out;
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (!n) return <Modal title="NCR" onClose={onClose}>{error ? <ErrorNote error={error} /> : <Spinner label="Loading…" />}</Modal>;
  const set = (k) => (e) => setN({ ...n, [k]: e.target.value });
  const closed = n.status === 'closed';
  const canEditDetails = !closed && n.raised_via === 'site' && (!n.id || admin || n.user_id === data.me);
  const save = async () => {
    if (!n.id) {
      const fd = new FormData();
      for (const k of ['title', 'location', 'category', 'severity', 'requirement', 'found', 'activity_id']) fd.append(k, n[k] || '');
      for (const f of files) fd.append('photos', f);
      const out = await api.post(`/api/projects/${projectId}/ncrs`, fd);
      setFiles([]);
      onCreated(out.id);
      return out;
    }
    return api.put(`/api/ncrs/${n.id}`, { title: n.title, location: n.location, category: n.category, severity: n.severity, requirement: n.requirement, found: n.found, ...(admin ? { disposition: n.disposition || null, root_cause: n.root_cause, corrective_action: n.corrective_action, preventive_action: n.preventive_action, cost_to_fix: n.cost_to_fix } : {}) });
  };
  const addPhotos = (list) => {
    if (!n.id) return setFiles([...files, ...list]);
    const fd = new FormData();
    for (const f of list) fd.append('photos', f);
    run(() => api.post(`/api/ncrs/${n.id}/photos`, fd), 'Photos added.');
  };
  const footer = (
    <>
      {n.id && admin && n.raised_via !== 'portal' && <button className="btn ghost danger-text" disabled={busy} onClick={() => confirm(`Delete ${n.code}?`) && run(() => api.del(`/api/ncrs/${n.id}`), 'NCR deleted.', true)}>Delete</button>}
      {n.id && <a className="btn ghost" href={`/api/ncrs/${n.id}/pdf?inline=1`} target="_blank" rel="noreferrer">PDF</a>}
      {n.id && admin && closed && <button className="btn ghost" disabled={busy} onClick={() => run(() => api.post(`/api/ncrs/${n.id}/reopen`, {}), 'NCR reopened.')}>Reopen</button>}
      {n.id && admin && n.status === 'open' && <button className="btn ghost" disabled={busy} onClick={async () => { const c = await confirmSign({ title: n.raised_via === 'portal' ? `Ask the consultant to close out ${n.code}?` : `Close ${n.code}?`, text: n.raised_via === 'portal' ? 'Confirm the corrective action is complete. The consultant is asked to accept the close-out.' : 'Confirm the corrective action is complete and the NCR is closed out.', action: n.raised_via === 'portal' ? 'Send' : 'Close', as: n.raised_via === 'portal' ? 'Contractor (corrective action complete)' : 'Closed out by' }); if (!c) return; const ok = await run(save, null); if (ok) run(() => api.post(`/api/ncrs/${n.id}/close`, { note: '', sign: c.sign }), n.raised_via === 'portal' ? 'Sent to the consultant to close out.' : 'NCR closed.'); }}>{n.raised_via === 'portal' ? 'Ask consultant to close out' : 'Close NCR'}</button>}
      {!closed && (canEditDetails || admin) && <button className="btn primary" disabled={busy || !n.title.trim() || !n.found.trim()} onClick={() => run(save, n.id ? 'NCR saved.' : 'NCR raised.')}>{n.id ? 'Save' : 'Raise NCR'}</button>}
    </>
  );
  return (
    <Modal title={n.id ? `${n.code} ${n.title}` : 'Raise a non-conformance (NCR)'} wide onClose={onClose} footer={footer}>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {n.id && (
        <div className="row wrap gap app-meta">
          <span className={`status-tag ${NSTATUS[n.status][1]}`}>{NSTATUS[n.status][0]}</span>
          <span className="muted small">Raised by {[n.raised_by, n.raised_org].filter(Boolean).join(', ')}{n.raised_via === 'portal' ? ' in the client portal' : ''}</span>
          {n.closed_by && <span className="muted small">· closed by {[n.closed_by, n.closed_org].filter(Boolean).join(', ')}</span>}
        </div>
      )}
      {n.id && <SignedBy signatures={n.signatures} labels={{ closed: n.raised_via === 'portal' ? 'Corrective action complete' : 'Closed out by', accepted: 'Close-out accepted by' }} />}
      {n.closeout_note && n.status === 'open' && <div className="note error"><span>{n.closeout_note}</span></div>}
      <fieldset className="var-fields" disabled={!canEditDetails}>
        <Field label="Title"><input value={n.title} onChange={set('title')} maxLength={160} placeholder="e.g. Column C4 out of plumb by 25 mm" /></Field>
        <div className="cost-grid2">
          <Field label="Location"><input value={n.location || ''} onChange={set('location')} maxLength={160} /></Field>
          <Field label="Category"><select value={n.category} onChange={set('category')}>{Object.entries(rec.labels.categories).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Severity"><select value={n.severity} onChange={set('severity')}>{Object.entries(rec.labels.severity).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          {!n.id && <Field label="Programme task (optional)"><select value={n.activity_id || ''} onChange={set('activity_id')}><option value="">–</option>{data.activities.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>}
        </div>
        <Field label="Requirement" hint="What the specification or drawing requires"><textarea rows={2} value={n.requirement || ''} onChange={set('requirement')} maxLength={3000} placeholder="e.g. Columns plumb within 10 mm over storey height (Spec 4.3)" /></Field>
        <Field label="What was found"><textarea rows={2} value={n.found} onChange={set('found')} maxLength={3000} /></Field>
      </fieldset>
      <div className="var-files">
        <b className="small">Photos</b>
        <div className="row wrap gap">
          {(n.photos || []).map((ph) => <a key={ph.id} className="inc-photo" href={`/api/ncrs/${n.id}/photos/${ph.id}`} target="_blank" rel="noreferrer"><img src={`/api/ncrs/${n.id}/photos/${ph.id}`} alt="" /></a>)}
          {files.map((f, k) => <span key={k} className="file-chip">{f.name}</span>)}
          {!closed && <><input ref={fileRef} type="file" hidden multiple accept="image/jpeg,image/png,image/webp" capture="environment" onChange={async (e) => { const fs = [...e.target.files]; e.target.value = ''; addPhotos(await shrinkPhotos(fs)); }} /><button className="btn ghost sm" onClick={() => fileRef.current?.click()}>+ Photos</button></>}
        </div>
      </div>
      {n.id && (
        <div className="var-tasks">
          <b>Decision and actions</b>
          {admin ? (
            <fieldset className="var-fields" disabled={closed}>
              <div className="cost-grid2">
                <Field label="Decision"><select value={n.disposition || ''} onChange={set('disposition')}><option value="">Not decided</option>{Object.entries(rec.labels.dispositions).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
                <Field label={`Cost to fix (${SYM[data.currency] || '₦'})`} hint="Internal: never shown to clients"><input inputMode="decimal" value={n.cost_to_fix ?? ''} onChange={set('cost_to_fix')} /></Field>
              </div>
              <Field label="Root cause"><textarea rows={2} value={n.root_cause || ''} onChange={set('root_cause')} maxLength={2000} /></Field>
              <Field label="Corrective action"><textarea rows={2} value={n.corrective_action || ''} onChange={set('corrective_action')} maxLength={2000} placeholder="What is being done to fix this one" /></Field>
              <Field label="Preventive action"><textarea rows={2} value={n.preventive_action || ''} onChange={set('preventive_action')} maxLength={2000} placeholder="What stops it happening again" /></Field>
              {rec.cost_lines.length > 0 && n.cost_to_fix > 0 && !n.cost_id && (
                <div className="row gap wrap">
                  <select value={lineId} onChange={(e) => setLineId(e.target.value)} aria-label="Budget line"><option value="">Not on a budget line</option>{rec.cost_lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
                  <button type="button" className="btn ghost sm" disabled={busy} onClick={async () => { const ok = await run(save, null); if (ok) run(() => api.post(`/api/ncrs/${n.id}/book-cost`, { line_id: lineId || null }), 'Cost booked in Cost control.'); }}>Book the cost in Cost control</button>
                </div>
              )}
              {n.cost_id && <p className="small good-text">Cost booked in Cost control.</p>}
            </fieldset>
          ) : (
            <p className="small">{n.disposition ? <><b>{rec.labels.dispositions[n.disposition]}.</b> {n.corrective_action}</> : <span className="muted">Your admins will decide what to do.</span>}</p>
          )}
        </div>
      )}
    </Modal>
  );
}

function TestModal({ id, rec, projectId, onClose, onChanged }) {
  const [t, setT] = useState(id ? null : { type: 'concrete_cube', element: '', sample_date: todayISO(), test_date: '', age_days: 28, specified: '', unit: 'N/mm²', results: '', lab: '', reference: '' });
  const [file, setFile] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (id) api.get(`/api/tests/${id}`).then((x) => setT({ ...x, results: x.results.join(', '), specified: x.specified ?? '', age_days: x.age_days ?? '', test_date: x.test_date || '' })).catch((e) => setError(e.message));
  }, [id]);
  if (!t) return <Modal title="Test" onClose={onClose}>{error ? <ErrorNote error={error} /> : <Spinner label="Loading…" />}</Modal>;
  const set = (k) => (e) => setT({ ...t, [k]: e.target.value });
  const cube = t.type === 'concrete_cube';
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      for (const k of ['type', 'element', 'sample_date', 'test_date', 'age_days', 'specified', 'unit', 'results', 'lab', 'reference']) fd.append(k, t[k] ?? '');
      if (file) fd.append('certificate', file);
      const out = t.id ? await api.put(`/api/tests/${t.id}`, fd) : await api.post(`/api/projects/${projectId}/tests`, fd);
      onChanged(out.outcome === 'fail' ? `${out.code} failed: ${out.ncr?.code || 'an NCR'} has been raised.` : out.outcome === 'pending' ? 'Test saved. Add the results when they come in.' : `${out.code}: ${out.outcome === 'pass' ? 'pass' : 'low at 7 days, watch the 28-day result'}.`, true);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <Modal title={t.id ? `${t.code} ${t.element}` : 'Record a test'} wide onClose={onClose} footer={<>{t.id && <button className="btn ghost danger-text" onClick={async () => { if (confirm('Delete this test?')) { await api.del(`/api/tests/${t.id}`); onChanged('Test deleted.', true); } }}>Delete</button>}<button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !t.element.trim()} onClick={save}>Save</button></>}>
      <ErrorNote error={error} />
      <div className="cost-grid2">
        <Field label="Type"><select value={t.type} onChange={(e) => setT({ ...t, type: e.target.value, unit: e.target.value === 'concrete_cube' ? 'N/mm²' : t.unit, age_days: e.target.value === 'concrete_cube' ? t.age_days || 28 : t.age_days })}>{Object.entries(rec.labels.test_types).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="What was tested"><input value={t.element} onChange={set('element')} maxLength={200} placeholder="e.g. Ground floor slab, Block B (C25)" /></Field>
        <Field label={cube ? 'Date cast / sampled' : 'Sample date'}><input type="date" value={t.sample_date || ''} onChange={set('sample_date')} /></Field>
        {cube && <Field label="Age at test"><select value={t.age_days} onChange={set('age_days')}><option value="7">7 days</option><option value="14">14 days</option><option value="28">28 days</option></select></Field>}
        <Field label="Date tested"><input type="date" value={t.test_date || ''} onChange={set('test_date')} /></Field>
        <Field label={`Specified${cube ? ' strength' : ''}`}><div className="row gap"><input inputMode="decimal" value={t.specified} onChange={set('specified')} placeholder={cube ? 'e.g. 25' : ''} /><input className="unit-input" value={t.unit || ''} onChange={set('unit')} placeholder="unit" aria-label="Unit" /></div></Field>
        <Field label="Results" hint={cube ? 'One value per cube, e.g. 26.5, 24.8, 27.1' : 'One or more values'}><input value={t.results} onChange={set('results')} placeholder="Leave empty until the lab reports" /></Field>
        <Field label="Laboratory"><input value={t.lab || ''} onChange={set('lab')} maxLength={120} /></Field>
        <Field label="Lab reference"><input value={t.reference || ''} onChange={set('reference')} maxLength={80} /></Field>
        <Field label="Certificate (PDF or photo)"><input type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => setFile(e.target.files[0] || null)} /></Field>
      </div>
      {cube && <p className="muted small">28-day cubes pass when the average reaches the specified strength and no cube is more than 3 N/mm² below it. 7- and 14-day results are indicative (about 65% of the 28-day strength).</p>}
    </Modal>
  );
}
