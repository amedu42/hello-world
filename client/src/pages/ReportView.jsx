import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, fmtDate } from '../api.js';
import { Sparkle, useAuth, useStatus } from '../App.jsx';
import { ErrorNote, Spinner } from '../components/ui.jsx';
import { Icon, rememberProject } from '../components/AppShell.jsx';
import { fmtQty } from './MaterialsPage.jsx';
import { useSignConfirm } from '../components/Signature.jsx';
import { CommentsCard } from '../components/Comments.jsx';

const round1 = (n) => Math.round(n * 10) / 10;
const SEV = { High: 'bad', Medium: 'warn' };
const PLANT = { Working: 'good', 'Broken down': 'bad' };
const shortDate = (d) => fmtDate(d, { day: 'numeric', month: 'short' });
const stamp = (iso) => {
  if (!iso) return '';
  const d = new Date(String(iso).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? '' : 'Z'));
  return `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
};

export default function ReportView() {
  const { rid } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const ai = useStatus().features?.summaries;
  const { me } = useAuth() || {};
  const riskOn = Boolean(me?.company?.billing?.features?.risks); // site issue → risk register (Business)
  const [data, setData] = useState(null);
  const [proj, setProj] = useState(null);
  const [error, setError] = useState(null);
  const [regen, setRegen] = useState(false);
  const [lightbox, setLightbox] = useState(null);
  const [more, setMore] = useState(false);
  const confirmSign = useSignConfirm();

  useEffect(() => {
    setData(null);
    setMore(false);
    api
      .get(`/api/reports/${rid}`)
      .then((d) => {
        setData(d);
        rememberProject(d.project.id);
        // The project's report list and progress curve: for the previous/next arrows and the planned figure.
        api.get(`/api/projects/${d.project.id}`).then(setProj).catch(() => {});
      })
      .catch((e) => setError(e.message));
  }, [rid]);

  if (error && !data) return <ErrorNote error={error} />;
  if (!data) return <Spinner label="Loading report…" />;
  const { report: r, items, photos, project, reportNo, registers = {} } = data;
  const w = r.weather || {};
  const att = registers.attendance;
  const mat = registers.materials;
  const labourTotal = r.labour.reduce((s, l) => s + (Number(l.count) || 0), 0);
  const sigs = data.signatures || {};
  const signed = Object.keys(sigs).length > 0;

  // Neighbouring reports (the list is newest first) and the progress before this one.
  const list = proj?.reports || [];
  const idx = list.findIndex((x) => String(x.id) === String(r.id));
  const newer = idx > 0 ? list[idx - 1] : null;
  const older = idx >= 0 ? list[idx + 1] : null;
  const gain = older && r.overall_progress != null && older.overall_progress != null ? round1(r.overall_progress - older.overall_progress) : null;
  const plannedPt = proj?.curve?.find((c) => c.date === r.report_date);
  const planned = plannedPt?.planned != null ? Math.round(plannedPt.planned) : null;
  const overall = r.overall_progress ?? 0;
  const before = gain != null ? Math.max(0, overall - Math.max(0, gain)) : overall;

  const regenerate = async () => {
    setRegen(true);
    setError(null);
    try {
      const { summary, signatures_voided } = await api.post(`/api/reports/${rid}/summary`);
      setData((d) => ({ ...d, report: { ...d.report, summary, summary_source: 'ai' }, signatures: signatures_voided ? {} : d.signatures }));
    } catch (e) {
      setError(e.message);
    } finally {
      setRegen(false);
    }
  };

  const signAs = async (slot) => {
    const ok = await confirmSign({ title: slot === 'checked' ? 'Sign as checked' : 'Sign this report', text: slot === 'checked' ? `Confirm you have checked the daily report for ${fmtDate(r.report_date)}.` : `Sign the daily report for ${fmtDate(r.report_date)} as the person who prepared it.`, action: 'Sign', as: slot === 'checked' ? 'Checked by' : 'Prepared by' });
    if (!ok?.sign) return;
    try {
      const out = await api.post(`/api/reports/${rid}/sign`, { slot });
      setData((d) => ({ ...d, signatures: out.signatures }));
    } catch (e) {
      setError(e.message);
    }
  };

  const remove = async () => {
    if (!confirm(`Delete the report for ${fmtDate(r.report_date)}? Progress will be recalculated from the remaining reports.`)) return;
    try {
      await api.del(`/api/reports/${rid}`);
      navigate(`/projects/${project.id}/reports`);
    } catch (e) {
      setError(e.message);
    }
  };

  // Key figures
  const onSite = labourTotal || (att?.taken ? att.on_site : 0);
  const trades = r.labour.length || att?.trade_counts?.length || 0;
  const worstIssue = ['High', 'Medium', 'Low'].find((s) => r.issues.some((i) => i.severity === s));
  const issueCats = [...new Set(r.issues.map((i) => i.category).filter(Boolean))];
  const hasWeather = Object.values(w).some((v) => v !== '' && v != null);
  const matRows = mat?.movement_count ? mat.rows : null;
  const empty = [
    !photos.length && 'photos',
    !r.labour.length && !r.equipment.length && !att?.taken && 'labour',
    !matRows && !r.materials.length && 'materials',
    !r.visitors.length && 'visitors',
    !r.notes && 'notes',
  ].filter(Boolean);

  const sigSlot = (slot, label, canSign) => {
    const s = sigs[slot];
    return (
      <div className="rv-sig">
        <span className={`rv-tick ${s ? 'on' : ''}`} aria-hidden="true">{s ? '✓' : '–'}</span>
        <div className="rv-sig-txt">
          <span className="lbl">{label}</span>
          {s ? (
            <span><b>{s.name}</b>{s.capacity ? `, ${s.capacity}` : ''}{s.org ? ` (${s.org})` : ''} · {stamp(s.signed_at)}</span>
          ) : (
            <span className="muted">Not signed yet</span>
          )}
          {s?.ref && <span className="muted small">Ref {s.ref}</span>}
        </div>
        {!s && canSign && <button className="btn ghost sm" onClick={() => signAs(slot)}>Sign</button>}
      </div>
    );
  };

  return (
    <div className="rv">
      {location.state?.justSaved && <div className="note success"><span>Report saved. Overall progress is now <b>{r.overall_progress}%</b>.</span></div>}
      {location.state?.aiError && <div className="note warn small"><span>AI summary unavailable ({location.state.aiError}); a standard summary was used.</span></div>}
      <ErrorNote error={error} onClose={() => setError(null)} />

      {/* ---------------- header */}
      <Link to={`/projects/${project.id}/reports`} className="rv-back phone-only-flex"><Icon name="left" size={16} /> Daily reports</Link>
      <header className="rv-head">
        <div className="rv-title">
          <div className="rv-eyebrow desk-only">Daily report No. {reportNo}</div>
          <h1>
            <span className="desk-only-inline">{fmtDate(r.report_date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span>
            <span className="phone-only-inline">{fmtDate(r.report_date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</span>
          </h1>
          <div className="rv-meta">
            <span className="phone-only-inline">No. {reportNo} · </span>
            {r.supervisor ? <span>Prepared by {r.supervisor}</span> : <span>Prepared</span>}
            {r.created_at && <span className="desk-only-inline"> · submitted {stamp(r.created_at)}</span>}
            {signed ? <span className="rv-signed"> · Signed</span> : <span> · Not signed</span>}
          </div>
        </div>
        <nav className="rv-pager" aria-label="Other reports">
          {older ? (
            <Link to={`/reports/${older.id}`} aria-label={`Previous report, ${fmtDate(older.report_date)}`}><Icon name="left" size={16} /><span className="desk-only-inline">{shortDate(older.report_date)}</span></Link>
          ) : (
            <span className="off" aria-hidden="true"><Icon name="left" size={16} /><span className="desk-only-inline">Previous</span></span>
          )}
          {newer ? (
            <Link to={`/reports/${newer.id}`} aria-label={`Next report, ${fmtDate(newer.report_date)}`}><span className="desk-only-inline">{shortDate(newer.report_date)}</span><Icon name="right" size={16} /></Link>
          ) : (
            <span className="off" aria-hidden="true"><span className="desk-only-inline">Next</span><Icon name="right" size={16} /></span>
          )}
        </nav>
        <div className="rv-actions">
          <Link className="btn ghost" to={`/reports/${rid}/edit`}><Icon name="edit" size={15} /> Edit</Link>
          <a className="btn ghost desk-only-flex" href={`/api/reports/${rid}/pdf?inline=1`} target="_blank" rel="noreferrer">View PDF</a>
          <a className="btn primary rv-pdf" href={`/api/reports/${rid}/pdf`}><Icon name="download" size={15} /> <span className="desk-only-inline">Download </span>PDF</a>
          <details className="menu">
            <summary className="btn ghost rv-dots" aria-label="More actions"><Icon name="dots" size={18} /></summary>
            <div className="menu-list">
              <a className="phone-only" href={`/api/reports/${rid}/pdf?inline=1`} target="_blank" rel="noreferrer">View PDF</a>
              <button className="danger" onClick={remove}>Delete report</button>
            </div>
          </details>
        </div>
      </header>

      {/* ---------------- key figures */}
      <section className="card rv-figs" aria-label="Key figures">
        <div className="rv-fig rv-fig-main">
          <span className="lbl">Project progress after this report</span>
          <div className="rv-big">
            <b>{overall}%</b>
            {gain != null && gain !== 0 && <span className={`chip ${gain > 0 ? 'good' : 'warn'}`}>{gain > 0 ? '+' : ''}{gain}% since {shortDate(older.report_date)}</span>}
            {planned != null && <span className="muted rv-planned">planned {planned}%</span>}
          </div>
          <div className="rv-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, before)}%` }} />{gain > 0 && <i className="g" style={{ left: `${Math.min(100, before)}%`, width: `${Math.min(100 - before, gain)}%` }} />}</div>
        </div>
        <div className="rv-fig">
          <span className="lbl">Weather</span>
          <b>{w.condition || (hasWeather ? 'Recorded' : 'Not recorded')}{w.temp_high != null && w.temp_high !== '' ? `, ${w.temp_high}°` : ''}</b>
          <span className="muted small">{[w.temp_low != null && w.temp_low !== '' && `Low ${w.temp_low}°`, w.hours_lost ? `${w.hours_lost} h lost` : w.hours_lost === 0 ? 'no hours lost' : null].filter(Boolean).join(' · ') || '\u00a0'}</span>
        </div>
        <div className="rv-fig">
          <span className="lbl">On site</span>
          <b>{onSite ? `${onSite} worker${onSite === 1 ? '' : 's'}` : 'Not recorded'}</b>
          <span className="muted small">{[trades && `${trades} trade${trades === 1 ? '' : 's'}`, r.equipment.length && `${r.equipment.length} plant`].filter(Boolean).join(' · ') || '\u00a0'}</span>
        </div>
        <div className={`rv-fig ${worstIssue ? `issue-${SEV[worstIssue] || 'low'}` : ''}`}>
          <span className="lbl">Issues</span>
          <b>{r.issues.length ? `${r.issues.length}${issueCats.length === 1 ? ` ${issueCats[0].toLowerCase()}` : ''}` : 'None'}</b>
          <span className="muted small">{worstIssue ? `${worstIssue} severity` : '\u00a0'}</span>
        </div>
      </section>

      <div className="rv-grid">
        <div className="rv-main">
          {/* ---------------- summary */}
          <section className="card">
            <div className="rv-sec-head">
              <h2 className={r.summary_source === 'ai' ? 'h-icon' : ''}>{r.summary_source === 'ai' && <Sparkle size={15} />} Summary</h2>
              {ai && (
                <button className="linkish small" onClick={regenerate} disabled={regen}>
                  {regen ? <Spinner label="Writing…" /> : r.summary_source === 'ai' ? 'Rewrite' : 'Write with AI'}
                </button>
              )}
            </div>
            <div className={`rv-summary ${more ? 'open' : ''}`}>
              {(r.summary || '').split(/\n+/).map((para, i) => <p key={i}>{para}</p>)}
            </div>
            {(r.summary || '').length > 220 && !more && <button className="linkish rv-more phone-only" onClick={() => setMore(true)}>Read more</button>}
          </section>

          {/* ---------------- progress */}
          <section className="card">
            <div className="rv-sec-head">
              <h2>Progress today</h2>
              <span className="muted small">{items.length} task{items.length === 1 ? '' : 's'} · before → after</span>
            </div>
            <div className="rv-tasks">
              {items.map((i) => {
                const b = i.progress_before || 0;
                const d = round1(i.progress - b);
                return (
                  <div key={i.id} className="rv-task">
                    <div className="rv-t-name">
                      <b>{i.activity_name}</b>
                      {i.remarks && <span className="muted">{i.remarks}</span>}
                    </div>
                    <div className="rv-t-bar">
                      <span className="muted">{b}%</span>
                      <div className="rv-bar" aria-label={`${b}% to ${i.progress}%`}><i style={{ width: `${Math.min(b, i.progress)}%` }} />{d > 0 && <i className="g" style={{ left: `${b}%`, width: `${d}%` }} />}</div>
                      <b>{i.progress}%</b>
                    </div>
                    <span className={`chip ${d > 0 ? 'good' : d < 0 ? 'warn' : ''}`}>{d > 0 ? '+' : ''}{d}%</span>
                  </div>
                );
              })}
            </div>
          </section>

          {/* ---------------- photos */}
          {photos.length > 0 && (
            <section className="card">
              <div className="rv-sec-head">
                <h2>Photos</h2>
                <span className="muted small">{photos.length}<span className="desk-only-inline"> · click to enlarge</span></span>
              </div>
              <div className="rv-photos">
                {photos.map((p) => (
                  <button key={p.id} className="rv-photo" onClick={() => setLightbox(p)} aria-label={`Open photo${p.caption ? `: ${p.caption}` : ''}`}>
                    <img src={p.url} alt={p.caption || ''} loading="lazy" />
                    {(p.caption || p.original_name) && <span>{p.caption || p.original_name}</span>}
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* ---------------- issues */}
          {r.issues.length > 0 && (
            <section className="card">
              <h2>Issues</h2>
              <div className="rv-issues">
                {r.issues.map((iss, i) => (
                  <div key={i} className={`rv-issue sev-${SEV[iss.severity] || 'low'}`}>
                    <span className={`chip ${SEV[iss.severity] || ''}`}>{iss.severity || 'Low'}</span>
                    <div className="rv-issue-txt">
                      <b>{[iss.category, iss.description].filter(Boolean).join(' · ')}</b>
                      {iss.action && <span className="muted">Action: {iss.action}</span>}
                    </div>
                    {riskOn && <Link className="rv-risk" to={`/projects/${r.project_id}/risks?issue=${r.id}:${i}`}>Add to risks</Link>}
                  </div>
                ))}
              </div>
            </section>
          )}

          {r.notes && (
            <section className="card">
              <h2>Notes</h2>
              <p className="prewrap rv-notes">{r.notes}</p>
            </section>
          )}

        </div>

        {/* ---------------- side column */}
        <aside className="rv-aside">
          <section className="card rv-sigs">
            <h2>Signatures</h2>
            {sigSlot('prepared', 'Prepared by', true)}
            {sigSlot('checked', 'Checked by', project.my_role === 'admin')}
          </section>

          {(r.labour.length > 0 || r.equipment.length > 0 || att) && (
            <section className="card">
              <h2>Labour &amp; plant</h2>
              <ul className="rv-list">
                {r.labour.map((l, i) => <li key={`l${i}`}>{l.trade}<b>{l.count}</b></li>)}
                {r.labour.length > 1 && <li className="total">Total<b>{labourTotal}</b></li>}
                {r.equipment.map((e, i) => (
                  <li key={`e${i}`} className={i === 0 && r.labour.length ? 'gap' : ''}>
                    {e.name}{Number(e.count) > 1 ? ` ×${e.count}` : ''}
                    {e.status && <span className={`chip ${PLANT[e.status] || ''}`}>{e.status}</span>}
                  </li>
                ))}
              </ul>
              {att && (
                <div className="rv-att">
                  <Link to={`/projects/${project.id}/attendance?date=${r.report_date}`}>
                    {att.taken ? `Attendance register: ${att.present} present, ${att.late} late, ${att.absent} absent` : 'No attendance register taken. Take it'}
                  </Link>
                  {att.taken && att.absentees.length > 0 && (
                    <span className="muted small">Absent: {att.absentees.map((a) => `${a.name}${a.reason ? ` (${a.reason_label})` : ''}`).join(', ')}</span>
                  )}
                </div>
              )}
            </section>
          )}

          {(matRows || r.materials.length > 0) && (
            <section className="card">
              <div className="rv-sec-head">
                <h2>Materials</h2>
                {matRows && <Link className="small" to={`/projects/${project.id}/materials?date=${r.report_date}`}>Register</Link>}
              </div>
              <ul className="rv-list">
                {matRows
                  ? matRows.map((m) => (
                      <li key={m.material_id}>
                        <span>{m.name}{(m.low || m.negative) && <span className={`stock-tag ${m.negative ? 'bad' : 'low'}`}>{m.negative ? 'check' : 'low'}</span>}</span>
                        <span className="rv-mov">
                          {m.delivered ? <b className="pos">+{fmtQty(m.delivered)} {m.unit}</b> : null}
                          {m.used || m.wasted ? <b>−{fmtQty((m.used || 0) + (m.wasted || 0))} {m.unit}</b> : null}
                        </span>
                      </li>
                    ))
                  : r.materials.map((m, i) => <li key={i}><span>{m.material}{m.supplier && <span className="muted small"> · {m.supplier}</span>}</span><b>{m.quantity}</b></li>)}
              </ul>
              {matRows && mat.deliveries.length > 0 && (
                <p className="muted small rv-foot">Received: {mat.deliveries.map((d) => `${fmtQty(d.quantity)} ${d.unit} ${d.material}${d.supplier ? ` from ${d.supplier}` : ''}${d.reference ? ` (note ${d.reference})` : ''}`).join('; ')}.</p>
              )}
              {matRows && r.materials.length > 0 && <p className="muted small rv-foot">Also noted on the report: {r.materials.map((m) => [m.quantity, m.material].filter(Boolean).join(' ')).join('; ')}.</p>}
            </section>
          )}

          {r.visitors.length > 0 && (
            <section className="card">
              <h2>Visitors</h2>
              <ul className="rv-list">
                {r.visitors.map((v, i) => (
                  <li key={i} className="stack"><span><b>{v.name}</b>{v.organisation ? `, ${v.organisation}` : ''}</span><span className="muted small">{[v.purpose, v.time].filter(Boolean).join(' · ')}</span></li>
                ))}
              </ul>
            </section>
          )}

          {hasWeather && (w.rainfall || w.wind || w.impact) && (
            <section className="card">
              <h2>Weather details</h2>
              <ul className="rv-list">
                {w.rainfall && <li>Rainfall<span>{w.rainfall}</span></li>}
                {w.wind && <li>Wind<span>{w.wind}</span></li>}
                {w.impact && <li className="stack">Impact on works<span className="muted">{w.impact}</span></li>}
              </ul>
            </section>
          )}

          {empty.length > 0 && <p className="muted small rv-empty">Not recorded: {empty.join(', ')}.</p>}
        </aside>

        <div className="rv-comments">
          <CommentsCard type="daily_report" id={r.id} intro={data.portal_shared === false ? 'Daily reports aren’t shared in the client portal on this project, so only your team sees these comments.' : 'The client sees these comments in the portal next to this report.'} />
        </div>
      </div>

      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)} role="dialog" aria-label="Photo">
          <img src={lightbox.url} alt={lightbox.caption || ''} />
          {lightbox.caption && <p>{lightbox.caption}</p>}
        </div>
      )}
    </div>
  );
}
