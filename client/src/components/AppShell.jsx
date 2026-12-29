import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { api, todayISO } from '../api.js';
import { CompanySwitcher } from '../pages/CompanyPages.jsx';
import AiInsightsModal from './AiInsightsModal.jsx';

/** Line icons used by the navigation (24px grid, drawn with the current text colour). */
const PATHS = {
  projects: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
  bell: <path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0" />,
  team: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c1.9.7 3.1 2.5 3.5 5.2" /></>,
  settings: <><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></>,
  overview: <path d="M3 12 12 4l9 8M5 10v10h14V10" />,
  tasks: <path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" />,
  reports: <><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h3" /></>,
  progress: <path d="M3 20h18M5 16l5-5 4 3 6-7" />,
  costs: <><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18M16 15h2" /></>,
  attendance: <><circle cx="10" cy="8" r="3.5" /><path d="M3.5 20c.8-3.5 3.4-5.5 6.5-5.5 1.6 0 3 .5 4.1 1.4M15 18l2 2 4-4" /></>,
  materials: <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9" />,
  quality: <path d="M12 3 4 6v6c0 4.5 3.4 7.8 8 9 4.6-1.2 8-4.5 8-9V6zM8.5 12l2.5 2.5 4.5-5" />,
  risks: <path d="M12 4 2.5 20h19zM12 10v4M12 17h.01" />,
  comms: <path d="M4 5h16v11H9l-5 4z" />,
  clients: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.7 2.5 15.3 0 18M12 3c-2.5 2.7-2.5 15.3 0 18" /></>,
  site: <path d="M2 20h20M5 20V9h6v11M11 13h8v7M7 9V5l4-2v6" />,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  plus: <path d="M12 5v14M5 12h14" />,
  updown: <path d="m7 9 5-5 5 5M7 15l5 5 5-5" />,
  down: <path d="m6 9 6 6 6-6" />,
  left: <path d="m15 6-6 6 6 6" />,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
  right: <path d="m9 6 6 6-6 6" />,
  edit: <path d="M4 20h4L19 9l-4-4L4 16v4z" />,
  download: <path d="M12 4v11m-5-5 5 5 5-5M5 20h14" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  dots: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
  sparkle: <path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />,
  billing: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18" /></>,
  account: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1-4 4-6 8-6s7 2 8 6" /></>,
  receipt: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></>,
  arrowdown: <path d="M12 4v14M6 12l6 6 6-6" />,
  arrowup: <path d="M12 20V6M6 12l6-6 6 6" />,
  trash: <path d="M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
};
export function Icon({ name, size = 18, stroke = 2 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

function BrandMark({ size = 32 }) {
  return (
    <span className="shell-mark" style={{ width: size, height: size }}>
      <svg width={size * 0.56} height={size * 0.56} viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2.4" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 20V10l8-6 8 6v10h-5v-6H9v6z" />
      </svg>
    </span>
  );
}

// ---------- the page's main action, shown in the desktop top bar

const SlotCtx = createContext(null);
/** Puts its children (usually one primary button) in the top bar on desktop. */
export function TopAction({ children }) {
  const el = useContext(SlotCtx);
  return el ? createPortal(children, el) : null;
}

// ---------- which project and section the current page belongs to

const SECTION_LABELS = {
  '': 'Overview', tasks: 'Tasks & programme', reports: 'Daily reports', 'report-today': "Today's report", 'progress-reports': 'Progress reports', costs: 'Costs',
  attendance: 'Attendance', materials: 'Materials', site: 'Site', quality: 'Quality & safety', risks: 'Risks', communication: 'Communication',
  meetings: 'Communication', clients: 'Client portal', setup: 'Set-up package', 'pm-service': 'Done-for-you services', 'programme-generator': 'Tasks & programme',
};
const PAGE_LABELS = { '/': 'Projects', '/team': 'Team', '/settings': 'Company settings', '/billing': 'Plan & billing', '/account': 'Your account', '/notifications': 'Notifications', '/invitations': 'Invitations', '/admin': 'Platform admin', '/review-queue': 'Review queue' };
const LAST_KEY = 'p4d:lastProject';

/** Pages opened by their own address (a report) call this so the sidebar and tab bar show their project. */
export function rememberProject(id) {
  if (!id) return;
  try {
    if (sessionStorage.getItem(LAST_KEY) === String(id)) return;
    sessionStorage.setItem(LAST_KEY, String(id));
  } catch { /* private mode */ }
  window.dispatchEvent(new Event('p4d:project'));
}

function useProjectContext() {
  const { pathname } = useLocation();
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    window.addEventListener('p4d:project', f);
    return () => window.removeEventListener('p4d:project', f);
  }, []);
  const m = pathname.match(/^\/projects\/(\d+)(?:\/([^/]+))?/);
  const inReport = /^\/(reports|progress-reports)\//.test(pathname);
  let id = m ? Number(m[1]) : null;
  if (id) {
    try { sessionStorage.setItem(LAST_KEY, String(id)); } catch { /* private mode */ }
  } else if (inReport) {
    // Reports open by their own address: keep the project they came from in view.
    try { id = Number(sessionStorage.getItem(LAST_KEY)) || null; } catch { id = null; }
  }
  let section = m ? m[2] || '' : null;
  if (section === 'reports' && /\/reports\/new$/.test(pathname)) section = 'report-today';
  if (!m && inReport) section = pathname.startsWith('/progress-reports/') ? 'progress-reports' : 'reports';
  return { id, section, pathname };
}

/** Project sections, in sidebar order. `feature` marks plan-gated ones; `tag` is the plan that adds it. */
function projectSections(project, me) {
  const f = me.company.billing?.features || {};
  return [
    { key: '', label: 'Overview', icon: 'overview' },
    { key: 'tasks', label: 'Tasks & programme', icon: 'tasks' },
    { key: 'reports', label: 'Daily reports', icon: 'reports', match: ['report-today'] },
    { key: 'progress-reports', label: 'Progress reports', icon: 'progress' },
    { key: 'costs', label: project?.my_role === 'admin' ? 'Cost control' : 'Costs & variations', icon: 'costs', locked: !f.costs && 'Pro' },
    { key: 'attendance', label: 'Attendance', icon: 'attendance' },
    { key: 'materials', label: 'Materials', icon: 'materials' },
    { key: 'quality', label: 'Quality & safety', icon: 'quality', locked: !f.quality && 'Business' },
    { key: 'risks', label: 'Risks', icon: 'risks', locked: !f.risks && 'Business' },
    { key: 'communication', label: 'Communication', icon: 'comms', match: ['meetings'], locked: !f.comms && 'Pro' },
    { key: 'clients', label: 'Client portal', icon: 'clients', locked: !f.client_portal && 'Starter' },
  ];
}

export default function AppShell({ me, status, onLogout, banners, children }) {
  const ctx = useProjectContext();
  const navigate = useNavigate();
  const [projects, setProjects] = useState(null);
  const [slot, setSlot] = useState(null);
  const [more, setMore] = useState(false);
  const [askAi, setAskAi] = useState(false);

  const loadProjects = useCallback(() => api.get('/api/projects').then(setProjects).catch(() => {}), []);
  useEffect(() => {
    loadProjects();
  }, [loadProjects, me.company.id]);
  // A project opened that isn't in the list yet (just created, or just shared): refresh the list.
  useEffect(() => {
    if (ctx.id && projects && !projects.some((p) => p.id === ctx.id)) loadProjects();
  }, [ctx.id, projects, loadProjects]);
  useEffect(() => setMore(false), [ctx.pathname]);

  const project = ctx.id ? projects?.find((p) => p.id === ctx.id) || { id: ctx.id } : null;
  const sections = projectSections(project, me);
  const base = project ? `/projects/${project.id}` : '';
  const reportMissing = project?.activity_count > 0 && project.last_report !== todayISO();
  const isAdmin = me.user.role === 'admin';
  const aiReady = !!(project && status.features?.insights);

  const crumb = project
    ? sections.find((s) => s.key === ctx.section || s.match?.includes(ctx.section))?.label || SECTION_LABELS[ctx.section] || 'Overview'
    : PAGE_LABELS[ctx.pathname] || '';
  // Focused full-screen tasks hide the phone tab bar so their own Save bar sits at the bottom.
  const focused = /\/reports\/new$|\/reports\/\d+\/edit$|^\/progress-reports\//.test(ctx.pathname);

  const companyLinks = [
    { to: '/', label: 'All projects', icon: 'projects', end: true },
    { to: '/notifications', label: 'Notifications', icon: 'bell' },
    { to: '/team', label: 'Team', icon: 'team' },
    ...(isAdmin ? [{ to: '/settings', label: 'Company settings', icon: 'settings' }] : []),
    ...(me.platform_team ? [{ to: '/review-queue', label: 'Review queue', icon: 'reports' }] : []),
  ];

  return (
    <SlotCtx.Provider value={slot}>
      <div className={`shell ${project ? 'in-project' : ''} ${focused ? 'focused' : ''}`}>
        {/* ---------- desktop sidebar ---------- */}
        <nav className="sidebar" aria-label="Main">
          <Link to="/" className="sb-brand"><BrandMark /><span>Proj4D</span></Link>

          <details className="menu sb-menu">
            <summary className="sb-item sb-company" aria-label="Company menu">
              <span className="sb-company-mark" aria-hidden="true">{me.company.name.slice(0, 1).toUpperCase()}</span>
              <span className="sb-two">
                <span className="sb-strong">{me.company.name}</span>
                {me.company.billing?.plan_name && <span className="sb-soft">{me.company.billing.plan_name}{me.company.billing.source === 'trial' ? ' trial' : ''}</span>}
              </span>
              <Icon name="updown" size={16} />
            </summary>
            <div className="menu-list">
              <CompanySwitcher me={me} />
              {isAdmin && <Link to="/settings">Company settings</Link>}
              <Link to="/billing">Plan &amp; billing</Link>
              {me.invitations?.length > 0 && <Link to="/invitations">Invitations ({me.invitations.length})</Link>}
            </div>
          </details>

          {companyLinks.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.end} className={({ isActive }) => `sb-item ${isActive ? 'on' : ''}`}>
              <Icon name={l.icon} />{l.label}
            </NavLink>
          ))}

          <div className="sb-sep" />

          {project ? (
            <>
              <ProjectSwitcher project={project} projects={projects} className="sb-project" />
              <div className="sb-group">
                {sections.map((s) => {
                  const on = ctx.section === s.key || s.match?.includes(ctx.section);
                  return (
                    <Link key={s.key} to={`${base}${s.key ? `/${s.key}` : ''}`} className={`sb-item ${on ? 'on' : ''}`} aria-current={on ? 'page' : undefined}>
                      <Icon name={s.icon} />{s.label}
                      {s.key === 'reports' && reportMissing && <span className="sb-dot" title="No daily report today" aria-label="No daily report today" />}
                      {s.locked && <span className="sb-tag">{s.locked}</span>}
                    </Link>
                  );
                })}
              </div>
            </>
          ) : (
            projects?.length > 0 && (
              <div className="sb-group">
                <div className="sb-label">Recent</div>
                {projects.slice(0, 8).map((p) => (
                  <Link key={p.id} to={`/projects/${p.id}`} className="sb-item sb-recent">
                    <span className="sb-recent-name">{p.name}</span>
                    <span className="sb-soft">{p.overall_progress ?? 0}%</span>
                  </Link>
                ))}
              </div>
            )
          )}

          <details className="menu sb-menu sb-user">
            <summary className="sb-item" aria-label="Account menu">
              <span className="avatar" aria-hidden="true">{me.user.name.slice(0, 1).toUpperCase()}</span>
              <span className="sb-two">
                <span className="sb-strong">{me.user.name}</span>
                <span className="sb-soft">{isAdmin ? 'Global admin' : 'Member'}</span>
              </span>
              <Icon name="dots" />
            </summary>
            <div className="menu-list up">
              <Link to="/account">Your account</Link>
              <Link to="/notifications">Notification settings</Link>
              {me.platform_admin && <Link to="/admin">Platform admin</Link>}
              <AiStatusLine status={status} />
              <button onClick={onLogout}>Log out</button>
            </div>
          </details>
        </nav>

        {/* ---------- page area ---------- */}
        <div className="shell-main">
          <header className="shell-top">
            {/* phone: project switcher or brand; desktop: where you are */}
            <div className="st-phone">
              {project ? (
                <ProjectSwitcher project={project} projects={projects} className="st-project" phone company={me.company.name} />
              ) : (
                <Link to="/" className="st-brand"><BrandMark size={36} /><span className="sb-two"><span className="st-soft">{me.company.name}</span><span className="st-strong">Proj4D</span></span></Link>
              )}
              <Link to="/notifications" className="st-icon" aria-label="Notification settings"><Icon name="bell" size={20} /></Link>
            </div>
            <div className="st-desk">
              <div className="st-crumb">
                {project ? (
                  <>
                    <Link to={base}>{project.name || 'Project'}</Link>
                    {crumb && ctx.section !== '' && <><span aria-hidden="true">/</span><b>{crumb}</b></>}
                  </>
                ) : (
                  <b>{crumb}</b>
                )}
              </div>
              <div className="st-actions">
                {aiReady && (
                  <button className="btn ghost" onClick={() => setAskAi(true)}><Icon name="sparkle" size={16} /> Ask AI</button>
                )}
                <span className="st-slot" ref={setSlot} />
              </div>
            </div>
          </header>
          {banners}
          <main className="container">{children}</main>
        </div>

        {/* ---------- phone bottom tabs ---------- */}
        {!focused && (
          <nav className="tabbar" aria-label={project ? 'Project sections' : 'Main'}>
            {project ? (
              <>
                <Tab to={base} icon="overview" label="Overview" on={ctx.section === ''} />
                <Tab to={`${base}/tasks`} icon="tasks" label="Tasks" on={ctx.section === 'tasks' || ctx.section === 'programme-generator'} />
                <div className="tab-center">
                  <button className="tab-fab" aria-label="Today's daily report" onClick={() => navigate(`${base}/report-today`)}><Icon name="plus" size={24} stroke={2.6} /></button>
                  <span>Report</span>
                </div>
                <Tab to={`${base}/site`} icon="site" label="Site" on={['site', 'attendance', 'materials'].includes(ctx.section)} />
              </>
            ) : (
              <>
                <Tab to="/" icon="projects" label="Projects" on={ctx.pathname === '/'} />
                <Tab to="/team" icon="team" label="Team" on={ctx.pathname === '/team'} />
                <Tab to="/notifications" icon="bell" label="Alerts" on={ctx.pathname === '/notifications'} />
              </>
            )}
            <button className={`tab ${more ? 'on' : ''}`} onClick={() => setMore(true)} aria-haspopup="dialog">
              <span className="tab-pip" /><Icon name="menu" size={22} />More
            </button>
          </nav>
        )}

        {more && (
          <MoreSheet
            me={me}
            status={status}
            project={project}
            sections={sections}
            base={base}
            onAskAi={aiReady ? () => { setMore(false); setAskAi(true); } : null}
            onLogout={onLogout}
            onClose={() => setMore(false)}
          />
        )}
        {askAi && project && <AiInsightsModal projectId={project.id} onClose={() => setAskAi(false)} />}
      </div>
    </SlotCtx.Provider>
  );
}

function Tab({ to, icon, label, on }) {
  return (
    <Link to={to} className={`tab ${on ? 'on' : ''}`} aria-current={on ? 'page' : undefined}>
      <span className="tab-pip" /><Icon name={icon} size={22} />{label}
    </Link>
  );
}

function AiStatusLine({ status }) {
  if (status.ai) return <div className="menu-note">AI assistant is on</div>;
  if (status.ai_server) return <Link to="/billing">Get the AI assistant</Link>;
  return <div className="menu-note">AI assistant is off on this server</div>;
}

function ProjectSwitcher({ project, projects, className, phone, company }) {
  const others = (projects || []).filter((p) => p.id !== project.id);
  const pct = project.overall_progress ?? 0;
  return (
    <details className={`menu ${className}`}>
      <summary aria-label="Switch project">
        {phone ? (
          <>
            <BrandMark size={36} />
            <span className="sb-two">
              <span className="st-soft">{company}</span>
              <span className="st-strong st-ellipsis">{project.name || 'Project'}</span>
            </span>
            <Icon name="down" size={16} />
          </>
        ) : (
          <>
            <span className="sbp-row"><span className="sb-label">Project</span><Icon name="updown" size={14} /></span>
            <span className="sbp-name">{project.name || 'Loading…'}</span>
            <span className="sbp-row">
              <span className="sbp-bar"><span style={{ width: `${Math.min(100, pct)}%` }} /></span>
              <span className="sb-soft">{pct}%</span>
            </span>
          </>
        )}
      </summary>
      <div className="menu-list">
        <div className="menu-label">Switch project</div>
        {others.map((p) => (
          <Link key={p.id} to={`/projects/${p.id}`}>{p.name}<span className="muted small"> · {p.overall_progress ?? 0}%</span></Link>
        ))}
        {!others.length && <div className="menu-note">No other projects</div>}
        <div className="menu-sep" />
        <Link to="/">All projects</Link>
      </div>
    </details>
  );
}

function MoreSheet({ me, status, project, sections, base, onAskAi, onLogout, onClose }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const tiles = sections.filter((s) => !['', 'tasks'].includes(s.key));
  const isAdmin = me.user.role === 'admin';
  return (
    <div className="sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="More">
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-head">
          <h2>{project?.name || me.company.name}</h2>
          <button className="sheet-close" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        {project && (
          <>
            <div className="sheet-label">This project</div>
            <div className="sheet-tiles">
              {tiles.map((s) => (
                <Link key={s.key} to={`${base}/${s.key}`} className="sheet-tile">
                  <Icon name={s.icon} size={22} />
                  <span>{s.label}</span>
                  {s.locked && <span className="sb-tag">{s.locked}</span>}
                </Link>
              ))}
            </div>
          </>
        )}
        <div className="sheet-label">{me.company.name}</div>
        <div className="sheet-list">
          <Link to="/"><Icon name="projects" size={20} />All projects</Link>
          <Link to="/team"><Icon name="team" size={20} />Team</Link>
          {isAdmin && <Link to="/settings"><Icon name="settings" size={20} />Company settings</Link>}
          <Link to="/billing"><Icon name="billing" size={20} />Plan &amp; billing</Link>
          <Link to="/notifications"><Icon name="bell" size={20} />Notification settings</Link>
          {me.invitations?.length > 0 && <Link to="/invitations"><Icon name="team" size={20} />Invitations ({me.invitations.length})</Link>}
          <div className="sheet-switch"><CompanySwitcher me={me} /></div>
          <Link to="/account"><Icon name="account" size={20} />Your account<span className="sheet-aside">{me.user.name}</span></Link>
          {me.platform_admin && <Link to="/admin"><Icon name="settings" size={20} />Platform admin</Link>}
          <button onClick={onLogout}><Icon name="close" size={20} />Log out</button>
        </div>
        {onAskAi ? (
          <button className="sheet-ai" onClick={onAskAi}><Icon name="sparkle" /> Ask AI about this project</button>
        ) : (
          <div className="sheet-ai muted">
            <Icon name="sparkle" />
            <span>{status.ai ? 'AI insights appear once the project has daily reports.' : status.ai_server ? 'The AI assistant comes with the Starter plan and above.' : 'The AI assistant is off on this server.'}</span>
            {!status.ai && status.ai_server && <Link to="/billing">See plans</Link>}
          </div>
        )}
      </div>
    </div>
  );
}
