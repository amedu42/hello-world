import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { api, fmtDate, todayISO } from '../api.js';
import { Sparkle, useAuth } from '../App.jsx';
import ProgrammeUploadModal from '../components/ProgrammeUploadModal.jsx';
import ProjectFormModal from '../components/ProjectFormModal.jsx';
import AttendancePanel from '../components/AttendancePanel.jsx';
import MaterialsPanel from '../components/MaterialsPanel.jsx';
import ProgressChart from '../components/ProgressChart.jsx';
import { Icon, TopAction } from '../components/AppShell.jsx';
import { activityStatus, ErrorNote, Modal, ProgressBar, Spinner, useVisibleRows } from '../components/ui.jsx';

const DAY = 86400000;
const addDays = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

/** Loads a project (activities, reports, progress curve) and keeps it fresh. */
function useProject(id) {
  const [p, setP] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api.get(`/api/projects/${id}`).then(setP).catch((e) => setError(e.message)), [id]);
  useEffect(() => {
    setP(null);
    load();
  }, [load]);
  return { p, setP, error, load };
}

/** The dashboard's summaries from other sections; each is null when that section isn't on the plan or fails. */
function useSummaries(projectId) {
  const [s, setS] = useState({});
  useEffect(() => {
    const today = todayISO();
    const get = (key, url) => api.get(url).then((v) => setS((cur) => ({ ...cur, [key]: v }))).catch(() => setS((cur) => ({ ...cur, [key]: null })));
    get('comms', `/api/projects/${projectId}/comms/summary`);
    get('meetings', `/api/projects/${projectId}/meetings/summary`);
    get('comments', `/api/projects/${projectId}/comments/summary`);
    get('risks', `/api/projects/${projectId}/risks/summary`);
    get('quality', `/api/projects/${projectId}/quality/summary`);
    get('attendance', `/api/projects/${projectId}/attendance-overview?today=${today}&days=7`);
    get('materials', `/api/projects/${projectId}/materials-overview?today=${today}`);
  }, [projectId]);
  return s;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default function ProjectDashboard() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { p, setP, error, load } = useProject(id);
  const sum = useSummaries(id);
  const [modal, setModal] = useState(null);
  const { me } = useAuth();

  if (error) return <ErrorNote error={error} />;
  if (!p) return <Spinner label="Loading project…" />;

  const variance = p.planned_progress != null ? Math.round((p.overall_progress - p.planned_progress) * 10) / 10 : null;
  const todaysReport = p.reports.find((r) => r.report_date === todayISO());
  const reportLink = todaysReport ? `/reports/${todaysReport.id}/edit` : `/projects/${p.id}/reports/new`;
  const own = p.company_id === me.company.id;
  const f = me.company.billing?.features || {};

  const deleteProject = async () => {
    if (!confirm(`Delete "${p.name}"?\n\nIt disappears for your team and its client portal users straight away, and we email your company's admins and the portal users to let them know. An admin can restore it from Recently deleted on the Projects page for 90 days. After that, the project and everything in it are removed for good.`)) return;
    try {
      const r = await api.del(`/api/projects/${p.id}`);
      navigate('/', { state: { deleted: { name: p.name, purge_on: r.purge_on, emailed: r.emailed } } });
    } catch (e) {
      alert(e.message);
    }
  };

  const finish = p.completion?.revised || p.end_date;
  const daysLeft = finish ? daysBetween(todayISO(), finish) : null;

  return (
    <div className="dash">
      <TopAction>
        <Link className="btn primary" to={reportLink}><Icon name="plus" size={16} stroke={2.4} /> {todaysReport ? "Edit today's report" : "Today's report"}</Link>
      </TopAction>
      {!own && (
        <div className="note info managed-note"><span><b>Managed project.</b> You're working on this project for its owner as part of a Proj4D service (remote PM team or set-up package). PDFs carry the owner's branding.</span></div>
      )}
      <div className="page-head dash-head">
        <div>
          <h1>{p.name}</h1>
          <p className="muted dash-meta">
            {[p.code, p.client && `Client: ${p.client}`, p.location, p.start_date && `${fmtDate(p.start_date)} – ${fmtDate(finish)}`].filter(Boolean).map((x) => <span key={x}>{x}</span>)}
          </p>
          {p.completion && (
            <p className="small eot-note" title={p.completion.extensions.map((e) => `${e.code} ${e.title}: ${e.days} days`).join('\n')}>
              Completion extended by <b>{p.completion.days} days</b> from {fmtDate(p.completion.original)} ({p.completion.extensions.map((e) => e.code).join(', ')})
            </p>
          )}
        </div>
        <details className="menu">
          <summary className="btn ghost">Project options <Icon name="down" size={14} /></summary>
          <div className="menu-list">
            {p.my_role === 'admin' && <button onClick={() => setModal('edit')}>Edit project details</button>}
            <button onClick={() => setModal('programme')}>Upload work programme</button>
            <button onClick={() => navigate(`/projects/${p.id}/programme-generator`)}>
              Generate programme with AI{!f.programmes && !me.company.billing?.credits && <span className="premium-tag">Starter</span>}
            </button>
            {own && <button onClick={() => navigate(`/projects/${p.id}/setup`)}>Set-up package</button>}
            {own && (
              <button onClick={() => navigate(`/projects/${p.id}/pm-service`)}>
                Done-for-you services{!['starter', 'professional', 'business'].includes(me.company.billing?.plan) && <span className="premium-tag">Starter</span>}
              </button>
            )}
            {me.user.role === 'admin' && <button className="danger" onClick={deleteProject}>Delete project</button>}
          </div>
        </details>
      </div>

      {p.activities.length === 0 && (
        <div className="note info row between wrap gap">
          <span>
            <b>Start by uploading the work programme.</b> Its activities become the drop-down list in daily reports. You can also type tasks in manually
            {f.programmes ? ', or have AI draft the programme from your drawings and BOQ.' : '.'}
          </span>
          <span className="row gap wrap">
            {f.programmes && <Link className="btn ghost sm" to={`/projects/${p.id}/programme-generator`}><Sparkle /> Generate with AI</Link>}
            <button className="btn primary sm" onClick={() => setModal('programme')}>Upload programme</button>
          </span>
        </div>
      )}

      {/* Phone: today's report comes first, as one big button. */}
      <section className="card today-card phone-only" aria-label="Today's report">
        <div className="today-row">
          <span className={`att-ico ${todaysReport ? 'good' : 'bad'}`}><Icon name="reports" /></span>
          <span className="today-text">
            <b>{todaysReport ? "Today's report is in" : 'No report for today yet'}</b>
            <span className="muted small">{fmtDate(todayISO(), { weekday: 'long', day: 'numeric', month: 'short' })}</span>
          </span>
        </div>
        <Link className={`btn lg ${todaysReport ? 'ghost' : 'primary'}`} to={reportLink}>{todaysReport ? "Edit today's report" : <><Icon name="plus" stroke={2.6} /> Start today's report</>}</Link>
      </section>

      <Attention p={p} sum={sum} todaysReport={todaysReport} />

      <div className="dash-grid2">
        <section className="card dash-progress" aria-label="Progress">
          <div className="dp-head"><h2>Progress</h2></div>
          <div className="dp-figures">
            <div className="dp-fig"><span className="dp-label">Actual</span><span className="dp-num">{p.overall_progress}%</span></div>
            {p.planned_progress != null && <div className="dp-fig"><span className="dp-label">Planned by today</span><span className="dp-num muted">{p.planned_progress}%</span></div>}
            {variance != null && (
              <span className={`chip lg ${variance >= 0 ? 'good' : variance > -5 ? 'warn' : 'bad'}`}>
                {variance >= 0 ? `${Math.abs(variance)}% ahead of plan` : `${Math.abs(variance)}% behind plan`}
              </span>
            )}
            {daysLeft != null && (
              <span className="dp-left">
                {daysLeft >= 0 ? `${plural(daysLeft, 'day')} left` : `${plural(-daysLeft, 'day')} past finish`}
                <span className="muted">Finish {fmtDate(finish)}</span>
              </span>
            )}
          </div>
          <div className="phone-only"><ProgressBar value={p.overall_progress} planned={p.planned_progress} size="lg" /></div>
          <div className="dp-chart desk-only"><ProgressChart data={p.curve} /></div>
          {variance == null && <p className="muted small">Upload a programme with dates to compare progress against plan.</p>}
        </section>

        <OnSite p={p} sum={sum} />
      </div>

      <div className="dash-grid2">
        <TaskSummary p={p} onChange={(res) => setP((cur) => ({ ...cur, ...res }))} reload={load} />
        <div className="dash-side">
          <RecentReports p={p} />
          <NotSetUp p={p} sum={sum} />
        </div>
      </div>

      {modal === 'edit' && <ProjectFormModal project={p} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />}
      {modal === 'programme' && (
        <ProgrammeUploadModal project={p} hasActivities={p.activities.length > 0} onClose={() => setModal(null)} onImported={() => { setModal(null); load(); }} />
      )}
    </div>
  );
}

/** What needs someone's action, most urgent first. Only things that are actually waiting are listed. */
function Attention({ p, sum, todaysReport }) {
  const base = `/projects/${p.id}`;
  const items = [];
  if (!todaysReport && p.activities.length > 0) {
    const last = p.reports[0];
    items.push({ tone: 'bad', icon: 'reports', title: 'No daily report today', sub: last ? `Last one: ${fmtDate(last.report_date, { weekday: 'short', day: 'numeric', month: 'short' })}` : 'None filed yet', to: `${base}/reports/new`, act: 'Start', desk: true });
  }
  const behind = p.activities.filter((a) => ['behind', 'risk'].includes(activityStatus(a).key)).sort((a, b) => (b.planned - b.progress) - (a.planned - a.progress));
  if (behind.length) items.push({ tone: 'warn', icon: 'tasks', title: `${plural(behind.length, 'task')} behind plan`, sub: `Worst: ${behind[0].name} (−${Math.round(behind[0].planned - behind[0].progress)}%)`, to: `${base}/tasks?filter=behind`, act: 'View' });
  const c = sum.comms;
  if (c?.available) {
    if (c.si_to_ack) items.push({ tone: 'bad', icon: 'comms', title: `${plural(c.si_to_ack, 'site instruction')} to acknowledge`, to: `${base}/communication?tab=instructions`, act: 'Open' });
    if (c.rfis_open) items.push({ tone: c.rfis_overdue ? 'bad' : 'info', icon: 'comms', title: `${plural(c.rfis_open, 'RFI')} awaiting reply`, sub: c.rfis_overdue ? `${c.rfis_overdue} overdue` : null, to: `${base}/communication`, act: 'Open' });
  }
  const mt = sum.meetings;
  if (mt?.actions_overdue) items.push({ tone: 'bad', icon: 'comms', title: `${plural(mt.actions_overdue, 'meeting action')} overdue`, to: `${base}/communication`, act: 'Open' });
  if (sum.comments?.open) items.push({ tone: 'info', icon: 'comms', title: `${plural(sum.comments.open, 'client comment')} on reports`, sub: sum.comments.latest?.[0] ? `Latest from ${sum.comments.latest[0].author_name}` : null, to: sum.comments.latest?.[0]?.doc ? (sum.comments.latest[0].doc.type === 'progress_report' ? `/progress-reports/${sum.comments.latest[0].doc.id}#comments` : `/reports/${sum.comments.latest[0].doc.id}#comments`) : `${base}/reports`, act: 'Reply' });
  const r = sum.risks;
  if (r?.available && (r.critical || r.overdue_actions + r.overdue_reviews)) {
    items.push({ tone: 'bad', icon: 'risks', title: r.critical ? `${plural(r.critical, 'critical risk')} open` : 'Risk actions overdue', sub: r.overdue_actions + r.overdue_reviews ? `${r.overdue_actions + r.overdue_reviews} overdue actions or reviews` : null, to: `${base}/risks`, act: 'Open' });
  }
  const q = sum.quality;
  if (q?.available) {
    if (q.awaiting_approval) items.push({ tone: 'warn', icon: 'quality', title: `${plural(q.awaiting_approval, 'hold point')} awaiting approval`, to: `${base}/quality`, act: 'Open' });
    if (q.snags_overdue || q.ncrs_open) items.push({ tone: 'bad', icon: 'quality', title: q.ncrs_open ? `${plural(q.ncrs_open, 'open NCR')}` : `${plural(q.snags_overdue, 'snag')} overdue`, to: `${base}/quality`, act: 'Open' });
  }
  if (sum.materials?.low?.length) items.push({ tone: 'warn', icon: 'materials', title: `${plural(sum.materials.low.length, 'material')} low on stock`, sub: sum.materials.low.slice(0, 2).map((m) => m.name).join(', '), to: `${base}/materials`, act: 'View' });

  if (!items.length) {
    return <div className="attention-clear"><Icon name="quality" /> Nothing needs your attention right now.</div>;
  }
  return (
    <section className="card attention" aria-label="Needs attention">
      <h2 className="phone-only">Needs attention</h2>
      <ul>
        {items.slice(0, 6).map((it) => (
          <li key={it.title} className={it.desk ? 'desk-only-flex' : ''}>
            <Link to={it.to}>
              <span className={`att-ico ${it.tone}`}><Icon name={it.icon} /></span>
              <span className="att-text"><b>{it.title}</b>{it.sub && <span className="muted small">{it.sub}</span>}</span>
              <span className="att-act">{it.act}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function OnSite({ p, sum }) {
  const base = `/projects/${p.id}`;
  const att = sum.attendance;
  const lastDay = att?.history?.length ? att.history[att.history.length - 1] : null;
  const workers = lastDay ? lastDay.present + lastDay.late : null;
  const done = p.activities.filter((a) => a.progress >= 100).length;
  const issues = p.reports[0]?.issue_count ?? 0;
  const deliveries = sum.materials ? sum.materials.week?.delivered || 0 : null;
  const tiles = [
    { n: workers ?? '–', label: lastDay ? (lastDay.date === todayISO() ? 'Workers today' : `Workers ${fmtDate(lastDay.date, { weekday: 'short' })}`) : 'Workers (no register)' },
    { n: <>{done}<small> / {p.activities.length}</small></>, label: 'Tasks complete' },
    { n: issues, label: 'Issues in last report' },
    { n: deliveries ?? '–', label: 'Deliveries this week' },
  ];
  return (
    <section className="card on-site" aria-label="On site this week">
      <h2>On site this week</h2>
      <div className="os-tiles">
        {tiles.map((t) => (
          <div key={t.label} className="os-tile"><span className="os-n">{t.n}</span><span className="muted small">{t.label}</span></div>
        ))}
      </div>
      <div className="row gap wrap">
        <Link to={`${base}/attendance`}>Attendance</Link>
        <Link to={`${base}/materials`}>Materials</Link>
      </div>
    </section>
  );
}

/** The dashboard's task list: in progress, behind, or starting soon. The whole list is on the Tasks page. */
function TaskSummary({ p, onChange, reload }) {
  const [tab, setTab] = useState('active');
  const [updating, setUpdating] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const soon = addDays(todayISO(), 14);
  const lists = useMemo(() => {
    const st = (a) => activityStatus(a).key;
    return {
      active: p.activities.filter((a) => a.progress > 0 && a.progress < 100).sort((a, b) => (b.planned ?? 0) - b.progress - ((a.planned ?? 0) - a.progress)),
      behind: p.activities.filter((a) => ['behind', 'risk'].includes(st(a))).sort((a, b) => b.planned - b.progress - (a.planned - a.progress)),
      next: p.activities.filter((a) => a.progress === 0 && a.start_date && a.start_date <= soon).sort((a, b) => (a.start_date < b.start_date ? -1 : 1)),
    };
  }, [p.activities, soon]);
  const tabs = [['active', 'In progress'], ['behind', 'Behind'], ['next', 'Next 2 weeks']];
  const rows = lists[tab];
  const limit = showAll ? 12 : 6;

  return (
    <section className="card task-sum" aria-label="Tasks">
      <div className="ts-head">
        <h2>Tasks</h2>
        <div className="segctl" role="tablist" aria-label="Filter tasks">
          {tabs.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => { setTab(k); setShowAll(false); }}>
              {label} <span className="seg-n">{lists[k].length}</span>
            </button>
          ))}
        </div>
        <Link className="ts-all" to={`/projects/${p.id}/tasks`}>All {p.activities.length} tasks</Link>
      </div>
      {rows.length === 0 ? (
        <p className="muted ts-empty">{tab === 'behind' ? 'No tasks are behind plan.' : tab === 'next' ? 'Nothing starts in the next two weeks.' : 'No tasks in progress.'}</p>
      ) : (
        <ul className="ts-list">
          {rows.slice(0, limit).map((a) => {
            const st = activityStatus(a);
            const gap = a.planned != null ? Math.round(a.planned - a.progress) : null;
            const chip = st.key === 'done' ? ['good', 'Complete'] : st.key === 'behind' ? ['bad', `${gap}% behind`] : st.key === 'risk' ? ['warn', `${gap}% behind`] : st.key === 'idle' ? ['', a.start_date && a.start_date > todayISO() ? `Starts ${fmtDate(a.start_date, { day: 'numeric', month: 'short' })}` : 'Not started'] : ['good', gap != null && gap < 0 ? `${-gap}% ahead` : 'On track'];
            return (
              <li key={a.id} className="ts-row">
                <span className="ts-name">
                  <span className="ts-title">{a.name}</span>
                  <span className="muted small">{[a.section, a.end_date && `due ${fmtDate(a.end_date, { day: 'numeric', month: 'short' })}`].filter(Boolean).join(' · ')}</span>
                </span>
                <span className={`chip ${chip[0]}`}>{chip[1]}</span>
                <span className="ts-bar"><ProgressBar value={a.progress} planned={a.planned} /><b>{a.progress}%</b></span>
                <button className="btn ghost ts-upd" onClick={() => setUpdating(a)} aria-label={`Update progress of ${a.name} (now ${a.progress}%)`}>Update</button>
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > limit && !showAll && <button className="link-btn ts-more" onClick={() => setShowAll(true)}>Show {Math.min(rows.length, 12) - limit} more</button>}
      {updating && (
        <ProgressModal
          activity={updating}
          onClose={() => setUpdating(null)}
          onSaved={(res) => {
            onChange(res);
            reload?.();
          }}
        />
      )}
    </section>
  );
}

function RecentReports({ p }) {
  return (
    <section className="card recent-reports" aria-label="Daily reports">
      <div className="rr-head"><h2>Daily reports</h2><Link to={`/projects/${p.id}/reports`}>All</Link></div>
      {p.reports.length === 0 ? (
        <p className="muted small">No reports yet. At the end of each day, record the work done and progress.</p>
      ) : (
        <ul>
          {p.reports.slice(0, 4).map((r) => <ReportRow key={r.id} r={r} />)}
        </ul>
      )}
    </section>
  );
}

function ReportRow({ r }) {
  const facts = [plural(r.item_count, 'activity', 'activities'), r.weather, r.photo_count ? plural(r.photo_count, 'photo') : null, r.issue_count ? plural(r.issue_count, 'issue') : null].filter(Boolean);
  return (
    <li>
      <Link to={`/reports/${r.id}`} className="rr-row">
        <span className="rr-date"><span>{fmtDate(r.report_date, { weekday: 'short' }).toUpperCase()}</span><b>{fmtDate(r.report_date, { day: 'numeric' })}</b></span>
        <span className="rr-text"><span>{facts.join(' · ')}</span><span className="muted small">{[r.supervisor, fmtDate(r.report_date, { month: 'short', year: 'numeric' })].filter(Boolean).join(' · ')}</span></span>
        <span className="rr-pct">{r.overall_progress ?? 0}%</span>
      </Link>
    </li>
  );
}

/** Sections on the plan that this project hasn't started using, in one small card instead of big empty panels. */
function NotSetUp({ p, sum }) {
  const base = `/projects/${p.id}`;
  const list = [];
  if (sum.attendance && !sum.attendance.active_workers && !sum.attendance.today) list.push(['Attendance', `${base}/attendance`]);
  if (sum.materials && !sum.materials.materials?.length) list.push(['Materials', `${base}/materials`]);
  const q = sum.quality;
  if (q?.available && !q.inspections_done && !q.open_inspections && !q.snags_open && !q.snags_fixed) list.push(['Quality & safety', `${base}/quality`]);
  const r = sum.risks;
  if (r?.available && !r.open && !r.occurred) list.push(['Risks', `${base}/risks`]);
  if (!list.length) return null;
  return (
    <section className="not-setup" aria-label="Not set up yet">
      <h2>Not set up yet</h2>
      <p className="muted small">These aren't in use on this project yet:</p>
      <div className="row gap wrap">{list.map(([label, to]) => <Link key={to} to={to}>{label}</Link>)}</div>
    </section>
  );
}

// ---------- pages reached from the project navigation

function ProjectPageHead({ p, title, children }) {
  return (
    <div className="page-head">
      <div>
        <div className="eyebrow">{p.name}</div>
        <h1>{title}</h1>
      </div>
      {children && <div className="row gap wrap">{children}</div>}
    </div>
  );
}

/** Every task, with search, filters and editing. */
export function TasksPage() {
  const { id } = useParams();
  const { p, setP, error, load } = useProject(id);
  const { me } = useAuth();
  const [upload, setUpload] = useState(false);
  if (error) return <ErrorNote error={error} />;
  if (!p) return <Spinner label="Loading tasks…" />;
  const f = me.company.billing?.features || {};
  const initial = new URLSearchParams(window.location.search).get('filter') || 'all';
  return (
    <>
      <ProjectPageHead p={p} title="Tasks & programme">
        {f.programmes && <Link className="btn ghost" to={`/projects/${p.id}/programme-generator`}><Sparkle /> Generate with AI</Link>}
        <button className="btn ghost" onClick={() => setUpload(true)}>Upload programme</button>
      </ProjectPageHead>
      <ActivitiesPanel project={p} full initialFilter={initial} onChange={(res) => setP((cur) => ({ ...cur, ...res }))} reload={load} onUpload={() => setUpload(true)} />
      {upload && <ProgrammeUploadModal project={p} hasActivities={p.activities.length > 0} onClose={() => setUpload(false)} onImported={() => { setUpload(false); load(); }} />}
    </>
  );
}

/** Every daily report for the project. */
export function ProjectReportsPage() {
  const { id } = useParams();
  const { p, error } = useProject(id);
  if (error) return <ErrorNote error={error} />;
  if (!p) return <Spinner label="Loading reports…" />;
  const today = p.reports.find((r) => r.report_date === todayISO());
  return (
    <>
      <TopAction>
        <Link className="btn primary" to={today ? `/reports/${today.id}/edit` : `/projects/${p.id}/reports/new`}><Icon name="plus" size={16} stroke={2.4} /> {today ? "Edit today's report" : "Today's report"}</Link>
      </TopAction>
      <ProjectPageHead p={p} title="Daily reports" />
      <ReportsPanel project={p} full />
    </>
  );
}

/** Phone "Site" tab: today's attendance and materials together. */
export function SitePage() {
  const { id } = useParams();
  const { p, error } = useProject(id);
  if (error) return <ErrorNote error={error} />;
  if (!p) return <Spinner label="Loading…" />;
  return (
    <>
      <ProjectPageHead p={p} title="On site" />
      <AttendancePanel projectId={p.id} />
      <MaterialsPanel projectId={p.id} />
    </>
  );
}

/** The "+ Report" button: opens today's report if there is one, otherwise starts it. */
export function TodayReport() {
  const { id } = useParams();
  const { p, error } = useProject(id);
  if (error) return <ErrorNote error={error} />;
  if (!p) return <Spinner label="Opening today's report…" />;
  const today = p.reports.find((r) => r.report_date === todayISO());
  return <Navigate replace to={today ? `/reports/${today.id}/edit` : `/projects/${p.id}/reports/new`} />;
}

function ActivitiesPanel({ project, onChange, reload, onUpload, full, initialFilter = 'all' }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState(initialFilter);
  const [manage, setManage] = useState(false);
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(false);
  const [updating, setUpdating] = useState(null);
  const [error, setError] = useState(null);

  const listRef = useRef(null);
  const acts = project.activities;
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return acts.filter((a) => {
      if (s && !`${a.code || ''} ${a.name} ${a.section || ''}`.toLowerCase().includes(s)) return false;
      const st = activityStatus(a).key;
      if (filter === 'active') return a.progress > 0 && a.progress < 100;
      if (filter === 'behind') return st === 'behind' || st === 'risk';
      if (filter === 'done') return a.progress >= 100;
      if (filter === 'todo') return a.progress === 0;
      return true;
    });
  }, [acts, q, filter]);

  const groups = useMemo(() => {
    const g = new Map();
    for (const a of shown) {
      const k = a.section || 'General';
      if (!g.has(k)) g.set(k, []);
      g.get(k).push(a);
    }
    return [...g.entries()];
  }, [shown]);

  const totalW = acts.reduce((s, a) => s + a.weight, 0) || 1;
  const taskScroll = useVisibleRows(listRef, '.act-row', full ? 100000 : 10, [shown, manage]);

  const act = async (fn) => {
    setError(null);
    try {
      onChange(await fn());
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <section className="card panel">
      <div className="panel-head">
        <h2>Tasks & progress</h2>
        <div className="row gap">
          {acts.length > 0 && <button className={`btn sm ${manage ? 'primary' : 'ghost'}`} onClick={() => setManage((m) => !m)}>{manage ? 'Done' : 'Manage'}</button>}
        </div>
      </div>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {acts.length === 0 ? (
        <div className="empty-inline">
          <p className="muted">No activities yet.</p>
          <div className="row gap center">
            <button className="btn primary sm" onClick={onUpload}>Upload programme</button>
            <button className="btn ghost sm" onClick={() => setAdding(true)}>Add a task</button>
          </div>
        </div>
      ) : (
        <>
          <div className="row gap wrap filters">
            <input className="search sm" placeholder="Search tasks…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tasks" />
            <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter tasks">
              <option value="all">All tasks ({acts.length})</option>
              <option value="active">In progress</option>
              <option value="behind">Behind / slipping</option>
              <option value="todo">Not started</option>
              <option value="done">Complete</option>
            </select>
            {manage && <button className="btn ghost sm" onClick={() => setAdding(true)}>+ Add task</button>}
          </div>
          <div className={`act-list ${taskScroll.overflowing ? 'capped' : ''}`} ref={listRef}>
            {groups.map(([section, list]) => (
              <div key={section} className="act-group">
                <div className="act-group-head">{section}</div>
                {list.map((a) => {
                  const st = activityStatus(a);
                  return (
                    <div key={a.id} className="act-row">
                      <div className="act-name">
                        <div>
                          {a.code && <span className="code">{a.code}</span>}
                          {a.name}
                          {a.source === 'manual' && <span className="badge sm">added on site</span>}
                        </div>
                        <div className="act-meta">
                          {a.start_date && <span>{fmtDate(a.start_date, { day: 'numeric', month: 'short' })} – {fmtDate(a.end_date, { day: 'numeric', month: 'short' })}</span>}
                          {a.planned != null && <span>Planned {a.planned}%</span>}
                          {manage && <span>Weight {a.weight} ({((a.weight / totalW) * 100).toFixed(1)}%)</span>}
                        </div>
                      </div>
                      <div className="act-progress">
                        <ProgressBar value={a.progress} planned={a.planned} />
                        <span className={`status-dot ${st.key}`} title={st.label}>{st.label}</span>
                      </div>
                      <button type="button" className="act-pct act-pct-btn" onClick={() => setUpdating(a)} aria-label={`Update progress of ${a.name} (now ${a.progress}%)`}>
                        {a.progress}%<span className="act-pct-edit">Update</span>
                      </button>
                      {manage && (
                        <div className="act-actions">
                          <button className="icon-btn" onClick={() => setEditing(a)} aria-label={`Edit ${a.name}`}>✎</button>
                          <button
                            className="icon-btn danger"
                            aria-label={`Delete ${a.name}`}
                            onClick={() => confirm(`Delete "${a.name}"? Progress reported against it will no longer count toward overall progress.`) && act(() => api.del(`/api/activities/${a.id}`))}
                          >🗑</button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
            {!groups.length && <p className="muted small pad">No tasks match.</p>}
          </div>
          {taskScroll.overflowing && <div className="scroll-hint">Showing {taskScroll.visible} of {taskScroll.total} tasks · scroll the list for more</div>}
          <p className="muted small foot-note">
            Overall progress is the average of every task's progress, weighted by its programme duration{manage ? ' (or the weight you set)' : ''}. The marker on each bar shows planned progress for today.
            Tap a task's % to update it, or record progress in a daily report.
          </p>
        </>
      )}
      {updating && (
        <ProgressModal
          activity={updating}
          onClose={() => setUpdating(null)}
          onSaved={(res) => {
            onChange(res);
            reload?.(); // the progress curve changes too
          }}
        />
      )}
      {(editing || adding) && (
        <ActivityModal
          activity={editing}
          onClose={() => { setEditing(null); setAdding(false); }}
          onSave={(body) =>
            act(async () => {
              const res = editing ? await api.put(`/api/activities/${editing.id}`, body) : await api.post(`/api/projects/${project.id}/activities`, body);
              setEditing(null);
              setAdding(false);
              return res;
            })
          }
        />
      )}
    </section>
  );
}

/** Update a task's progress straight from the task list, and see every figure entered for it. */
function ProgressModal({ activity, onClose, onSaved }) {
  const [pct, setPct] = useState(String(activity.progress));
  const [date, setDate] = useState(todayISO());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [history, setHistory] = useState(null);
  const loadHistory = useCallback(
    () => api.get(`/api/activities/${activity.id}/progress`).then((r) => setHistory(r.events)).catch(() => setHistory([])),
    [activity.id]
  );
  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const n = pct === '' ? null : Number(pct);
  const valid = n != null && !Number.isNaN(n) && n >= 0 && n <= 100 && date;
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.post(`/api/activities/${activity.id}/progress`, { progress: n, date, note });
      onSaved(res);
      if (res.superseded) {
        // A daily report dated after this update still sets the task's current progress.
        setNotice(`Saved. A daily report dated after ${fmtDate(date)} still sets this task's current progress, so it hasn't changed.`);
        setNote('');
        loadHistory();
      } else onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (id) => {
    if (!confirm('Remove this update? The task goes back to the figure recorded before it.')) return;
    setError(null);
    try {
      onSaved(await api.del(`/api/progress-updates/${id}`));
      loadHistory();
    } catch (e) {
      setError(e.message);
    }
  };
  const before = activity.progress;
  return (
    <Modal
      title="Update progress"
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>{notice ? 'Close' : 'Cancel'}</button>
          <button className="btn primary" disabled={!valid || busy} onClick={save}>{busy ? <Spinner label="Saving…" /> : valid ? `Save ${n}%` : 'Save progress'}</button>
        </>
      }
    >
      <p className="progress-task">
        {activity.code && <span className="code">{activity.code} · </span>}
        <b>{activity.name}</b>
        <span className="muted"> · now {before}%{activity.planned != null ? `, planned ${activity.planned}%` : ''}</span>
      </p>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {notice && <p className="note">{notice}</p>}
      <div className="pm-dial">
        <button type="button" className="pm-round" aria-label="5% less" onClick={() => setPct(String(Math.max(0, (n ?? before) - 5)))}>−</button>
        <label className="pm-num">
          <span className="sr-only">Progress to date (%)</span>
          <input type="number" inputMode="decimal" min="0" max="100" step="1" value={pct} onChange={(e) => setPct(e.target.value)} />
          <span aria-hidden="true">%</span>
        </label>
        <button type="button" className="pm-round" aria-label="5% more" onClick={() => setPct(String(Math.min(100, (n ?? before) + 5)))}>+</button>
      </div>
      <p className={`pm-delta ${n != null && n > before ? 'up' : ''}`}>
        {n == null || Number.isNaN(n) ? 'Enter a figure from 0 to 100' : n > before ? `+${Math.round((n - before) * 10) / 10}% since last update` : n < before ? `${Math.round((n - before) * 10) / 10}% (lower than now)` : 'No change yet'}
      </p>
      <div className="pm-quick">
        {[5, 10, 25].map((d) => (
          <button key={d} type="button" className="btn ghost" onClick={() => setPct(String(Math.min(100, (n ?? before) + d)))}>+{d}</button>
        ))}
        <button type="button" className="btn ghost" onClick={() => setPct('100')}>100%</button>
      </div>
      <input
        type="range"
        min="0"
        max="100"
        step="5"
        value={n ?? before}
        onChange={(e) => setPct(e.target.value)}
        aria-label="Progress slider"
        className="slider progress-slider"
        style={{ '--before': `${Math.min(before, n ?? before)}%`, '--val': `${n ?? before}%` }}
      />
      <p className="field-hint">The task's total % complete, not just today's work.</p>
      <div className="pm-fields">
        <label className="field">
          <span className="field-label">As of</span>
          <input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field progress-note">
          <span className="field-label">Note (optional)</span>
          <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Second-floor slab poured" />
        </label>
      </div>

      <h3 className="progress-history-head">History</h3>
      {history == null ? (
        <p className="muted small">Loading…</p>
      ) : history.length === 0 ? (
        <p className="muted small">No progress recorded yet.</p>
      ) : (
        <ul className="progress-history">
          {history.map((h) => (
            <li key={`${h.source}-${h.id ?? h.report_id}`}>
              <span className="ph-pct">{h.progress}%</span>
              <span className="ph-what">
                {fmtDate(h.date)} ·{' '}
                {h.source === 'report' ? (
                  <Link to={`/reports/${h.report_id}`}>Daily report</Link>
                ) : (
                  <>Updated{h.by ? ` by ${h.by}` : ''}</>
                )}
                {h.note && <span className="ph-note">{h.note}</span>}
              </span>
              {h.can_delete && (
                <button className="icon-btn danger" aria-label={`Remove the ${h.progress}% update of ${fmtDate(h.date)}`} onClick={() => remove(h.id)}>🗑</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function ActivityModal({ activity, onClose, onSave }) {
  const [f, setF] = useState({ code: '', name: '', section: '', start_date: '', end_date: '', weight: '', ...Object.fromEntries(Object.entries(activity || {}).map(([k, v]) => [k, v ?? ''])) });
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <Modal
      title={activity ? 'Edit task' : 'Add task'}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!f.name.trim()} onClick={() => onSave({ code: f.code, name: f.name, section: f.section, start_date: f.start_date, end_date: f.end_date, weight: f.weight })}>Save</button>
        </>
      }
    >
      <div className="grid-2">
        <label className="field span-2"><span className="field-label">Task name *</span><input value={f.name} onChange={set('name')} autoFocus /></label>
        <label className="field"><span className="field-label">Code</span><input value={f.code} onChange={set('code')} /></label>
        <label className="field"><span className="field-label">Section</span><input value={f.section} onChange={set('section')} placeholder="e.g. Substructure" /></label>
        <label className="field"><span className="field-label">Planned start</span><input type="date" value={f.start_date} onChange={set('start_date')} /></label>
        <label className="field"><span className="field-label">Planned finish</span><input type="date" value={f.end_date} onChange={set('end_date')} /></label>
        <label className="field span-2">
          <span className="field-label">Weight</span>
          <input type="number" min="0" step="any" value={f.weight} onChange={set('weight')} placeholder="Defaults to a typical task's weight" />
          <span className="field-hint">How much this task counts toward overall progress, usually its duration in days or its value.</span>
        </label>
      </div>
    </Modal>
  );
}

function ReportsPanel({ project, full }) {
  const listRef = useRef(null);
  const scroll = useVisibleRows(listRef, '.report-list > li', full ? 100000 : 10, [project.reports]);
  return (
    <section className="card panel">
      <div className="panel-head">
        <h2>Daily reports</h2>
        <Link className="btn ghost sm" to={`/projects/${project.id}/reports/new`}>+ New</Link>
      </div>
      {project.reports.length === 0 ? (
        <div className="empty-inline">
          <p className="muted">No reports yet. At the end of each day, record the activities worked on and their progress.</p>
        </div>
      ) : (
        <>
        <ul className={`report-list ${scroll.overflowing ? 'capped' : ''}`} ref={listRef}>
          {project.reports.map((r) => (
            <li key={r.id}>
              <Link to={`/reports/${r.id}`} className="report-link">
                <div className="report-date">
                  <span className="d">{fmtDate(r.report_date, { day: 'numeric' })}</span>
                  <span className="m">{fmtDate(r.report_date, { month: 'short' })}</span>
                </div>
                <div className="report-info">
                  <div className="report-title">{fmtDate(r.report_date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
                  <div className="muted small">
                    {r.item_count} {r.item_count === 1 ? 'activity' : 'activities'}{r.weather ? ` · ${r.weather}` : ''}{r.photo_count ? ` · ${r.photo_count} photos` : ''}{r.issue_count ? ` · ${r.issue_count} issue${r.issue_count > 1 ? 's' : ''}` : ''}
                  </div>
                </div>
                <div className="report-pct">{r.overall_progress ?? 0}%</div>
              </Link>
              <a className="icon-btn" href={`/api/reports/${r.id}/pdf`} title="Download PDF" aria-label={`Download PDF for ${r.report_date}`}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12M7 10l5 5 5-5M5 21h14" /></svg>
              </a>
            </li>
          ))}
        </ul>
        {scroll.overflowing && <div className="scroll-hint">Showing {scroll.visible} of {scroll.total} reports · scroll the list for more</div>}
        </>
      )}
    </section>
  );
}

