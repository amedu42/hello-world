// Communication page: the Meetings tab (upcoming and past meetings) and the Actions tab (the project's action log).
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, fmtDate, todayISO } from '../api.js';
import { ErrorNote, Field, Modal, Spinner } from '../components/ui.jsx';

export const MSTATUS = { scheduled: ['Scheduled', 'risk'], issued: ['Minutes issued', 'ahead'], cancelled: ['Cancelled', 'neutral'] };

function useMeetings(projectId) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api.get(`/api/projects/${projectId}/meetings`).then(setData).catch((e) => setError(e.message)), [projectId]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, load };
}

export function MeetingsTab({ projectId, onNew }) {
  const { data, error } = useMeetings(projectId);
  if (error && !data) return <ErrorNote error={error} />;
  if (!data) return <Spinner label="Loading meetings…" />;
  const t = todayISO();
  const upcoming = data.meetings.filter((m) => m.status === 'scheduled' && m.date >= t).reverse();
  const toMinute = data.meetings.filter((m) => m.status === 'scheduled' && m.date < t);
  const past = data.meetings.filter((m) => m.status !== 'scheduled');
  const s = data.summary;
  const row = (m) => (
    <Link key={m.id} className="risk-row" to={`/projects/${projectId}/meetings/${m.id}`}>
      <span className={`status-tag ${MSTATUS[m.status][1]}`}>{MSTATUS[m.status][0]}</span>
      <span className="risk-main">
        <b>{m.code} {m.title}</b>
        <span className="muted small">{[data.types[m.type]?.label, m.location, `${m.attendees} attendee${m.attendees === 1 ? '' : 's'}`, m.actions ? `${m.actions} action${m.actions === 1 ? '' : 's'}` : null, m.invited ? 'invitations sent' : null].filter(Boolean).join(' · ')}</span>
      </span>
      <span className="small muted nowrap">{fmtDate(m.date)}{m.start_time ? ` ${m.start_time}` : ''}</span>
    </Link>
  );
  return (
    <>
      <div className="kpi-row">
        <div className="stat"><div className="stat-label">Next meeting</div><div className="stat-value small-value">{s.next ? fmtDate(s.next.date, { day: 'numeric', month: 'short' }) : '–'}</div><div className="stat-sub">{s.next ? `${s.next.code} ${s.next.title}` : 'none scheduled'}</div></div>
        <div className="stat"><div className="stat-label">Open actions</div><div className="stat-value">{s.actions_open}</div><div className="stat-sub">from all meetings</div></div>
        <div className="stat"><div className="stat-label">Overdue actions</div><div className={`stat-value ${s.actions_overdue ? 'bad' : ''}`}>{s.actions_overdue}</div><div className="stat-sub">past their due date</div></div>
        <div className="stat"><div className="stat-label">Meetings</div><div className="stat-value">{s.meetings}</div><div className="stat-sub">held or planned</div></div>
      </div>
      <section className="card">
        {data.meetings.length === 0 ? (
          <div>
            <p className="muted">No meetings yet. Schedule your site progress meeting: the agenda fills itself with progress, RFIs, quality, safety, risks and open actions, and the minutes go to everyone with one click.</p>
            <button className="btn primary" onClick={onNew}>+ Schedule a meeting</button>
          </div>
        ) : (
          <>
            {toMinute.length > 0 && <><h3 className="list-head">Minutes to write</h3><div className="risk-list">{toMinute.map(row)}</div></>}
            {upcoming.length > 0 && <><h3 className="list-head">Coming up</h3><div className="risk-list">{upcoming.map(row)}</div></>}
            {past.length > 0 && <><h3 className="list-head">Past meetings</h3><div className="risk-list">{past.map(row)}</div></>}
          </>
        )}
      </section>
    </>
  );
}

export function NewMeetingModal({ projectId, onClose }) {
  const navigate = useNavigate();
  const [meta, setMeta] = useState(null);
  const [f, setF] = useState({ type: 'progress', title: 'Site progress meeting', date: todayISO(), start_time: '10:00', end_time: '11:00', location: 'Site office', join_link: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get(`/api/projects/${projectId}/meetings`).then(setMeta).catch((e) => setError(e.message));
  }, [projectId]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const m = await api.post(`/api/projects/${projectId}/meetings`, f);
      navigate(`/projects/${projectId}/meetings/${m.id}`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <Modal title="Schedule a meeting" onClose={onClose} footer={<button className="btn primary" disabled={busy || !meta || !f.title.trim() || !f.date} onClick={create}>Create meeting</button>}>
      <ErrorNote error={error} />
      {!meta ? <Spinner label="Loading…" /> : (
        <>
          <Field label="Type of meeting">
            <select value={f.type} onChange={(e) => { const type = e.target.value; setF({ ...f, type, title: Object.values(meta.types).some((t) => t.label === f.title) || !f.title ? meta.types[type].label : f.title }); }}>
              {Object.entries(meta.types).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
            </select>
          </Field>
          <p className="muted small">Agenda: {[...meta.types[f.type].items.filter((k) => k !== 'aob').map((k) => meta.standing[k]), ...meta.types[f.type].custom, ...(meta.types[f.type].items.includes('aob') ? [meta.standing.aob] : [])].join(' · ')}. You can change it next.</p>
          <Field label="Title"><input value={f.title} onChange={set('title')} maxLength={160} /></Field>
          <div className="cost-grid2">
            <Field label="Date"><input type="date" value={f.date} onChange={set('date')} /></Field>
            <div className="row gap">
              <Field label="Starts"><input type="time" value={f.start_time} onChange={set('start_time')} /></Field>
              <Field label="Ends"><input type="time" value={f.end_time} onChange={set('end_time')} /></Field>
            </div>
            <Field label="Location"><input value={f.location} onChange={set('location')} maxLength={200} /></Field>
            <Field label="Online meeting link" hint="Optional"><input value={f.join_link} onChange={set('join_link')} maxLength={300} placeholder="e.g. Google Meet or Zoom link" /></Field>
          </div>
        </>
      )}
    </Modal>
  );
}

export function ActionsTab({ projectId, setNotice }) {
  const { data, error, load } = useMeetings(projectId);
  const [filter, setFilter] = useState('open');
  const [owner, setOwner] = useState('');
  const [doing, setDoing] = useState(null);
  if (error && !data) return <ErrorNote error={error} />;
  if (!data) return <Spinner label="Loading actions…" />;
  const admin = data.role === 'admin';
  const owners = [...new Set(data.actions.map((a) => a.owner_name || 'Unassigned'))].sort();
  const list = data.actions.filter((a) => (filter === 'all' ? true : filter === 'overdue' ? a.overdue : a.status === filter) && (!owner || (a.owner_name || 'Unassigned') === owner));
  return (
    <section className="card">
      <div className="row wrap gap">
        <div className="segmented sm">
          {[['open', 'Open'], ['overdue', 'Overdue'], ['done', 'Done'], ['all', 'All']].map(([k, l]) => <label key={k} className={filter === k ? 'on' : ''}><input type="radio" checked={filter === k} onChange={() => setFilter(k)} /> {l}</label>)}
        </div>
        <select className="inline-select" value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Owner"><option value="">Everyone</option>{owners.map((o) => <option key={o} value={o}>{o}</option>)}</select>
      </div>
      {data.actions.length === 0 ? (
        <p className="muted">No actions yet. Actions agreed in meetings appear here until they're done.</p>
      ) : list.length === 0 ? (
        <p className="muted">Nothing here.</p>
      ) : (
        <div className="table-scroll">
          <table className="table stack-mobile action-table">
            <thead><tr><th>Action</th><th>Owner</th><th>Due</th><th>From</th><th /></tr></thead>
            <tbody>
              {list.map((a) => {
                const mine = a.owner_user_id === data.me;
                return (
                  <tr key={a.id} className={a.status === 'done' ? 'muted' : ''}>
                    <td className="cell-title"><b>{a.code}</b> {a.description}{a.status === 'done' && <div className="small good-text">Done {fmtDate(a.done_at?.slice(0, 10))} by {a.done_by}{a.done_note ? `: ${a.done_note}` : ''}</div>}</td>
                    <td data-label="Owner">{a.owner_name || <span className="muted">Unassigned</span>}</td>
                    <td data-label="Due" className={a.overdue ? 'bad-text nowrap' : 'nowrap'}>{a.due_date ? fmtDate(a.due_date) : '–'}{a.overdue ? ' (overdue)' : ''}</td>
                    <td data-label="From"><Link to={`/projects/${projectId}/meetings/${a.meeting.id}`}>{a.meeting.code}</Link> <span className="muted small">{fmtDate(a.meeting.date)}</span></td>
                    <td className="right nowrap">
                      {(admin || mine) && (a.status === 'open'
                        ? <button className="btn ghost sm" onClick={() => setDoing(a)}>Mark done</button>
                        : <button className="btn ghost sm" onClick={async () => { await api.put(`/api/actions/${a.id}`, { status: 'open' }); setNotice(`${a.code} reopened.`); load(); }}>Reopen</button>)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {doing && <DoneModal a={doing} onClose={() => setDoing(null)} onDone={(msg) => { setDoing(null); setNotice(msg); load(); }} />}
    </section>
  );
}

export function DoneModal({ a, onClose, onDone, url }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const save = async () => {
    setBusy(true);
    try {
      await (url ? api.post(url, { note }) : api.put(`/api/actions/${a.id}`, { status: 'done', note }));
      onDone(`${a.code} marked done.`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <Modal title={`${a.code} done`} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>Mark done</button></>}>
      <ErrorNote error={error} />
      <p>{a.description}</p>
      <Field label="Note" hint="Optional: what was done"><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} /></Field>
    </Modal>
  );
}
