// Health and safety incident log (Risks page, Safety tab). Anyone reports incidents from site with photos;
// admins record the investigation (root cause, corrective action) and close them.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, fmtDate, todayISO } from '../api.js';
import { ErrorNote, Field, Modal, Spinner } from '../components/ui.jsx';
import { shrinkPhotos } from '../images.js';

const SEV = { near_miss: 'low', property: 'medium', environmental: 'medium', first_aid: 'medium', medical: 'high', dangerous: 'critical', lost_time: 'critical' };

export default function SafetyPanel({ projectId, meta, setNotice, onRiskRaised }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);
  const load = useCallback(() => api.get(`/api/projects/${projectId}/incidents`).then(setData).catch((e) => setError(e.message)), [projectId]);
  useEffect(() => {
    load();
  }, [load]);
  if (error && !data) return <ErrorNote error={error} />;
  if (!data) return <Spinner label="Loading incidents…" />;
  const s = data.stats;
  return (
    <>
      <div className="kpi-row">
        <div className="stat"><div className="stat-label">Days since a lost-time injury</div><div className="stat-value good">{s.days_since_lti ?? '–'}</div><div className="stat-sub">{s.since_lti_from === 'last_lti' ? 'since the last one' : s.since_lti_from === 'start' ? 'since the project started' : 'set a project start date'}</div></div>
        <div className="stat"><div className="stat-label">Incidents this month</div><div className={`stat-value ${s.this_month ? 'bad' : ''}`}>{s.this_month}</div><div className="stat-sub">{s.total} in total</div></div>
        <div className="stat"><div className="stat-label">Near misses</div><div className="stat-value">{s.by_type.near_miss}</div><div className="stat-sub">reporting them prevents injuries</div></div>
        <div className="stat"><div className="stat-label">Open investigations</div><div className={`stat-value ${s.open ? 'bad' : ''}`}>{s.open}</div><div className="stat-sub">root cause and action to record</div></div>
      </div>
      <section className="card">
        <div className="row between wrap gap">
          <div>
            <h2 className="no-margin">Safety incidents</h2>
            <p className="muted small">Report every incident and near miss the same day, with photos. Injuries and dangerous occurrences alert your admins straight away.</p>
          </div>
          <button className="btn primary" onClick={() => setOpen('new')}>+ Report incident</button>
        </div>
        {data.incidents.length === 0 ? (
          <p className="muted">No incidents recorded. Keep it that way.</p>
        ) : (
          <div className="risk-list">
            {data.incidents.map((i) => (
              <button key={i.id} className={`risk-row ${i.status}`} onClick={() => setOpen(i.id)}>
                <span className={`rating-pill ${SEV[i.type]}`}>{data.types[i.type].split(' ')[0]}</span>
                <span className="risk-main">
                  <b>{i.code} {data.types[i.type]}</b>
                  <span className="small">{i.description.slice(0, 140)}</span>
                  <span className="muted small">{[fmtDate(i.date) + (i.time ? ` ${i.time}` : ''), i.location, `reported by ${i.reported_by}`, i.photos.length ? `${i.photos.length} photo${i.photos.length === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ')}</span>
                </span>
                <span className={`small nowrap ${i.status === 'open' ? 'warn-text' : 'good-text'}`}>{i.status === 'open' ? (i.root_cause ? 'Investigated' : 'Open') : 'Closed'}</span>
              </button>
            ))}
          </div>
        )}
      </section>
      {open && <IncidentModal id={open === 'new' ? null : open} projectId={projectId} types={data.types} admin={meta.role === 'admin'} me={meta.me} onClose={() => setOpen(null)} onChanged={(msg, close) => { if (msg) setNotice(msg); load(); if (close) setOpen(null); }} onCreated={(iid) => setOpen(iid)} onRiskRaised={onRiskRaised} />}
    </>
  );
}

function IncidentModal({ id, projectId, types, admin, me, onClose, onChanged, onCreated, onRiskRaised }) {
  const now = new Date();
  const [i, setI] = useState(id ? null : { type: 'near_miss', date: todayISO(), time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`, location: '', description: '', people: '', injury: '', days_lost: '', immediate_action: '', photos: [], status: 'open' });
  const [files, setFiles] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  useEffect(() => {
    if (id) api.get(`/api/incidents/${id}`).then((x) => setI({ ...x, days_lost: x.days_lost ?? '', root_cause: x.root_cause || '', corrective_action: x.corrective_action || '' })).catch((e) => setError(e.message));
  }, [id]);
  const run = async (fn, msg, close) => {
    setBusy(true);
    setError(null);
    try {
      const out = await fn();
      if (out?.id && out.code?.startsWith('INC')) setI({ ...out, days_lost: out.days_lost ?? '', root_cause: out.root_cause || '', corrective_action: out.corrective_action || '' });
      onChanged(msg, close);
      return out;
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (!i) return <Modal title="Incident" onClose={onClose}>{error ? <ErrorNote error={error} /> : <Spinner label="Loading…" />}</Modal>;
  const closed = i.status === 'closed';
  const canEdit = !closed && (!i.id || admin || i.user_id === me);
  const set = (k) => (e) => setI({ ...i, [k]: e.target.value });
  const injury = ['first_aid', 'medical', 'lost_time'].includes(i.type);
  const fields = () => ({ type: i.type, date: i.date, time: i.time || '', location: i.location || '', description: i.description, people: i.people || '', injury: i.injury || '', days_lost: i.days_lost, immediate_action: i.immediate_action || '' });
  const save = async () => {
    if (!i.id) {
      const fd = new FormData();
      Object.entries(fields()).forEach(([k, v]) => fd.append(k, v ?? ''));
      for (const f of files) fd.append('photos', f);
      const out = await api.post(`/api/projects/${projectId}/incidents`, fd);
      setFiles([]);
      onCreated(out.id);
      return out;
    }
    return api.put(`/api/incidents/${i.id}`, { ...fields(), ...(admin ? { root_cause: i.root_cause, corrective_action: i.corrective_action } : {}) });
  };
  const addPhotos = (list) => {
    if (!i.id) return setFiles([...files, ...list]);
    const fd = new FormData();
    for (const f of list) fd.append('photos', f);
    run(() => api.post(`/api/incidents/${i.id}/photos`, fd), 'Photos added.');
  };
  const footer = (
    <>
      {i.id && admin && <button className="btn ghost danger-text" disabled={busy} onClick={() => confirm(`Delete ${i.code}?`) && run(() => api.del(`/api/incidents/${i.id}`), 'Incident deleted.', true)}>Delete</button>}
      {i.id && !i.risk && <button className="btn ghost" disabled={busy} onClick={async () => { const r = await run(() => api.post(`/api/incidents/${i.id}/raise-risk`, {}), 'Risk raised from the incident.'); if (r?.id) onRiskRaised(r.id); }}>Raise a risk</button>}
      {i.id && admin && (closed
        ? <button className="btn ghost" disabled={busy} onClick={() => run(() => api.post(`/api/incidents/${i.id}/status`, { status: 'open' }), 'Incident reopened.')}>Reopen</button>
        : <button className="btn ghost" disabled={busy} onClick={async () => { const ok = await run(save, null); if (ok) run(() => api.post(`/api/incidents/${i.id}/status`, { status: 'closed' }), 'Incident closed.'); }}>Close incident</button>)}
      {canEdit && <button className="btn primary" disabled={busy || !i.description.trim()} onClick={() => run(save, i.id ? 'Incident saved.' : 'Incident reported.')}>{i.id ? 'Save' : 'Report incident'}</button>}
    </>
  );
  return (
    <Modal title={i.id ? `${i.code} ${types[i.type]}` : 'Report a safety incident'} wide onClose={onClose} footer={footer}>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {i.id && (
        <div className="row wrap gap app-meta">
          <span className={`rating-pill ${SEV[i.type]}`}>{types[i.type]}</span>
          <span className="muted small">Reported by {i.reported_by}{closed ? ` · closed ${fmtDate(i.closed_at?.slice(0, 10))}` : ''}</span>
          {i.risk && <span className="small">Risk raised: <b>{i.risk.code}</b></span>}
        </div>
      )}
      <fieldset className="var-fields" disabled={!canEdit}>
        <div className="cost-grid2">
          <Field label="Type of incident" className="span2"><select value={i.type} onChange={set('type')}>{Object.entries(types).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Date"><input type="date" value={i.date} max={todayISO()} onChange={set('date')} /></Field>
          <Field label="Time"><input type="time" value={i.time || ''} onChange={set('time')} /></Field>
          <Field label="Where on site" className="span2"><input value={i.location || ''} onChange={set('location')} maxLength={160} placeholder="e.g. Block B, second-floor slab edge" /></Field>
        </div>
        <Field label="What happened?"><textarea rows={3} value={i.description} onChange={set('description')} maxLength={4000} placeholder="Describe the incident, what led to it and who was involved." /></Field>
        <Field label="People involved" hint="Names, trade and employer"><input value={i.people || ''} onChange={set('people')} maxLength={1000} /></Field>
        {injury && (
          <div className="cost-grid2">
            <Field label="Injury and body part"><input value={i.injury || ''} onChange={set('injury')} maxLength={1000} placeholder="e.g. Cut to left hand" /></Field>
            <Field label="Days lost"><input type="number" min="0" value={i.days_lost ?? ''} onChange={set('days_lost')} /></Field>
          </div>
        )}
        <Field label="Immediate action taken"><textarea rows={2} value={i.immediate_action || ''} onChange={set('immediate_action')} maxLength={2000} placeholder="e.g. First aid given, area barricaded, work stopped" /></Field>
      </fieldset>
      <div className="var-files">
        <b className="small">Photos</b>
        <div className="row wrap gap">
          {(i.photos || []).map((ph) => <a key={ph.id} className="inc-photo" href={`/api/incidents/${i.id}/photos/${ph.id}`} target="_blank" rel="noreferrer"><img src={`/api/incidents/${i.id}/photos/${ph.id}`} alt={ph.original_name || 'Incident photo'} /></a>)}
          {files.map((f, k) => <span key={k} className="file-chip">{f.name}</span>)}
          {canEdit && (
            <>
              <input ref={fileRef} type="file" hidden multiple accept="image/jpeg,image/png,image/webp" capture="environment" onChange={async (e) => { const fs = [...e.target.files]; e.target.value = ''; addPhotos(await shrinkPhotos(fs)); }} />
              <button className="btn ghost sm" disabled={busy} onClick={() => fileRef.current?.click()}>+ Add photos</button>
            </>
          )}
        </div>
      </div>
      {i.id && (
        <div className="var-tasks">
          <b>Investigation</b>
          {admin ? (
            <fieldset className="var-fields" disabled={closed}>
              <Field label="Root cause"><textarea rows={2} value={i.root_cause || ''} onChange={set('root_cause')} maxLength={2000} placeholder="Why did it happen? e.g. No edge protection after formwork was struck" /></Field>
              <Field label="Corrective action"><textarea rows={2} value={i.corrective_action || ''} onChange={set('corrective_action')} maxLength={2000} placeholder="What stops it happening again? e.g. Install guardrails before striking formwork; toolbox talk" /></Field>
              {!closed && <p className="muted small">Save, then close the incident once the corrective action is in place.</p>}
            </fieldset>
          ) : (
            <p className="small">{i.root_cause ? <><b>Root cause:</b> {i.root_cause}<br /><b>Corrective action:</b> {i.corrective_action || '–'}</> : <span className="muted">Your admins will record the investigation.</span>}</p>
          )}
        </div>
      )}
    </Modal>
  );
}
