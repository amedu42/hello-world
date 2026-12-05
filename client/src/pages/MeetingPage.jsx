// One meeting: details, attendees, the self-filling agenda, minutes per item, actions, invitations and issuing.
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, fmtDate, todayISO } from '../api.js';
import { ErrorNote, Field, Modal, Spinner } from '../components/ui.jsx';
import { DoneModal, MSTATUS } from './MeetingsPanels.jsx';
import { SignedBy, SignHere, useSignConfirm } from '../components/Signature.jsx';

const KIND = { team: 'Team', client: 'Client portal', external: 'Guest' };

export default function MeetingPage() {
  const { id, mid } = useParams();
  const navigate = useNavigate();
  const [m, setM] = useState(null);
  const [meta, setMeta] = useState(null);
  const [d, setD] = useState(null); // editable copy: details, attendees, items
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const confirmSign = useSignConfirm();
  const [issuing, setIssuing] = useState(false);
  const [ai, setAi] = useState(false);
  const [doing, setDoing] = useState(null);

  const take = useCallback((x) => {
    const { meta: mt, ...rest } = x;
    if (mt) setMeta(mt);
    setM(rest);
    setD({
      details: { type: rest.type, title: rest.title, date: rest.date, start_time: rest.start_time || '', end_time: rest.end_time || '', location: rest.location || '', join_link: rest.join_link || '', chair: rest.chair || '', minute_taker: rest.minute_taker || '' },
      attendees: rest.attendees.map((a) => ({ ...a })),
      items: rest.items.map((it) => ({ ...it, notes: it.notes || '', decisions: it.decisions || '' })),
    });
    setDirty(false);
  }, []);
  const load = useCallback(() => api.get(`/api/meetings/${mid}`).then(take).catch((e) => setError(e.message)), [mid, take]);
  useEffect(() => {
    load();
  }, [load]);

  if (error && !m) return <ErrorNote error={error} />;
  if (!m || !meta || !d) return <Spinner label="Loading meeting…" />;
  const admin = meta.role === 'admin';
  const open = m.status === 'scheduled';
  const held = d.details.date <= todayISO();
  const change = (fn) => {
    setD((cur) => fn(structuredClone(cur)));
    setDirty(true);
  };
  const setDetail = (k) => (e) => change((x) => ((x.details[k] = e.target.value), x));

  const save = async () => {
    const out = await api.put(`/api/meetings/${m.id}`, {
      ...d.details,
      attendees: d.attendees.map((a) => ({ id: a.id, kind: a.kind, user_id: a.user_id, client_user_id: a.client_user_id, name: a.name, email: a.email, company: a.company, attendance: a.attendance })),
      items: d.items.map((it) => ({ id: it.id, kind: it.kind, title: it.title, notes: it.notes, decisions: it.decisions })),
    });
    take(out);
    return out;
  };
  const run = async (fn, msg) => {
    setBusy(true);
    setError(null);
    try {
      const out = await fn();
      if (msg) setNotice(typeof msg === 'function' ? msg(out) : msg);
      return out || true;
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const saveFirst = async () => (dirty ? save() : m);

  const addAction = async (itemIndex, a) => {
    const saved = await saveFirst();
    const item = saved.items[itemIndex];
    const [type, oid] = (a.owner || 'none').split(':');
    const out = await api.post(`/api/meetings/${m.id}/actions`, { item_id: item?.id, description: a.description, due_date: a.due_date || '', owner_type: type, owner_id: Number(oid) || null, owner_name: a.owner_name, owner_email: a.owner_email });
    take({ ...out });
  };
  const actionsFor = (it) => m.actions.filter((a) => a.item_id === it.id);
  const others = m.actions.filter((a) => !a.item_id || !m.items.some((it) => it.id === a.item_id));
  const ownerOptions = [
    ...d.attendees.filter((a) => a.id).map((a) => [`attendee:${a.id}`, `${a.name}${a.company ? ` (${a.company})` : ''}`]),
    ...meta.team.filter((u) => !d.attendees.some((a) => a.user_id === u.id)).map((u) => [`team:${u.id}`, `${u.name} (team)`]),
  ];

  return (
    <div className="meeting-page">
      <nav className="crumbs"><Link to="/">Projects</Link> / <Link to={`/projects/${id}`}>{meta.project.name}</Link> / <Link to={`/projects/${id}/communication?tab=meetings`}>Meetings</Link> / <span>{m.code}</span></nav>
      <div className="page-head">
        <div>
          <h1>{m.code} {m.title}</h1>
          <p className="muted"><span className={`status-tag ${MSTATUS[m.status][1]}`}>{MSTATUS[m.status][0]}</span>{m.type_label} · {fmtDate(m.date)}{m.start_time ? ` ${m.start_time}${m.end_time ? `–${m.end_time}` : ''}` : ''}{m.previous && <> · follows <Link to={`/projects/${id}/meetings/${m.previous.id}`}>{m.previous.code}</Link></>}{m.next && <> · next: <Link to={`/projects/${id}/meetings/${m.next.id}`}>{m.next.code}</Link></>}</p>
        </div>
        <div className="row gap wrap">
          <a className="btn ghost" href={`/api/meetings/${m.id}/pdf`}>{m.status === 'issued' ? 'Minutes PDF' : 'Agenda PDF'}</a>
          {!m.next && m.status !== 'cancelled' && <button className="btn ghost" disabled={busy} onClick={async () => { const out = await run(() => api.post(`/api/meetings/${m.id}/next`, {})); if (out?.id) navigate(`/projects/${id}/meetings/${out.id}`); }}>Schedule next</button>}
          {open && admin && !held && (!m.invited_at || m.invite_outdated) && <button className="btn primary" disabled={busy} onClick={() => run(async () => { await saveFirst(); const out = await api.post(`/api/meetings/${m.id}/invite`); take(out); return out; }, (o) => `${m.invited_at ? 'Update' : 'Invitation'} sent to ${o.emailed} ${o.emailed === 1 ? 'person' : 'people'} with a calendar file.`)}>{m.invited_at ? 'Send update' : 'Send invitations'}</button>}
          {open && admin && held && <button className="btn primary" disabled={busy} onClick={async () => { const ok = await run(saveFirst); if (ok) setIssuing(true); }}>Issue minutes</button>}
        </div>
      </div>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {notice && <div className="note success"><span>{notice}</span><button className="icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss">✕</button></div>}
      {open && m.invite_outdated && !dirty && !held && <div className="note info"><span>You changed the date, time or place after the invitations went out. Send an update so everyone's calendar changes too.</span></div>}
      {m.status === 'issued' && <div className="note info"><span>Minutes issued by {m.issued_by} on {fmtDate(m.issued_at?.slice(0, 10))}. Corrections go in the next meeting under "{meta.standing.last_minutes}".</span>{admin && !m.signatures?.issued && <button className="btn ghost sm" disabled={busy} onClick={async () => { const ok = await confirmSign({ title: `Sign the minutes of ${m.code}`, text: 'Your signature goes on the minutes PDF.', action: 'Sign', as: 'Minutes issued by' }); if (ok?.sign) run(async () => { const out = await api.post(`/api/meetings/${m.id}/sign`, {}); take(out); return out; }, 'Minutes signed.'); }}>Sign the minutes</button>}</div>}
      {m.status === 'issued' && <SignedBy signatures={m.signatures} labels={{ issued: 'Minutes issued by' }} />}

      <section className="card">
        <h2 className="no-margin">Details</h2>
        <fieldset className="var-fields" disabled={!open}>
          <div className="cost-grid2">
            <Field label="Title"><input value={d.details.title} onChange={setDetail('title')} maxLength={160} /></Field>
            <Field label="Type"><select value={d.details.type} onChange={setDetail('type')}>{Object.entries(meta.types).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label="Date"><input type="date" value={d.details.date} onChange={setDetail('date')} /></Field>
            <div className="row gap">
              <Field label="Starts"><input type="time" value={d.details.start_time} onChange={setDetail('start_time')} /></Field>
              <Field label="Ends"><input type="time" value={d.details.end_time} onChange={setDetail('end_time')} /></Field>
            </div>
            <Field label="Location"><input value={d.details.location} onChange={setDetail('location')} maxLength={200} /></Field>
            <Field label="Online meeting link"><input value={d.details.join_link} onChange={setDetail('join_link')} maxLength={300} placeholder="Optional" /></Field>
            <Field label="Chair"><input value={d.details.chair} onChange={setDetail('chair')} maxLength={120} /></Field>
            <Field label="Minutes taken by"><input value={d.details.minute_taker} onChange={setDetail('minute_taker')} maxLength={120} /></Field>
          </div>
        </fieldset>
      </section>

      <Attendees d={d} meta={meta} open={open} held={held} change={change} />

      <section className="card">
        <div className="row between wrap gap">
          <h2 className="no-margin">{m.status === 'issued' ? 'Minutes' : held ? 'Agenda and minutes' : 'Agenda'}</h2>
          {open && held && meta.ai && <button className="btn ghost" onClick={() => setAi(true)}>Tidy rough notes with AI</button>}
        </div>
        {!held && open && <p className="muted small">The figures under each item update until the minutes are issued, then they're frozen. Write the minutes on the day of the meeting.</p>}
        <div className="agenda">
          {d.items.map((it, i) => (
            <AgendaItem key={it.id || `n${i}`} it={it} i={i} count={d.items.length} open={open} held={held} meta={meta} change={change}
              actions={it.id ? actionsFor(it) : []} ownerOptions={ownerOptions} busy={busy}
              onAddAction={(a) => run(() => addAction(i, a), 'Action added.')}
              onAction={(a, op) => (op === 'done' ? setDoing(a) : op === 'reopen' ? run(async () => { await api.put(`/api/actions/${a.id}`, { status: 'open' }); await load(); }, `${a.code} reopened.`) : run(async () => { await api.del(`/api/actions/${a.id}`); await load(); }, 'Action removed.'))}
              canAct={(a) => admin || a.owner_user_id === meta.me} />
          ))}
        </div>
        {others.length > 0 && <div className="agenda-item"><h3>Other actions</h3><ActionList list={others} open={open} canAct={(a) => admin || a.owner_user_id === meta.me} onAction={(a, op) => (op === 'done' ? setDoing(a) : null)} /></div>}
        {open && <AddItem meta={meta} items={d.items} change={change} />}
      </section>

      {m.status === 'issued' && admin && (
        <section className="card">
          <label className="check">
            <input type="checkbox" checked={m.shared_portal} onChange={(e) => run(async () => take(await api.put(`/api/meetings/${m.id}`, { shared_portal: e.target.checked })), e.target.checked ? 'Minutes shown in the client portal.' : 'Minutes no longer shown in the client portal.')} />
            <span><b>Show these minutes in the client portal</b><br /><span className="muted small">Everyone invited to the project's portal can read them. Portal users who attended can always see them.</span></span>
          </label>
          <p className="small muted">Sent to: {m.attendees.filter((a) => a.minutes_sent).map((a) => `${a.name}${a.opened_at ? ' (opened)' : ''}`).join(', ') || '–'}</p>
        </section>
      )}

      {open && (
        <div className="sticky-actions row gap wrap">
          {(admin || m.user_id === meta.me) && !m.invited_at && <button className="btn ghost danger-text" disabled={busy} onClick={() => confirm(`Delete ${m.code}?`) && run(async () => { await api.del(`/api/meetings/${m.id}`); navigate(`/projects/${id}/communication?tab=meetings`); })}>Delete</button>}
          {admin && m.invited_at && <button className="btn ghost danger-text" disabled={busy} onClick={() => confirm(`Cancel ${m.code}? Everyone invited gets a cancellation.`) && run(async () => { const out = await api.post(`/api/meetings/${m.id}/cancel`); take(out); return out; }, (o) => `Meeting cancelled. ${o.emailed} ${o.emailed === 1 ? 'person' : 'people'} told.`)}>Cancel meeting</button>}
          <span className="spacer" />
          {dirty && <span className="small muted">Unsaved changes</span>}
          <button className="btn primary" disabled={busy || !dirty} onClick={() => run(save, 'Saved.')}>Save</button>
        </div>
      )}

      {issuing && <IssueModal m={m} onClose={() => setIssuing(false)} onIssue={(share, sign) => run(async () => { const out = await api.post(`/api/meetings/${m.id}/issue`, { shared_portal: share, sign }); take(out); setIssuing(false); return out; }, (o) => `Minutes issued and emailed to ${o.emailed} ${o.emailed === 1 ? 'person' : 'people'}.`)} busy={busy} />}
      {ai && <AiMinutesModal m={m} d={d} onClose={() => setAi(false)} onApply={async (sel) => {
        setAi(false);
        await run(async () => {
          const items = d.items.map((it) => {
            const s = sel.items.find((x) => x.item_id === it.id);
            if (!s) return it;
            return { ...it, notes: [it.notes, s.notes].filter(Boolean).join('\n\n'), decisions: [it.decisions, s.decisions].filter(Boolean).join('\n') };
          });
          const out = await api.put(`/api/meetings/${m.id}`, { items: items.map((it) => ({ id: it.id, kind: it.kind, title: it.title, notes: it.notes, decisions: it.decisions })), attendees: d.attendees.map((a) => ({ id: a.id, kind: a.kind, user_id: a.user_id, client_user_id: a.client_user_id, name: a.name, email: a.email, company: a.company, attendance: a.attendance })) });
          for (const a of sel.actions) await api.post(`/api/meetings/${m.id}/actions`, { item_id: a.item_id, description: a.description, due_date: a.due_date || '', owner_type: a.owner_id ? 'attendee' : a.owner_name ? 'external' : 'none', owner_id: a.owner_id, owner_name: a.owner_name });
          take(sel.actions.length ? await api.get(`/api/meetings/${m.id}`) : out);
        }, `Minutes added${sel.actions.length ? ` with ${sel.actions.length} action${sel.actions.length === 1 ? '' : 's'}` : ''}. Check them before issuing.`);
      }} />}
      {doing && <DoneModal a={doing} onClose={() => setDoing(null)} onDone={(msg) => { setDoing(null); setNotice(msg); load(); }} />}
    </div>
  );
}

function Attendees({ d, meta, open, held, change }) {
  const [ext, setExt] = useState(null);
  const has = (pred) => d.attendees.some(pred);
  const team = meta.team.filter((u) => !has((a) => a.user_id === u.id));
  const portal = meta.portal_people.filter((c) => !has((a) => a.client_user_id === c.id));
  const counts = Object.fromEntries(Object.keys(meta.attendance).map((k) => [k, d.attendees.filter((a) => a.attendance === k).length]));
  return (
    <section className="card">
      <div className="row between wrap gap">
        <h2 className="no-margin">Attendees</h2>
        <span className="small muted">{held ? `${counts.present} present · ${counts.apologies} apologies · ${counts.absent} absent` : `${d.attendees.length - counts.copy} invited`}{counts.copy ? ` · ${counts.copy} copy only` : ''}</span>
      </div>
      {held && open && counts.present === 0 && <p className="small warn-text">Mark who was present: it goes in the minutes.</p>}
      <div className="table-scroll">
        <table className="table stack-mobile">
          <thead><tr><th>Name</th><th>Email</th><th>Attendance</th><th /></tr></thead>
          <tbody>
            {d.attendees.map((a, i) => (
              <tr key={a.id || `n${i}`}>
                <td className="cell-title"><b>{a.name}</b>{a.company && <span className="muted"> ({a.company})</span>} <span className="badge sm">{KIND[a.kind]}</span></td>
                <td data-label="Email" className="small break">{a.email || '–'}{a.invited ? <span className="muted"> · invited</span> : ''}</td>
                <td data-label="Attendance">
                  <select className="inline-select" aria-label={`Attendance for ${a.name}`} disabled={!open} value={a.attendance} onChange={(e) => change((x) => ((x.attendees[i].attendance = e.target.value), x))}>
                    {Object.entries(meta.attendance).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </td>
                <td className="right">{open && <button className="icon-btn" aria-label={`Remove ${a.name}`} onClick={() => change((x) => (x.attendees.splice(i, 1), x))}>✕</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open && (
        <div className="row wrap gap add-people">
          {team.length > 0 && (
            <select className="inline-select" value="" aria-label="Add a team member" onChange={(e) => { const u = meta.team.find((x) => x.id === Number(e.target.value)); if (u) change((x) => (x.attendees.push({ kind: 'team', user_id: u.id, name: u.name, email: u.email, attendance: held ? 'present' : 'expected' }), x)); }}>
              <option value="">+ Team member</option>{team.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          )}
          {portal.length > 0 && (
            <select className="inline-select" value="" aria-label="Add from the client portal" onChange={(e) => { const c = meta.portal_people.find((x) => x.id === Number(e.target.value)); if (c) change((x) => (x.attendees.push({ kind: 'client', client_user_id: c.id, name: c.name, email: c.email, attendance: held ? 'present' : 'expected' }), x)); }}>
              <option value="">+ Client portal</option>{portal.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.role})</option>)}
            </select>
          )}
          {!ext && <button className="btn ghost sm" onClick={() => setExt({ name: '', email: '', company: '' })}>+ Someone else</button>}
          {ext && (
            <div className="row gap wrap ext-row grow">
              <input placeholder="Name" value={ext.name} onChange={(e) => setExt({ ...ext, name: e.target.value })} maxLength={120} />
              <input placeholder="Email (for the invitation)" type="email" value={ext.email} onChange={(e) => setExt({ ...ext, email: e.target.value })} />
              <input placeholder="Company" value={ext.company} onChange={(e) => setExt({ ...ext, company: e.target.value })} maxLength={120} />
              <button className="btn primary sm" disabled={!ext.name.trim()} onClick={() => { change((x) => (x.attendees.push({ kind: 'external', name: ext.name.trim(), email: ext.email.trim() || null, company: ext.company.trim() || null, attendance: held ? 'present' : 'expected' }), x)); setExt(null); }}>Add</button>
              <button className="btn ghost sm" onClick={() => setExt(null)}>Cancel</button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function AgendaItem({ it, i, count, open, held, meta, change, actions, ownerOptions, busy, onAddAction, onAction, canAct }) {
  const [adding, setAdding] = useState(null);
  const standing = it.kind !== 'custom';
  return (
    <div className="agenda-item">
      <div className="row gap agenda-head">
        <span className="agenda-num">{i + 1}</span>
        {open && !standing ? <input className="grow" value={it.title} aria-label={`Item ${i + 1} title`} onChange={(e) => change((x) => ((x.items[i].title = e.target.value), x))} maxLength={200} /> : <h3 className="grow no-margin">{it.title}</h3>}
        {open && (
          <span className="row nowrap">
            <button className="icon-btn" aria-label="Move up" disabled={i === 0} onClick={() => change((x) => ([x.items[i - 1], x.items[i]] = [x.items[i], x.items[i - 1]], x))}>↑</button>
            <button className="icon-btn" aria-label="Move down" disabled={i === count - 1} onClick={() => change((x) => ([x.items[i + 1], x.items[i]] = [x.items[i], x.items[i + 1]], x))}>↓</button>
            <button className="icon-btn" aria-label={`Remove ${it.title}`} onClick={() => change((x) => (x.items.splice(i, 1), x))}>✕</button>
          </span>
        )}
      </div>
      {it.lines?.length > 0 && (
        <ul className="agenda-lines small">
          {it.lines.map((l, k) => <li key={k}>{l.text}{l.tag && <span className={`line-tag ${l.tone || ''}`}>{l.tag}</span>}</li>)}
        </ul>
      )}
      {it.id === undefined && standing && <p className="muted small">Figures appear once you save.</p>}
      {(held || it.notes || it.decisions) && (
        open ? (
          <div className="agenda-minutes">
            <Field label="Minutes"><textarea rows={2} value={it.notes} onChange={(e) => change((x) => ((x.items[i].notes = e.target.value), x))} maxLength={8000} placeholder="What was discussed" /></Field>
            <Field label="Decisions"><textarea rows={1} value={it.decisions} onChange={(e) => change((x) => ((x.items[i].decisions = e.target.value), x))} maxLength={4000} placeholder="What was agreed (optional)" /></Field>
          </div>
        ) : (
          <>
            {it.notes && <p className="pre-line">{it.notes}</p>}
            {it.decisions && <p className="decided"><b>Decided:</b> {it.decisions}</p>}
          </>
        )
      )}
      <ActionList list={actions} open={open} canAct={canAct} onAction={onAction} />
      {open && held && (adding ? (
        <div className="action-form row gap wrap">
          <input className="grow" placeholder="Action, e.g. Submit revised lintel drawing" value={adding.description} onChange={(e) => setAdding({ ...adding, description: e.target.value })} maxLength={1000} />
          <select className="inline-select" value={adding.owner} onChange={(e) => setAdding({ ...adding, owner: e.target.value })} aria-label="Owner">
            <option value="none">Owner…</option>{ownerOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <input type="date" value={adding.due_date} onChange={(e) => setAdding({ ...adding, due_date: e.target.value })} aria-label="Due date" />
          <button className="btn primary sm" disabled={busy || !adding.description.trim()} onClick={async () => { await onAddAction(adding); setAdding(null); }}>Add</button>
          <button className="btn ghost sm" onClick={() => setAdding(null)}>Cancel</button>
        </div>
      ) : (
        <button className="btn ghost sm" onClick={() => setAdding({ description: '', owner: 'none', due_date: '' })}>+ Action</button>
      ))}
    </div>
  );
}

function ActionList({ list, open, canAct, onAction }) {
  if (!list.length) return null;
  return (
    <ul className="meeting-actions">
      {list.map((a) => (
        <li key={a.id} className={a.status === 'done' ? 'done' : ''}>
          <span className="grow"><b>{a.code}</b> {a.description} <span className="muted small">– {a.owner_name || 'Unassigned'}{a.due_date ? `, by ${fmtDate(a.due_date)}` : ''}{a.status === 'done' ? `, done ${fmtDate(a.done_at?.slice(0, 10))}` : ''}</span></span>
          {canAct(a) && (a.status === 'open' ? <button className="btn ghost sm" onClick={() => onAction(a, 'done')}>Done</button> : <button className="btn ghost sm" onClick={() => onAction(a, 'reopen')}>Reopen</button>)}
          {open && <button className="icon-btn" aria-label={`Remove ${a.code}`} onClick={() => confirm(`Remove ${a.code}?`) && onAction(a, 'delete')}>✕</button>}
        </li>
      ))}
    </ul>
  );
}

function AddItem({ meta, items, change }) {
  const [title, setTitle] = useState('');
  const missing = Object.entries(meta.standing).filter(([k]) => !items.some((it) => it.kind === k));
  const insert = (item) => change((x) => {
    const aob = x.items.findIndex((it) => it.kind === 'aob');
    x.items.splice(aob >= 0 ? aob : x.items.length, 0, item);
    return x;
  });
  return (
    <div className="row wrap gap add-item">
      <input className="grow" placeholder="Add an agenda item" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} onKeyDown={(e) => { if (e.key === 'Enter' && title.trim()) { insert({ kind: 'custom', title: title.trim(), notes: '', decisions: '' }); setTitle(''); } }} />
      <button className="btn ghost sm" disabled={!title.trim()} onClick={() => { insert({ kind: 'custom', title: title.trim(), notes: '', decisions: '' }); setTitle(''); }}>+ Item</button>
      {missing.length > 0 && (
        <select className="inline-select" value="" aria-label="Add a standing item" onChange={(e) => e.target.value && insert({ kind: e.target.value, title: meta.standing[e.target.value], notes: '', decisions: '' })}>
          <option value="">+ Standing item</option>{missing.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      )}
    </div>
  );
}

function IssueModal({ m, onClose, onIssue, busy }) {
  const [share, setShare] = useState(m.shared_portal);
  const [sign, setSign] = useState(false);
  const withEmail = m.attendees.filter((a) => a.email);
  return (
    <Modal title={`Issue the minutes of ${m.code}`} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Not yet</button><button className="btn primary" disabled={busy} onClick={() => onIssue(share, sign)}>{sign ? 'Sign, issue and email' : 'Issue and email'}</button></>}>
      <p>The figures are frozen and the minutes can't be changed after this. {withEmail.length} {withEmail.length === 1 ? 'person gets' : 'people get'} an email with a link to the minutes and the PDF (no login needed){m.actions.length ? ', with their own actions listed' : ''}:</p>
      <p className="small muted">{withEmail.map((a) => a.name).join(', ') || 'Nobody has an email address.'}</p>
      <p className="small">Add people who should get a copy but didn't attend with the attendance <b>Copy only</b>.</p>
      {m.attendees.some((a) => a.attendance === 'expected') && <p className="small warn-text">Still marked “Invited”: {m.attendees.filter((a) => a.attendance === 'expected').map((a) => a.name).join(', ')}. Close this and mark them present, apologies or absent so the minutes are accurate.</p>}
      <label className="check"><input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} /><span>Also show the minutes in the client portal</span></label>
      <SignHere sign={sign} setSign={setSign} as="Minutes issued by" />
    </Modal>
  );
}

function AiMinutesModal({ m, d, onClose, onApply }) {
  const [notes, setNotes] = useState('');
  const [out, setOut] = useState(null);
  const [sel, setSel] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const suggest = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post(`/api/meetings/${m.id}/ai-minutes`, { notes });
      setOut(r);
      setSel({ items: r.items.map(() => true), actions: r.actions.map(() => true) });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const who = (a) => (a.owner_id ? d.attendees.find((x) => x.id === a.owner_id)?.name : a.owner_name) || 'No owner';
  return (
    <Modal title="Tidy rough notes with AI" wide onClose={onClose} footer={out
      ? <><button className="btn ghost" onClick={() => setOut(null)}>Back to notes</button><button className="btn primary" onClick={() => onApply({ items: out.items.filter((_, i) => sel.items[i]), actions: out.actions.filter((_, i) => sel.actions[i]) })}>Add the ticked minutes and actions</button></>
      : <button className="btn primary" disabled={busy || notes.trim().length < 20} onClick={suggest}>{busy ? 'Reading your notes…' : 'Suggest minutes'}</button>}>
      <ErrorNote error={error} />
      {!out ? (
        <>
          <p className="muted small">Paste or type your notes from the meeting, as rough as you like. The AI sorts them under the agenda items and pulls out the actions. You check everything before it's added; nothing is invented.</p>
          <textarea rows={12} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={20000} placeholder={'e.g.\nprogress - slab B poured tues, blockwork 2 days behind, masons short\nRFI 1 lintel - arch confirmed 225x300, Bola to fabricate by fri\ncement low, Amaka to order 200 bags tomorrow\nnext mtg same time'} />
        </>
      ) : (
        <>
          {out.items.length === 0 && out.actions.length === 0 && <p className="muted">Nothing found in the notes. Add more detail and try again.</p>}
          {out.items.map((x, i) => (
            <label key={i} className="check ai-pick">
              <input type="checkbox" checked={sel.items[i]} onChange={(e) => setSel({ ...sel, items: sel.items.map((v, k) => (k === i ? e.target.checked : v)) })} />
              <span><b>{x.title}</b><br />{x.notes}{x.decisions && <><br /><b>Decided:</b> {x.decisions}</>}</span>
            </label>
          ))}
          {out.actions.length > 0 && <h3>Actions</h3>}
          {out.actions.map((a, i) => (
            <label key={i} className="check ai-pick">
              <input type="checkbox" checked={sel.actions[i]} onChange={(e) => setSel({ ...sel, actions: sel.actions.map((v, k) => (k === i ? e.target.checked : v)) })} />
              <span>{a.description} <span className="muted small">– {who(a)}{a.due_date ? `, by ${fmtDate(a.due_date)}` : ''}</span></span>
            </label>
          ))}
        </>
      )}
    </Modal>
  );
}
