// Communication (Professional and Business): RFIs answered by the client's consultants in the portal, and the
// document register (revisions, transmittals with secure email links, optional sharing in the client portal).
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, fmtDate, todayISO } from '../api.js';
import { ErrorNote, Field, Modal, Spinner } from '../components/ui.jsx';
import { ActionsTab, MeetingsTab, NewMeetingModal } from './MeetingsPanels.jsx';
import { InstructionsTab } from './InstructionsPanel.jsx';

const RSTATUS = { draft: 'neutral', sent: 'risk', answered: 'ahead', closed: 'ahead' };
const IMPACT = { unknown: 'Not sure', yes: 'Yes', no: 'No' };
const day = (s) => (s ? fmtDate(s.slice(0, 10)) : '–');

export default function CommsPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = ['instructions', 'documents', 'transmittals', 'meetings', 'actions'].includes(params.get('tab')) ? params.get('tab') : 'rfis';
  const setTab = (t) => setParams(t === 'rfis' ? {} : { tab: t }, { replace: true });
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [blocked, setBlocked] = useState(null);
  const [notice, setNotice] = useState(null);
  const [openRfi, setOpenRfi] = useState(params.get('rfi') ? Number(params.get('rfi')) : null);
  const [openDoc, setOpenDoc] = useState(null);
  const [issue, setIssue] = useState(null);
  const [newMeeting, setNewMeeting] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api.get(`/api/projects/${id}/comms`));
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
        <nav className="crumbs"><Link to="/">Projects</Link> / <Link to={`/projects/${id}`}>Project</Link> / <span>Communication</span></nav>
        <section className="card upgrade-card">
          <h1 className="no-margin">RFIs and documents <span className="premium-tag">Pro</span></h1>
          <p>Send RFIs to the client's consultants and get answers in writing, keep one register of drawings and their revisions, and issue documents to anyone with a transmittal.</p>
          <p className="muted">{blocked}</p>
          <Link className="btn primary" to="/billing">See plans</Link>
        </section>
      </div>
    );
  }
  if (error && !data) return <ErrorNote error={error} />;
  if (!data) return <Spinner label="Loading…" />;
  const s = data.summary;
  const admin = data.role === 'admin';
  const changed = (msg, close, which) => {
    if (msg) setNotice(msg);
    load();
    if (close) which(null);
  };

  return (
    <div className="comms-page">
      <nav className="crumbs"><Link to="/">Projects</Link> / <Link to={`/projects/${id}`}>{data.project.name}</Link> / <span>Communication</span></nav>
      <div className="page-head">
        <div>
          <h1>Communication</h1>
          <p className="muted">Ask the consultants in writing, act on site instructions, keep the latest drawings in one place, run meetings and follow up every action.</p>
        </div>
        <div className="row gap wrap">
          {tab === 'rfis' && <a className="btn ghost" href={`/api/projects/${id}/rfis/register.pdf`}>RFI register PDF</a>}
          {admin && ['documents', 'transmittals'].includes(tab) && <button className="btn ghost" onClick={() => setOpenDoc('new')}>+ Document</button>}
          {['meetings', 'actions'].includes(tab) ? <button className="btn primary" onClick={() => setNewMeeting(true)}>+ Meeting</button> : tab === 'instructions' ? null : <button className="btn primary" onClick={() => setOpenRfi('new')}>+ RFI</button>}
        </div>
      </div>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {notice && <div className="note success"><span>{notice}</span><button className="icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss">✕</button></div>}

      {!['meetings', 'actions', 'instructions'].includes(tab) && <div className="kpi-row">
        <div className="stat"><div className="stat-label">Awaiting answer</div><div className="stat-value">{s.rfis_open}</div><div className="stat-sub">{s.rfis_draft} draft{s.rfis_draft === 1 ? '' : 's'} not sent</div></div>
        <div className="stat"><div className="stat-label">Overdue RFIs</div><div className={`stat-value ${s.rfis_overdue ? 'bad' : ''}`}>{s.rfis_overdue}</div><div className="stat-sub">past the date needed</div></div>
        <div className="stat"><div className="stat-label">Average response</div><div className="stat-value">{s.avg_response_days == null ? '–' : `${s.avg_response_days}d`}</div><div className="stat-sub">{s.rfis_answered} answered, to close</div></div>
        <div className="stat"><div className="stat-label">Documents</div><div className="stat-value">{s.documents}</div><div className="stat-sub">{s.transmittals} transmittal{s.transmittals === 1 ? '' : 's'} issued</div></div>
      </div>}

      <div className="segmented" role="tablist">
        {[['rfis', `RFIs (${data.rfis.length})`], ['instructions', `Instructions${data.instructions_open ? ` (${data.instructions_open})` : ''}`], ['documents', `Documents (${data.documents.length})`], ['transmittals', `Transmittals (${data.transmittals.length})`], ['meetings', 'Meetings'], ['actions', 'Actions']].map(([k, label]) => (
          <label key={k} className={tab === k ? 'on' : ''}><input type="radio" name="ctab" checked={tab === k} onChange={() => setTab(k)} /> {label}</label>
        ))}
      </div>

      {tab === 'rfis' && <RfiList data={data} onOpen={setOpenRfi} />}
      {tab === 'instructions' && <InstructionsTab projectId={id} setNotice={setNotice} initialOpen={params.get('si') ? Number(params.get('si')) : null} onOpenRfi={(rid) => { load(); setTab('rfis'); setOpenRfi(rid); }} />}
      {tab === 'documents' && <Documents data={data} admin={admin} onOpen={setOpenDoc} onIssue={setIssue} />}
      {tab === 'transmittals' && <Transmittals data={data} />}
      {tab === 'meetings' && <MeetingsTab projectId={id} onNew={() => setNewMeeting(true)} />}
      {tab === 'actions' && <ActionsTab projectId={id} setNotice={setNotice} />}
      {newMeeting && <NewMeetingModal projectId={id} onClose={() => setNewMeeting(false)} />}

      {openRfi && <RfiModal id={openRfi === 'new' ? null : openRfi} data={data} projectId={id} onClose={() => setOpenRfi(null)} onChanged={(m, c) => changed(m, c, setOpenRfi)} onCreated={(rid) => { load(); setOpenRfi(rid); }} />}
      {openDoc && <DocumentModal id={openDoc === 'new' ? null : openDoc} data={data} projectId={id} onClose={() => setOpenDoc(null)} onChanged={(m, c) => changed(m, c, setOpenDoc)} onIssue={(ids) => { setOpenDoc(null); setIssue(ids); }} />}
      {issue && <TransmittalModal revisionIds={issue} data={data} projectId={id} onClose={() => setIssue(null)} onSent={(m) => { setIssue(null); setNotice(m); load(); setTab('transmittals'); }} />}
    </div>
  );
}

// ------------------------------------------------------------------ RFIs
function RfiList({ data, onOpen }) {
  return (
    <section className="card">
      {data.rfis.length === 0 ? (
        <p className="muted">No RFIs yet. When the drawings or specification leave a question open, raise an RFI and send it to the consultants: the answer is then on record.</p>
      ) : (
        <div className="risk-list">
          {data.rfis.map((r) => (
            <button key={r.id} className="risk-row" onClick={() => onOpen(r.id)}>
              <span className={`status-tag ${r.overdue ? 'behind' : RSTATUS[r.status]}`}>{r.overdue ? 'Overdue' : data.labels.rfi_status[r.status]}</span>
              <span className="risk-main">
                <b>{r.code} {r.subject}</b>
                <span className="muted small">{[data.labels.disciplines[r.discipline], r.location, r.activity?.name, `raised by ${r.raised_by}`].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="small muted nowrap">
                {r.status === 'sent' ? (r.needed_by ? `Needed ${fmtDate(r.needed_by)}` : `${r.days_open}d open`) : r.answered_at ? `Answered ${day(r.answered_at)}` : 'Not sent'}
              </span>
            </button>
          ))}
        </div>
      )}
      {!data.consultants.length && (
        <p className="muted small">RFIs are answered by the client's consultants in the client portal. Invite the architect or engineer on the <Link to={`/projects/${data.project.id}/clients`}>Client portal</Link> page with the <b>Consultant</b> role. You can also record answers you get by email or at a site meeting.</p>
      )}
    </section>
  );
}

function RfiModal({ id, data, projectId, onClose, onCreated, onChanged }) {
  const blank = { subject: '', question: '', discipline: 'architectural', location: '', activity_id: '', needed_by: '', cost_impact: 'unknown', time_impact: 'unknown', document_ids: [], files: [], documents: [], status: 'draft' };
  const [r, setR] = useState(id ? null : blank);
  const [files, setFiles] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState(null);
  const [reopen, setReopen] = useState(null);
  const fileRef = useRef(null);
  const ansRef = useRef(null);
  const shape = (x) => ({ ...x, activity_id: x.activity_id || '', needed_by: x.needed_by || '', location: x.location || '', document_ids: x.documents.map((d) => d.id) });
  useEffect(() => {
    if (id) api.get(`/api/rfis/${id}`).then((x) => setR(shape(x))).catch((e) => setError(e.message));
  }, [id]);
  if (!r) return <Modal title="RFI" onClose={onClose}>{error ? <ErrorNote error={error} /> : <Spinner label="Loading…" />}</Modal>;
  const admin = data.role === 'admin';
  const draft = r.status === 'draft';
  const canEdit = draft && (!r.id || admin || r.user_id === data.me);
  const set = (k) => (e) => setR({ ...r, [k]: e.target.value });
  const run = async (fn, msg, close) => {
    setBusy(true);
    setError(null);
    try {
      const out = await fn();
      if (out?.code?.startsWith('RFI')) setR(shape(out));
      onChanged(msg, close);
      return out || true;
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const fields = { subject: r.subject, question: r.question, discipline: r.discipline, location: r.location, activity_id: r.activity_id, needed_by: r.needed_by, cost_impact: r.cost_impact, time_impact: r.time_impact };
  const save = async () => {
    if (r.id) return api.put(`/api/rfis/${r.id}`, { ...fields, document_ids: r.document_ids });
    const fd = new FormData();
    Object.entries(fields).forEach(([k, v]) => fd.append(k, v ?? ''));
    fd.append('document_ids', r.document_ids.join(','));
    for (const f of files) fd.append('files', f);
    const out = await api.post(`/api/projects/${projectId}/rfis`, fd);
    setFiles([]);
    onCreated(out.id);
    return out;
  };
  const addFiles = (list) => {
    if (!r.id) return setFiles([...files, ...list]);
    const fd = new FormData();
    for (const f of list) fd.append('files', f);
    run(() => api.post(`/api/rfis/${r.id}/files`, fd), 'Attachments added.');
  };
  const recordAnswer = () => {
    const fd = new FormData();
    fd.append('answer', answer.answer);
    fd.append('by', answer.by);
    fd.append('org', answer.org);
    for (const f of answer.files) fd.append('files', f);
    return run(() => api.post(`/api/rfis/${r.id}/answer`, fd), `${r.code} answer recorded.`).then((ok) => ok && setAnswer(null));
  };
  const qFiles = r.files.filter((f) => f.kind === 'question');
  const aFiles = r.files.filter((f) => f.kind === 'answer');
  const fileLinks = (list) => list.map((f) => <a key={f.id} className="file-chip" href={`/api/rfis/${r.id}/files/${f.id}`} target="_blank" rel="noreferrer">{f.original_name || 'File'}</a>);

  const footer = (
    <>
      {r.id && draft && canEdit && <button className="btn ghost danger-text" disabled={busy} onClick={() => confirm(`Delete ${r.code}?`) && run(() => api.del(`/api/rfis/${r.id}`), 'RFI deleted.', true)}>Delete</button>}
      {r.id && admin && r.status === 'sent' && !answer && <button className="btn ghost" disabled={busy} onClick={() => setAnswer({ answer: '', by: data.consultants[0]?.name || '', org: '', files: [] })}>Record an answer</button>}
      {r.id && admin && ['answered', 'closed'].includes(r.status) && !reopen && <button className="btn ghost" disabled={busy} onClick={() => setReopen({ note: '' })}>Ask again</button>}
      {r.id && admin && r.status === 'answered' && data.costs && !r.variation && <button className="btn ghost" disabled={busy} onClick={() => run(() => api.post(`/api/rfis/${r.id}/variation`, {}), 'Draft variation raised. Price it on the Cost control page, Variations tab.')}>Raise a variation</button>}
      {r.id && admin && r.status === 'answered' && <button className="btn primary" disabled={busy} onClick={() => run(() => api.post(`/api/rfis/${r.id}/close`, {}), `${r.code} closed.`)}>Close RFI</button>}
      {canEdit && <button className={`btn ${r.id && admin ? 'ghost' : 'primary'}`} disabled={busy || !r.subject.trim() || !r.question.trim()} onClick={() => run(save, r.id ? 'RFI saved.' : 'RFI saved as a draft.')}>{r.id ? 'Save' : 'Save draft'}</button>}
      {r.id && draft && admin && (
        <button className="btn primary" disabled={busy} onClick={async () => {
          const ok = await run(save, null);
          if (!ok) return;
          const out = await run(() => api.post(`/api/rfis/${r.id}/send`, {}), null);
          if (out) onChanged(data.consultants.length ? `${r.code} sent. ${out.emailed} consultant${out.emailed === 1 ? '' : 's'} emailed.` : `${r.code} marked as sent. Invite a consultant to the client portal so they can answer it, or record the answer yourself.`);
        }}>Send to consultants</button>
      )}
    </>
  );

  return (
    <Modal title={r.id ? `${r.code} ${r.subject}` : 'New RFI'} wide onClose={onClose} footer={footer}>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {r.id && (
        <div className="row wrap gap app-meta">
          <span className={`status-tag ${r.overdue ? 'behind' : RSTATUS[r.status]}`}>{r.overdue ? 'Overdue' : data.labels.rfi_status[r.status]}</span>
          <span className="muted small">Raised by {r.raised_by}{r.sent_at ? ` · sent ${day(r.sent_at)}` : ''}{r.status === 'sent' && r.days_open != null ? ` · ${r.days_open} days open` : ''}</span>
          {r.variation && <span className="small">Variation raised: <b>{r.variation.code}</b></span>}
        </div>
      )}
      <fieldset className="var-fields" disabled={!canEdit}>
        <Field label="Subject"><input value={r.subject} onChange={set('subject')} maxLength={200} placeholder="e.g. Lintel size over the lobby opening" /></Field>
        <Field label="Question" hint="Be specific: what's unclear, where, and what you propose"><textarea rows={4} value={r.question} onChange={set('question')} maxLength={6000} placeholder="e.g. Drawing S-201 shows a 2.4 m opening at grid C/3 but no lintel. Please confirm the lintel size, or approve a 225 x 300 mm RC lintel as proposed." /></Field>
        <div className="cost-grid2">
          <Field label="Discipline"><select value={r.discipline} onChange={set('discipline')}>{Object.entries(data.labels.disciplines).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Answer needed by"><input type="date" min={draft ? todayISO() : undefined} value={r.needed_by} onChange={set('needed_by')} /></Field>
          <Field label="Location"><input value={r.location} onChange={set('location')} maxLength={160} placeholder="e.g. Ground floor, grid C/3" /></Field>
          <Field label="Programme task"><select value={r.activity_id} onChange={set('activity_id')}><option value="">–</option>{data.activities.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
          <Field label="Could it change the cost?"><select value={r.cost_impact} onChange={set('cost_impact')}>{Object.entries(IMPACT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Could it delay the work?"><select value={r.time_impact} onChange={set('time_impact')}>{Object.entries(IMPACT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        </div>
        {canEdit && data.documents.length > 0 && (
          <Field label="Drawings and documents it refers to">
            <div className="doc-picks">
              {data.documents.map((d) => (
                <label key={d.id} className="check small">
                  <input type="checkbox" checked={r.document_ids.includes(d.id)} onChange={(e) => setR({ ...r, document_ids: e.target.checked ? [...r.document_ids, d.id] : r.document_ids.filter((x) => x !== d.id) })} />
                  <span><b>{d.doc_number}</b> {d.title}</span>
                </label>
              ))}
            </div>
          </Field>
        )}
      </fieldset>
      {!canEdit && r.documents.length > 0 && <p className="small">Refers to: {r.documents.map((d) => d.current ? <a key={d.id} className="file-chip" href={`/api/revisions/${d.current.id}/file`} target="_blank" rel="noreferrer">{d.doc_number} rev {d.current.rev}</a> : <span key={d.id} className="file-chip">{d.doc_number}</span>)}</p>}
      <div className="var-files">
        <b className="small">Sketches and photos</b>
        <div className="row wrap gap">
          {fileLinks(qFiles)}
          {files.map((f, k) => <span key={k} className="file-chip">{f.name}</span>)}
          {r.status !== 'closed' && (!r.id || canEdit || admin) && r.status !== 'answered' && (
            <>
              <input ref={fileRef} type="file" hidden multiple accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => { addFiles([...e.target.files]); e.target.value = ''; }} />
              <button className="btn ghost sm" disabled={busy} onClick={() => fileRef.current?.click()}>+ Attach PDF or photo</button>
            </>
          )}
          {!qFiles.length && !files.length && r.status !== 'draft' && <span className="muted small">None</span>}
        </div>
      </div>
      {r.answer && (
        <div className="var-tasks rfi-answer">
          <b>Answer</b>
          <p style={{ whiteSpace: 'pre-line' }}>{r.answer}</p>
          <p className="muted small">{r.answered_by}{r.answered_org ? `, ${r.answered_org}` : ''} · {day(r.answered_at)} · {r.answer_method === 'portal' ? 'answered in the client portal' : 'recorded by the contractor'}{r.response_days != null ? ` · ${r.response_days} day${r.response_days === 1 ? '' : 's'} to answer` : ''}</p>
          {aFiles.length > 0 && <div className="row wrap gap">{fileLinks(aFiles)}</div>}
          {r.status === 'answered' && admin && (r.cost_impact !== 'no' || r.time_impact !== 'no') && data.costs && !r.variation && <p className="muted small">If the answer changes the work, raise a variation from it so the cost and time are agreed.</p>}
        </div>
      )}
      {answer && (
        <div className="var-tasks">
          <b>Record the answer</b>
          <p className="muted small">For answers you got by email, by letter or at a site meeting.</p>
          <Field label="Answer"><textarea rows={3} value={answer.answer} onChange={(e) => setAnswer({ ...answer, answer: e.target.value })} maxLength={6000} /></Field>
          <div className="cost-grid2">
            <Field label="Answered by"><input value={answer.by} onChange={(e) => setAnswer({ ...answer, by: e.target.value })} maxLength={120} /></Field>
            <Field label="Organisation"><input value={answer.org} onChange={(e) => setAnswer({ ...answer, org: e.target.value })} maxLength={160} placeholder="e.g. Adeyemi Architects" /></Field>
          </div>
          <div className="row wrap gap">
            {answer.files.map((f, k) => <span key={k} className="file-chip">{f.name}</span>)}
            <input ref={ansRef} type="file" hidden multiple accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => { setAnswer({ ...answer, files: [...answer.files, ...e.target.files] }); e.target.value = ''; }} />
            <button className="btn ghost sm" onClick={() => ansRef.current?.click()}>+ Attach the email or sketch</button>
            <span className="spacer" />
            <button className="btn ghost sm" onClick={() => setAnswer(null)}>Cancel</button>
            <button className="btn primary sm" disabled={busy || !answer.answer.trim() || !answer.by.trim()} onClick={recordAnswer}>Save answer</button>
          </div>
        </div>
      )}
      {reopen && (
        <div className="var-tasks">
          <b>Ask again</b>
          <p className="muted small">The RFI goes back to the consultants. The earlier answer is kept with the question.</p>
          <Field label="What's still unclear?"><textarea rows={2} value={reopen.note} onChange={(e) => setReopen({ note: e.target.value })} maxLength={2000} /></Field>
          <div className="row gap"><span className="spacer" /><button className="btn ghost sm" onClick={() => setReopen(null)}>Cancel</button><button className="btn primary sm" disabled={busy || !reopen.note.trim()} onClick={() => run(() => api.post(`/api/rfis/${r.id}/reopen`, reopen), `${r.code} sent back to the consultants.`).then((ok) => ok && setReopen(null))}>Send back</button></div>
        </div>
      )}
      {draft && r.id && admin && <p className="muted small">{data.consultants.length ? `Sending emails ${data.consultants.map((c) => c.name).join(', ')}, who answer in the client portal.` : 'No consultant is invited to this project’s client portal yet, so nobody will be emailed.'}</p>}
      {draft && r.id && !admin && <p className="muted small">An admin checks and sends RFIs to the consultants.</p>}
    </Modal>
  );
}

// ------------------------------------------------------------------ documents
function Documents({ data, admin, onOpen, onIssue }) {
  const [sel, setSel] = useState([]);
  const [q, setQ] = useState('');
  const list = data.documents.filter((d) => !q || `${d.doc_number} ${d.title}`.toLowerCase().includes(q.toLowerCase()));
  const groups = Object.keys(data.labels.disciplines).map((k) => [k, list.filter((d) => d.discipline === k)]).filter(([, l]) => l.length);
  return (
    <section className="card">
      {data.documents.length === 0 ? (
        <p className="muted">No documents yet. {admin ? 'Add the drawings, specifications and permits you work from, then upload new revisions as they come: older ones are marked superseded automatically.' : 'Your admins add drawings and documents here.'}</p>
      ) : (
        <>
          <div className="row wrap gap">
            <input className="grow" placeholder="Search by number or title" value={q} onChange={(e) => setQ(e.target.value)} />
            {admin && <button className="btn primary" disabled={!sel.length} onClick={() => onIssue(sel)}>Issue {sel.length || ''} selected</button>}
          </div>
          {groups.map(([k, l]) => (
            <div key={k} className="doc-group">
              <h3>{data.labels.disciplines[k]}</h3>
              <div className="table-wrap">
                <table className="table doc-table">
                  <thead><tr>{admin && <th></th>}<th>Number</th><th>Title</th><th>Rev</th><th>Status</th><th>Issued</th><th></th></tr></thead>
                  <tbody>
                    {l.map((d) => (
                      <tr key={d.id}>
                        {admin && <td><input type="checkbox" aria-label={`Select ${d.doc_number}`} disabled={!d.current} checked={sel.includes(d.current?.id)} onChange={(e) => setSel(e.target.checked ? [...sel, d.current.id] : sel.filter((x) => x !== d.current.id))} /></td>}
                        <td className="nowrap"><b>{d.doc_number}</b></td>
                        <td>{d.title}{d.shared_portal && <span className="badge sm">in portal</span>}<div className="muted small">{data.labels.doc_types[d.type]}{d.revisions.length > 1 ? ` · ${d.revisions.length} revisions` : ''}</div></td>
                        <td>{d.current?.rev || '–'}</td>
                        <td className="small">{d.current ? data.labels.doc_status[d.current.status] : '–'}</td>
                        <td className="small nowrap">{d.current ? fmtDate(d.current.issue_date) : '–'}</td>
                        <td className="nowrap">
                          {d.current && <a className="btn ghost sm" href={`/api/revisions/${d.current.id}/file`} target="_blank" rel="noreferrer">Open</a>}
                          <button className="btn ghost sm" onClick={() => onOpen(d.id)}>Details</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

function DocumentModal({ id, data, projectId, onClose, onChanged, onIssue }) {
  const doc = id ? data.documents.find((d) => d.id === id) : null;
  const admin = data.role === 'admin';
  const [f, setF] = useState(doc ? { doc_number: doc.doc_number, title: doc.title, discipline: doc.discipline, type: doc.type, shared_portal: doc.shared_portal } : { doc_number: '', title: '', discipline: 'architectural', type: 'drawing', shared_portal: false });
  const [rev, setRev] = useState(doc ? null : { rev: 'A', status: 'construction', issue_date: todayISO(), notes: '', file: null });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  if (id && !doc) return null;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const setR = (k) => (e) => setRev({ ...rev, [k]: e.target.value });
  const run = async (fn, msg, close) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onChanged(msg, close);
      return true;
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const upload = () => {
    const fd = new FormData();
    if (!doc) Object.entries(f).forEach(([k, v]) => fd.append(k, v));
    ['rev', 'status', 'issue_date', 'notes'].forEach((k) => fd.append(k, rev[k]));
    fd.append('file', rev.file);
    return run(() => api.post(doc ? `/api/documents/${doc.id}/revisions` : `/api/projects/${projectId}/documents`, fd), doc ? `Revision ${rev.rev} added. Earlier revisions are marked superseded.` : `${f.doc_number} added to the register.`, !doc).then((ok) => ok && setRev(null));
  };
  const revForm = rev && (
    <div className={doc ? 'var-tasks' : ''}>
      {doc && <b>New revision</b>}
      <div className="cost-grid2">
        <Field label="Revision"><input value={rev.rev} onChange={setR('rev')} maxLength={12} placeholder="e.g. C2" /></Field>
        <Field label="Status"><select value={rev.status} onChange={setR('status')}>{Object.entries(data.labels.doc_status).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Issue date"><input type="date" value={rev.issue_date} onChange={setR('issue_date')} /></Field>
        <Field label="File">
          <div className="row gap">
            <input ref={fileRef} type="file" hidden accept=".pdf,.dwg,.dxf,.doc,.docx,.xls,.xlsx,image/*" onChange={(e) => setRev({ ...rev, file: e.target.files[0] || null })} />
            <button className="btn ghost sm" type="button" onClick={() => fileRef.current?.click()}>{rev.file ? 'Change file' : 'Choose file'}</button>
            {rev.file && <span className="small">{rev.file.name}</span>}
          </div>
        </Field>
      </div>
      <Field label="What changed?" hint="Optional"><input value={rev.notes} onChange={setR('notes')} maxLength={1000} placeholder="e.g. Lintel added at grid C/3 (RFI-004)" /></Field>
      {doc && <div className="row gap"><span className="spacer" /><button className="btn ghost sm" onClick={() => setRev(null)}>Cancel</button><button className="btn primary sm" disabled={busy || !rev.rev.trim() || !rev.file} onClick={upload}>Upload revision</button></div>}
    </div>
  );
  const footer = !doc ? (
    <button className="btn primary" disabled={busy || !f.doc_number.trim() || !f.title.trim() || !rev.rev.trim() || !rev.file} onClick={upload}>Add document</button>
  ) : admin ? (
    <>
      <button className="btn ghost danger-text" disabled={busy} onClick={() => confirm(`Delete ${doc.doc_number} and all its revisions?`) && run(() => api.del(`/api/documents/${doc.id}`), 'Document deleted.', true)}>Delete</button>
      {doc.current && <button className="btn ghost" onClick={() => onIssue([doc.current.id])}>Issue</button>}
      {!rev && <button className="btn ghost" onClick={() => setRev({ rev: '', status: 'construction', issue_date: todayISO(), notes: '', file: null })}>New revision</button>}
      <button className="btn primary" disabled={busy || !f.doc_number.trim() || !f.title.trim()} onClick={() => run(() => api.put(`/api/documents/${doc.id}`, f), 'Document saved.')}>Save</button>
    </>
  ) : null;
  return (
    <Modal title={doc ? `${doc.doc_number} ${doc.title}` : 'Add a document'} wide onClose={onClose} footer={footer}>
      <ErrorNote error={error} onClose={() => setError(null)} />
      <fieldset className="var-fields" disabled={!admin}>
        <div className="cost-grid2">
          <Field label="Number"><input value={f.doc_number} onChange={set('doc_number')} maxLength={40} placeholder="e.g. A-101" /></Field>
          <Field label="Title"><input value={f.title} onChange={set('title')} maxLength={200} placeholder="e.g. Ground floor plan" /></Field>
          <Field label="Discipline"><select value={f.discipline} onChange={set('discipline')}>{Object.entries(data.labels.disciplines).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Type"><select value={f.type} onChange={set('type')}>{Object.entries(data.labels.doc_types).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        </div>
        <label className="check">
          <input type="checkbox" checked={f.shared_portal} onChange={(e) => setF({ ...f, shared_portal: e.target.checked })} />
          <span><b>Show the current revision in the client portal</b><br /><span className="muted small">Everyone invited to the project's portal can open it.</span></span>
        </label>
      </fieldset>
      {!doc && revForm}
      {doc && (
        <>
          {revForm}
          <div className="var-tasks">
            <b>Revisions</b>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Rev</th><th>Status</th><th>Issued</th><th>Notes</th><th></th></tr></thead>
                <tbody>
                  {doc.revisions.map((v) => (
                    <tr key={v.id} className={v.superseded_at ? 'muted' : ''}>
                      <td><b>{v.rev}</b>{v.superseded_at ? <div className="small warn-text">Superseded</div> : <div className="small good-text">Current</div>}</td>
                      <td className="small">{data.labels.doc_status[v.status]}</td>
                      <td className="small nowrap">{fmtDate(v.issue_date)}<div className="muted">{v.uploaded_by}</div></td>
                      <td className="small">{v.notes || '–'}</td>
                      <td><a className="btn ghost sm" href={`/api/revisions/${v.id}/file`} target="_blank" rel="noreferrer">Open</a></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------ transmittals
function TransmittalModal({ revisionIds, data, projectId, onClose, onSent }) {
  const items = data.documents.flatMap((d) => d.revisions.filter((v) => revisionIds.includes(v.id)).map((v) => ({ ...v, doc: d })));
  const [f, setF] = useState({ subject: items.length === 1 ? `${items[0].doc.doc_number} rev ${items[0].rev}` : `${items.length} documents for construction`, note: '' });
  const [team, setTeam] = useState([]);
  const [portal, setPortal] = useState(data.portal_people.filter((c) => c.role !== 'client').map((c) => c.id));
  const [ext, setExt] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [links, setLinks] = useState(null);
  const toggle = (list, setList, v) => setList(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const count = team.length + portal.length + ext.filter((x) => x.email.trim()).length;
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await api.post(`/api/projects/${projectId}/transmittals`, {
        subject: f.subject,
        note: f.note,
        revision_ids: revisionIds,
        recipients: [...team.map((id) => ({ type: 'team', id })), ...portal.map((id) => ({ type: 'client', id })), ...ext.filter((x) => x.email.trim()).map((x) => ({ type: 'external', ...x }))],
      });
      if (out.links.length) setLinks(out);
      else onSent(`${out.code} issued. ${out.emailed} ${out.emailed === 1 ? 'person' : 'people'} emailed a secure link.`);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (links) {
    return (
      <Modal title={`${links.code} issued`} wide onClose={() => onSent(`${links.code} issued.`)} footer={<button className="btn primary" onClick={() => onSent(`${links.code} issued.`)}>Done</button>}>
        <p>Email isn't set up, so send each person their own link (it works for 90 days, no login needed):</p>
        {links.links.map((l) => <Field key={l.email} label={`${l.name} (${l.email})`}><input readOnly value={l.url} onFocus={(e) => e.target.select()} /></Field>)}
      </Modal>
    );
  }
  return (
    <Modal title="Issue documents" wide onClose={onClose} footer={<button className="btn primary" disabled={busy || !count || !f.subject.trim()} onClick={send}>Issue to {count} {count === 1 ? 'person' : 'people'}</button>}>
      <ErrorNote error={error} onClose={() => setError(null)} />
      <ul className="small doc-issue-list">{items.map((v) => <li key={v.id}><b>{v.doc.doc_number}</b> rev {v.rev}: {v.doc.title}{v.superseded_at && <span className="warn-text"> (superseded)</span>}</li>)}</ul>
      <Field label="Subject"><input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} maxLength={200} /></Field>
      <Field label="Cover note" hint="Optional"><textarea rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} maxLength={2000} placeholder="e.g. Revised structural drawings following RFI-004. Please use these for the first-floor slab." /></Field>
      <div className="cost-grid2">
        <Field label="Your team">
          <div className="doc-picks">{data.team.map((u) => <label key={u.id} className="check small"><input type="checkbox" checked={team.includes(u.id)} onChange={() => toggle(team, setTeam, u.id)} /><span>{u.name}</span></label>)}</div>
        </Field>
        <Field label="Client portal">
          <div className="doc-picks">
            {data.portal_people.length ? data.portal_people.map((c) => <label key={c.id} className="check small"><input type="checkbox" checked={portal.includes(c.id)} onChange={() => toggle(portal, setPortal, c.id)} /><span>{c.name} <span className="muted">({c.role})</span></span></label>) : <span className="muted small">Nobody invited yet</span>}
          </div>
        </Field>
      </div>
      <Field label="Others (subcontractors, suppliers, authorities)" hint="They get a secure link by email, no login needed">
        {ext.map((x, k) => (
          <div key={k} className="row gap ext-row">
            <input placeholder="Name" value={x.name} onChange={(e) => setExt(ext.map((y, j) => (j === k ? { ...y, name: e.target.value } : y)))} maxLength={120} />
            <input placeholder="Email" type="email" value={x.email} onChange={(e) => setExt(ext.map((y, j) => (j === k ? { ...y, email: e.target.value } : y)))} />
            <input placeholder="Company" value={x.company} onChange={(e) => setExt(ext.map((y, j) => (j === k ? { ...y, company: e.target.value } : y)))} maxLength={120} />
            <button className="icon-btn" aria-label="Remove" onClick={() => setExt(ext.filter((_, j) => j !== k))}>✕</button>
          </div>
        ))}
        <button className="btn ghost sm" onClick={() => setExt([...ext, { name: '', email: '', company: '' }])}>+ Add someone</button>
      </Field>
    </Modal>
  );
}

function Transmittals({ data }) {
  if (!data.transmittals.length) return <section className="card"><p className="muted">No transmittals yet. Select documents on the Documents tab and issue them: everyone gets an email with a secure link, and this log shows who was sent what and whether they opened it.</p></section>;
  return (
    <section className="card">
      <div className="risk-list">
        {data.transmittals.map((t) => (
          <details key={t.id} className="tr-row">
            <summary>
              <b>{t.code}</b> {t.subject}
              <span className="muted small"> · {day(t.created_at)} · {t.items.length} document{t.items.length === 1 ? '' : 's'} · {t.recipients.length} recipient{t.recipients.length === 1 ? '' : 's'} · {t.recipients.filter((r) => r.opened_at).length} opened</span>
            </summary>
            {t.note && <p className="small" style={{ whiteSpace: 'pre-line' }}>{t.note}</p>}
            <div className="cost-grid2">
              <ul className="small">{t.items.map((i) => <li key={i.id}><a href={`/api/revisions/${i.id}/file`} target="_blank" rel="noreferrer">{i.doc_number} rev {i.rev}</a> {i.title}</li>)}</ul>
              <ul className="small">{t.recipients.map((r) => <li key={r.id}>{r.name}{r.company ? ` (${r.company})` : ''} <span className="muted">{r.email}</span> · {r.opened_at ? <span className="good-text">opened {day(r.opened_at)}</span> : r.emailed ? <span className="muted">emailed, not opened</span> : <span className="warn-text">not emailed</span>}</li>)}</ul>
            </div>
            <p className="muted small">Issued by {t.sent_by}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
