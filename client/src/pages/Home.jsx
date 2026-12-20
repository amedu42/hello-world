import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, fmtDate, todayISO } from '../api.js';
import { useAuth } from '../App.jsx';
import ProjectFormModal from '../components/ProjectFormModal.jsx';
import { NotificationPrompt } from './NotificationsPage.jsx';
import { ErrorNote, Spinner } from '../components/ui.jsx';
import { Icon } from '../components/AppShell.jsx';

const round = (n) => Math.round(n);
const DAY = 86400000;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const localTime = (iso) => {
  if (!iso) return '';
  const d = new Date(String(iso).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? '' : 'Z'));
  return isNaN(d) ? '' : d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
};

/** On plan, ahead, behind, complete or not set up, from the same figures as the project overview. */
function statusOf(p) {
  if (!p.activity_count) return { key: 'setup', tone: '', label: 'No programme' };
  if (p.overall_progress >= 100) return { key: 'done', tone: 'good', label: 'Complete' };
  if (p.planned_progress == null) return { key: 'nodates', tone: '', label: 'No dates' };
  const v = round(p.overall_progress - p.planned_progress);
  if (v <= -1) return { key: 'behind', tone: v > -5 ? 'warn' : 'bad', label: `${-v}% behind`, v };
  if (v >= 1) return { key: 'ahead', tone: 'good', label: `${v}% ahead`, v };
  return { key: 'ontrack', tone: 'good', label: 'On track', v };
}

/** Is today's daily report in, and is one expected (started, not finished)? */
function reportOf(p, today) {
  const done = p.last_report === today;
  const started = !p.start_date || p.start_date <= today;
  const expected = started && p.overall_progress < 100;
  if (done) return { key: 'done', text: `Today${localTime(p.last_report_at) ? `, ${localTime(p.last_report_at)}` : ''}` };
  if (!expected) return { key: 'none', text: !started ? `Starts ${fmtDate(p.start_date, { day: 'numeric', month: 'short' })}` : p.last_report ? `Last: ${fmtDate(p.last_report, { day: 'numeric', month: 'short' })}` : 'No reports' };
  // A report missing for a day or two says so plainly; an older gap shows when the last one was.
  const gap = p.last_report ? daysBetween(p.last_report, today) : null;
  return { key: 'missing', text: gap == null || gap <= 1 ? 'Not yet today' : `Last: ${fmtDate(p.last_report, { weekday: 'short', day: 'numeric', month: 'short' })}` };
}

const SORTS = [
  ['attention', 'Needs attention first'],
  ['name', 'Name'],
  ['progress', 'Progress'],
  ['finish', 'Finish date'],
  ['recent', 'Latest report'],
];

export default function Home() {
  const [projects, setProjects] = useState(null);
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('attention');
  const navigate = useNavigate();
  const { me } = useAuth();
  const isAdmin = me.user.role === 'admin';
  const location = useLocation();
  const [notice, setNotice] = useState(() => {
    const d = location.state?.deleted;
    const told = d?.emailed ? ` We emailed its ${d.emailed === 1 ? 'client portal user' : `${d.emailed} client portal users`} that it's no longer in their portal.` : '';
    return d ? `“${d.name}” was moved to Recently deleted. An admin can restore it until ${fmtDate(d.purge_on)}; after that it is removed for good.${told}` : null;
  });

  const load = () => api.get('/api/projects').then(setProjects).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  const today = todayISO();
  const rows = useMemo(
    () =>
      (projects || []).map((p) => {
        const st = statusOf(p);
        const rep = reportOf(p, today);
        const left = p.finish_date ? daysBetween(today, p.finish_date) : null;
        return { p, st, rep, left, attention: rep.key === 'missing' || st.key === 'behind' };
      }),
    [projects, today]
  );

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = rows.filter(
      (r) =>
        (!s || [r.p.name, r.p.code, r.p.client, r.p.location].some((v) => v?.toLowerCase().includes(s))) &&
        (filter === 'all' || (filter === 'attention' && r.attention) || (filter === 'behind' && r.st.key === 'behind') || (filter === 'missing' && r.rep.key === 'missing'))
    );
    const by = {
      attention: (a, b) => b.attention - a.attention || (a.st.v ?? 0) - (b.st.v ?? 0),
      name: (a, b) => a.p.name.localeCompare(b.p.name),
      progress: (a, b) => b.p.overall_progress - a.p.overall_progress,
      finish: (a, b) => (a.p.finish_date || '9999').localeCompare(b.p.finish_date || '9999'),
      recent: (a, b) => (b.p.last_report || '').localeCompare(a.p.last_report || ''),
    }[sort];
    return [...list].sort(by);
  }, [rows, q, filter, sort]);

  // Company roll-up
  const expected = rows.filter((r) => r.rep.key !== 'none');
  const missing = rows.filter((r) => r.rep.key === 'missing');
  const behind = rows.filter((r) => r.st.key === 'behind');
  const attention = rows.filter((r) => r.attention);
  const finishing = rows.filter((r) => r.left != null && r.left >= 0 && r.left <= 30 && r.p.overall_progress < 100);
  const withProg = rows.filter((r) => r.p.activity_count);
  const avg = withProg.length ? round(withProg.reduce((s, r) => s + r.p.overall_progress, 0) / withProg.length) : null;
  const names = (list) => (list.length === 1 ? list[0].p.name : list.length ? `${list[0].p.name} and ${list.length - 1} more` : '\u00a0');
  const pick = (f) => setFilter((cur) => (cur === f ? 'all' : f));

  return (
    <div className="pl">
      <div className="pl-head">
        <div className="pl-title">
          <h1>Projects</h1>
          {projects && <div className="muted">{projects.length} project{projects.length === 1 ? '' : 's'} · {me.company.name}</div>}
        </div>
        {projects?.length > 0 && (
          <label className="pl-search">
            <Icon name="search" size={16} />
            <input type="search" placeholder="Search name, code, client…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search projects" />
          </label>
        )}
        {isAdmin && (
          <button className="btn primary pl-new" onClick={() => setCreating(true)}>
            + New<span className="desk-only-inline"> project</span>
          </button>
        )}
      </div>

      {notice && <div className="note success"><span>{notice}</span><button className="icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss">✕</button></div>}
      <ErrorNote error={error} />
      {projects && projects.length > 0 && <NotificationPrompt />}
      {!projects && !error && <Spinner label="Loading projects…" />}

      {projects && projects.length === 0 && (
        <div className="empty-state">
          <h2>No projects yet</h2>
          {isAdmin ? (
            <>
              <p className="muted">Create your first project, upload its work programme, then start filing daily site reports.</p>
              <button className="btn primary" onClick={() => setCreating(true)}>Create a project</button>
            </>
          ) : (
            <p className="muted">You haven't been added to a project yet. Ask one of {me.company.name}'s global admins to add you to your projects.</p>
          )}
        </div>
      )}

      {rows.length > 1 && (
        <section className="card pl-strip desk-only" aria-label="Across your projects">
          <button className={`pl-stat ${filter === 'missing' ? 'on' : ''}`} onClick={() => pick('missing')} disabled={!missing.length} aria-pressed={filter === 'missing'}>
            <span className="lbl">Daily reports today</span>
            <b>{expected.length - missing.length} of {expected.length}</b>
            <span className={missing.length ? 'bad' : 'muted'}>{missing.length ? `${missing.length} missing` : 'All in'}</span>
          </button>
          <button className={`pl-stat ${filter === 'behind' ? 'on' : ''}`} onClick={() => pick('behind')} disabled={!behind.length} aria-pressed={filter === 'behind'}>
            <span className="lbl">Behind plan</span>
            <b className={behind.length ? 'bad' : ''}>{behind.length}</b>
            <span className="muted">{names(behind)}</span>
          </button>
          <div className="pl-stat">
            <span className="lbl">Finishing in 30 days</span>
            <b>{finishing.length}</b>
            <span className="muted">{names(finishing)}</span>
          </div>
          <div className="pl-stat">
            <span className="lbl">Average progress</span>
            <b>{avg == null ? '–' : `${avg}%`}</b>
            <span className="muted">{withProg.length ? `across ${withProg.length} with a programme` : 'No programmes yet'}</span>
          </div>
        </section>
      )}

      {missing.length > 0 && (
        <button className="pl-banner phone-only-flex" onClick={() => pick('missing')} aria-pressed={filter === 'missing'}>
          <span className="pl-dot missing" aria-hidden="true" />
          <span>{missing.length === 1 ? '1 project has' : `${missing.length} projects have`} no daily report today</span>
          <Icon name={filter === 'missing' ? 'close' : 'right'} size={16} />
        </button>
      )}

      {rows.length > 0 && (
        <section className="card pl-list">
          <div className="pl-tools">
            <div className="segctl" role="group" aria-label="Show">
              <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>All {rows.length}</button>
              <button className={filter === 'attention' ? 'on' : ''} onClick={() => setFilter('attention')}><span className="desk-only-inline">Needs attention</span><span className="phone-only-inline">Attention</span> {attention.length}</button>
              <button className={filter === 'behind' ? 'on' : ''} onClick={() => setFilter('behind')}><span className="desk-only-inline">Behind plan</span><span className="phone-only-inline">Behind</span> {behind.length}</button>
            </div>
            {filter === 'missing' && <button className="chip pl-filter" onClick={() => setFilter('all')}>No report today ✕</button>}
            <label className="pl-sort desk-only-flex">
              <span className="muted small">Sort</span>
              <select value={sort} onChange={(e) => setSort(e.target.value)}>
                {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
          </div>
          <div className="pl-row pl-th" aria-hidden="true">
            <span>Project</span><span>Progress</span><span>Status</span><span>Daily report</span><span>Finish</span><span />
          </div>
          {shown.length === 0 && <p className="muted pl-none">No projects match.</p>}
          {shown.map(({ p, st, rep, left }) => (
            <div key={p.id} className="pl-row">
              <div className="pl-name">
                {p.managed_for && <span className="pl-managed">Managed for {p.managed_for}</span>}
                <Link to={`/projects/${p.id}`} className="pl-link">{p.name}</Link>
                <span className="muted pl-sub">{[p.code, p.client, p.location].filter(Boolean).join(' · ') || '\u00a0'}</span>
              </div>
              <div className="pl-prog">
                <div className="pl-bar" aria-hidden="true">
                  <i style={{ width: `${Math.min(100, p.overall_progress)}%` }} />
                  {p.planned_progress != null && <b style={{ left: `${Math.min(100, p.planned_progress)}%` }} title={`Planned: ${p.planned_progress}%`} />}
                </div>
                <span className="pl-pct">
                  <b>{p.overall_progress}%</b>
                  {p.planned_progress != null && <span className="muted"><span className="desk-only-inline"> · planned </span><span className="phone-only-inline"> / </span>{round(p.planned_progress)}%<span className="phone-only-inline"> plan</span></span>}
                </span>
              </div>
              <span className={`chip pl-chip ${st.tone}`}>{st.label}</span>
              <span className={`pl-rep ${rep.key}`}><span className={`pl-dot ${rep.key}`} aria-hidden="true" />{rep.text}</span>
              <span className={`pl-finish ${left != null && p.overall_progress < 100 ? (left < 0 ? 'bad' : left <= 30 ? 'warn' : '') : ''}`}>
                {p.finish_date ? (
                  <>
                    <span><span className="phone-only-inline">Finish </span>{fmtDate(p.finish_date)}</span>
                    {p.overall_progress < 100 && left != null && <span className="small">{left < 0 ? `${-left} days past` : left === 0 ? 'today' : `${left} day${left === 1 ? '' : 's'}`}</span>}
                  </>
                ) : (
                  <span className="muted">No finish date</span>
                )}
              </span>
              <span className="pl-act">
                {rep.key === 'missing' ? (
                  <Link to={`/projects/${p.id}/report-today`}>Add report</Link>
                ) : st.key === 'setup' ? (
                  <Link to={`/projects/${p.id}`}>Upload programme</Link>
                ) : null}
              </span>
            </div>
          ))}
        </section>
      )}

      {isAdmin && (
        <RecentlyDeleted
          onRestored={(p) => {
            setNotice(`“${p.name}” has been restored.${p.emailed ? ` We emailed its ${p.emailed === 1 ? 'client portal user' : `${p.emailed} client portal users`} that it's back in their portal.` : ''}`);
            load();
          }}
        />
      )}

      {creating && <ProjectFormModal onClose={() => setCreating(false)} onSaved={(p) => navigate(`/projects/${p.id}`)} />}
    </div>
  );
}

/** Projects deleted in the last 90 days, which an admin can restore. */
function RecentlyDeleted({ onRestored }) {
  const [data, setData] = useState(null);
  // The 7-day warning email links to /#recently-deleted: open the section and scroll to it.
  const [open, setOpen] = useState(() => window.location.hash === '#recently-deleted');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const load = () => api.get('/api/deleted-projects').then(setData).catch((e) => setError(e.message));
  useEffect(() => {
    load().then(() => {
      if (window.location.hash === '#recently-deleted') setTimeout(() => document.getElementById('recently-deleted')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
    });
  }, []);
  if (!data?.projects.length) return error ? <ErrorNote error={error} /> : null;
  const restore = async (p) => {
    setBusy(p.id);
    setError(null);
    try {
      const restored = await api.post(`/api/deleted-projects/${p.id}/restore`);
      await load();
      onRestored(restored);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="card deleted-projects" id="recently-deleted">
      <button className="link-btn deleted-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? '▾' : '▸'} Recently deleted ({data.projects.length})
      </button>
      {open && (
        <>
          <p className="muted small">
            Deleted projects can be restored for {data.retention_days} days. After that, the project and everything in it (reports, photos, documents,
            costs, signatures and other files) is removed for good. Your company's admins are emailed when a project is deleted or restored, a week before it's removed, and when it's removed.
          </p>
          <ErrorNote error={error} onClose={() => setError(null)} />
          <ul className="deleted-list">
            {data.projects.map((p) => (
              <li key={p.id}>
                <div>
                  <b>{p.name}</b>
                  {p.code && <span className="muted small"> · {p.code}</span>}
                  <div className="muted small">
                    Deleted {fmtDate(p.deleted_at.slice(0, 10))}{p.deleted_by ? ` by ${p.deleted_by}` : ''} · removed for good on {fmtDate(p.purge_on)}
                  </div>
                </div>
                <button className="btn ghost sm" disabled={busy === p.id} onClick={() => restore(p)}>
                  {busy === p.id ? 'Restoring…' : 'Restore'}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
