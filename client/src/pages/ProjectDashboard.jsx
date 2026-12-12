import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, fmtDate, todayISO } from '../api.js';
import { Sparkle, useAuth, useStatus } from '../App.jsx';
import ProgrammeUploadModal from '../components/ProgrammeUploadModal.jsx';
import ProjectFormModal from '../components/ProjectFormModal.jsx';
import AttendancePanel from '../components/AttendancePanel.jsx';
import MaterialsPanel from '../components/MaterialsPanel.jsx';
import ProgressChart from '../components/ProgressChart.jsx';
import { activityStatus, ErrorNote, Modal, ProgressBar, Spinner, useVisibleRows } from '../components/ui.jsx';

export default function ProjectDashboard() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [p, setP] = useState(null);
  const [error, setError] = useState(null);
  const [modal, setModal] = useState(null);
  const { me } = useAuth();

  const load = useCallback(() => api.get(`/api/projects/${id}`).then(setP).catch((e) => setError(e.message)), [id]);
  useEffect(() => {
    load();
  }, [load]);

  if (error) return <ErrorNote error={error} />;
  if (!p) return <Spinner label="Loading project…" />;

  const variance = p.planned_progress != null ? Math.round((p.overall_progress - p.planned_progress) * 10) / 10 : null;
  const openIssues = p.reports[0]?.issue_count ?? 0;
  const todaysReport = p.reports.find((r) => r.report_date === todayISO());

  const deleteProject = async () => {
    if (!confirm(`Delete "${p.name}"?\n\nIt disappears for your team and its client portal users straight away, and we email your company's admins and the portal users to let them know. An admin can restore it from Recently deleted on the Projects page for 90 days. After that, the project and everything in it are removed for good.`)) return;
    try {
      const r = await api.del(`/api/projects/${p.id}`);
      navigate('/', { state: { deleted: { name: p.name, purge_on: r.purge_on, emailed: r.emailed } } });
    } catch (e) {
      alert(e.message);
    }
  };

  return (
    <>
      <nav className="crumbs"><Link to="/">Projects</Link> / <span>{p.name}</span></nav>
      {p.company_id !== me.company.id && (
        <div className="note info managed-note"><span><b>Managed project.</b> You're working on this project for its owner as part of a Proj4D service (remote PM team or set-up package). PDFs carry the owner's branding.</span></div>
      )}
      <div className="page-head">
        <div>
          {p.code && <div className="eyebrow">{p.code}</div>}
          <h1>{p.name}</h1>
          <p className="muted">
            {[p.client && `Client: ${p.client}`, p.location, p.start_date && `${fmtDate(p.start_date)} → ${fmtDate(p.completion?.revised || p.end_date)}`].filter(Boolean).join(' · ')}
          </p>
          {p.completion && (
            <p className="small eot-note" title={p.completion.extensions.map((e) => `${e.code} ${e.title}: ${e.days} days`).join('\n')}>
              Completion extended by <b>{p.completion.days} days</b> from {fmtDate(p.completion.original)} ({p.completion.extensions.map((e) => e.code).join(', ')})
            </p>
          )}
        </div>
        <div className="row gap wrap">
          <details className="menu">
            <summary className="btn ghost">More ▾</summary>
            <div className="menu-list">
              {p.my_role === 'admin' && <button onClick={() => setModal('edit')}>Edit project details</button>}
              <button onClick={() => setModal('programme')}>Upload work programme</button>
              {p.company_id === me.company.id && <button onClick={() => navigate(`/projects/${p.id}/setup`)}>Set-up package</button>}
              {p.company_id === me.company.id && (
                <button onClick={() => navigate(`/projects/${p.id}/pm-service`)}>
                  Remote PM team{!['professional', 'business'].includes(me.company.billing?.plan) && <span className="premium-tag">Professional</span>}
                </button>
              )}
              <button onClick={() => navigate(`/projects/${p.id}/communication`)}>
                Communication: RFIs, documents, meetings{!me.company.billing?.features.comms && <span className="premium-tag">Pro</span>}
              </button>
              <button onClick={() => navigate(`/projects/${p.id}/quality`)}>
                Quality: inspections and snags{!me.company.billing?.features.quality && <span className="premium-tag">Business</span>}
              </button>
              <button onClick={() => navigate(`/projects/${p.id}/risks`)}>
                Risk register{!me.company.billing?.features.risks && <span className="premium-tag">Business</span>}
              </button>
              <button onClick={() => navigate(`/projects/${p.id}/costs`)}>
                {p.my_role === 'admin' ? 'Cost control' : 'Costs and variations'}{!me.company.billing?.features.costs && <span className="premium-tag">Pro</span>}
              </button>
              <button onClick={() => navigate(`/projects/${p.id}/clients`)}>
                Client portal{!me.company.billing?.features.client_portal && <span className="premium-tag">Starter</span>}
              </button>
              <button onClick={() => navigate(`/projects/${p.id}/programme-generator`)}>
                Generate programme with AI{!me.company.billing?.features.programmes && !me.company.billing?.credits && <span className="premium-tag">Starter</span>}
              </button>
              {me.user.role === 'admin' && <button className="danger" onClick={deleteProject}>Delete project</button>}
            </div>
          </details>
          <Link className="btn ghost" to={`/projects/${p.id}/attendance`}>Attendance</Link>
          <Link className="btn ghost" to={`/projects/${p.id}/materials`}>Materials</Link>
          <Link className="btn ghost" to={`/projects/${p.id}/progress-reports`}>Progress reports</Link>
          {todaysReport ? (
            <Link className="btn primary" to={`/reports/${todaysReport.id}/edit`}>Edit today's report</Link>
          ) : (
            <Link className="btn primary" to={`/projects/${p.id}/reports/new`}>+ Daily report</Link>
          )}
        </div>
      </div>

      {p.activities.length === 0 && (
        <div className="note info row between wrap gap">
          <span>
            <b>Start by uploading the work programme.</b> Its activities become the drop-down list in daily reports. You can also type tasks in manually
            {me.company.billing?.features.programmes ? ', or have AI draft the programme from your drawings and BOQ.' : '.'}
          </span>
          <span className="row gap wrap">
            {me.company.billing?.features.programmes && (
              <Link className="btn ghost sm" to={`/projects/${p.id}/programme-generator`}><Sparkle /> Generate with AI</Link>
            )}
            <button className="btn primary sm" onClick={() => setModal('programme')}>Upload programme</button>
          </span>
        </div>
      )}

      <section className="hero card">
        <div className="hero-main">
          <div className="hero-label">Overall project progress</div>
          <div className="hero-number">{p.overall_progress}<span>%</span></div>
          <ProgressBar value={p.overall_progress} planned={p.planned_progress} size="lg" />
          <div className="hero-sub">
            {variance == null ? (
              <span className="muted">Upload a programme with dates to compare against plan.</span>
            ) : (
              <>
                <span>Planned today: <b>{p.planned_progress}%</b></span>
                <span className={`variance ${variance >= 0 ? 'ahead' : variance > -5 ? 'risk' : 'behind'}`}>
                  {variance >= 0 ? '▲' : '▼'} {Math.abs(variance)}% {variance >= 0 ? 'ahead of' : 'behind'} plan
                </span>
              </>
            )}
          </div>
        </div>
        <div className="hero-stats">
          <Stat label="Activities" value={p.activities.length} sub={`${p.activities.filter((a) => a.progress >= 100).length} complete`} />
          <Stat label="Daily reports" value={p.reports.length} sub={p.reports[0] ? `Last ${fmtDate(p.reports[0].report_date, { day: 'numeric', month: 'short' })}` : 'None yet'} />
          <Stat label="Site issues" value={openIssues} sub="in latest report" />
        </div>
        <div className="hero-chart">
          <ProgressChart data={p.curve} />
        </div>
      </section>

      <ClientCommentsCard projectId={p.id} />
      <CommsCard projectId={p.id} />
      <QualityCard projectId={p.id} />
      <RiskCard projectId={p.id} />
      <AttendancePanel projectId={p.id} />
      <MaterialsPanel projectId={p.id} />

      <Insights projectId={p.id} hasReports={p.reports.length > 0} />

      <div className="dash-grid">
        <ActivitiesPanel project={p} onChange={(res) => setP((cur) => ({ ...cur, ...res }))} reload={load} onUpload={() => setModal('programme')} />
        <ReportsPanel project={p} />
      </div>

      {modal === 'edit' && (
        <ProjectFormModal project={p} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />
      )}
      {modal === 'programme' && (
        <ProgrammeUploadModal project={p} hasActivities={p.activities.length > 0} onClose={() => setModal(null)} onImported={() => { setModal(null); load(); }} />
      )}
    </>
  );
}

function Stat({ label, value, sub }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      <div className="stat-sub">{sub}</div>
    </div>
  );
}

function Insights({ projectId, hasReports }) {
  const ai = useStatus().features?.insights;
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  if (!ai || !hasReports) return null;

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setData(await api.post(`/api/projects/${projectId}/ai/insights`));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card insights">
      <div className="row between wrap gap">
        <h2 className="h-icon"><Sparkle size={16} /> AI project insights</h2>
        <button className="btn ghost sm" onClick={run} disabled={busy}>
          {busy ? <Spinner label="Analysing reports…" /> : data ? 'Refresh' : 'Analyse progress & risks'}
        </button>
      </div>
      <ErrorNote error={error} />
      {!data && !busy && <p className="muted small">Reviews the programme and the last 14 daily reports for slippage, recurring issues and resourcing trends.</p>}
      {data && (
        <div className="insight-body">
          <p className="insight-headline">
            <span className={`status-tag ${data.status.toLowerCase().includes('behind') ? 'behind' : data.status.toLowerCase().includes('risk') ? 'risk' : 'ahead'}`}>{data.status}</span>
            {data.headline}
          </p>
          <div className="grid-2">
            <div>
              <h4>Risks</h4>
              <ul>{data.risks.map((r, i) => <li key={i}><b>{r.title}.</b> {r.detail}</li>)}</ul>
            </div>
            <div>
              <h4>Recommended actions</h4>
              <ul>{data.recommendations.map((r, i) => <li key={i}>{r}</li>)}</ul>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function ActivitiesPanel({ project, onChange, reload, onUpload }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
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
  const taskScroll = useVisibleRows(listRef, '.act-row', 10, [shown, manage]);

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
          <button className="btn primary" disabled={!valid || busy} onClick={save}>{busy ? <Spinner label="Saving…" /> : 'Save progress'}</button>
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
      <label className="field">
        <span className="field-label">Progress to date (%)</span>
        <input type="number" inputMode="decimal" min="0" max="100" step="1" value={pct} onChange={(e) => setPct(e.target.value)} autoFocus />
      </label>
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
      <label className="field">
        <span className="field-label">As of</span>
        <input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} />
      </label>
      <label className="field progress-note">
        <span className="field-label">Note (optional)</span>
        <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Second-floor slab poured" />
      </label>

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

function ReportsPanel({ project }) {
  const listRef = useRef(null);
  const scroll = useVisibleRows(listRef, '.report-list > li', 10, [project.reports]);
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

/** Open High/Critical risks and anything overdue (Business plan). */
function RiskCard({ projectId }) {
  const [s, setS] = useState(null);
  useEffect(() => {
    api.get(`/api/projects/${projectId}/risks/summary`).then(setS).catch(() => setS(null));
  }, [projectId]);
  if (!s?.available) return null;
  const overdue = s.overdue_actions + s.overdue_reviews;
  return (
    <section className="card risk-card">
      <div className="row between wrap gap">
        <h2 className="no-margin">Risks</h2>
        <Link className="btn ghost sm" to={`/projects/${projectId}/risks`}>Open risk register</Link>
      </div>
      {s.open + s.occurred === 0 ? (
        <p className="muted small">No open risks. Add the risks you can see coming, or let AI suggest some from your daily reports.</p>
      ) : (
        <>
          <div className="risk-card-stats small">
            <span className={s.critical ? 'bad-text' : ''}><b>{s.critical}</b> critical</span>
            <span><b>{s.high}</b> high</span>
            <span>{s.open} open{s.occurred ? ` · ${s.occurred} occurred` : ''}</span>
            <span className={overdue ? 'bad-text' : ''}><b>{overdue}</b> overdue ({s.overdue_actions} actions, {s.overdue_reviews} reviews)</span>
          </div>
          <ul className="risk-card-top">
            {s.top.map((r) => (
              <li key={r.id}><span className={`rating-pill ${r.rating}`}>{r.score}</span> <Link to={`/projects/${projectId}/risks`}>{r.code} {r.title}</Link></li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** RFIs, meetings and actions at a glance (Professional and Business). */
/** Open client comments on reports: shown only while some are waiting for the contractor. */
function ClientCommentsCard({ projectId }) {
  const [s, setS] = useState(null);
  useEffect(() => {
    api.get(`/api/projects/${projectId}/comments/summary`).then(setS).catch(() => setS(null));
  }, [projectId]);
  if (!s?.open) return null;
  const link = (doc) => (doc.type === 'progress_report' ? `/progress-reports/${doc.id}#comments` : `/reports/${doc.id}#comments`);
  return (
    <section className="card risk-card">
      <div className="row between wrap gap">
        <h2 className="no-margin">Client comments on reports</h2>
        <span className="status-tag risk">{s.open} open</span>
      </div>
      <ul className="comment-digest">
        {s.latest.map((c) => (
          <li key={c.id}>
            <b>{c.author_name}</b>{c.author_role ? <span className="muted"> ({c.author_role})</span> : null}
            {c.doc && <> on <Link to={link(c.doc)}>{c.doc.title}</Link></>}
            <div className="muted small clamp-2">{c.body}</div>
          </li>
        ))}
      </ul>
      {s.open > s.latest.length && <p className="muted small">and {s.open - s.latest.length} more.</p>}
    </section>
  );
}

function CommsCard({ projectId }) {
  const [s, setS] = useState(null);
  const [mt, setMt] = useState(null);
  useEffect(() => {
    api.get(`/api/projects/${projectId}/comms/summary`).then((x) => {
      setS(x);
      if (x?.available) api.get(`/api/projects/${projectId}/meetings/summary`).then(setMt).catch(() => setMt(null));
    }).catch(() => setS(null));
  }, [projectId]);
  if (!s?.available) return null;
  const hasMeetings = mt && (mt.next || mt.actions_open || mt.meetings);
  if (!s.rfis_open && !s.rfis_answered && !s.rfis_draft && !s.documents && !s.si_open && !hasMeetings) return null;
  return (
    <section className="card risk-card">
      <div className="row between wrap gap">
        <h2 className="no-margin">RFIs, instructions, meetings and actions</h2>
        <Link className="btn ghost sm" to={`/projects/${projectId}/communication`}>Communication</Link>
      </div>
      <div className="risk-card-stats small">
        {mt?.next && <span>Next meeting <Link to={`/projects/${projectId}/meetings/${mt.next.id}`}><b>{mt.next.code}</b></Link> {fmtDate(mt.next.date, { weekday: 'short', day: 'numeric', month: 'short' })}{mt.next.time ? ` ${mt.next.time}` : ''}</span>}
        {mt && (mt.actions_open > 0 || mt.meetings > 0) && <span><b>{mt.actions_open}</b> open action{mt.actions_open === 1 ? '' : 's'}</span>}
        {mt?.actions_overdue > 0 && <span className="bad-text"><b>{mt.actions_overdue}</b> overdue</span>}
        {s.si_to_ack > 0 && <Link className="bad-text" to={`/projects/${projectId}/communication?tab=instructions`}><b>{s.si_to_ack}</b> site instruction{s.si_to_ack === 1 ? '' : 's'} to acknowledge</Link>}
        {s.si_open > 0 && <span><b>{s.si_open}</b> instruction{s.si_open === 1 ? '' : 's'} open{s.si_unconfirmed ? `, ${s.si_unconfirmed} verbal unconfirmed` : ''}{s.si_overdue ? `, ${s.si_overdue} overdue` : ''}</span>}
        <span><b>{s.rfis_open}</b> RFI{s.rfis_open === 1 ? '' : 's'} awaiting answer</span>
        {s.rfis_overdue > 0 && <span className="bad-text"><b>{s.rfis_overdue}</b> overdue</span>}
        {s.avg_response_days != null && <span>Average response <b>{s.avg_response_days} days</b></span>}
        {s.documents > 0 && <span>{s.documents} document{s.documents === 1 ? '' : 's'} in the register</span>}
      </div>
    </section>
  );
}

/** Quality at a glance (Business plan). */
function QualityCard({ projectId }) {
  const [s, setS] = useState(null);
  useEffect(() => {
    api.get(`/api/projects/${projectId}/quality/summary`).then(setS).catch(() => setS(null));
  }, [projectId]);
  if (!s?.available) return null;
  const empty = !s.inspections_done && !s.open_inspections && !s.snags_open && !s.snags_fixed;
  return (
    <section className="card risk-card">
      <div className="row between wrap gap">
        <h2 className="no-margin">Quality</h2>
        <Link className="btn ghost sm" to={`/projects/${projectId}/quality`}>Inspections and snags</Link>
      </div>
      {empty ? (
        <p className="muted small">No inspections or snags yet. Inspect work against a checklist before it's covered up, and log snags as you find them.</p>
      ) : (
        <div className="risk-card-stats small">
          <span>First-time pass <b>{s.first_time_pass == null ? '–' : `${s.first_time_pass}%`}</b></span>
          <span>{s.awaiting_approval} hold point{s.awaiting_approval === 1 ? '' : 's'} awaiting approval</span>
          <span className={s.snags_open ? 'bad-text' : ''}><b>{s.snags_open}</b> open snags{s.by_trade.length ? ` (${s.by_trade.slice(0, 3).map((t) => `${t.trade} ${t.n}`).join(', ')})` : ''}</span>
          <span>{s.snags_fixed} to verify</span>
          {s.snags_overdue > 0 && <span className="bad-text"><b>{s.snags_overdue}</b> overdue</span>}
          {s.ncrs_open > 0 && <span className="bad-text"><b>{s.ncrs_open}</b> open NCR{s.ncrs_open === 1 ? '' : 's'}</span>}
          {s.tests_pending > 0 && <span>{s.tests_pending} test result{s.tests_pending === 1 ? '' : 's'} awaited</span>}
        </div>
      )}
    </section>
  );
}
