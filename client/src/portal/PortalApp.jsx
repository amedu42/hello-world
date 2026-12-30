// Client portal (/portal): clients log in with their own account and see only the projects they were invited to.
import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { AuthShell } from '../pages/AuthPages.jsx';
import { ErrorNote, Field, Spinner } from '../components/ui.jsx';
import PortalProjectView from '../components/PortalProjectView.jsx';
import { PortalMonitoring } from '../components/OwnerMonitoring.jsx';
import { PORTAL_SIG, SignatureCard } from '../components/Signature.jsx';

export default function PortalApp() {
  const [me, setMe] = useState(undefined);
  const reload = useCallback(async () => {
    try {
      setMe(await api.get('/api/portal/me'));
    } catch {
      setMe(null);
    }
  }, []);
  useEffect(() => {
    document.title = 'Client portal – Proj4D';
    reload();
  }, [reload]);

  if (me === undefined) return <div className="container"><Spinner label="Loading…" /></div>;

  return (
    <Routes>
      <Route path="/portal/set-password" element={<SetPassword onDone={reload} />} />
      <Route path="/portal/forgot" element={<Forgot />} />
      {!me ? (
        <Route path="*" element={<Login onDone={reload} />} />
      ) : (
        <>
          <Route path="/portal" element={<ProjectList me={me} onLogout={reload} />} />
          <Route path="/portal/projects/:id" element={<ProjectPage me={me} onLogout={reload} />} />
          <Route path="/portal/signature" element={<SignaturePage me={me} onLogout={reload} />} />
          <Route path="*" element={<Navigate to="/portal" replace />} />
        </>
      )}
    </Routes>
  );
}

function Login({ onDone }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  return (
    <AuthShell title="Client portal" sub="Follow your project's progress, milestones and reports." footer={<>Are you a contractor? <a href="/login">Log in to Proj4D</a></>}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await api.post('/api/portal/login', { email, password });
            await onDone();
          } catch (err) {
            setError(err.message);
            setBusy(false);
          }
        }}
      >
        <ErrorNote error={error} />
        <Field label="Email"><input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></Field>
        <Field label="Password"><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
        <button className="btn primary lg" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
        <p className="small center-text"><Link to="/portal/forgot">Forgot your password, or never set one?</Link></p>
      </form>
    </AuthShell>
  );
}

function SetPassword({ onDone }) {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const navigate = useNavigate();
  const [info, setInfo] = useState(undefined);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get(`/api/portal/token-info?token=${encodeURIComponent(token)}`).then((i) => { setInfo(i); setName(i.name); }).catch((e) => setInfo({ error: e.message }));
  }, [token]);
  if (info === undefined) return <AuthShell title="One moment…"><Spinner /></AuthShell>;
  if (info.error) {
    return (
      <AuthShell title="This link didn't work">
        <ErrorNote error={info.error} />
        <Link className="btn primary lg" to="/portal/forgot">Send me a new link</Link>
      </AuthShell>
    );
  }
  const invite = info.purpose === 'invite';
  return (
    <AuthShell title={invite ? 'Welcome to the client portal' : 'Choose a new password'} sub={invite ? `Set a password for ${info.email} to follow your project.` : info.email}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await api.post('/api/portal/set-password', { token, password, name });
            await onDone();
            navigate('/portal', { replace: true });
          } catch (err) {
            setError(err.message);
            setBusy(false);
          }
        }}
      >
        <ErrorNote error={error} />
        {invite && <Field label="Your name"><input value={name} onChange={(e) => setName(e.target.value)} required /></Field>}
        <Field label="Password" hint="At least 8 characters."><input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoFocus /></Field>
        <button className="btn primary lg" disabled={busy}>{busy ? 'Saving…' : invite ? 'Open my project' : 'Save and log in'}</button>
      </form>
    </AuthShell>
  );
}

function Forgot() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState(null);
  return (
    <AuthShell title="Get a new link" sub="We'll email you a link to set your password." footer={<Link to="/portal">Back to log in</Link>}>
      {sent ? (
        <div className="note success"><span>If {email} has access to a client portal, a link is on its way. Check your inbox.</span></div>
      ) : (
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            try {
              await api.post('/api/portal/forgot', { email });
              setSent(true);
            } catch (err) {
              setError(err.message);
            }
          }}
        >
          <ErrorNote error={error} />
          <Field label="Email"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></Field>
          <button className="btn primary lg">Send link</button>
        </form>
      )}
    </AuthShell>
  );
}

function PortalTop({ me, onLogout, company }) {
  const logout = async () => {
    await api.post('/api/portal/logout').catch(() => {});
    onLogout();
  };
  return (
    <header className="topbar portal-top" style={company?.color ? { '--portal-brand': company.color } : undefined}>
      <Link to="/portal" className="brand">
        {company?.logo ? <span className="portal-logo"><img src={company.logo} alt="" /></span> : null}
        <span>{company?.name || 'Client portal'}</span>
      </Link>
      <div className="topbar-right">
        <Link to="/portal/signature" className="portal-who small" title="Your signature">{me.client.name}</Link>
        <button className="btn ghost sm portal-logout" onClick={logout}>Log out</button>
      </div>
    </header>
  );
}

function SignaturePage({ me, onLogout }) {
  return (
    <>
      <PortalTop me={me} onLogout={onLogout} />
      <main className="container narrow">
        <nav className="crumbs"><Link to="/portal">Your projects</Link> / <span>Your signature</span></nav>
        <SignatureCard base={PORTAL_SIG} />
        <PortalFooter />
      </main>
    </>
  );
}

function ProjectList({ me, onLogout }) {
  if (me.projects.length === 1 && !me.projects[0].unavailable) return <Navigate to={`/portal/projects/${me.projects[0].id}`} replace />;
  return (
    <>
      <PortalTop me={me} onLogout={onLogout} />
      <main className="container">
        <div className="page-head"><div><h1>Your projects</h1><p className="muted">Projects you've been invited to follow.</p></div></div>
        {me.projects.length === 0 ? (
          <div className="empty-state"><h3>No projects yet</h3><p className="muted">When a contractor gives you access to a project, it appears here.</p></div>
        ) : (
          <div className="project-grid">
            {me.projects.map((p) =>
              p.unavailable ? (
                <div key={p.id} className="card project-card dim-card">
                  <div className="eyebrow">{p.company}</div>
                  <h3>{p.name}</h3>
                  <p className="muted small">{p.unavailable}</p>
                </div>
              ) : (
                <Link key={p.id} to={`/portal/projects/${p.id}`} className="card project-card">
                  <div className="row between">
                    <div>
                      <div className="eyebrow">{p.company}</div>
                      <h3>{p.name}</h3>
                      {p.location && <p className="muted small">{p.location}</p>}
                    </div>
                    <div className="pct">{p.overall}%</div>
                  </div>
                </Link>
              )
            )}
          </div>
        )}
        <PortalFooter />
      </main>
    </>
  );
}

function ProjectPage({ me, onLogout }) {
  const { id } = useParams();
  const [v, setV] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    setV(null);
    api.get(`/api/portal/projects/${id}`).then(setV).catch((e) => setError(e.message));
  }, [id]);
  useEffect(() => {
    if (v) document.title = `${v.project.name} – ${v.company.name}`;
  }, [v]);
  return (
    <>
      <PortalTop me={me} onLogout={onLogout} company={v?.company} />
      <main className="container">
        {error ? (
          <ErrorNote error={error} />
        ) : !v ? (
          <Spinner label="Loading project…" />
        ) : (
          <>
            {me.projects.length > 1 && <nav className="crumbs"><Link to="/portal">Your projects</Link> / <span>{v.project.name}</span></nav>}
            <div className="page-head">
              <div>
                {v.project.code && <div className="eyebrow">{v.project.code}</div>}
                <h1>{v.project.name}</h1>
                <p className="muted">{[v.project.location, v.project.client && `Client: ${v.project.client}`, `By ${v.company.name}`].filter(Boolean).join(' · ')}</p>
              </div>
            </div>
            <PortalProjectView v={v} onReload={() => api.get(`/api/portal/projects/${id}`).then(setV)} />
            {v.role === 'client' && <PortalMonitoring projectId={v.project.id} company={v.company.name} />}
          </>
        )}
        <PortalFooter company={v?.company?.name} />
      </main>
    </>
  );
}

function PortalFooter({ company }) {
  return (
    <footer className="legal-footer portal-footer">
      <span>{company ? `Shared by ${company} with ` : 'Powered by '}<a href="/home">Proj4D</a></span>
      <span aria-hidden="true">·</span>
      <a href="/terms">Terms</a>
      <span aria-hidden="true">·</span>
      <a href="/privacy">Privacy</a>
    </footer>
  );
}

