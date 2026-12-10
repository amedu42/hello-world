import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, fmtDate } from '../api.js';
import { useAuth } from '../App.jsx';
import ProjectFormModal from '../components/ProjectFormModal.jsx';
import { NotificationPrompt } from './NotificationsPage.jsx';
import { ErrorNote, ProgressBar, Spinner } from '../components/ui.jsx';

export default function Home() {
  const [projects, setProjects] = useState(null);
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState('');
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

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (projects || []).filter((p) => !s || [p.name, p.code, p.client, p.location].some((v) => v?.toLowerCase().includes(s)));
  }, [projects, q]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Projects</h1>
          <p className="muted">{me.company.name} · select a project to open its dashboard and daily reports.</p>
        </div>
        {isAdmin && <button className="btn primary" onClick={() => setCreating(true)}>+ New project</button>}
      </div>

      {notice && <div className="note success"><span>{notice}</span><button className="icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss">✕</button></div>}
      <ErrorNote error={error} />
      {projects && projects.length > 0 && <NotificationPrompt />}
      {!projects && !error && <Spinner label="Loading projects…" />}

      {projects && projects.length > 3 && (
        <input className="search" placeholder="Search projects…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search projects" />
      )}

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

      <div className="project-grid">
        {shown.map((p) => (
          <Link key={p.id} to={`/projects/${p.id}`} className="card project-card">
            <div className="project-card-top">
              <div>
                {p.managed_for ? <div className="eyebrow managed-tag">Managed for {p.managed_for}</div> : p.code && <div className="eyebrow">{p.code}</div>}
                <h3>{p.name}</h3>
                <div className="muted small">{[p.client, p.location].filter(Boolean).join(' · ') || ' '}</div>
              </div>
              <div className="pct">{p.overall_progress}%</div>
            </div>
            <ProgressBar value={p.overall_progress} />
            <div className="project-card-meta">
              <span>{p.activity_count} activities</span>
              <span>{p.report_count} reports</span>
              <span>{p.last_report ? `Last: ${fmtDate(p.last_report, { day: 'numeric', month: 'short' })}` : 'No reports yet'}</span>
            </div>
          </Link>
        ))}
      </div>

      {isAdmin && (
        <RecentlyDeleted
          onRestored={(p) => {
            setNotice(`“${p.name}” has been restored.${p.emailed ? ` We emailed its ${p.emailed === 1 ? 'client portal user' : `${p.emailed} client portal users`} that it's back in their portal.` : ''}`);
            load();
          }}
        />
      )}

      {creating && <ProjectFormModal onClose={() => setCreating(false)} onSaved={(p) => navigate(`/projects/${p.id}`)} />}
    </>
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
