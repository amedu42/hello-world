// Variations (change orders) on the Cost control page. Admins see and manage everything; members record variations
// from site (no amounts) and see the ones they recorded.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, fmtDate, todayISO } from '../api.js';
import { useAuth } from '../App.jsx';
import { ErrorNote, Field, Modal, ProgressBar, Spinner } from '../components/ui.jsx';

const SYM = { NGN: '₦', USD: '$' };
const money = (n, cur) => (n == null ? '–' : `${n < 0 ? '−' : ''}${SYM[cur] || ''}${Math.abs(n).toLocaleString(undefined, { maximumFractionDigits: 0 })}`);
export const VAR_STATUS = { draft: ['Draft', ''], submitted: ['Awaiting approval', 'risk'], approved: ['Approved', 'ahead'], rejected: ['Rejected', 'behind'], withdrawn: ['Withdrawn', ''] };
const num = (v) => Number(String(v ?? '').replace(/[,\s]/g, '')) || 0;

export default function VariationsPanel({ projectId, admin, setNotice }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null); // id, or 'new'
  const load = useCallback(() => api.get(`/api/projects/${projectId}/variations`).then(setData).catch((e) => setError(e.message)), [projectId]);
  useEffect(() => {
    load();
  }, [load]);
  if (error && !data) return <ErrorNote error={error} />;
  if (!data) return <Spinner label="Loading variations…" />;
  const cur = data.currency;
  const t = data.totals;
  return (
    <section className="card">
      <div className="row between wrap gap">
        <div>
          <h2 className="no-margin">{admin ? 'Variations' : 'Variations you recorded'}</h2>
          <p className="muted small">
            {admin
              ? 'Record changes to the work, price them and submit them for approval. Approved variations add to the contract value, get their own budget line and are valued in payment applications as their linked tasks progress.'
              : 'Record any instruction to change the work as soon as you get it, with photos. Your admins price it and get it approved.'}
          </p>
        </div>
        <div className="row gap wrap">
          {admin && data.variations.length > 0 && <a className="btn ghost sm" href={`/api/projects/${projectId}/variations/register.pdf?inline=1`} target="_blank" rel="noreferrer">Register PDF</a>}
          <button className="btn primary" onClick={() => setOpen('new')}>+ Record variation</button>
        </div>
      </div>
      {admin && t && data.variations.length > 0 && (
        <div className="pay-strip small">
          <span>Approved <b>{money(t.approved, cur)}</b> ({t.approved_count})</span>
          <span className={t.pending_count ? 'warn-text' : ''}>Awaiting approval <b>{money(t.pending, cur)}</b> ({t.pending_count})</span>
          <span>Days agreed <b>{t.days_agreed}</b>{t.days_pending ? ` · ${t.days_pending} claimed and pending` : ''}</span>
          {t.draft_count > 0 && <span>{t.draft_count} draft{t.draft_count === 1 ? '' : 's'} to price</span>}
        </div>
      )}
      {data.variations.length === 0 ? (
        <p className="muted">No variations yet.</p>
      ) : (
        <div className="table-scroll">
          <table className="table stack-mobile">
            <thead>
              <tr><th>No.</th><th>Variation</th><th>Status</th>{admin && <><th className="num">Quoted</th><th className="num">Agreed</th><th>Work done</th></>}<th /></tr>
            </thead>
            <tbody>
              {data.variations.map((v) => (
                <tr key={v.id}>
                  <td className="nowrap"><b>{v.code}</b></td>
                  <td className="cell-title">
                    <b>{v.title}</b>{v.change_type === 'omission' && <span className="badge sm">omission</span>}
                    <div className="muted small">{[data.reasons[v.reason], v.instruction_ref && `Instruction ${v.instruction_ref}`, v.file_count ? `${v.file_count} file${v.file_count === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td data-label="Status"><span className={`status-tag ${VAR_STATUS[v.status][1]}`}>{VAR_STATUS[v.status][0]}</span></td>
                  {admin && (
                    <>
                      <td className="num" data-label="Quoted">{v.quote ? money(v.quote, cur) : '–'}</td>
                      <td className="num" data-label="Agreed"><b>{v.status === 'approved' ? money(v.agreed_amount, cur) : '–'}</b>{v.status === 'approved' && v.agreed_days ? <div className="muted small">{v.agreed_days} days</div> : null}</td>
                      <td data-label="Work done">
                        {v.status === 'approved' && v.change_type !== 'omission' ? (
                          v.task_count ? <div className="cost-prog"><ProgressBar value={v.progress} size="sm" /><span className="small">{v.progress}%</span></div> : <span className="warn-text small">Link tasks</span>
                        ) : '–'}
                      </td>
                    </>
                  )}
                  <td className="nowrap right"><button className="btn ghost sm" onClick={() => setOpen(v.id)}>{v.status === 'draft' ? 'Edit' : 'Open'}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && (
        <VariationModal
          id={open === 'new' ? null : open}
          projectId={projectId}
          meta={data}
          admin={admin}
          onClose={() => setOpen(null)}
          onChanged={(msg, keepOpen) => {
            if (msg) setNotice(msg);
            load();
            if (!keepOpen) setOpen(null);
          }}
          onCreated={(id) => setOpen(id)}
        />
      )}
    </section>
  );
}

const METHOD = { portal: 'in the client portal', recorded: 'recorded from the signed variation order', self: 'by us, as certifier' };

function VariationModal({ id, projectId, meta, admin, onClose, onChanged, onCreated }) {
  const { me } = useAuth() || {};
  const cur = meta.currency;
  const [v, setV] = useState(id ? null : { title: '', description: '', reason: 'client', initiated_by: 'client', instruction_ref: '', instruction_by: '', instruction_date: todayISO(), change_type: 'addition', status: 'draft', items: [], files: [], tasks: [], days_claimed: 0 });
  const [files, setFiles] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [decide, setDecide] = useState(null);
  const [linking, setLinking] = useState(false);
  const fileRef = useRef(null);
  useEffect(() => {
    if (id) api.get(`/api/variations/${id}`).then(setV).catch((e) => setError(e.message));
  }, [id]);
  const run = async (fn, msg, keepOpen = true) => {
    setBusy(true);
    setError(null);
    try {
      const out = await fn();
      if (out?.id) setV(out);
      onChanged(msg, keepOpen);
      return out || true;
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (!v) return <Modal title="Variation" onClose={onClose}>{error ? <ErrorNote error={error} /> : <Spinner label="Loading…" />}</Modal>;
  const draft = v.status === 'draft';
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const quoteTotal = (v.items || []).reduce((s, i) => s + (i.qty !== '' && i.qty != null && i.rate !== '' && i.rate != null ? num(i.qty) * num(i.rate) : num(i.amount)), 0);
  const details = () => ({ title: v.title, description: v.description || '', reason: v.reason, initiated_by: v.initiated_by, instruction_ref: v.instruction_ref || '', instruction_by: v.instruction_by || '', instruction_date: v.instruction_date || '', change_type: v.change_type });
  const save = async () => {
    if (!v.id) {
      const fd = new FormData();
      Object.entries(details()).forEach(([k, val]) => fd.append(k, val ?? ''));
      for (const f of files) fd.append('files', f);
      const out = await api.post(`/api/projects/${projectId}/variations`, fd);
      setFiles([]);
      if (admin && (v.items.length || v.days_claimed)) return api.put(`/api/variations/${out.id}`, { items: v.items, days_claimed: Number(v.days_claimed) || 0, quote_notes: v.quote_notes || '' });
      return out;
    }
    return api.put(`/api/variations/${v.id}`, { ...details(), ...(admin ? { items: v.items, days_claimed: Number(v.days_claimed) || 0, quote_notes: v.quote_notes || '' } : {}) });
  };
  const addFiles = async (list) => {
    if (!v.id) return setFiles([...files, ...list]);
    const fd = new FormData();
    for (const f of list) fd.append('files', f);
    run(() => api.post(`/api/variations/${v.id}/files`, fd), 'Files added.');
  };
  const created = (out) => out?.id && !id && onCreated(out.id);

  const footer = decide ? null : draft ? (
    <>
      {v.id && <button className="btn ghost danger-text" disabled={busy} onClick={() => confirm('Delete this draft variation?') && run(() => api.del(`/api/variations/${v.id}`), 'Draft variation deleted.', false)}>Delete</button>}
      {admin && v.id && <a className="btn ghost" href={`/api/variations/${v.id}/pdf?inline=1`} target="_blank" rel="noreferrer">Preview PDF</a>}
      <button className="btn ghost" disabled={busy || !v.title.trim()} onClick={async () => created(await run(save, v.id ? 'Variation saved.' : 'Variation recorded.'))}>{v.id ? 'Save' : admin ? 'Save draft' : 'Record variation'}</button>
      {admin && (
        <button
          className="btn primary"
          disabled={busy || !v.title.trim()}
          onClick={async () => {
            if (!confirm(`Submit ${v.code || 'this variation'} for approval${meta.self_certify ? '' : '? The certifier will be emailed'}?`)) return;
            const out = await run(async () => { const saved = await save(); return api.post(`/api/variations/${saved.id}/submit`); }, 'Variation submitted for approval.');
            created(out);
          }}
        >
          Submit for approval
        </button>
      )}
    </>
  ) : admin ? (
    <>
      {['submitted', 'rejected'].includes(v.status) && <button className="btn ghost" disabled={busy} onClick={() => run(() => api.post(`/api/variations/${v.id}/withdraw`), v.status === 'rejected' ? 'Variation back to draft: revise and resubmit.' : 'Variation withdrawn to draft.')}>{v.status === 'rejected' ? 'Revise and resubmit' : 'Withdraw'}</button>}
      {['approved', 'rejected'].includes(v.status) && v.decision_method !== 'portal' && <button className="btn ghost" disabled={busy} onClick={() => confirm('Undo this decision? The variation goes back to awaiting approval.') && run(() => api.post(`/api/variations/${v.id}/undo`), 'Decision undone.')}>Undo decision</button>}
      <a className="btn ghost" href={`/api/variations/${v.id}/pdf?inline=1`} target="_blank" rel="noreferrer">{v.status === 'approved' ? 'Approved variation PDF' : 'Quotation PDF'}</a>
      {v.decision_file && <a className="btn ghost" href={`/api/variations/${v.id}/order`} target="_blank" rel="noreferrer">Signed variation order</a>}
      {v.status === 'submitted' && (meta.self_certify
        ? <button className="btn primary" onClick={() => setDecide({ method: 'self', decision: 'approve', by: me?.user?.name || '', org: me?.company?.name || '', date: todayISO(), amount: String(Math.abs(v.quote)), days: String(v.days_claimed || 0), notes: '', file: null })}>Approve or reject</button>
        : <button className="btn primary" onClick={() => setDecide({ method: 'recorded', decision: 'approve', by: '', org: '', date: todayISO(), amount: String(Math.abs(v.quote)), days: String(v.days_claimed || 0), notes: '', file: null })}>Record the decision</button>)}
    </>
  ) : null;

  return (
    <Modal title={v.id ? `${v.code} ${v.title}` : 'Record a variation'} wide onClose={onClose} footer={footer}>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {v.id && (
        <div className="row wrap gap app-meta">
          <span className={`status-tag ${VAR_STATUS[v.status][1]}`}>{VAR_STATUS[v.status][0]}</span>
          {v.created_by && <span className="muted small">Recorded by {v.created_by}</span>}
          {v.submitted_at && <span className="muted small">· submitted {fmtDate(v.submitted_at.slice(0, 10))}</span>}
          {v.decided_by && <span className="muted small">· {v.status} {fmtDate(v.decided_date)} by {[v.decided_by, v.decided_org].filter(Boolean).join(', ')} ({METHOD[v.decision_method]})</span>}
        </div>
      )}
      {v.status === 'rejected' && v.decision_notes && <div className="note error"><span><b>Rejected:</b> {v.decision_notes}</span></div>}
      {v.status === 'approved' && admin && (
        <div className="note success">
          <span>
            Agreed <b>{money(v.agreed_amount, cur)}</b>{v.agreed_days ? `, ${v.agreed_days} days` : ''} (quoted {money(v.quote, cur)}). {v.change_type === 'omission' ? 'Deducted from the contract value.' : 'Added to the contract value as its own budget line.'}
            {v.decision_notes ? ` Note: ${v.decision_notes}` : ''}
          </span>
        </div>
      )}

      {draft && meta.ai && <AiDraft projectId={projectId} photos={files} onDraft={(d) => setV({ ...v, ...d, items: admin && d.items?.length ? d.items : v.items, days_claimed: admin && d.days_claimed ? d.days_claimed : v.days_claimed })} />}
      <fieldset className="var-fields" disabled={!draft}>
        <div className="cost-grid2">
          <Field label="Title" className="span2"><input value={v.title} onChange={set('title')} maxLength={160} required placeholder="e.g. Additional borehole and pump house" /></Field>
          <Field label="Type">
            <select value={v.change_type} onChange={set('change_type')}><option value="addition">Addition / change</option><option value="omission">Omission (work taken out)</option></select>
          </Field>
          <Field label="Reason">
            <select value={v.reason} onChange={set('reason')}>{Object.entries(meta.reasons).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </Field>
          <Field label="Initiated by">
            <select value={v.initiated_by} onChange={set('initiated_by')}>{Object.entries(meta.initiators).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </Field>
          <Field label="Instruction reference" hint="e.g. AI No. 7, VO 3, site instruction"><input value={v.instruction_ref || ''} onChange={set('instruction_ref')} maxLength={80} /></Field>
          <Field label="Instructed by"><input value={v.instruction_by || ''} onChange={set('instruction_by')} maxLength={120} placeholder="e.g. Arc. Bello (architect)" /></Field>
          <Field label="Date of instruction"><input type="date" value={v.instruction_date || ''} max={todayISO()} onChange={set('instruction_date')} /></Field>
        </div>
        <Field label="Description of the change"><textarea rows={3} value={v.description || ''} onChange={set('description')} maxLength={4000} placeholder="What changed, where, and why." /></Field>
      </fieldset>

      <div className="var-files">
        <b className="small">Photos and documents</b>
        <div className="row wrap gap">
          {(v.files || []).map((f) => (
            <span key={f.id} className="file-chip">
              <a href={`/api/variations/${v.id}/files/${f.id}`} target="_blank" rel="noreferrer">{f.original_name || 'file'}</a>
              {draft && <button className="icon-btn" aria-label="Remove file" onClick={() => run(() => api.del(`/api/variations/${v.id}/files/${f.id}`), 'File removed.')}>✕</button>}
            </span>
          ))}
          {files.map((f, i) => <span key={i} className="file-chip">{f.name}</span>)}
          {(draft || v.status === 'submitted') && (
            <>
              <input ref={fileRef} type="file" hidden multiple accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => { addFiles([...e.target.files]); e.target.value = ''; }} />
              <button className="btn ghost sm" disabled={busy} onClick={() => fileRef.current?.click()}>+ Add photos or PDFs</button>
            </>
          )}
        </div>
      </div>

      {admin && <Quotation v={v} setV={setV} cur={cur} draft={draft} total={quoteTotal} />}

      {admin && v.status === 'approved' && v.change_type !== 'omission' && (
        <div className="var-tasks">
          <div className="row between wrap gap">
            <b>Programme tasks for this variation</b>
            <button className="btn ghost sm" onClick={() => setLinking(true)}>{v.tasks.length ? 'Change tasks' : 'Link tasks'}</button>
          </div>
          {v.tasks.length === 0 ? (
            <p className="warn-text small">Link programme tasks, or add new ones, so the work on this variation is tracked in daily reports and valued in payment applications.</p>
          ) : (
            <>
              <p className="small">Work done: <b>{v.progress}%</b> = {money(v.value, cur)} of {money(v.agreed_amount, cur)}</p>
              <ul className="task-list small">{v.tasks.map((a) => <li key={a.id}>{a.name} <span className="muted">· {a.progress}%</span></li>)}</ul>
            </>
          )}
        </div>
      )}

      {decide && <DecisionForm v={v} cur={cur} decide={decide} setDecide={setDecide} busy={busy} run={run} />}
      {linking && <LinkTasks v={v} onClose={() => setLinking(false)} onSaved={(out) => { setV(out); setLinking(false); onChanged('Programme tasks linked.', true); }} />}
      {!admin && !draft && <p className="muted small">Your admins are pricing and managing this variation.</p>}
      {!admin && draft && v.id && <p className="muted small">Your admins will price this variation and submit it for approval.</p>}
      {!v.id && !admin && <p className="muted small">You can add photos now or later.</p>}
    </Modal>
  );
}

function Quotation({ v, setV, cur, draft, total }) {
  const items = v.items || [];
  const upd = (k, patch) => setV({ ...v, items: items.map((x, j) => (j === k ? { ...x, ...patch } : x)) });
  const omission = v.change_type === 'omission';
  return (
    <div className="var-quote">
      <b>{omission ? 'Work omitted (priced at contract rates)' : 'Quotation'}</b>
      <div className="table-scroll">
        <table className="table compact budget-table">
          <thead><tr><th>Description</th><th className="num">Qty</th><th>Unit</th><th className="num">Rate ({SYM[cur]})</th><th className="num">Amount ({SYM[cur]})</th>{draft && <th />}</tr></thead>
          <tbody>
            {items.map((i, k) => {
              const calc = i.qty !== '' && i.qty != null && i.rate !== '' && i.rate != null;
              return (
                <tr key={k}>
                  <td>{draft ? <input className="cell-input" value={i.description || ''} onChange={(e) => upd(k, { description: e.target.value })} aria-label="Description" /> : i.description}</td>
                  <td className="num">{draft ? <input className="cell-input num qty-input" inputMode="decimal" value={i.qty ?? ''} onChange={(e) => upd(k, { qty: e.target.value })} aria-label="Quantity" /> : i.qty ?? ''}</td>
                  <td>{draft ? <input className="cell-input unit-input" value={i.unit || ''} onChange={(e) => upd(k, { unit: e.target.value })} aria-label="Unit" placeholder="m³" /> : i.unit}</td>
                  <td className="num">{draft ? <input className="cell-input num" inputMode="decimal" value={i.rate ?? ''} onChange={(e) => upd(k, { rate: e.target.value })} aria-label="Rate" /> : i.rate != null ? money(i.rate, cur) : ''}</td>
                  <td className="num">{draft && !calc ? <input className="cell-input num" inputMode="decimal" value={i.amount ?? ''} onChange={(e) => upd(k, { amount: e.target.value })} aria-label="Amount" /> : money(calc ? num(i.qty) * num(i.rate) : num(i.amount), cur)}</td>
                  {draft && <td><button className="icon-btn" aria-label="Remove line" onClick={() => setV({ ...v, items: items.filter((_, j) => j !== k) })}>✕</button></td>}
                </tr>
              );
            })}
            <tr className="total"><td>{omission ? 'Total omitted' : 'Total quoted'}</td><td /><td /><td /><td className="num">{money(omission ? -total : total, cur)}</td>{draft && <td />}</tr>
          </tbody>
        </table>
      </div>
      {draft && <button className="btn ghost sm" onClick={() => setV({ ...v, items: [...items, { description: '', qty: '', unit: '', rate: '', amount: '' }] })}>+ Add line</button>}
      <div className="cost-grid2 var-days">
        <Field label="Extra days claimed"><input type="number" min="0" step="1" value={v.days_claimed ?? 0} disabled={!draft} onChange={(e) => setV({ ...v, days_claimed: e.target.value })} /></Field>
        <Field label="Notes on the quotation (optional)"><input value={v.quote_notes || ''} disabled={!draft} onChange={(e) => setV({ ...v, quote_notes: e.target.value })} maxLength={2000} placeholder="e.g. Rates from the contract BOQ; new rates for pump" /></Field>
      </div>
    </div>
  );
}

function DecisionForm({ v, cur, decide, setDecide, busy, run }) {
  const reject = decide.decision === 'reject';
  const submit = () => {
    const fd = new FormData();
    fd.append('method', decide.method);
    fd.append('decision', decide.decision);
    fd.append('decided_by', decide.by);
    fd.append('decided_org', decide.org);
    fd.append('decided_date', decide.date);
    fd.append('notes', decide.notes);
    if (!reject) {
      fd.append('agreed_amount', decide.amount);
      fd.append('agreed_days', decide.days);
    }
    if (decide.file) fd.append('order', decide.file);
    run(async () => { const out = await api.post(`/api/variations/${v.id}/decide`, fd); setDecide(null); return out; }, reject ? `${v.code} rejected.` : `${v.code} approved.`);
  };
  return (
    <div className="cert-form">
      <h3 className="no-margin">{decide.method === 'self' ? 'Approve or reject' : "Record the certifier's decision"}</h3>
      <div className="segmented">
        {[['approve', 'Approved'], ['reject', 'Rejected']].map(([k, l]) => (
          <label key={k} className={decide.decision === k ? 'on' : ''}><input type="radio" checked={decide.decision === k} onChange={() => setDecide({ ...decide, decision: k })} /> {l}</label>
        ))}
      </div>
      <div className="cost-grid2">
        {!reject && <Field label={`Agreed amount (${SYM[cur]})`} hint={`Quoted ${money(Math.abs(v.quote), cur)}${v.change_type === 'omission' ? ', omitted' : ''}`}><input inputMode="decimal" value={decide.amount} onChange={(e) => setDecide({ ...decide, amount: e.target.value })} /></Field>}
        {!reject && <Field label="Agreed extra days" hint={`Claimed ${v.days_claimed || 0}`}><input type="number" min="0" step="1" value={decide.days} onChange={(e) => setDecide({ ...decide, days: e.target.value })} /></Field>}
        <Field label={reject ? 'Rejected by' : 'Approved by'}><input value={decide.by} onChange={(e) => setDecide({ ...decide, by: e.target.value })} maxLength={120} /></Field>
        <Field label="Organisation / role"><input value={decide.org} onChange={(e) => setDecide({ ...decide, org: e.target.value })} maxLength={160} /></Field>
        <Field label="Date"><input type="date" value={decide.date} max={todayISO()} onChange={(e) => setDecide({ ...decide, date: e.target.value })} /></Field>
        {decide.method === 'recorded' && <Field label="Signed variation order (PDF or photo)"><input type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => setDecide({ ...decide, file: e.target.files[0] || null })} /></Field>}
      </div>
      <Field label={reject ? 'Reason (required)' : 'Notes (optional)'}><textarea rows={2} value={decide.notes} onChange={(e) => setDecide({ ...decide, notes: e.target.value })} maxLength={2000} /></Field>
      <div className="row gap">
        <button className="btn primary" disabled={busy || !decide.by.trim() || (reject && !decide.notes.trim())} onClick={submit}>{reject ? 'Save rejection' : 'Save approval'}</button>
        <button className="btn ghost" onClick={() => setDecide(null)}>Cancel</button>
      </div>
    </div>
  );
}

function LinkTasks({ v, onClose, onSaved }) {
  const [tasks, setTasks] = useState(null);
  const [sel, setSel] = useState(new Set());
  const [add, setAdd] = useState([{ name: '', start_date: '', end_date: '' }]);
  const [q, setQ] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get(`/api/variations/${v.id}/linkable-tasks`).then((t) => { setTasks(t); setSel(new Set(t.filter((x) => x.linked).map((x) => x.id))); }).catch((e) => setError(e.message));
  }, [v.id]);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await api.put(`/api/variations/${v.id}/tasks`, { activity_ids: [...sel], new_tasks: add.filter((a) => a.name.trim()) }));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const shown = (tasks || []).filter((t) => !q || `${t.name} ${t.section || ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal title={`Programme tasks for ${v.code}`} wide onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>Save</button></>}>
      <ErrorNote error={error} />
      <p className="muted small">The variation's value of work done follows the progress of these tasks in daily reports. New tasks are added to the programme in a “{v.code} {v.title}” section.</p>
      <h3>Add new tasks</h3>
      {add.map((a, i) => (
        <div key={i} className="new-task-row">
          <input value={a.name} placeholder="Task name, e.g. Drill borehole" onChange={(e) => setAdd(add.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} aria-label="New task name" />
          <input type="date" value={a.start_date} onChange={(e) => setAdd(add.map((x, j) => (j === i ? { ...x, start_date: e.target.value } : x)))} aria-label="Start" />
          <input type="date" value={a.end_date} onChange={(e) => setAdd(add.map((x, j) => (j === i ? { ...x, end_date: e.target.value } : x)))} aria-label="Finish" />
        </div>
      ))}
      <button className="btn ghost sm" onClick={() => setAdd([...add, { name: '', start_date: '', end_date: '' }])}>+ Another task</button>
      <h3>Or link existing tasks</h3>
      {!tasks ? <Spinner label="Loading tasks…" /> : (
        <>
          <input className="task-search" placeholder="Search tasks" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="table-scroll tall">
            <table className="table compact">
              <tbody>
                {shown.map((t) => (
                  <tr key={t.id}>
                    <td><label className="check-inline"><input type="checkbox" checked={sel.has(t.id)} onChange={(e) => { const s = new Set(sel); e.target.checked ? s.add(t.id) : s.delete(t.id); setSel(s); }} /> {t.name}</label></td>
                    <td className="muted small">{t.section}</td>
                    <td className="num small">{t.progress}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}

/** Describe what happened (and attach photos above); AI fills in the form for review. */
function AiDraft({ projectId, photos, onDraft }) {
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('notes', notes);
      for (const f of photos.filter((x) => /^image\//.test(x.type)).slice(0, 4)) fd.append('photos', f);
      onDraft(await api.post(`/api/projects/${projectId}/variations/ai-draft`, fd));
      setDone(true);
      setOpen(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (!open) {
    return (
      <div className="ai-draft-bar">
        <button className="btn ghost sm" onClick={() => setOpen(true)}>✨ Draft with AI from site notes and photos</button>
        {done && <span className="muted small">Filled in by AI: check every field before saving.</span>}
      </div>
    );
  }
  return (
    <div className="ai-draft">
      <Field label="What happened on site?" hint="e.g. who instructed what, where, quantities. Photos you add below are read too (up to 4).">
        <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} placeholder="Arc. Bello instructed us this morning to add a borehole behind block B, about 80 m deep, with a small pump house…" autoFocus />
      </Field>
      <ErrorNote error={error} onClose={() => setError(null)} />
      <div className="row gap">
        <button className="btn primary sm" disabled={busy || (!notes.trim() && !photos.length)} onClick={run}>{busy ? 'Drafting…' : 'Draft the variation'}</button>
        <button className="btn ghost sm" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </div>
  );
}
