// Communication page, Instructions tab: site instructions from the client's side (issued in the client portal),
// verbal instructions recorded here for the client to confirm, and instructions received in writing.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDate, todayISO } from '../api.js';
import { ErrorNote, Field, Modal, Spinner } from '../components/ui.jsx';
import { SignedBy, SignHere } from '../components/Signature.jsx';
import { shrinkPhotos } from '../images.js';

export const SI_TONE = { issued: 'behind', unconfirmed: 'risk', disputed: 'behind', acknowledged: 'risk', complied: 'ahead', withdrawn: 'neutral' };
const day = (s) => (s ? fmtDate(String(s).slice(0, 10)) : '–');
const KIND_SHORT = { instruction: 'Site instruction', verbal: 'Verbal (to confirm)', written: 'Received in writing' };

function useInstructions(projectId) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api.get(`/api/projects/${projectId}/instructions`).then(setData).catch((e) => setError(e.message)), [projectId]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, load };
}

export function InstructionsTab({ projectId, setNotice, initialOpen, onOpenRfi }) {
  const { data, error, load } = useInstructions(projectId);
  const [open, setOpen] = useState(initialOpen || null);
  const [recording, setRecording] = useState(false);
  const [filter, setFilter] = useState('open');
  if (error && !data) return <ErrorNote error={error} />;
  if (!data) return <Spinner label="Loading instructions…" />;
  const s = data.summary;
  const list = data.instructions.filter((x) => (filter === 'all' ? true : filter === 'open' ? x.open : !x.open));
  const changed = (msg, close) => {
    if (msg) setNotice(msg);
    load();
    if (close) setOpen(null);
  };
  return (
    <>
      <div className="kpi-row">
        <div className="stat"><div className="stat-label">To acknowledge</div><div className={`stat-value ${s.to_acknowledge ? 'bad' : ''}`}>{s.to_acknowledge}</div><div className="stat-sub">issued by the client side</div></div>
        <div className="stat"><div className="stat-label">Verbal, unconfirmed</div><div className={`stat-value ${s.unconfirmed ? 'warn' : ''}`}>{s.unconfirmed}</div><div className="stat-sub">waiting for written confirmation</div></div>
        <div className="stat"><div className="stat-label">In hand</div><div className="stat-value">{s.in_hand}</div><div className="stat-sub">{s.overdue ? `${s.overdue} overdue` : 'none overdue'}</div></div>
        <div className="stat"><div className="stat-label">Complied</div><div className="stat-value">{s.complied}</div><div className="stat-sub">of {s.total} instruction{s.total === 1 ? '' : 's'}</div></div>
      </div>
      <section className="card">
        <div className="row between wrap gap">
          <div className="segmented sm">
            {[['open', 'Open'], ['closed', 'Complied / withdrawn'], ['all', 'All']].map(([k, l]) => <label key={k} className={filter === k ? 'on' : ''}><input type="radio" checked={filter === k} onChange={() => setFilter(k)} /> {l}</label>)}
          </div>
          <div className="row gap wrap">
            <a className="btn ghost sm" href={`/api/projects/${projectId}/instructions/register.pdf`}>Register PDF</a>
            <button className="btn primary sm" onClick={() => setRecording(true)}>+ Record an instruction</button>
          </div>
        </div>
        {data.instructions.length === 0 ? (
          <p className="muted">No site instructions yet. The client, their consultant and the certifier issue instructions in the client portal; you acknowledge each one here and record when it’s done. When someone gives an instruction verbally on site, record it here and they are asked to confirm it in writing.</p>
        ) : list.length === 0 ? (
          <p className="muted">Nothing here.</p>
        ) : (
          <div className="risk-list">
            {list.map((x) => (
              <button key={x.id} className="risk-row" onClick={() => setOpen(x.id)}>
                <span className={`status-tag ${x.overdue ? 'behind' : SI_TONE[x.status]}`}>{x.overdue ? 'Overdue' : x.status_label}</span>
                <span className="risk-main">
                  <b>{x.code} {x.title}{x.urgent && <span className="badge sm urgent">Urgent</span>}</b>
                  <span className="muted small">{[KIND_SHORT[x.kind], x.kind === 'instruction' ? `from ${x.issued_by}${x.issued_role ? ` (${x.issued_role})` : ''}` : `given by ${x.given_by}`, x.category_label, x.location, x.variation?.code, x.rfi?.code].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="small muted nowrap">{x.required_by && x.open ? `By ${fmtDate(x.required_by)}` : day(x.kind === 'instruction' ? x.issued_at : x.given_on)}</span>
              </button>
            ))}
          </div>
        )}
        {!data.portal_people.length && <p className="muted small">Instructions are issued in the client portal. Invite the client, their consultant or certifier on the <Link to={`/projects/${projectId}/clients`}>Client portal</Link> page.</p>}
      </section>
      {open && <InstructionModal id={open} data={data} projectId={projectId} onClose={() => setOpen(null)} onChanged={changed} onOpenRfi={onOpenRfi} />}
      {recording && <RecordModal data={data} projectId={projectId} onClose={() => setRecording(false)} onDone={(x, msg) => { setRecording(false); setNotice(msg); load(); setOpen(x.id); }} />}
    </>
  );
}

function InstructionFields({ f, setF, data }) {
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      <Field label="Instruction (short title)"><input value={f.title} onChange={set('title')} maxLength={160} placeholder="e.g. Move kitchen door D4 600 mm east" /></Field>
      <Field label="Details"><textarea rows={4} value={f.description} onChange={set('description')} maxLength={6000} placeholder="What exactly was instructed, as said or written" /></Field>
      <div className="cost-grid2">
        <Field label="Category"><select value={f.category} onChange={set('category')}>{Object.entries(data.labels.categories).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Location" hint="Optional"><input value={f.location} onChange={set('location')} maxLength={160} /></Field>
        <Field label="Required by" hint="Optional"><input type="date" value={f.required_by} onChange={set('required_by')} /></Field>
        <Field label="Programme task" hint="Optional"><select value={f.activity_id} onChange={set('activity_id')}><option value="">–</option>{data.activities.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
      </div>
      <label className="check"><input type="checkbox" checked={f.urgent} onChange={(e) => setF({ ...f, urgent: e.target.checked })} /><span>Urgent</span></label>
    </>
  );
}

function RecordModal({ data, projectId, onClose, onDone }) {
  const [f, setF] = useState({ kind: 'verbal', title: '', description: '', category: 'other', location: '', required_by: '', activity_id: '', urgent: false, given_client_id: data.portal_people[0] ? String(data.portal_people[0].id) : '', given_by: '', given_org: '', given_on: todayISO() });
  const [files, setFiles] = useState([]);
  const [sign, setSign] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      Object.entries(f).forEach(([k, v]) => fd.append(k, String(v ?? '')));
      if (sign) fd.append('sign', 'true');
      for (const x of files) fd.append('files', x);
      const out = await api.post(`/api/projects/${projectId}/instructions`, fd);
      onDone(out, f.kind === 'verbal' ? `${out.code} recorded.${out.emailed ? ' The person who gave it has been asked to confirm it.' : ''}` : `${out.code} recorded.`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const other = !f.given_client_id;
  return (
    <Modal title="Record an instruction" wide onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !f.title.trim() || (other && !f.given_by.trim())} onClick={save}>{sign ? 'Sign and record' : 'Record'}</button></>}>
      <ErrorNote error={error} />
      <div className="segmented sm">
        {[['verbal', 'Given verbally on site'], ['written', 'Received in writing (letter, email)']].map(([k, l]) => <label key={k} className={f.kind === k ? 'on' : ''}><input type="radio" checked={f.kind === k} onChange={() => setF({ ...f, kind: k })} /> {l}</label>)}
      </div>
      <p className="muted small">{f.kind === 'verbal' ? 'Record what was said straight away. If the person is in the client portal they are asked to confirm it in writing; until then it shows as unconfirmed. This protects you if the work is later disputed.' : 'Keep instructions that came by letter or email in the same register. Attach the letter or a screenshot of the email.'}</p>
      <div className="cost-grid2">
        <Field label="Given by">
          <select value={f.given_client_id} onChange={(e) => setF({ ...f, given_client_id: e.target.value })}>
            {data.portal_people.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.role})</option>)}
            <option value="">Someone else…</option>
          </select>
        </Field>
        <Field label={f.kind === 'verbal' ? 'Date given' : 'Date of the letter / email'}><input type="date" value={f.given_on} max={todayISO()} onChange={(e) => setF({ ...f, given_on: e.target.value })} /></Field>
        {other && <Field label="Name"><input value={f.given_by} onChange={(e) => setF({ ...f, given_by: e.target.value })} maxLength={120} /></Field>}
        {other && <Field label="Organisation / role" hint="Optional"><input value={f.given_org} onChange={(e) => setF({ ...f, given_org: e.target.value })} maxLength={160} placeholder="e.g. Architect, ABC Associates" /></Field>}
      </div>
      <InstructionFields f={f} setF={setF} data={data} />
      <Field label="Attachments" hint="Optional: photos, sketches, the letter or email"><input type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" onChange={async (e) => setFiles(await shrinkPhotos([...e.target.files]))} /></Field>
      <SignHere sign={sign} setSign={setSign} as="Recorded by (contractor)" />
    </Modal>
  );
}

function InstructionModal({ id, data, projectId, onClose, onChanged, onOpenRfi }) {
  const [x, setX] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(null); // ack | done | edit
  const [form, setForm] = useState({});
  const [files, setFiles] = useState([]);
  const [sign, setSign] = useState(false);
  const fileRef = useRef(null);
  const get = useCallback(() => api.get(`/api/instructions/${id}`).then(setX).catch((e) => setError(e.message)), [id]);
  useEffect(() => {
    get();
  }, [get]);
  if (!x) return <Modal title="Instruction" onClose={onClose}>{error ? <ErrorNote error={error} /> : <Spinner label="Loading…" />}</Modal>;
  const admin = data.role === 'admin';
  const run = async (fn, msg, close) => {
    setBusy(true);
    setError(null);
    try {
      const out = await fn();
      if (out?.code?.startsWith('SI-')) setX(out);
      setStep(null);
      setFiles([]);
      onChanged(msg, close);
      return out || true;
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const begin = (s, f = {}) => {
    setStep(s);
    setForm(f);
    setFiles([]);
  };
  const complete = () => {
    const fd = new FormData();
    fd.append('note', form.note || '');
    if (sign) fd.append('sign', 'true');
    for (const f of files) fd.append('files', f);
    return run(() => api.post(`/api/instructions/${x.id}/complete`, fd), `${x.code} marked as complied with.${x.kind === 'instruction' ? ' The issuer has been told.' : ''}`);
  };
  const fileLinks = (kind) => x.files.filter((f) => f.kind === kind).map((f) => <a key={f.id} className="file-chip" href={`/api/instructions/${x.id}/files/${f.id}`} target="_blank" rel="noreferrer">{f.original_name || 'File'}</a>);
  const from = x.kind === 'instruction' ? `${x.issued_by}${x.issued_role ? ` (${x.issued_role}${x.issued_org ? `, ${x.issued_org}` : ''})` : ''}, ${day(x.issued_at)}` : `${x.given_by}${x.given_org ? ` (${x.given_org})` : ''}, ${day(x.given_on)}${x.kind === 'verbal' ? ', verbally' : ', in writing'}`;
  const editable = x.kind !== 'instruction' && ['unconfirmed', 'disputed'].includes(x.status) && (admin || x.issued_user_id === data.me);
  const canComply = ['acknowledged', 'unconfirmed'].includes(x.status);

  const footer = step ? null : (
    <>
      <a className="btn ghost" href={`/api/instructions/${x.id}/pdf?inline=1`} target="_blank" rel="noreferrer">PDF</a>
      {editable && <button className="btn ghost" onClick={() => begin('edit', { title: x.title, description: x.description || '', category: x.category, location: x.location || '', required_by: x.required_by || '', activity_id: x.activity_id || '', urgent: x.urgent })}>Edit</button>}
      {admin && x.kind !== 'instruction' && x.open && <button className="btn ghost danger-text" disabled={busy} onClick={() => { const note = prompt('Why is it withdrawn? (optional)'); if (note !== null) run(() => api.post(`/api/instructions/${x.id}/withdraw`, { note }), `${x.code} withdrawn.`); }}>Withdraw</button>}
      {x.open && !x.rfi && <button className="btn ghost" disabled={busy} onClick={() => run(() => api.post(`/api/instructions/${x.id}/rfi`, {}), `Draft ${'RFI'} raised from ${x.code}. Finish the question and send it.`)}>Ask for clarification (RFI)</button>}
      {admin && data.costs && !x.variation && !['withdrawn', 'disputed'].includes(x.status) && <button className="btn ghost" disabled={busy} onClick={() => run(() => api.post(`/api/instructions/${x.id}/variation`, {}), `Draft variation raised from ${x.code}. Price it on the Cost control page, Variations tab.`)}>Raise a variation</button>}
      {admin && x.status === 'complied' && <button className="btn ghost" disabled={busy} onClick={() => run(() => api.post(`/api/instructions/${x.id}/reopen`, {}), `${x.code} reopened.`)}>Reopen</button>}
      {admin && x.status === 'issued' && <button className="btn primary" onClick={() => begin('ack', { response: 'proceed', note: '' })}>Acknowledge</button>}
      {canComply && x.status !== 'issued' && <button className="btn primary" onClick={() => begin('done', { note: '' })}>Mark complied</button>}
    </>
  );
  return (
    <Modal title={`${x.code} ${x.title}`} wide onClose={onClose} footer={footer}>
      <ErrorNote error={error} onClose={() => setError(null)} />
      <div className="row wrap gap app-meta">
        <span className={`status-tag ${x.overdue ? 'behind' : SI_TONE[x.status]}`}>{x.overdue ? `Overdue · ${x.status_label}` : x.status_label}</span>
        {x.urgent && <span className="badge urgent">Urgent</span>}
        <span className="muted small">{x.kind_label} · {x.category_label}</span>
      </div>
      {x.status === 'disputed' && <div className="note error"><span><b>Disputed:</b> {x.dispute_note}. Correct the record with Edit (they are asked again), or withdraw it.</span></div>}
      {x.status === 'withdrawn' && <div className="note"><span>Withdrawn by {x.withdrawn_by} on {day(x.withdrawn_at)}{x.withdrawn_note ? `: ${x.withdrawn_note}` : ''}. Not in force.</span></div>}
      {step === 'edit' ? (
        <div className="stack">
          <InstructionFields f={form} setF={setForm} data={data} />
          <p className="muted small">Saving removes any signatures; {x.status === 'disputed' ? 'the client is asked to confirm the corrected record.' : 'sign it again if needed.'}</p>
          <div className="row gap"><button className="btn primary" disabled={busy || !form.title?.trim()} onClick={() => run(() => api.put(`/api/instructions/${x.id}`, form), `${x.code} updated.`)}>Save</button><button className="btn ghost" onClick={() => setStep(null)}>Cancel</button></div>
        </div>
      ) : (
        <>
          <dl className="si-facts">
            <dt>{x.kind === 'instruction' ? 'Issued by' : 'Given by'}</dt><dd>{from}</dd>
            {x.kind !== 'instruction' && <><dt>Recorded by</dt><dd>{x.issued_by}, {day(x.issued_at)}</dd></>}
            {x.required_by && <><dt>Required by</dt><dd className={x.overdue ? 'bad-text' : ''}>{fmtDate(x.required_by)}</dd></>}
            {x.location && <><dt>Location</dt><dd>{x.location}</dd></>}
            {x.activity && <><dt>Programme task</dt><dd>{x.activity.name}</dd></>}
          </dl>
          <div className="si-text pre-wrap">{x.description || x.title}</div>
          {fileLinks('instruction').length > 0 && <p className="small row wrap gap">{fileLinks('instruction')}</p>}
          {x.open && <p className="small"><button className="link-btn" onClick={() => fileRef.current?.click()}>+ Add attachments</button><input ref={fileRef} type="file" multiple hidden accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => { const fd = new FormData(); for (const f of e.target.files) fd.append('files', f); run(() => api.post(`/api/instructions/${x.id}/files`, fd), 'Attachments added.'); e.target.value = ''; }} /></p>}
        </>
      )}
      {(x.ack_at || x.confirmed_at || x.complied_at || x.variation || x.rfi) && (
        <div className="si-timeline">
          {x.kind === 'instruction' && x.ack_at && <div className="small"><b>Acknowledged</b> by {x.ack_by}, {day(x.ack_at)}: {data.labels.responses[x.response] || 'proceeding'}{x.ack_note ? `. ${x.ack_note}` : ''}</div>}
          {x.confirmed_at && <div className="small good-text"><b>Confirmed in writing</b> by {x.confirmed_by}{x.confirmed_org ? ` (${x.confirmed_org})` : ''}, {day(x.confirmed_at)}</div>}
          {x.variation && <div className="small"><b>Variation</b> {x.variation.code} ({x.variation.status}): <Link to={`/projects/${projectId}/costs?tab=variations`}>open Cost control</Link></div>}
          {x.rfi && <div className="small"><b>RFI</b> <button className="link-btn" onClick={() => onOpenRfi?.(x.rfi.id)}>{x.rfi.code}</button> ({x.rfi.status === 'draft' ? 'draft, not sent' : x.rfi.status})</div>}
          {x.complied_at && <div className="small good-text"><b>Complied</b> {day(x.complied_at)} by {x.complied_by}{x.complied_note ? `: ${x.complied_note}` : ''}</div>}
          {fileLinks('complied').length > 0 && <p className="small row wrap gap">{fileLinks('complied')}</p>}
        </div>
      )}
      <SignedBy signatures={x.signatures} labels={{ issued: 'Issued by', recorded: 'Recorded by', acknowledged: 'Acknowledged by', confirmed: 'Confirmed by', complied: 'Complied with' }} />
      {x.status === 'unconfirmed' && <p className="muted small">Waiting for {x.given_client_id ? x.given_by : 'the client'} to confirm this in the client portal. You can go ahead with the work meanwhile.</p>}

      {step === 'ack' && (
        <div className="cert-form stack">
          <h3 className="no-margin">Acknowledge {x.code}</h3>
          <div className="segmented sm">
            {Object.entries(data.labels.responses).map(([k, l]) => <label key={k} className={form.response === k ? 'on' : ''}><input type="radio" checked={form.response === k} onChange={() => setForm({ ...form, response: k })} /> {l}</label>)}
          </div>
          <p className="muted small">{form.response === 'variation' ? 'You’ll carry out the instruction and expect it to change the price or time. Raise the variation from here next.' : form.response === 'rfi' ? 'You need more information before you can proceed. Raise an RFI from here next.' : 'You’ll carry out the instruction within the contract.'}</p>
          <Field label="Note to the issuer" hint="Optional"><textarea rows={2} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength={2000} /></Field>
          <SignHere sign={sign} setSign={setSign} as="Acknowledged by (contractor)" />
          <div className="row gap">
            <button className="btn primary" disabled={busy} onClick={() => run(() => api.post(`/api/instructions/${x.id}/acknowledge`, { ...form, sign }), `${x.code} acknowledged. The issuer has been told.`)}>{sign ? 'Sign and acknowledge' : 'Acknowledge'}</button>
            <button className="btn ghost" onClick={() => setStep(null)}>Cancel</button>
          </div>
        </div>
      )}
      {step === 'done' && (
        <div className="cert-form stack">
          <h3 className="no-margin">Complied with {x.code}</h3>
          <Field label="What was done" hint="Optional"><textarea rows={2} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength={2000} /></Field>
          <Field label="Photos" hint="Optional"><input type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setFiles([...e.target.files])} /></Field>
          <SignHere sign={sign} setSign={setSign} as="Complied with (contractor)" />
          <div className="row gap">
            <button className="btn primary" disabled={busy} onClick={complete}>{sign ? 'Sign and mark complied' : 'Mark complied'}</button>
            <button className="btn ghost" onClick={() => setStep(null)}>Cancel</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
