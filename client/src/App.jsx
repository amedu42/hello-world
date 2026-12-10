import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api } from './api.js';
import { Spinner } from './components/ui.jsx';
import { SignConfirmProvider } from './components/Signature.jsx';
import { ForgotPasswordPage, LoginPage, ResetPasswordPage, SignupPage, VerifyEmailGate, VerifyEmailPage } from './pages/AuthPages.jsx';
import { LegalFooter, PrivacyPage, TermsPage } from './pages/LegalPages.jsx';
import AttendancePage from './pages/AttendancePage.jsx';
import CompanySettings from './pages/CompanySettings.jsx';
import MaterialsPage from './pages/MaterialsPage.jsx';
import NotificationsPage from './pages/NotificationsPage.jsx';
import Home from './pages/Home.jsx';
import ProjectDashboard from './pages/ProjectDashboard.jsx';
import ProgrammeGeneratorPage from './pages/ProgrammeGeneratorPage.jsx';
import BillingPage from './pages/BillingPage.jsx';
import ClientPortalPage from './pages/ClientPortalPage.jsx';
import PmServicePage from './pages/PmServicePage.jsx';
import SetupPage from './pages/SetupPage.jsx';
import CostPage from './pages/CostPage.jsx';
import RisksPage from './pages/RisksPage.jsx';
import QualityPage from './pages/QualityPage.jsx';
import CommsPage from './pages/CommsPage.jsx';
import MeetingPage from './pages/MeetingPage.jsx';
import ProgressReportsPage from './pages/ProgressReportsPage.jsx';
import ProgressReportEditor from './pages/ProgressReportEditor.jsx';
import ReportForm from './pages/ReportForm.jsx';
import ReportView from './pages/ReportView.jsx';
import { AccountPage, AdminPage, TeamPage } from './pages/TeamPages.jsx';
import { CompanySwitcher, GoPage, InvitationBanner, InvitationsPage, NoCompanyScreen } from './pages/CompanyPages.jsx';

const StatusCtx = createContext({ ai: false, features: {} });
export const useStatus = () => useContext(StatusCtx);
const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

export default function App() {
  const [me, setMe] = useState(undefined); // undefined = loading, null = logged out
  const [offline, setOffline] = useState(false); // couldn't reach the server while starting up
  const [status, setStatus] = useState({ ai: false, features: {} });
  const navigate = useNavigate();
  const location = useLocation();

  const reload = useCallback(async () => {
    try {
      const m = await api.get('/api/auth/me');
      setOffline(false);
      setMe(m);
      api.get('/api/status').then(setStatus).catch(() => {});
    } catch (e) {
      // No connection isn't the same as being logged out: offer to try again instead of showing the login page.
      if (e.network) setOffline(true);
      else setMe(null);
    }
  }, []);

  // While showing the connection message, try again as soon as the device is back online.
  useEffect(() => {
    if (!offline) return undefined;
    const again = () => reload();
    window.addEventListener('online', again);
    const t = setInterval(again, 20000);
    return () => {
      window.removeEventListener('online', again);
      clearInterval(t);
    };
  }, [offline, reload]);

  // Drop-down menus (<details class="menu">): keep them on screen, close on outside tap or after a choice.
  useEffect(() => {
    const place = (details) => {
      const list = details.querySelector('.menu-list');
      if (!list) return;
      list.classList.remove('open-right');
      const r = list.getBoundingClientRect();
      if (r.left < 8) list.classList.add('open-right');
    };
    const onToggle = (e) => {
      const d = e.target;
      if (d.matches?.('details.menu') && d.open) place(d);
    };
    const onClick = (e) => {
      document.querySelectorAll('details.menu[open]').forEach((d) => {
        const inside = d.contains(e.target);
        const chose = inside && e.target.closest('.menu-list a, .menu-list button');
        if (!inside || chose) d.removeAttribute('open');
      });
    };
    document.addEventListener('toggle', onToggle, true);
    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('toggle', onToggle, true);
      document.removeEventListener('click', onClick);
    };
  }, []);

  useEffect(() => {
    reload();
    const onUnauthorized = () => setMe(null);
    window.addEventListener('sp:unauthorized', onUnauthorized);
    return () => window.removeEventListener('sp:unauthorized', onUnauthorized);
  }, [reload]);

  // Tell the installed app's launch screen (index.html) that the first screen is ready.
  useEffect(() => {
    if (me !== undefined || offline) window.dispatchEvent(new Event('p4d:ready'));
  }, [me, offline]);

  if (me === undefined && offline) return <ConnectionLost onRetry={reload} />;
  if (me === undefined) return <div className="container"><Spinner label="Loading…" /></div>;

  if (!me) {
    const afterLogin = async () => {
      await reload();
      const authPaths = ['/login', '/signup', '/forgot-password', '/reset-password'];
      navigate(authPaths.includes(location.pathname) ? '/' : location.pathname + location.search, { replace: true });
    };
    return (
      <Routes>
        <Route path="/signup" element={<SignupPage onDone={afterLogin} />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage onDone={afterLogin} />} />
        <Route path="/verify-email" element={<VerifyEmailPage loggedIn={false} />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="*" element={<LoginPage onDone={afterLogin} />} />
      </Routes>
    );
  }

  const logout = async () => {
    await api.post('/api/auth/logout').catch(() => {});
    setMe(null);
    navigate('/login', { replace: true });
  };

  // The emailed confirmation link, opened while logged in.
  if (location.pathname === '/verify-email') {
    return <VerifyEmailPage loggedIn onDone={async () => { await reload(); navigate('/', { replace: true }); }} />;
  }
  // New accounts confirm their email address before using the app.
  if (!me.user.email_verified) {
    return <VerifyEmailGate me={me} onVerified={async () => { await reload(); navigate('/', { replace: true }); }} onLogout={logout} />;
  }

  // Signed in, but no company is open (only invitations waiting, or every company removed them).
  if (!me.company) return <NoCompanyScreen me={me} reload={reload} onLogout={logout} />;

  // A temporary password must be changed before anything else.
  const forcePassword = me.user.must_change_password;

  return (
    <AuthCtx.Provider value={{ me, reload }}>
      <StatusCtx.Provider value={status}>
        <header className="topbar">
          <Link to="/" className="brand">
            <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
              <rect width="32" height="32" rx="7" fill="var(--brand)" />
              <path d="M7 23h18M10 23V13l6-4 6 4v10" stroke="var(--accent)" strokeWidth="2.6" fill="none" strokeLinejoin="round" />
            </svg>
            <span>Proj4D</span>
          </Link>
          <div className="topbar-right">
            {status.ai || !status.ai_server ? (
              <span className={`ai-pill ${status.ai ? 'on' : ''}`} title={status.ai ? 'AI features are available' : 'AI features are off on this server'}>
                <Sparkle /> AI {status.ai ? 'on' : 'off'}
              </span>
            ) : (
              <Link to="/billing" className="ai-pill upgrade" title="AI features are included in the Starter plan and above">
                <Sparkle /> Get AI
              </Link>
            )}
            <details className="menu user-menu">
              <summary>
                <span className="avatar" aria-hidden="true">{me.user.name.slice(0, 1).toUpperCase()}</span>
                <span className="user-meta">
                  <span className="user-company">{me.company.name}</span>
                  <span className="user-name">{me.user.name}</span>
                </span>
                ▾
              </summary>
              <div className="menu-list" onClick={(e) => e.target.closest('a,button') && e.currentTarget.parentElement.removeAttribute('open')}>
                <CompanySwitcher me={me} />
                <Link to="/">Projects</Link>
                <Link to="/team">Team</Link>
                {me.user.role === 'admin' && <Link to="/settings">Company settings</Link>}
                <Link to="/billing">Plan &amp; billing</Link>
                <Link to="/notifications">Notifications</Link>
                <Link to="/account">Your account</Link>
                {me.invitations?.length > 0 && <Link to="/invitations">Invitations ({me.invitations.length})</Link>}
                {me.platform_admin && <Link to="/admin">Platform admin</Link>}
                <button onClick={logout}>Log out</button>
              </div>
            </details>
          </div>
        </header>
        <PlanBanner me={me} />
        {location.pathname !== '/invitations' && <InvitationBanner me={me} />}
        <main className="container">
          {location.pathname === '/terms' ? (
            <TermsPage />
          ) : location.pathname === '/privacy' ? (
            <PrivacyPage />
          ) : forcePassword ? (
            <AccountPage />
          ) : (
            <SignConfirmProvider>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/login" element={<Navigate to="/" replace />} />
              <Route path="/signup" element={<Navigate to="/" replace />} />
              <Route path="/forgot-password" element={<Navigate to="/account" replace />} />
              <Route path="/reset-password" element={<ResetPasswordPage onDone={reload} />} />
              <Route path="/projects/:id" element={<ProjectDashboard />} />
              <Route path="/projects/:id/reports/new" element={<ReportForm />} />
              <Route path="/projects/:id/attendance" element={<AttendancePage />} />
              <Route path="/projects/:id/materials" element={<MaterialsPage />} />
              <Route path="/projects/:id/programme-generator" element={<ProgrammeGeneratorPage />} />
              <Route path="/projects/:id/progress-reports" element={<ProgressReportsPage />} />
              <Route path="/projects/:id/clients" element={<ClientPortalPage />} />
              <Route path="/projects/:id/pm-service" element={<PmServicePage />} />
              <Route path="/projects/:id/setup" element={<SetupPage />} />
              <Route path="/projects/:id/costs" element={<CostPage />} />
              <Route path="/projects/:id/risks" element={<RisksPage />} />
              <Route path="/projects/:id/quality" element={<QualityPage />} />
              <Route path="/projects/:id/communication" element={<CommsPage />} />
              <Route path="/projects/:id/meetings/:mid" element={<MeetingPage />} />
              <Route path="/progress-reports/:rid" element={<ProgressReportEditor />} />
              <Route path="/reports/:rid" element={<ReportView />} />
              <Route path="/reports/:rid/edit" element={<ReportForm />} />
              <Route path="/team" element={<TeamPage />} />
              <Route path="/settings" element={<CompanySettings />} />
              <Route path="/billing" element={<BillingPage />} />
              <Route path="/account" element={<AccountPage />} />
              <Route path="/notifications" element={<NotificationsPage />} />
              <Route path="/invitations" element={<InvitationsPage me={me} reload={reload} />} />
              <Route path="/go" element={<GoPage me={me} />} />
              {me.platform_admin && <Route path="/admin" element={<AdminPage />} />}
              <Route path="*" element={<p className="muted">Page not found. <Link to="/">Back to projects</Link></p>} />
            </Routes>
            </SignConfirmProvider>
          )}
          {!['/terms', '/privacy'].includes(location.pathname) && <LegalFooter />}
        </main>
      </StatusCtx.Provider>
    </AuthCtx.Provider>
  );
}

export function Sparkle({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d="M12 2l1.8 5.6L19.5 9.5l-5.7 1.9L12 17l-1.8-5.6L4.5 9.5l5.7-1.9z" />
      <path d="M19 15l.8 2.2 2.2.8-2.2.8L19 21l-.8-2.2-2.2-.8 2.2-.8z" />
    </svg>
  );
}

/** Trial countdown, and a nudge once the trial has ended (company admins only; not on the billing page itself). */
function PlanBanner({ me }) {
  const location = useLocation();
  const b = me.company.billing;
  if (!b || me.user.role !== 'admin' || location.pathname === '/billing') return null;
  const sub = b.subscription;
  if (b.source === 'trial' && b.trial_days_left <= 7) {
    return (
      <div className="plan-banner">
        <span>
          <b>Free trial: {b.trial_days_left} day{b.trial_days_left === 1 ? '' : 's'} left.</b> You have every feature. Choose a plan to keep AI and larger teams after the trial.
        </span>
        <Link className="btn sm primary" to="/billing">Choose a plan</Link>
      </div>
    );
  }
  if (sub?.status === 'attention') {
    return (
      <div className="plan-banner warn">
        <span><b>Your last payment didn't go through.</b> Update your card to keep the {sub.plan_name} plan.</span>
        <Link className="btn sm primary" to="/billing">Fix payment</Link>
      </div>
    );
  }
  return null;
}

/** Shown when the app can't reach the server while starting up (instead of the login page). */
function ConnectionLost({ onRetry }) {
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    await onRetry();
    setBusy(false);
  };
  return (
    <div className="container connection-lost">
      <h1>Can’t reach Proj4D</h1>
      <p className="muted">Check your signal or Wi-Fi. We’ll keep trying and open your projects as soon as the connection is back.</p>
      <button className="btn primary" onClick={retry} disabled={busy}>{busy ? 'Checking…' : 'Try again'}</button>
    </div>
  );
}
