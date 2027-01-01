// Belonging to several companies: switching between them, and accepting invitations to join one.
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, fmtDate } from '../api.js';
import { ErrorNote } from '../components/ui.jsx';
import { AuthShell } from './AuthPages.jsx';

/** Switch this login to another company and reload the app there. */
export async function switchCompany(id, to = '/') {
  await api.post('/api/auth/switch-company', { company_id: id });
  window.location.assign(to);
}

/** The list of pending invitations with Accept / Decline. `onChange` runs after a decline. */
export function InvitationList({ invitations, onChange }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const act = async (inv, accept) => {
    setBusy(inv.id);
    setError(null);
    try {
      if (accept) {
        await api.post(`/api/auth/invitations/${inv.id}/accept`, { switch: true });
        window.location.assign('/'); // open the company they just joined
        return;
      }
      if (!confirm(`Decline the invitation to join ${inv.company_name}?`)) return;
      await api.post(`/api/auth/invitations/${inv.id}/decline`);
      await onChange?.();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="stack">
      <ErrorNote error={error} onClose={() => setError(null)} />
      {invitations.map((inv) => (
        <div key={inv.id} className="invite-row">
          <div>
            <b>{inv.company_name}</b>
            <div className="muted small">
              {inv.invited_by ? `Invited by ${inv.invited_by}` : 'Invitation'} · {inv.monitoring_project ? `as the contractor on ${inv.monitoring_project}` : inv.role === 'admin' ? 'as a global admin' : 'as a member'} · {fmtDate(String(inv.created_at).slice(0, 10))}
            </div>
            {inv.monitoring_project && (
              <p className="small invite-notice">
                <b>About photos on this project.</b> {inv.company_name} has owner monitoring on {inv.monitoring_project}. Proj4D records when and where each
                site photo is taken and, if you allow it, your phone's location when you add a photo. {inv.company_name} sees these checks in its reports. You
                can say no to sharing your phone's location when your phone asks. Please tell anyone else who takes photos for this project.
              </p>
            )}
          </div>
          <div className="row gap">
            <button className="btn primary sm" disabled={busy != null} onClick={() => act(inv, true)}>{busy === inv.id ? 'Joining…' : 'Accept'}</button>
            <button className="btn ghost sm" disabled={busy != null} onClick={() => act(inv, false)}>Decline</button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Logged in, but no company is open: every company left them, or only invitations are waiting. */
export function NoCompanyScreen({ me, reload, onLogout }) {
  const inv = me.invitations || [];
  return (
    <AuthShell title={inv.length ? 'Join a company' : 'No company yet'} footer={<>Signed in as {me.user.email}. <button className="link-btn" onClick={onLogout}>Log out</button></>}>
      {inv.length ? (
        <>
          <p>You've been invited to join {inv.length === 1 ? 'a company' : 'these companies'} on Proj4D. Accept to start working with them.</p>
          <InvitationList invitations={inv} onChange={reload} />
        </>
      ) : (
        <p>You're not a member of any company at the moment. Ask a company admin to invite you, then log in again.</p>
      )}
    </AuthShell>
  );
}

/** /invitations: the page the invitation email links to. */
export function InvitationsPage({ me, reload }) {
  const inv = me.invitations || [];
  return (
    <div className="narrow-page">
      <h1>Invitations</h1>
      {inv.length ? (
        <section className="card">
          <p className="muted">Accepting adds the company to your account. You keep access to your other companies and can switch between them from the menu in the top-right corner.</p>
          <InvitationList invitations={inv} onChange={reload} />
        </section>
      ) : (
        <p className="muted">You have no pending invitations. <Link to="/">Back to projects</Link></p>
      )}
    </div>
  );
}

/** A slim bar on every page while invitations are waiting. */
export function InvitationBanner({ me }) {
  const inv = me.invitations || [];
  if (!inv.length) return null;
  return (
    <div className="plan-banner">
      <span>
        {inv.length === 1 ? (
          <><b>{inv[0].company_name}</b> invited you to join their team on Proj4D.</>
        ) : (
          <>You have <b>{inv.length}</b> invitations to join other companies.</>
        )}
      </span>
      <Link className="btn sm primary" to="/invitations">View</Link>
    </div>
  );
}

/** /go?c=<company>&to=<path>: links from notifications, which may belong to another of the person's companies. */
export function GoPage({ me }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const done = useRef(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const raw = params.get('to') || '/';
    const to = raw.startsWith('/') && !raw.startsWith('//') ? raw : '/';
    const c = Number(params.get('c'));
    if (!c || c === me.company.id) return navigate(to, { replace: true });
    if (!(me.companies || []).some((x) => x.id === c)) return setError("This link is for a company you're no longer a member of.");
    switchCompany(c, to).catch((e) => setError(e.message));
  }, [params, me, navigate]);
  return error ? <ErrorNote error={error} /> : <p className="muted">Opening…</p>;
}

/** Entries for the user menu: the other companies this person can switch to. */
export function CompanySwitcher({ me }) {
  const others = (me.companies || []).filter((c) => !c.current);
  if (!others.length) return null;
  return (
    <>
      <div className="menu-label">Switch company</div>
      {others.map((c) => (
        <button key={c.id} onClick={() => switchCompany(c.id).catch((e) => alert(e.message))}>
          {c.name}
          <span className="muted small"> · {c.role === 'admin' ? 'global admin' : 'member'}</span>
        </button>
      ))}
      <div className="menu-sep" />
    </>
  );
}
