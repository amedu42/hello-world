import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDate } from '../api.js';
import { useAuth } from '../App.jsx';
import { ErrorNote, Field, Modal, Spinner } from '../components/ui.jsx';
import { SignatureCard } from '../components/Signature.jsx';
import { MoreMenu, PageHead, SearchBox, Seg, SettingsTabs } from '../components/SectionPage.jsx';
import { countryName } from '../countries.js';
import ServiceSchedule from '../components/ServiceSchedule.jsx';
import ProgrammeCosts from '../components/ProgrammeCosts.jsx';
import PilotPanel from '../components/PilotPanel.jsx';
import PolicyNotice from '../components/PolicyNotice.jsx';
import DiskUse from '../components/DiskUse.jsx';

const genPassword = () => {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const a = new Uint32Array(12);
  crypto.getRandomValues(a);
  return [...a].map((n) => chars[n % chars.length]).join('');
};
const fmtDateTime = (s) => (s ? fmtDate(s.slice(0, 10)) : 'Never');
const initials = (n) => (n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const hue = (n) => [...(n || '')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

// ------------------------------------------------------------------ Team

export function TeamPage() {
  const { me } = useAuth();
  const isAdmin = me.user.role === 'admin';
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState(null);
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [invStatus, setInvStatus] = useState({}); // per-invitation Resend feedback, shown beside the button
  const topRef = useRef(null);
  // Messages sit at the top of the page; bring them into view (on a phone the button may be far below).
  useEffect(() => {
    if (notice || error) topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [notice, error]);
  const resendInvite = async (i) => {
    setInvStatus((s) => ({ ...s, [i.id]: { busy: true } }));
    try {
      const r = await api.post(`/api/auth/team/invitations/${i.id}/resend`);
      setInvStatus((s) => ({ ...s, [i.id]: r.emailed ? { ok: `Sent again to ${i.email}.` } : { err: `Email couldn't be sent. Ask ${i.name} to log in to Proj4D, where the invitation is waiting.` } }));
    } catch (e) {
      setInvStatus((s) => ({ ...s, [i.id]: { err: e.message } }));
    }
  };

  const load = useCallback(() => api.get('/api/auth/team').then(setData).catch((e) => setError(e.message)), []);
  useEffect(() => {
    load();
  }, [load]);

  const act = async (fn, msg) => {
    setError(null);
    try {
      await fn();
      if (msg) setNotice(msg);
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  const users = data?.users || [];
  const invites = data?.invitations || [];
  const s = q.trim().toLowerCase();
  const shown = users.filter((u) => (filter === 'all' || (filter === 'admin' ? u.role === 'admin' : u.role !== 'admin')) && (!s || `${u.name} ${u.email}`.toLowerCase().includes(s)));
  const nAdmins = users.filter((u) => u.role === 'admin').length;
  const resend = (u) => act(async () => setNotice(inviteResult(await api.post(`/api/auth/team/${u.id}/invite`), u.email)), null);
  const setRole = (u, role) => act(() => api.put(`/api/auth/team/${u.id}`, { role }), `${u.name} is now ${role === 'admin' ? 'a global admin' : 'a member'}.`);
  const remove = (u) =>
    confirm(u.other_companies ? `Remove ${u.name} from ${me.company.name}? They keep their Proj4D account for their other companies.` : `Remove ${u.name}? They will no longer be able to log in.`) &&
    act(() => api.del(`/api/auth/team/${u.id}`), `${u.name} was removed.`);

  return (
    <div className="team-page">
      <PageHead
        title="Team"
        sub={data ? `${users.length} ${users.length === 1 ? 'person' : 'people'}${invites.length ? ` · ${invites.length} invitation${invites.length === 1 ? '' : 's'} waiting` : ''} · ${me.company.name}` : me.company.name}
      >
        {isAdmin && <button className="btn primary" onClick={() => setModal({ type: 'add' })}>+ Add<span className="desk-only-inline"> person</span></button>}
      </PageHead>
      <div ref={topRef} />
      <ErrorNote error={error} onClose={() => setError(null)} />
      {notice && <div className="note success stack-note"><span className="break">{notice}</span><button className="icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss">✕</button></div>}
      {data?.billing && <SeatNote billing={data.billing} users={data.users} isAdmin={isAdmin} />}
      {!data ? <Spinner label="Loading…" /> : (
        <div className="sp-grid">
          <div className="team-main">
            <section className="card sp-flush">
              <div className="sp-tools">
                <Seg options={[['all', 'All', users.length], ['admin', 'Global admins', nAdmins], ['member', 'Members', users.length - nAdmins]]} value={filter} onChange={setFilter} className="desk-only-flex" />
                <SearchBox value={q} onChange={setQ} placeholder="Search name or email" />
              </div>
              <div className="tm-row sp-th desk-only" aria-hidden="true"><span>Person</span><span>Role</span><span>Projects</span><span>Last login</span><span /></div>
              {shown.map((u) => {
                const projAdmin = u.role !== 'admin' && (u.admin_project_ids || []).length > 0;
                const invited = !u.last_login && !u.must_change_password;
                const canEdit = isAdmin && u.id !== data.me;
                return (
                  <div key={u.id} className="tm-row">
                    <div className="tm-person">
                      <span className="tm-av" style={{ '--h': hue(u.name) }} aria-hidden="true">{initials(u.name)}</span>
                      <div className="tm-who">
                        <div className="tm-name"><b>{u.name}</b>{u.id === data.me && <span className="badge sm">you</span>}{u.must_change_password && <span className="badge sm">temporary password</span>}{invited && <span className="badge sm">invited</span>}{u.paused && <span className="badge sm warn-badge" title="Over the plan's member limit: can't log in until the plan is upgraded">paused</span>}</div>
                        <div className="muted small break">{u.email}</div>
                      </div>
                    </div>
                    <span className="tm-role">
                      <span className={`sp-chip ${u.role === 'admin' ? 'brand' : ''}`}>{u.role === 'admin' ? 'Global admin' : projAdmin ? 'Project admin' : 'Member'}</span>
                    </span>
                    <span className="tm-proj">
                      {isAdmin && u.role !== 'admin' ? (
                        <button className="linkish" onClick={() => setModal({ type: 'access', user: u })} title="Change projects"><AccessSummary person={u} projects={data.projects} /></button>
                      ) : <AccessSummary person={u} projects={data.projects} />}
                    </span>
                    <span className="muted tm-last"><span className="phone-only-inline">Last login </span>{fmtDateTime(u.last_login)}</span>
                    <span className="tm-act">
                      {canEdit && (
                        <MoreMenu label={`Actions for ${u.name}`}>
                          {u.role !== 'admin' && <button onClick={() => setModal({ type: 'access', user: u })}>Change projects</button>}
                          {u.role === 'admin' ? <button onClick={() => setRole(u, 'member')}>Make a member</button> : <button onClick={() => setRole(u, 'admin')}>Make a global admin</button>}
                          {invited ? <button onClick={() => resend(u)}>Resend invitation</button> : <button onClick={() => setModal({ type: 'reset', user: u })}>Reset password</button>}
                          <button className="danger" onClick={() => remove(u)}>Remove from team</button>
                        </MoreMenu>
                      )}
                    </span>
                  </div>
                );
              })}
              {!shown.length && <p className="muted sp-foot">No one matches.</p>}
            </section>

            {invites.length > 0 && (
              <section className="card sp-flush">
                <div className="sp-card-head"><h2>Invitations waiting</h2><span className="muted">They already use Proj4D with another company and join once they accept.</span></div>
                {invites.map((i) => (
                  <div key={i.id} className="tm-inv">
                    <span className="tm-av" style={{ '--h': hue(i.name) }} aria-hidden="true">{initials(i.name)}</span>
                    <div className="tm-who">
                      <b>{i.name}</b>
                      <div className="muted small break">{i.email} · invited {fmtDateTime(i.created_at)}{i.invited_by ? ` by ${i.invited_by}` : ''}</div>
                    </div>
                    <span className={`sp-chip ${i.role === 'admin' ? 'brand' : ''} desk-only-inline`}>{i.role === 'admin' ? 'Global admin' : 'Member'}</span>
                    {isAdmin && (
                      <span className="tm-inv-act">
                        <button className="linkish" disabled={invStatus[i.id]?.busy} onClick={() => resendInvite(i)}>{invStatus[i.id]?.busy ? 'Sending…' : 'Resend'}</button>
                        <button className="linkish muted-link" onClick={() => confirm(`Cancel the invitation to ${i.name}?`) && act(() => api.del(`/api/auth/team/invitations/${i.id}`), 'Invitation cancelled.')}>Cancel</button>
                      </span>
                    )}
                    {(invStatus[i.id]?.ok || invStatus[i.id]?.err) && (
                      <div className={`tm-inv-msg ${invStatus[i.id].err ? 'err' : 'ok'}`} role="status">{invStatus[i.id].ok ? '✓ ' : ''}{invStatus[i.id].ok || invStatus[i.id].err}</div>
                    )}
                  </div>
                ))}
              </section>
            )}
          </div>

          <aside className="sp-aside">
            <section className="card tm-roles">
              <h2>Who can do what</h2>
              <div className="sp-li"><div className="t"><div>Global admin</div><div className="muted">Creates and deletes projects; manages the team, billing and company settings; full access to every project.</div></div></div>
              <div className="sp-li"><div className="t"><div>Project admin</div><div className="muted">Full access to their projects, including cost control, approvals and sign-offs, but not company settings.</div></div></div>
              <div className="sp-li"><div className="t"><div>Member</div><div className="muted">Files daily reports and site records on their projects. Budgets and cost totals, RFIs, minutes and approvals are for admins.</div></div></div>
            </section>
          </aside>
        </div>
      )}
      {modal?.type === 'add' && <AddPersonModal projects={data?.projects || []} onClose={() => setModal(null)} onDone={(msg) => { setModal(null); setNotice(msg); load(); }} />}
      {modal?.type === 'access' && <AccessModal user={modal.user} projects={data?.projects || []} onClose={() => setModal(null)} onDone={(msg) => { setModal(null); setNotice(msg); load(); }} />}
      {modal?.type === 'reset' && <ResetModal user={modal.user} onClose={() => setModal(null)} onDone={(msg) => { setModal(null); setNotice(msg); }} />}
    </div>
  );
}

/** What to tell the admin after an invitation: emailed, or the link to pass on when email isn't available. */
const inviteResult = (res, who) =>
  res.emailed
    ? `We've emailed ${who} a link to set their password and log in. It works for 7 days.`
    : `Email couldn't be sent, so share this link with ${who} yourself (it works for 7 days): ${res.invite_link}`;

/** "All projects", or the projects a member was added to. */
function AccessSummary({ person, projects }) {
  if (person.role === 'admin') return <span>All projects</span>;
  if (person.project_access !== 'selected') return <span>All projects <span className="muted">(member)</span></span>;
  const admin = new Set(person.admin_project_ids || []);
  const names = projects.filter((p) => person.project_ids.includes(p.id)).map((p) => `${p.name}${admin.has(p.id) ? ' (admin)' : ''}`);
  if (!names.length) return <span className="muted">No projects</span>;
  const nAdmin = names.filter((n) => n.endsWith('(admin)')).length;
  return <span title={names.join(', ')}>{names.length <= 2 ? names.join(', ') : `${names.length} projects${nAdmin ? `, admin of ${nAdmin}` : ''}`}</span>;
}

/**
 * Choose the member's projects and their role on each (project admin or project member), or all projects as a project member.
 * `value` is { project_access, project_ids, admin_project_ids }.
 */
function ProjectAccessFields({ value, onChange, projects }) {
  const selected = value.project_access === 'selected';
  const adminIds = value.admin_project_ids || [];
  const toggle = (id) =>
    value.project_ids.includes(id)
      ? onChange({ ...value, project_ids: value.project_ids.filter((x) => x !== id), admin_project_ids: adminIds.filter((x) => x !== id) })
      : onChange({ ...value, project_ids: [...value.project_ids, id] });
  const setRole = (id, role) => onChange({ ...value, admin_project_ids: role === 'admin' ? [...new Set([...adminIds, id])] : adminIds.filter((x) => x !== id) });
  return (
    <fieldset className="access-pick">
      <legend>Projects</legend>
      <label className="check">
        <input type="radio" name="project_access" checked={selected} onChange={() => onChange({ ...value, project_access: 'selected' })} />
        <span>Only the projects I choose, as project admin or project member</span>
      </label>
      {selected &&
        (projects.length ? (
          <div className="project-pick" role="group" aria-label="Projects they can open">
            {projects.map((p) => {
              const on = value.project_ids.includes(p.id);
              return (
                <div key={p.id} className="project-pick-row">
                  <label className="check">
                    <input type="checkbox" checked={on} onChange={() => toggle(p.id)} />
                    <span>{p.name}{p.code ? <span className="muted"> · {p.code}</span> : null}</span>
                  </label>
                  {on && (
                    <select className="inline-select" value={adminIds.includes(p.id) ? 'admin' : 'member'} onChange={(e) => setRole(p.id, e.target.value)} aria-label={`Role on ${p.name}`}>
                      <option value="member">Project member</option>
                      <option value="admin">Project admin</option>
                    </select>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="muted small">You have no projects yet. Create a project first, or give them access to all projects.</p>
        ))}
      <label className="check">
        <input type="radio" name="project_access" checked={!selected} onChange={() => onChange({ ...value, project_access: 'all' })} />
        <span>All projects, including new ones, as a project member</span>
      </label>
    </fieldset>
  );
}

function AccessModal({ user, projects, onClose, onDone }) {
  const [v, setV] = useState({ project_access: user.project_access || 'all', project_ids: user.project_ids || [], admin_project_ids: user.admin_project_ids || [] });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.put(`/api/auth/team/${user.id}`, v);
      const n = v.project_ids.length;
      const na = (v.admin_project_ids || []).filter((id) => v.project_ids.includes(id)).length;
      onDone(
        v.project_access === 'selected'
          ? `${user.name} can now open ${n === 1 ? '1 project' : `${n} projects`}${na ? `, as project admin on ${na === n ? (n === 1 ? 'it' : 'all of them') : na}` : ''}.`
          : `${user.name} can now open all projects, as a project member.`
      );
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Modal title={`Projects for ${user.name}`} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" form="access-form" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <form id="access-form" onSubmit={save} className="stack">
        <ErrorNote error={error} />
        <ProjectAccessFields value={v} onChange={setV} projects={projects} />
        <p className="muted small">They only see, and get notifications about, the projects they can open. Project admins have full access to those projects, including cost control and approvals.</p>
      </form>
    </Modal>
  );
}

function AddPersonModal({ projects, onClose, onDone }) {
  const [f, setF] = useState({ name: '', email: '', role: 'member', password: genPassword(), project_access: 'selected', project_ids: [], admin_project_ids: [] });
  const [manual, setManual] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.post('/api/auth/team', manual ? f : { ...f, password: undefined });
      onDone(
        res.existing
          ? `${f.email} already has a Proj4D account, so we've ${res.emailed ? 'emailed them' : 'sent them'} an invitation to join your company. They'll appear on your team once they accept it (they'll also see it when they log in).`
          : manual
          ? `${f.name} was added. Send them the login link, their email and the temporary password: ${f.password}. They'll be asked to change it.`
          : `${f.name} was added. ${inviteResult(res, f.email)}`
      );
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Modal title="Add person" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" form="add-person" disabled={busy}>{busy ? 'Adding…' : manual ? 'Add person' : 'Add and send invitation'}</button></>}>
      <form id="add-person" onSubmit={submit} className="stack">
        <ErrorNote error={error} />
        <Field label="Name"><input value={f.name} onChange={set('name')} required autoFocus /></Field>
        <Field label="Email"><input type="email" value={f.email} onChange={set('email')} required /></Field>
        <Field label="Role">
          <select value={f.role} onChange={set('role')}>
            <option value="member">Member – the projects you choose</option>
            <option value="admin">Global admin – every project, the team and company settings</option>
          </select>
        </Field>
        {f.role === 'admin' ? (
          <p className="muted small">Global admins have full access to every project, create projects, and manage the team, billing and company settings.</p>
        ) : (
          <ProjectAccessFields value={f} onChange={(v) => setF((x) => ({ ...x, project_access: v.project_access, project_ids: v.project_ids, admin_project_ids: v.admin_project_ids }))} projects={projects} />
        )}
        {!manual && <p className="muted small">They'll get an email with a link to set their own password and log in.</p>}
        <label className="check">
          <input type="checkbox" checked={manual} onChange={(e) => setManual(e.target.checked)} />
          <span>Don't email them: I'll give them a temporary password myself</span>
        </label>
        {manual && (
          <Field label="Temporary password" hint="Give this to them; they must change it when they first log in."><input value={f.password} onChange={set('password')} required minLength={8} /></Field>
        )}
      </form>
    </Modal>
  );
}

function ResetModal({ user, onClose, onDone }) {
  const [password, setPassword] = useState(genPassword());
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const emailLink = async () => {
    setBusy(true);
    try {
      const res = await api.post(`/api/auth/team/${user.id}/invite`);
      onDone(inviteResult(res, user.email));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const submit = async () => {
    try {
      await api.put(`/api/auth/team/${user.id}`, { password });
      onDone(`New temporary password for ${user.name}: ${password}. They have been logged out and must change it at next login.`);
    } catch (e) {
      setError(e.message);
    }
  };
  return (
    <Modal title={`Reset password for ${user.name}`} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button>{!user.other_companies && <button className="btn ghost" onClick={submit}>Set temporary password</button>}</>}>
      <ErrorNote error={error} />
      <div className="stack">
        <p>Email {user.name} a link to choose a new password (recommended):</p>
        <button className="btn primary" onClick={emailLink} disabled={busy}>{busy ? 'Sending…' : `Email a link to ${user.email}`}</button>
        {user.other_companies ? (
          <p className="muted small">{user.name} also works with another company on Proj4D, so only they can choose their password, using the emailed link.</p>
        ) : (
          <>
            <p className="muted small">Or set a temporary password and give it to them yourself:</p>
            <Field label="Temporary password"><input value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} /></Field>
          </>
        )}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ Account (change password)

export function AccountPage() {
  const { me, reload } = useAuth();
  const [f, setF] = useState({ current: '', password: '', confirm: '' });
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (f.password !== f.confirm) return setError('The new passwords do not match.');
    try {
      await api.post('/api/auth/password', { current: f.current, password: f.password });
      setDone(true);
      setF({ current: '', password: '', confirm: '' });
      reload();
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <div className="narrow-wide">
      <SettingsTabs isAdmin={me.user.role === 'admin'} />
      <div className="narrow">
      <h1>Your account</h1>
      <p className="muted">{me.user.name} · {me.user.email} · {me.company.name}</p>
      {me.user.must_change_password && <div className="note warn"><span>You're using a temporary password. Please choose your own to continue.</span></div>}
      {done && <div className="note success"><span>Password changed. You've been logged out on other devices.</span></div>}
      <NameForm
        title="Your name"
        label="Name"
        hint={me.companies?.length > 1 ? 'Shown to everyone you work with, in all your companies.' : 'Shown to your team and on the reports you file.'}
        initial={me.user.name}
        autoComplete="name"
        save={(name) => api.put('/api/auth/profile', { name })}
        onSaved={reload}
      />
      {!me.user.must_change_password && <SignatureCard />}
      <section className="card">
        <h2>Change password</h2>
        <form onSubmit={submit} className="stack">
          <ErrorNote error={error} />
          <Field label="Current password"><input type="password" autoComplete="current-password" value={f.current} onChange={set('current')} required /></Field>
          <Field label="New password" hint="At least 8 characters."><input type="password" autoComplete="new-password" value={f.password} onChange={set('password')} required minLength={8} /></Field>
          <Field label="Confirm new password"><input type="password" autoComplete="new-password" value={f.confirm} onChange={set('confirm')} required /></Field>
          <div><button className="btn primary">Change password</button></div>
        </form>
      </section>
      </div>
    </div>
  );
}

/** The person's own name, with its own saved / error message. */
function NameForm({ title, label, hint, initial, autoComplete, save, onSaved }) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => setValue(initial), [initial]);
  const dirty = value.trim() !== initial && value.trim() !== '';
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await save(value.trim());
      setSaved(true);
      await onSaved?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card">
      <h2>{title}</h2>
      <form onSubmit={submit} className="stack">
        <ErrorNote error={error} />
        {saved && <div className="note success"><span>Saved.</span></div>}
        <Field label={label} hint={hint}>
          <input value={value} onChange={(e) => { setValue(e.target.value); setSaved(false); }} maxLength={120} required autoComplete={autoComplete} />
        </Field>
        <div><button className="btn primary" disabled={!dirty || busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </section>
  );
}

/** Members used vs the plan's limit, and what happens to anyone over it. */
function SeatNote({ billing, users, isAdmin }) {
  const limit = billing.limits.members;
  if (limit == null) return null;
  const paused = users.filter((u) => u.paused).length;
  const full = users.length >= limit;
  if (!full) return <p className="muted small">{users.length} of {limit} members on the {billing.plan_name} plan.</p>;
  return (
    <div className="note warn">
      <span>
        {paused > 0
          ? `Your ${billing.plan_name} plan allows ${limit} members, so ${paused} ${paused === 1 ? 'person is' : 'people are'} paused and can't log in. `
          : `You're using all ${limit} member places on the ${billing.plan_name} plan. `}
        {isAdmin ? <Link to="/billing">Upgrade the plan</Link> : 'Ask your admin to upgrade the plan'} to add more people.
      </span>
    </div>
  );
}

// ------------------------------------------------------------------ Platform admin

export function AdminPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api.get('/api/auth/admin/companies').then(setData).catch((e) => setError(e.message)), []);
  useEffect(() => {
    load();
  }, [load]);

  const [resetInfo, setResetInfo] = useState(null);
  const resetLink = async (c) => {
    try {
      setResetInfo({ company: c.name, ...(await api.post(`/api/auth/admin/companies/${c.id}/reset-link`)) });
    } catch (e) {
      setError(e.message);
    }
  };

  const setCompany = async (c, body, question) => {
    if (question && !confirm(question)) return;
    try {
      await api.put(`/api/auth/admin/companies/${c.id}`, body);
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  const toggle = async (c) => {
    const next = c.status === 'active' ? 'suspended' : 'active';
    if (next === 'suspended' && !confirm(`Suspend ${c.name}? Their users will be logged out and unable to log in. Their data is kept.`)) return;
    try {
      await api.put(`/api/auth/admin/companies/${c.id}`, { status: next });
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  const giveCredits = async (c) => {
    const n = prompt(`AI programme credits to give ${c.name} (a negative number takes them away). They have ${c.billing.credits || 0}.`, '1');
    if (n === null || !Number(n)) return;
    try {
      await api.post(`/api/admin/addons/companies/${c.id}/credits`, { credits: Number(n), note: 'Given by Proj4D' });
      load();
    } catch (e) {
      setError(e.message);
    }
  };
  const setBilling = async (c, body, question) => {
    if (question && !confirm(question)) return;
    try {
      await api.put(`/api/billing/admin/companies/${c.id}`, body);
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <>
      <nav className="crumbs"><Link to="/">Projects</Link> / <span>Platform admin</span></nav>
      <div className="page-head">
        <div>
          <h1>Customer companies</h1>
          <p className="muted">Every company that has signed up. Only you can see this page.</p>
        </div>
      </div>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {!data ? <Spinner label="Loading…" /> : (
        <>
          <div className="hero-stats admin-stats">
            <div className="stat"><div className="stat-label">Companies</div><div className="stat-value">{data.companies.length}</div></div>
            <div className="stat"><div className="stat-label">Active</div><div className="stat-value">{data.companies.filter((c) => c.status === 'active').length}</div></div>
            <div className="stat"><div className="stat-label">Users</div><div className="stat-value">{data.companies.reduce((s, c) => s + c.user_count, 0)}</div></div>
            <div className="stat"><div className="stat-label">Daily reports</div><div className="stat-value">{data.companies.reduce((s, c) => s + c.report_count, 0)}</div></div>
          </div>
          <DiskUse />
          <section className="card">
            <div className="table-scroll">
              <table className="table stack-mobile">
                <thead><tr><th>Company</th><th>Admin</th><th className="num">Users</th><th className="num">Projects</th><th className="num">Reports</th><th>Signed up</th><th>Last active</th><th>Status</th><th>Plan</th><th /></tr></thead>
                <tbody>
                  {data.companies.map((c) => (
                    <tr key={c.id}>
                      <td className="cell-title">
                        <b>{c.name}</b>{c.partner_name && <div className="muted small">via {c.partner_name}</div>}
                        {c.repeat_of && (
                          <div className="repeat-flag small">
                            <span className="badge sm warn-badge">Possible repeat trial</span>
                            <div>{c.repeat_of.map((m) => `${m.name}: ${m.reasons.join(', ')}`).join('; ')}</div>
                            <div className="row gap wrap">
                              {c.billing.source === 'trial' && <button className="btn ghost sm danger-text" onClick={() => setCompany(c, { end_trial: true, clear_repeat: true }, `End ${c.name}'s free trial now? They move to the Free plan and keep their data.`)}>End trial</button>}
                              <button className="btn ghost sm" onClick={() => setCompany(c, { clear_repeat: true })}>Not a repeat</button>
                            </div>
                          </div>
                        )}
                        <select
                          className="inline-select pilot-select"
                          value={c.pilot_group || ''}
                          aria-label={`Pilot group for ${c.name}`}
                          onChange={(e) => setCompany(c, { pilot_group: e.target.value || null })}
                        >
                          <option value="">Not in the pilot</option>
                          <option value="app">Pilot: app + training</option>
                          <option value="service">Pilot: app + reports service</option>
                        </select>
                      </td>
                      <td className="muted break" data-label="Admin">{c.admin_email}{c.admin_email && !c.admin_verified && <span className="badge sm warn-badge" title="Hasn't confirmed their email yet">unconfirmed</span>}</td>
                      <td className="num" data-label="Users">{c.user_count}</td>
                      <td className="num" data-label="Projects">{c.project_count}</td>
                      <td className="num" data-label="Reports">{c.report_count}</td>
                      <td className="nowrap" data-label="Signed up">{fmtDateTime(c.created_at)}</td>
                      <td className="nowrap" data-label="Last active">{fmtDateTime(c.last_login)}</td>
                      <td data-label="Status"><span className={`status-tag ${c.status === 'active' ? 'ahead' : 'behind'}`}>{c.status === 'active' ? 'Active' : 'Suspended'}</span></td>
                      <td data-label="Plan" className="plan-cell">
                        <b>{c.billing.plan_name}</b>{' '}
                        <span className="muted small">
                          {c.billing.source === 'trial' ? `trial, ${c.billing.trial_days_left}d left` : c.billing.source === 'paid' ? `paid${c.billing.subscription?.status !== 'active' ? `, ${c.billing.subscription?.status}` : ''}` : c.billing.source === 'complimentary' ? 'free of charge' : ''}
                        </span>
                        {c.billing.founding?.member && (
                          <div className="muted small">Founding{c.billing.founding.active ? ` until ${fmtDate(c.billing.founding.until.slice(0, 10))}` : ' (ended)'}{c.billing.founding.on_founding_price ? '' : c.billing.founding.active ? ', not on founding price' : ''}</div>
                        )}
                        <div className="row gap wrap plan-actions">
                          <select
                            className="inline-select"
                            value={c.billing.override || ''}
                            aria-label={`Complimentary plan for ${c.name}`}
                            title="Give this company a plan without payment"
                            onChange={(e) => setBilling(c, { plan_override: e.target.value || null }, `${e.target.value ? `Give ${c.name} the ${e.target.value} plan free of charge` : `Remove ${c.name}'s complimentary plan`}?`)}
                          >
                            <option value="">No free plan</option>
                            {data.plans.filter((p) => p.key !== 'free').map((p) => (
                              <option key={p.key} value={p.key}>Free {p.name}</option>
                            ))}
                          </select>
                          <select
                            className="inline-select"
                            value={c.in_nigeria == null ? '' : c.in_nigeria ? 'NGN' : 'USD'}
                            aria-label={`Billing currency for ${c.name}`}
                            title={`Billing currency${c.country ? ` (based in ${countryName(c.country)})` : ''}`}
                            onChange={(e) => e.target.value && setBilling(c, { currency: e.target.value }, `Bill ${c.name} in ${e.target.value === 'NGN' ? 'naira' : 'US dollars'} from now on? An existing subscription keeps its currency until it ends.`)}
                          >
                            <option value="" disabled>Currency not set</option>
                            <option value="NGN">Bills in NGN</option>
                            <option value="USD">Bills in USD</option>
                          </select>
                          <button className="btn ghost sm" onClick={() => setBilling(c, { extend_trial_days: 7 }, `Add 7 trial days for ${c.name}?`)}>+7 trial days</button>
                          <button className="btn ghost sm" onClick={() => giveCredits(c)} title="Give or take away AI programme credits">Credits{c.billing.credits ? ` (${c.billing.credits})` : ''}</button>
                        </div>
                      </td>
                      <td className="right nowrap">
                        <button className="btn ghost sm" onClick={() => resetLink(c)} title="Create a password reset link for this company's admin">Reset link</button>{' '}
                        <button className="btn ghost sm" onClick={() => toggle(c)}>{c.status === 'active' ? 'Suspend' : 'Reactivate'}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {resetInfo && (
              <div className="note info stack-note">
                <span>
                  Password reset link for <b>{resetInfo.name}</b> ({resetInfo.email}) at {resetInfo.company}. Send it to them; it works once, for {resetInfo.minutes} minutes:
                  <input readOnly value={resetInfo.link} onFocus={(e) => e.target.select()} className="link-box" />
                </span>
                <button className="icon-btn" onClick={() => setResetInfo(null)} aria-label="Dismiss">✕</button>
              </div>
            )}
            {data.unassigned_projects > 0 && <p className="muted small">{data.unassigned_projects} project(s) from before company accounts are not assigned to any company yet.</p>}
          </section>
          <PolicyNotice />
          <PilotPanel refresh={data} />
          <PmRequests />
          <SetupPackages />
          <Partners />
          <AIUsage />
          <ProgrammeCosts />
          <PriceEditor />
          <DemoRequests />
        </>
      )}
    </>
  );
}

/** AI cost per company for a month: calls, estimated cost at Anthropic's list prices, and which features used it. */
function AIUsage() {
  const thisMonth = new Date().toISOString().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);
  useEffect(() => {
    api.get(`/api/admin/ai-usage?month=${month}`).then(setData).catch((e) => setError(e.message));
  }, [month]);
  const months = [];
  const first = data?.first_month && data.first_month < thisMonth ? data.first_month : thisMonth;
  for (let d = new Date(thisMonth + '-01T00:00:00Z'); d.toISOString().slice(0, 7) >= first && months.length < 24; d.setUTCMonth(d.getUTCMonth() - 1)) months.push(d.toISOString().slice(0, 7));
  const label = (m) => new Date(m + '-01T00:00:00Z').toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const usd = (n) => `$${(n || 0).toFixed(n >= 100 ? 0 : 2)}`;
  return (
    <section className="card">
      <div className="row between wrap gap">
        <h2 className="no-margin">AI usage</h2>
        <select className="auto-width" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
          {months.map((m) => <option key={m} value={m}>{label(m)}</option>)}
        </select>
      </div>
      <p className="muted small">AI calls per company and their estimated cost at Anthropic’s list prices, in US dollars. Months run 1st to 1st (UTC).</p>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {!data ? null : !data.companies.length ? (
        <p className="muted small">No AI use in {label(month)}.</p>
      ) : (
        <>
          <p className="small">
            <b>{usd(data.total.cost_usd)}</b> in total · {data.total.calls} AI calls · {data.total.programmes} AI programmes
          </p>
          <div className="table-scroll">
            <table className="table compact stack-mobile">
              <thead><tr><th>Company</th><th>Plan</th><th className="num">AI programmes</th><th className="num">AI calls</th><th className="num">Est. cost</th><th /></tr></thead>
              <tbody>
                {data.companies.map((c) => (
                  <Fragment key={c.company_id ?? 0}>
                    <tr>
                      <td className="cell-title"><b>{c.name}</b></td>
                      <td data-label="Plan">{c.plan_name ? `${c.plan_name}${c.source === 'trial' ? ' (trial)' : c.source === 'complimentary' ? ' (free)' : ''}` : '–'}</td>
                      <td className="num" data-label="AI programmes"><span className="nowrap">{c.programmes}{c.programme_limit ? <span className="muted"> / {c.programme_limit}</span> : null}</span></td>
                      <td className="num" data-label="AI calls">{c.calls}</td>
                      <td className="num" data-label="Est. cost"><b>{usd(c.cost_usd)}</b></td>
                      <td className="right">{c.features.length > 0 && <button className="btn ghost sm" onClick={() => setOpen(open === c.company_id ? null : c.company_id)}>{open === c.company_id ? 'Hide' : 'By feature'}</button>}</td>
                    </tr>
                    {open === c.company_id && (
                      <tr className="sub-row">
                        <td colSpan={6}>
                          <ul className="ai-features">
                            {c.features.map((f) => <li key={f.feature}><span>{f.label}</span><span className="muted">{f.calls} {f.calls === 1 ? 'call' : 'calls'}</span><b>{usd(f.cost_usd)}</b></li>)}
                          </ul>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

/** Partner signup links: /signup?partner=<code> gives a longer free trial and is counted here. */
function Partners() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ name: '', code: '', trial_days: 30, notes: '' });
  const [copied, setCopied] = useState(null);
  useEffect(() => {
    api.get('/api/admin/partners').then((d) => setRows(d.partners)).catch((e) => setError(e.message));
  }, []);
  const origin = window.location.origin;
  const linkFor = (p) => `${origin}/signup?partner=${p.code}`;
  const slug = (t) => t.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  const add = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const d = await api.post('/api/admin/partners', f);
      setRows(d.partners);
      setAdding(false);
      setF({ name: '', code: '', trial_days: 30, notes: '' });
    } catch (err) {
      setError(err.message);
    }
  };
  const update = async (p, body, question) => {
    if (question && !confirm(question)) return;
    setError(null);
    try {
      setRows((await api.put(`/api/admin/partners/${p.id}`, body)).partners);
    } catch (err) {
      setError(err.message);
    }
  };
  const copy = async (p) => {
    try {
      await navigator.clipboard.writeText(linkFor(p));
      setCopied(p.id);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      prompt('Copy this link:', linkFor(p));
    }
  };
  return (
    <section className="card">
      <div className="row between wrap gap">
        <h2 className="no-margin">Partner links</h2>
        {!adding && <button className="btn sm" onClick={() => setAdding(true)}>+ Partner</button>}
      </div>
      <p className="muted small">Companies that sign up through a partner’s link get a longer free trial (30 days unless you set another length) and are counted below. Everyone else gets the standard trial.</p>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {adding && (
        <form className="stack partner-form" onSubmit={add}>
          <div className="grid-3">
            <Field label="Partner name"><input value={f.name} required autoFocus onChange={(e) => setF((x) => ({ ...x, name: e.target.value, code: x.code && x.code !== slug(x.name) ? x.code : slug(e.target.value) }))} /></Field>
            <Field label="Link code" hint={`${origin}/signup?partner=${f.code || '…'}`}><input value={f.code} required pattern="[a-z0-9][a-z0-9\-]{1,38}[a-z0-9]" title="3 to 40 lowercase letters, numbers or hyphens" onChange={(e) => setF((x) => ({ ...x, code: e.target.value.toLowerCase() }))} /></Field>
            <Field label="Free trial (days)"><input type="number" min="1" max="90" required value={f.trial_days} onChange={(e) => setF((x) => ({ ...x, trial_days: e.target.value }))} /></Field>
          </div>
          <Field label="Notes (only you see these)"><input value={f.notes} onChange={(e) => setF((x) => ({ ...x, notes: e.target.value }))} placeholder="Contact, agreement, commission…" /></Field>
          <div className="row gap end">
            <button type="button" className="btn ghost sm" onClick={() => setAdding(false)}>Cancel</button>
            <button className="btn primary sm">Add partner</button>
          </div>
        </form>
      )}
      {!rows ? null : !rows.length ? (
        !adding && <p className="muted small">No partners yet.</p>
      ) : (
        <div className="table-scroll">
          <table className="table compact stack-mobile">
            <thead><tr><th>Partner</th><th>Link</th><th className="num">Trial</th><th className="num">Signups</th><th className="num">On trial</th><th className="num">Paying</th><th /></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className={p.active ? '' : 'muted'}>
                  <td className="cell-title"><b>{p.name}</b>{!p.active && <span className="badge sm">off</span>}{p.notes && <div className="muted small">{p.notes}</div>}</td>
                  <td data-label="Link" className="break small">{linkFor(p)}</td>
                  <td className="num nowrap" data-label="Trial">{p.trial_days} days</td>
                  <td className="num" data-label="Signups">{p.signups}</td>
                  <td className="num" data-label="On trial">{p.on_trial}</td>
                  <td className="num" data-label="Paying">{p.paying}</td>
                  <td className="right nowrap">
                    {p.active ? <button className="btn ghost sm" onClick={() => copy(p)}>{copied === p.id ? 'Copied' : 'Copy link'}</button> : null}{' '}
                    <button
                      className="btn ghost sm"
                      onClick={() => {
                        const v = prompt(`Free trial for new signups through ${p.name} (1 to 90 days):`, p.trial_days);
                        if (v != null && v !== '') update(p, { trial_days: v });
                      }}
                    >
                      Trial length
                    </button>{' '}
                    <button className="btn ghost sm" onClick={() => update(p, { active: !p.active }, p.active ? `Turn off ${p.name}'s link? People who open it will get the standard trial instead.` : null)}>
                      {p.active ? 'Turn off' : 'Turn on'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const DEMO_STATUS = { new: 'New', contacted: 'Contacted', closed: 'Closed' };

/** "Book a demo" requests from the public homepage. */
function DemoRequests() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const [show, setShow] = useState('open');
  const load = useCallback(() => api.get('/api/admin/demo-requests').then((d) => setRows(d.requests)).catch((e) => setError(e.message)), []);
  useEffect(() => {
    load();
  }, [load]);
  const setStatus = async (r, status) => {
    try {
      await api.put(`/api/admin/demo-requests/${r.id}`, { status });
      setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, status } : x)));
    } catch (e) {
      setError(e.message);
    }
  };
  const shown = (rows || []).filter((r) => show === 'all' || r.status !== 'closed');
  const fresh = (rows || []).filter((r) => r.status === 'new').length;
  return (
    <section className="card">
      <div className="row between wrap gap">
        <h2 className="no-margin">Demo requests {fresh > 0 && <span className="status-tag behind">{fresh} new</span>}</h2>
        <select className="inline-select" value={show} onChange={(e) => setShow(e.target.value)} aria-label="Show">
          <option value="open">Open requests</option>
          <option value="all">All requests</option>
        </select>
      </div>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {!rows ? <Spinner label="Loading…" /> : shown.length === 0 ? (
        <p className="muted">No {show === 'open' ? 'open ' : ''}demo requests yet. They arrive from the "Book a demo" form on the homepage.</p>
      ) : (
        <div className="table-scroll">
          <table className="table stack-mobile">
            <thead><tr><th>Received</th><th>Name</th><th>Company</th><th>Contact</th><th>Team</th><th>Interest</th><th>Message</th><th>Status</th></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  <td className="cell-title nowrap">{fmtDateTime(r.created_at)}</td>
                  <td data-label="Name"><b>{r.name}</b></td>
                  <td data-label="Company">{r.company}</td>
                  <td data-label="Contact" className="break">
                    <a href={`mailto:${r.email}`}>{r.email}</a>
                    {r.phone && <><br /><a href={`tel:${r.phone.replace(/[^\d+]/g, '')}`}>{r.phone}</a></>}
                  </td>
                  <td data-label="Team">{r.team_size || '–'}</td>
                  <td data-label="Interest">{r.interest === 'enterprise' ? <span className="status-tag ahead">Enterprise</span> : r.interest === 'pm_team' ? 'Remote PM team' : r.interest === 'plan' ? 'A plan' : '–'}</td>
                  <td data-label="Message" className="muted">{r.message || '–'}</td>
                  <td data-label="Status">
                    <select className="inline-select" value={r.status} onChange={(e) => setStatus(r, e.target.value)} aria-label={`Status for ${r.name}`}>
                      {Object.entries(DEMO_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Plan prices (platform admin). Changing a price affects new subscriptions; existing ones keep their price. */
function PriceEditor() {
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState({});
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    api.get('/api/billing').then(setData).catch((e) => setError(e.message));
  }, []);
  if (!data) return error ? <ErrorNote error={error} /> : null;
  const key = (p, c, i, kind = 'list') => `${kind}|${p}|${c}|${i}`;
  const val = (p, c, i) => draft[key(p, c, i)] ?? data.prices[p]?.[c]?.[i] ?? '';
  const fval = (p, c, i) => draft[key(p, c, i, 'founding')] ?? data.founding_amounts?.[p]?.[c]?.[i] ?? '';
  const save = async () => {
    setError(null);
    try {
      const prices = Object.entries(draft).map(([k, amount]) => {
        const [kind, plan, currency, interval] = k.split('|');
        return { kind, plan, currency, interval, amount };
      });
      const res = await api.put('/api/billing/admin/prices', { prices });
      setData((d) => ({ ...d, prices: res.prices, founding_prices: res.founding_prices, founding_amounts: res.founding_amounts }));
      setDraft({});
      setSaved(true);
    } catch (e) {
      setError(e.message);
    }
  };
  const paid = data.plans.filter((p) => p.key !== 'free');
  return (
    <section className="card">
      <h2 className="no-margin">Plan prices</h2>
      <p className="muted small">New prices apply to new subscriptions. Existing subscribers keep the price they signed up at.{!data.payments_enabled && ' Online payments are off until PAYSTACK_SECRET_KEY is set.'}</p>
      {data.founding_places && (
        <p className="muted small">
          <b>Founding offer:</b> {data.founding_places.used} of {data.founding_places.limit} places taken ({data.founding_places.left} left). Founding companies pay the founding price
          for their first {data.founding_months} months, then their subscription moves to the list price. Leave a founding price empty for none; set FOUNDING_COMPANIES to change the number of places.
        </p>
      )}
      <ErrorNote error={error} onClose={() => setError(null)} />
      <div className="table-scroll">
        <table className="table compact">
          <thead><tr><th>Plan</th><th className="num">₦ / month</th><th className="num">₦ / year</th><th className="num">$ / month</th><th className="num">$ / year</th></tr></thead>
          <tbody>
            {paid.map((p) => (
              <tr key={p.key}>
                <td><b>{p.name}</b></td>
                {['NGN', 'USD'].flatMap((c) => ['monthly', 'annually'].map((i) => (
                  <td key={c + i} className="num">
                    <input
                      className="price-input"
                      type="number"
                      min="1"
                      step={c === 'USD' ? '0.01' : '1'}
                      value={val(p.key, c, i)}
                      aria-label={`${p.name} ${c} ${i}`}
                      onChange={(e) => {
                        setSaved(false);
                        setDraft((d) => ({ ...d, [key(p.key, c, i)]: e.target.value }));
                      }}
                    />
                  </td>
                )))}
              </tr>
            ))}
            {paid.filter((p) => ['professional', 'business'].includes(p.key)).map((p) => (
              <tr key={`f-${p.key}`} className="founding-row">
                <td><b>{p.name}</b><div className="muted small">founding price</div></td>
                {['NGN', 'USD'].flatMap((c) => ['monthly', 'annually'].map((i) => (
                  <td key={c + i} className="num">
                    <input
                      className="price-input"
                      type="number"
                      min="1"
                      step={c === 'USD' ? '0.01' : '1'}
                      placeholder="none"
                      value={fval(p.key, c, i)}
                      aria-label={`${p.name} founding ${c} ${i}`}
                      onChange={(e) => {
                        setSaved(false);
                        setDraft((d) => ({ ...d, [key(p.key, c, i, 'founding')]: e.target.value }));
                      }}
                    />
                  </td>
                )))}
              </tr>
            ))}
            {[['credits_1', 'AI programme credit', '1 credit'], ['credits_5', 'AI programme credits', 'pack of 5'], ['credits_10', 'AI programme credits', 'pack of 10'], ['setup', 'Set-up package', 'per project']].map(([k, label, sub]) => (
              <tr key={k}>
                <td><b>{label}</b><div className="muted small">{sub} · one-off</div></td>
                {['NGN', 'USD'].map((c) => (
                  <td key={c} className="num" colSpan={2}>
                    <input className="price-input" type="number" min="1" value={val(k, c, 'once')} aria-label={`${label} ${sub} ${c}`}
                      onChange={(e) => { setSaved(false); setDraft((d) => ({ ...d, [key(k, c, 'once')]: e.target.value })); }} />
                  </td>
                ))}
              </tr>
            ))}
            {[['svc_reports', 'Reports service', 'Starter and above'], ['svc_reports_valuations', 'Reports + valuations', 'Professional and above'], ['pm_service_professional', 'Remote PM team', 'Professional'], ['pm_service', 'Remote PM team', 'Business']].map(([k, name, label]) => (
              <tr key={k}>
                <td><b>{name}</b><div className="muted small">per project · {label}</div></td>
                {['NGN', 'USD'].map((c) => (
                  <td key={c} className="num" colSpan={2}>
                    <input className="price-input" type="number" min="1" value={val(k, c, 'monthly')} aria-label={`${name} ${label} ${c} monthly`}
                      onChange={(e) => { setSaved(false); setDraft((d) => ({ ...d, [key(k, c, 'monthly')]: e.target.value })); }} /> <span className="muted small">/ month</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row gap end">
        {saved && <span className="muted small">Prices saved.</span>}
        <button className="btn primary sm" disabled={!Object.keys(draft).length} onClick={save}>Save prices</button>
      </div>
    </section>
  );
}

const SETUP_STATUS = { paid: ['risk', 'Paid, to start'], in_progress: ['active', 'In progress'], done: ['ahead', 'Done'], cancelled: ['', 'Cancelled'] };

/** Paid set-up packages (platform admin): start them, then mark them done (which ends the team's access). */
function SetupPackages() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api.get('/api/admin/addons/setup-packages').then((d) => setRows(d.packages)).catch((e) => setError(e.message)), []);
  useEffect(() => {
    load();
  }, [load]);
  const act = async (s, action, ask) => {
    const note = prompt(ask, '');
    if (note === null) return;
    try {
      await api.put(`/api/admin/addons/setup-packages/${s.id}`, { action, note });
      load();
    } catch (e) {
      setError(e.message);
    }
  };
  if (!rows) return error ? <ErrorNote error={error} /> : null;
  const open = rows.filter((r) => r.status === 'paid').length;
  return (
    <section className="card">
      <h2 className="no-margin">Set-up packages {open > 0 && <span className="status-tag behind">{open} to start</span>}</h2>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {rows.length === 0 ? (
        <p className="muted">None yet. Customers buy the set-up package from a project's More menu.</p>
      ) : (
        <div className="table-scroll">
          <table className="table stack-mobile">
            <thead><tr><th>Project</th><th>Bought by</th><th>Notes</th><th>Status</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => {
                const [cls, label] = SETUP_STATUS[r.status] || ['', r.status];
                return (
                  <tr key={r.id}>
                    <td className="cell-title"><b>{r.project_name}</b><div className="muted small">{r.company_name}</div></td>
                    <td data-label="Bought by" className="small">{r.requested_by}<div className="muted break">{r.requested_by_email}{r.contact_phone ? ` · ${r.contact_phone}` : ''}</div><div className="muted">Paid {fmtDateTime(r.paid_at)}{r.amount ? ` · ${r.currency === 'USD' ? '$' : '₦'}${Number(r.amount).toLocaleString()}` : ''}</div></td>
                    <td data-label="Notes" className="small pm-notes-cell">{r.notes || '–'}</td>
                    <td data-label="Status"><span className={`status-tag ${cls}`}>{label}</span>{r.done_at && <div className="muted small">{fmtDateTime(r.done_at).split(',')[0]}</div>}</td>
                    <td className="right nowrap">
                      {r.status === 'paid' && <button className="btn primary sm" onClick={() => act(r, 'start', 'Start: optional note for the customer (e.g. training date)')}>Start</button>}{' '}
                      {['paid', 'in_progress'].includes(r.status) && <button className="btn ghost sm" onClick={() => act(r, 'done', 'Mark done: optional message emailed to the customer. Your team loses access to the project.')}>Mark done</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small">While a package is paid and not done, your team can open the project from the Projects list.</p>
    </section>
  );
}

const PM_STATUS = { consent: ['', 'Waiting for the contractor'], requested: ['risk', 'New request'], approved: ['active', 'Approved, awaiting payment'], active: ['ahead', 'Active'], cancelled: ['risk', 'Cancelled (ending)'], ended: ['', 'Ended'], declined: ['behind', 'Declined'] };

/** Done-for-you service requests and services (platform admin): reports, reports + valuations, remote PM team. */
function PmRequests() {
  const [rows, setRows] = useState(null);
  const [team, setTeam] = useState([]);
  const [error, setError] = useState(null);
  const [sched, setSched] = useState(null); // service id whose schedule is open
  const [quote, setQuote] = useState(null); // { id, price, currency, message }: approving a quoted service (owner monitoring)
  const load = useCallback(() => api.get('/api/admin/pm-services').then((d) => { setRows(d.services); setTeam(d.reviewers || []); }).catch((e) => setError(e.message)), []);
  const assign = async (s, uid) => {
    try {
      await api.put(`/api/admin/pm-services/${s.id}`, { action: 'assign', reviewer_user_id: uid ? Number(uid) : null });
      load();
    } catch (e) {
      setError(e.message);
    }
  };
  useEffect(() => {
    load();
  }, [load]);
  const act = async (s, action, question, askMessage) => {
    if (question && !confirm(question)) return;
    let message = '';
    if (askMessage) {
      message = prompt(askMessage, '');
      if (message === null) return;
    }
    try {
      await api.put(`/api/admin/pm-services/${s.id}`, { action, message });
      load();
    } catch (e) {
      setError(e.message);
    }
  };
  if (!rows) return error ? <ErrorNote error={error} /> : null;
  const fresh = rows.filter((r) => r.status === 'requested').length;
  return (
    <section className="card">
      <h2 className="no-margin">Done-for-you services {fresh > 0 && <span className="status-tag behind">{fresh} new</span>}</h2>
      <p className="muted small">Once you assign a reviewer, only they and you can open the customer's project. With no reviewer, your whole team can.</p>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {rows.length === 0 ? (
        <p className="muted">No requests yet. Customers request a service from a project's Project options menu.</p>
      ) : (
        <div className="table-scroll">
          <table className="table stack-mobile">
            <thead><tr><th>Project</th><th>Service</th><th>Requested by</th><th>Notes</th><th>Status</th><th>Reviewer</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => {
                const [cls, label] = PM_STATUS[r.status] || ['', r.status];
                return (
                  <Fragment key={r.id}>
                  <tr>
                    <td className="cell-title"><b>{r.project_name}</b><div className="muted small">{r.company_name}</div></td>
                    <td data-label="Service" className="small">
                      <b>{r.type_name}</b>
                      {r.schedule && ['requested', 'approved', 'active', 'cancelled'].includes(r.status) && (
                        <div className="muted">
                          Weekly: {r.schedule.weekday_name.slice(0, 3)} {r.schedule.due_time}{' '}
                          <button className="link-btn" onClick={() => setSched(sched === r.id ? null : r.id)} aria-expanded={sched === r.id} aria-label={`Schedule for ${r.project_name}`}>{sched === r.id ? 'Close' : 'Schedule'}</button>
                        </div>
                      )}
                    </td>
                    <td data-label="Requested by" className="small">{r.requested_by}{r.paid_by_owner && <span className="muted"> (owner, client portal)</span>}<div className="muted break">{r.requested_by_email}{r.contact_phone ? ` · ${r.contact_phone}` : ''}</div><div className="muted">{fmtDateTime(r.requested_at)}</div></td>
                    <td data-label="Notes" className="small pm-notes-cell">{r.notes || '–'}</td>
                    <td data-label="Status">
                      <span className={`status-tag ${cls}`}>{label}</span>
                      {r.current_period_end && ['active', 'cancelled'].includes(r.status) && <div className="muted small">Paid to {fmtDateTime(r.current_period_end).split(',')[0]}{r.currency ? ` · ${r.currency}` : ''}</div>}
                      {r.subscription_status === 'attention' && <div className="bad-text small">Payment failed</div>}
                      {['active', 'cancelled'].includes(r.status) && (
                        <div className="muted small" title="Reviewer time recorded on deliverables marked done in the last 30 days">
                          {r.done_30d} done · {r.minutes_30d >= 60 ? `${(r.minutes_30d / 60).toFixed(1)} h` : `${r.minutes_30d} min`} in 30 days
                          {r.minutes_30d > 0 && r.amount ? ` · ${r.currency === 'NGN' ? '₦' : '$'}${Math.round(r.amount / (r.minutes_30d / 60)).toLocaleString()} per hour` : ''}
                        </div>
                      )}
                    </td>
                    <td data-label="Reviewer">
                      {['requested', 'approved', 'active', 'cancelled'].includes(r.status) ? (
                        <select className="inline-select" value={r.reviewer?.id || ''} onChange={(e) => assign(r, e.target.value)} aria-label={`Reviewer for ${r.project_name}`}>
                          <option value="">Whole team</option>
                          {team.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                        </select>
                      ) : (
                        <span className="small">{r.reviewer?.name || '–'}</span>
                      )}
                    </td>
                    <td className="right nowrap">
                      {r.status === 'requested' && (
                        <>
                          {r.type === 'owner_monitoring' ? (
                            <button className={`btn ${quote?.id === r.id ? 'ghost' : 'primary'} sm`} onClick={() => setQuote(quote?.id === r.id ? null : { id: r.id, price: '', currency: r.paid_by_owner ? 'USD' : r.checkout_currency || 'USD', message: '' })} aria-expanded={quote?.id === r.id}>Set price</button>
                          ) : (
                            <button className="btn primary sm" onClick={() => act(r, 'approve', null, 'Approve: optional message to the customer (scope agreed, start date…)')}>Approve</button>
                          )}{' '}
                          <button className="btn ghost sm" onClick={() => act(r, 'decline', null, 'Decline: optional message to the customer')}>Decline</button>
                        </>
                      )}
                      {['approved', 'active', 'cancelled'].includes(r.status) && (
                        <button className="btn ghost sm danger-text" onClick={() => act(r, 'end', `End the ${r.type_name} for ${r.project_name} now? Your team loses access immediately and Paystack billing stops.`)}>End now</button>
                      )}
                    </td>
                  </tr>
                  {quote?.id === r.id && (
                    <tr className="svc-schedule-row">
                      <td colSpan={7}>
                        <form
                          className="quote-form"
                          onSubmit={async (e) => {
                            e.preventDefault();
                            try {
                              await api.put(`/api/admin/pm-services/${r.id}`, { action: 'approve', price: Number(quote.price), currency: quote.currency, message: quote.message });
                              setQuote(null);
                              load();
                            } catch (err) {
                              setError(err.message);
                            }
                          }}
                        >
                          <label className="field">
                            <span className="field-label">Monthly price</span>
                            <input type="number" min="1" step="any" value={quote.price} onChange={(e) => setQuote({ ...quote, price: e.target.value })} required aria-label={`Monthly price for ${r.project_name}`} />
                          </label>
                          {r.paid_by_owner ? (
                            <label className="field">
                              <span className="field-label">Currency</span>
                              <select value={quote.currency} onChange={(e) => setQuote({ ...quote, currency: e.target.value })}>
                                <option value="USD">US dollars</option>
                                <option value="NGN">Naira</option>
                              </select>
                            </label>
                          ) : (
                            <p className="muted small">In {r.checkout_currency === 'NGN' ? 'naira' : 'US dollars'}, the customer's currency.</p>
                          )}
                          <label className="field grow">
                            <span className="field-label">Message to the {r.paid_by_owner ? 'owner' : 'customer'} (optional)</span>
                            <input value={quote.message} onChange={(e) => setQuote({ ...quote, message: e.target.value })} placeholder="Scope agreed, start date…" />
                          </label>
                          <button className="btn primary sm">Approve at this price</button>
                          <button type="button" className="btn ghost sm" onClick={() => setQuote(null)}>Cancel</button>
                        </form>
                      </td>
                    </tr>
                  )}
                  {sched === r.id && (
                    <tr className="svc-schedule-row">
                      <td colSpan={7}>
                        <ServiceSchedule
                          title={`Schedule for ${r.project_name}`}
                          schedule={r.schedule}
                          editable
                          onSave={async (body) => {
                            await api.put(`/api/admin/pm-services/${r.id}`, { action: 'schedule', ...body });
                            await load();
                          }}
                        />
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
