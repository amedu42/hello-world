// The client portal's project page. Used by clients in the portal and by the contractor's "Preview as client".
import { useEffect, useState } from 'react';
import { api, fmtDate, todayISO } from '../api.js';
import ProgressChart from './ProgressChart.jsx';
import { ErrorNote, Field, Modal, ProgressBar, Spinner } from './ui.jsx';
import { ApplicationFigures, forCertifying } from './PaymentApplication.jsx';
import { DoneModal } from '../pages/MeetingsPanels.jsx';
import { PORTAL_SIG, SignedBy, SignHere } from './Signature.jsx';
import Comments from './Comments.jsx';

const pct = (n) => (n == null ? '–' : `${n}%`);
const d = (iso) => (iso ? fmtDate(iso) : '–');
const statusCls = (s) => (/late|overdue|risk/i.test(s || '') ? 'bad-text' : /on time|complete/i.test(s || '') ? 'good-text' : '');

const money = (n, cur) => (n == null ? '–' : `${n < 0 ? '−' : ''}${cur === 'USD' ? '$' : '₦'}${Math.abs(Math.round(n)).toLocaleString()}`);

export default function PortalProjectView({ v, onReload }) {
  const [certifying, setCertifying] = useState(null);
  const [deciding, setDeciding] = useState(null);
  const [holdId, setHoldId] = useState(null);
  const [raising, setRaising] = useState(false);
  const [answering, setAnswering] = useState(null);
  const [doingAction, setDoingAction] = useState(null);
  const [notice, setNotice] = useState(null);
  const [commenting, setCommenting] = useState(null);
  const [counts, setCounts] = useState({});
  // Opened from an email link: /portal/projects/:id?c=daily:7
  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get('c');
    const [type, id] = String(c || '').split(':');
    if (!type || !id) return;
    const r = type === 'progress_report' ? v.reports.find((x) => String(x.id) === id) : (v.daily_reports || []).find((x) => String(x.id) === id);
    if (r) setCommenting(type === 'progress_report' ? { type, id: r.id, title: r.title.includes(r.type_name) ? r.title : `${r.type_name}: ${r.title}`, pdf: r.pdf } : { type, id: r.id, title: `Daily site report ${d(r.date)}`, pdf: r.pdf });
  }, [v.project.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const vc = { ...v, comment_counts: { ...(v.comment_counts || {}), ...counts } };
  const variance = v.overall.variance;
  return (
    <div className="portal-view">
      <section className="card portal-hero">
        <div className="portal-hero-main">
          <div className="hero-label">Overall progress</div>
          <div className="hero-number">{v.overall.actual}<span>%</span></div>
          <ProgressBar value={v.overall.actual} planned={v.overall.planned} size="lg" />
          <div className="hero-sub">
            {v.overall.planned != null && <span>Planned to date: <b>{v.overall.planned}%</b></span>}
            {variance != null && (
              <span className={`variance ${variance >= 0 ? 'ahead' : variance > -5 ? 'risk' : 'behind'}`}>
                {variance >= 0 ? '▲' : '▼'} {Math.abs(variance)}% {variance >= 0 ? 'ahead of plan' : 'behind plan'}
              </span>
            )}
          </div>
          <div className="portal-facts">
            {v.project.start_date && <div><span>Start</span><b>{d(v.project.start_date)}</b></div>}
            {v.completion ? (
              <div><span>Completion (extended {v.completion.days} days)</span><b>{d(v.completion.revised)}</b></div>
            ) : v.project.end_date && <div><span>Planned completion</span><b>{d(v.project.end_date)}</b></div>}
            {v.overall.forecast_finish && <div><span>Forecast completion</span><b>{d(v.overall.forecast_finish)}</b></div>}
            <div><span>Last site update</span><b>{d(v.last_site_update)}</b></div>
          </div>
        </div>
        {v.curve && (
          <div className="hero-chart">
            <ProgressChart data={v.curve} />
          </div>
        )}
      </section>

      {v.phases?.length > 0 && (
        <section className="card">
          <h2 className="no-margin">Progress by phase</h2>
          <div className="phase-list">
            {v.phases.map((p) => (
              <div key={p.name} className="phase-row">
                <div className="phase-name">
                  <b>{p.name}</b>
                  <span className="muted small">{p.actual_finish ? `Completed ${d(p.actual_finish)}` : p.planned_finish ? `Planned finish ${d(p.planned_finish)}` : ''}</span>
                </div>
                <ProgressBar value={p.actual} planned={p.planned} />
                <div className="phase-pct">{pct(p.actual)}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {v.milestones?.length > 0 && (
        <section className="card">
          <h2 className="no-margin">Milestones</h2>
          <div className="table-scroll">
            <table className="table stack-mobile">
              <thead><tr><th>Milestone</th><th>Target</th><th>Actual / forecast</th><th>Status</th></tr></thead>
              <tbody>
                {v.milestones.map((m) => (
                  <tr key={m.name}>
                    <td className="cell-title"><b>{m.name}</b></td>
                    <td data-label="Target">{d(m.planned)}</td>
                    <td data-label="Actual / forecast">{m.actual ? d(m.actual) : m.forecast ? `${d(m.forecast)} (forecast)` : '–'}</td>
                    <td data-label="Status" className={statusCls(m.status)}>{m.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="card">
        <h2 className="no-margin">Progress reports</h2>
        {v.reports.length === 0 ? (
          <p className="muted">No reports have been published yet. You'll get an email when the first one is ready.</p>
        ) : (
          <div className="portal-reports">
            {v.reports.map((r) => (
              <div key={r.id} className="portal-report">
                <span className="pr-type">{r.type_name}</span>
                <b>{r.title}</b>
                <span className="muted small">{r.period_from ? `${d(r.period_from)} – ${d(r.period_to)}` : `As of ${d(r.period_to)}`}</span>
                <span className="pr-links">
                  <a className="pr-open" href={r.pdf} target="_blank" rel="noreferrer">Open PDF ↗</a>
                  <CommentsButton v={vc} type="progress_report" id={r.id} onOpen={() => setCommenting({ type: 'progress_report', id: r.id, title: r.title.includes(r.type_name) ? r.title : `${r.type_name}: ${r.title}`, pdf: r.pdf })} />
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {v.certifier && (
        <section className="card certifier-card">
          <h2 className="no-margin">Payment applications to certify</h2>
          <p className="muted small">You're the certifier on this project. Review each application, adjust any line you don't agree with, and certify the amount.</p>
          {notice && <div className="note success"><span>{notice}</span></div>}
          {v.certifier.awaiting.length === 0 ? (
            <p className="muted">Nothing is waiting for certification.</p>
          ) : (
            <div className="table-scroll">
              <table className="table stack-mobile">
                <thead><tr><th>Application</th><th>Valued to</th><th className="num">Applied for</th><th /></tr></thead>
                <tbody>
                  {v.certifier.awaiting.map((a) => (
                    <tr key={a.id}>
                      <td className="cell-title"><b>Application No. {a.number}</b><div className="muted small">Submitted {a.submitted_at ? d(a.submitted_at.slice(0, 10)) : ''}{a.submitted_by ? ` by ${a.submitted_by}` : ''}</div></td>
                      <td data-label="Valued to">{d(a.date)}</td>
                      <td className="num" data-label="Applied for"><b>{money(a.applied, v.certifier.currency)}</b></td>
                      <td className="nowrap right">
                        <a className="btn ghost sm" href={a.pdf} target="_blank" rel="noreferrer">PDF</a>{' '}
                        <button className="btn primary sm" onClick={() => setCertifying(a.id)}>Review and certify</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      {v.inspector && (
        <section className="card certifier-card">
          <h2 className="no-margin">Quality: for your approval</h2>
          <p className="muted small">You're the client's consultant on this project. Approve hold points before work continues, and verify snags the contractor has fixed.</p>
          {notice && <div className="note success"><span>{notice}</span></div>}
          <h3>Hold points ({v.inspector.hold_points.length})</h3>
          {v.inspector.hold_points.length === 0 ? <p className="muted small">No hold points waiting.</p> : (
            <div className="table-scroll">
              <table className="table stack-mobile">
                <thead><tr><th>Inspection</th><th>Where</th><th>Inspected</th><th /></tr></thead>
                <tbody>
                  {v.inspector.hold_points.map((h) => (
                    <tr key={h.id}>
                      <td className="cell-title"><b>{h.code} {h.checklist}</b>{h.task && <div className="muted small">{h.task}</div>}</td>
                      <td data-label="Where">{h.location || '–'}</td>
                      <td data-label="Inspected">{h.inspected_by}{h.inspected_at ? `, ${d(h.inspected_at.slice(0, 10))}` : ''}</td>
                      <td className="right"><button className="btn primary sm" onClick={() => setHoldId(h.id)}>Review</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="row between wrap gap">
            <h3>Non-conformances you raised ({v.inspector.ncrs.length})</h3>
            <button className="btn ghost sm" onClick={() => setRaising(true)}>+ Raise NCR</button>
          </div>
          {v.inspector.ncrs.length === 0 ? <p className="muted small">None. Raise an NCR when work or materials don't meet the specification.</p> : (
            <div className="snag-verify">
              {v.inspector.ncrs.map((n) => <NcrCloseout key={n.id} n={n} onDone={(msg) => { setNotice(msg); onReload?.(); }} />)}
            </div>
          )}
          <h3>Snags to verify ({v.inspector.snags_to_verify.length})</h3>
          {v.inspector.snags_to_verify.length === 0 ? <p className="muted small">No fixed snags waiting.</p> : (
            <div className="snag-verify">
              {v.inspector.snags_to_verify.map((sn) => (
                <SnagVerify key={sn.id} sn={sn} onDone={(msg) => { setNotice(msg); onReload?.(); }} />
              ))}
            </div>
          )}
        </section>
      )}
      {v.my_actions?.length > 0 && (
        <section className="card certifier-card">
          <h2 className="no-margin">Your actions from meetings</h2>
          <p className="muted small">Agreed in the project meetings. Mark each one done when it's complete; the contractor is told.</p>
          {notice && !v.inspector && !v.rfis && <div className="note success"><span>{notice}</span></div>}
          <div className="table-scroll">
            <table className="table stack-mobile">
              <thead><tr><th>Action</th><th>Due</th><th /></tr></thead>
              <tbody>
                {v.my_actions.map((a) => (
                  <tr key={a.id} className={a.status === 'done' ? 'muted' : ''}>
                    <td className="cell-title"><b>{a.code}</b> {a.description}<div className="muted small">{a.meeting}{a.status === 'done' ? ` · done ${d(a.done_at?.slice(0, 10))}` : ''}</div></td>
                    <td data-label="Due" className={a.overdue ? 'bad-text' : ''}>{a.due_date ? d(a.due_date) : '–'}{a.overdue ? ' (overdue)' : ''}</td>
                    <td className="right">{a.status === 'open' ? <button className="btn primary sm" onClick={() => setDoingAction(a)}>Mark done</button> : <span className="good-text small">Done</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {commenting && (
        <Modal title={commenting.title} wide onClose={() => setCommenting(null)} footer={<><a className="btn ghost" href={commenting.pdf} target="_blank" rel="noreferrer">Open PDF ↗</a><button className="btn primary" onClick={() => setCommenting(null)}>Done</button></>}>
          <Comments base="/api/portal" type={commenting.type} id={commenting.id} onCount={(total) => setCounts((c) => ({ ...c, [`${commenting.type}:${commenting.id}`]: { ...(c[`${commenting.type}:${commenting.id}`] || {}), total } }))} />
        </Modal>
      )}
      {doingAction && <DoneModal a={doingAction} url={`/api/portal/actions/${doingAction.id}/done`} onClose={() => setDoingAction(null)} onDone={(msg) => { setDoingAction(null); setNotice(msg); onReload?.(); }} />}
      {v.instructions && <PortalInstructions v={v} onReload={onReload} />}
      {v.rfis && (
        <section className="card certifier-card">
          <h2 className="no-margin">RFIs: questions for you</h2>
          <p className="muted small">The contractor needs these answered to carry on with the work. Your answer is recorded with your name and the date.</p>
          {notice && !v.inspector && <div className="note success"><span>{notice}</span></div>}
          {v.rfis.to_answer.length === 0 ? <p className="muted small">No questions waiting.</p> : (
            <div className="table-scroll">
              <table className="table stack-mobile">
                <thead><tr><th>RFI</th><th>Discipline</th><th>Needed by</th><th /></tr></thead>
                <tbody>
                  {v.rfis.to_answer.map((r) => (
                    <tr key={r.id}>
                      <td className="cell-title"><b>{r.code} {r.subject}</b>{(r.location || r.task) && <div className="muted small">{[r.location, r.task].filter(Boolean).join(' · ')}</div>}</td>
                      <td data-label="Discipline">{r.discipline}</td>
                      <td data-label="Needed by" className={r.overdue ? 'bad-text' : ''}>{r.needed_by ? d(r.needed_by) : '–'}{r.overdue ? ' (overdue)' : ''}</td>
                      <td className="right"><button className="btn primary sm" onClick={() => setAnswering(r)}>Answer</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {v.rfis.answered.length > 0 && (
            <details className="rfi-answered">
              <summary className="small">Answered RFIs ({v.rfis.answered.length})</summary>
              {v.rfis.answered.map((r) => (
                <div key={r.id} className="rfi-qa small">
                  <b>{r.code} {r.subject}</b>
                  <p><span className="muted">Q:</span> {r.question}</p>
                  <p><span className="muted">A ({r.answered_by}{r.answered_org ? `, ${r.answered_org}` : ''}, {d(r.answered_at.slice(0, 10))}):</span> {r.answer}</p>
                </div>
              ))}
            </details>
          )}
        </section>
      )}
      {answering && <AnswerRfiModal r={answering} onClose={() => setAnswering(null)} onDone={(msg) => { setAnswering(null); setNotice(msg); onReload?.(); }} />}
      {v.minutes?.length > 0 && (
        <section className="card">
          <h2 className="no-margin">Meeting minutes</h2>
          <div className="table-scroll">
            <table className="table stack-mobile">
              <tbody>
                {v.minutes.map((x) => (
                  <tr key={x.id}>
                    <td className="cell-title"><b>{x.code}</b> {x.title}</td>
                    <td data-label="Date">{d(x.date)}</td>
                    <td className="right"><a className="btn ghost sm" href={x.pdf} target="_blank" rel="noreferrer">Minutes PDF</a></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {v.documents?.length > 0 && (
        <section className="card">
          <h2 className="no-margin">Drawings and documents</h2>
          <div className="table-scroll">
            <table className="table stack-mobile">
              <thead><tr><th>Document</th><th>Rev</th><th>Status</th><th>Issued</th><th /></tr></thead>
              <tbody>
                {v.documents.map((x) => (
                  <tr key={x.url}>
                    <td className="cell-title"><b>{x.doc_number}</b> {x.title}<div className="muted small">{x.discipline}{x.via !== 'Shared' ? ` · issued in ${x.via}` : ''}</div></td>
                    <td data-label="Rev">{x.rev}{x.superseded && <div className="small warn-text">superseded</div>}</td>
                    <td data-label="Status">{x.status}</td>
                    <td data-label="Issued">{d(x.issue_date)}</td>
                    <td className="right"><a className="btn ghost sm" href={x.url} target="_blank" rel="noreferrer">Open</a></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {raising && <RaiseNcrModal projectId={v.project.id} labels={v.inspector} onClose={() => setRaising(false)} onDone={(msg) => { setRaising(false); setNotice(msg); onReload?.(); }} />}
      {holdId && <HoldModal id={holdId} onClose={() => setHoldId(null)} onDone={(msg) => { setHoldId(null); setNotice(msg); onReload?.(); }} />}

      {v.quality && (
        <section className="card">
          <h2 className="no-margin">Quality</h2>
          <div className="pay-strip small">
            <span>Inspections passed <b>{v.quality.inspections.passed}</b> of {v.quality.inspections.total}</span>
            <span>First-time pass <b>{v.quality.first_time_pass == null ? '–' : `${v.quality.first_time_pass}%`}</b></span>
            <span>Open snags <b>{v.quality.snags.open}</b></span>
            <span>Open NCRs <b>{v.quality.ncrs.open}</b></span>
            <span>Tests passed <b>{v.quality.tests.passed}</b> of {v.quality.tests.total}</span>
          </div>
          {v.quality.inspection_list.length > 0 && (
            <div className="table-scroll">
              <table className="table stack-mobile">
                <thead><tr><th>Inspection</th><th>Location</th><th>Date</th><th>Result</th></tr></thead>
                <tbody>{v.quality.inspection_list.map((i) => <tr key={i.code}><td className="cell-title"><b>{i.code} {i.checklist}</b></td><td data-label="Location">{i.location || '–'}</td><td data-label="Date">{d(i.date)}</td><td data-label="Result" className={i.status === 'passed' ? 'good-text' : i.status === 'failed' ? 'bad-text' : 'warn-text'}>{{ passed: 'Passed', failed: 'Failed', awaiting_approval: 'Awaiting approval' }[i.status]}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          {v.quality.test_list.length > 0 && (
            <div className="table-scroll">
              <table className="table stack-mobile">
                <thead><tr><th>Test</th><th className="num">Specified</th><th className="num">Result</th><th>Outcome</th></tr></thead>
                <tbody>{v.quality.test_list.map((t) => <tr key={t.code}><td className="cell-title"><b>{t.code} {t.element}</b><div className="muted small">{t.type}{t.age_days ? ` · ${t.age_days} days` : ''}</div></td><td className="num" data-label="Specified">{t.specified != null ? `${t.specified} ${t.unit || ''}` : '–'}</td><td className="num" data-label="Result">{t.average != null ? `${t.average} ${t.unit || ''}` : '–'}</td><td data-label="Outcome" className={t.outcome === 'pass' ? 'good-text' : 'bad-text'}>{{ pass: 'Pass', fail: 'Fail', low: 'Low (early age)' }[t.outcome]}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {v.risks && (
        <section className="card">
          <h2 className="no-margin">Risks and safety</h2>
          {v.risks.safety && (
            <div className="pay-strip small">
              <span>Days since a lost-time injury <b>{v.risks.safety.days_since_lti ?? '–'}</b></span>
              <span>Incidents this month <b>{v.risks.safety.this_month}</b></span>
              <span>Near misses reported <b>{v.risks.safety.by_type.near_miss || 0}</b></span>
            </div>
          )}
          {!v.risks.risks.length ? (
            <p className="muted">No open risks.</p>
          ) : (
            <div className="table-scroll">
              <table className="table stack-mobile">
                <thead><tr><th>Risk</th><th>Rating</th><th>Owner</th><th>Response</th><th className="num">Actions done</th></tr></thead>
                <tbody>
                  {v.risks.risks.map((r) => (
                    <tr key={r.code}>
                      <td className="cell-title"><b>{r.code} {r.title}</b>{r.status === 'occurred' && <span className="badge sm">occurred</span>}<div className="muted small">{r.category}</div></td>
                      <td data-label="Rating"><span className={`rating-pill ${r.rating}`}>{r.score} {{ low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' }[r.rating]}</span></td>
                      <td data-label="Owner">{r.owner || '–'}</td>
                      <td data-label="Response">{r.response}</td>
                      <td className="num" data-label="Actions done">{r.actions - r.actions_open}/{r.actions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {v.variations && (
        <section className="card">
          <h2 className="no-margin">Variations</h2>
          {v.variations.list.length === 0 ? (
            <p className="muted">No variations so far.</p>
          ) : (
            <>
              <div className="pay-strip small">
                <span>Approved <b>{money(v.variations.approved_total, v.variations.currency)}</b> ({v.variations.approved_count})</span>
                <span>Awaiting approval <b>{money(v.variations.pending_total, v.variations.currency)}</b> ({v.variations.pending_count})</span>
                <span>Time agreed <b>{v.variations.days_agreed} days</b></span>
              </div>
              <div className="table-scroll">
                <table className="table stack-mobile">
                  <thead><tr><th>Variation</th><th>Status</th><th className="num">Amount</th><th className="num">Days</th><th>Work done</th></tr></thead>
                  <tbody>
                    {v.variations.list.map((x) => (
                      <tr key={x.code}>
                        <td className="cell-title"><b>{x.code} {x.title}</b>{x.change_type === 'omission' && <span className="badge sm">omission</span>}</td>
                        <td data-label="Status" className={x.status === 'approved' ? 'good-text' : x.status === 'rejected' ? 'bad-text' : 'warn-text'}>{{ approved: 'Approved', submitted: 'Awaiting approval', rejected: 'Rejected' }[x.status]}</td>
                        <td className="num" data-label="Amount">{money(x.status === 'approved' ? x.agreed : x.quote, v.variations.currency)}</td>
                        <td className="num" data-label="Days">{x.days || 0}</td>
                        <td data-label="Work done">{x.progress == null ? '–' : pct(x.progress)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}

      {v.certifier && (
        <section className="card certifier-card">
          <h2 className="no-margin">Variations to approve</h2>
          <p className="muted small">Approve each variation with the amount and extra days you agree, or reject it with a reason.</p>
          {v.certifier.variations.length === 0 ? (
            <p className="muted">No variations are waiting for approval.</p>
          ) : (
            <div className="table-scroll">
              <table className="table stack-mobile">
                <thead><tr><th>Variation</th><th className="num">Quoted</th><th className="num">Days claimed</th><th /></tr></thead>
                <tbody>
                  {v.certifier.variations.map((x) => (
                    <tr key={x.id}>
                      <td className="cell-title"><b>{x.code} {x.title}</b>{x.change_type === 'omission' && <span className="badge sm">omission</span>}<div className="muted small">Submitted {x.submitted_at ? d(x.submitted_at.slice(0, 10)) : ''}</div></td>
                      <td className="num" data-label="Quoted">{money(x.quote, v.certifier.currency)}</td>
                      <td className="num" data-label="Days claimed">{x.days_claimed || 0}</td>
                      <td className="nowrap right">
                        <a className="btn ghost sm" href={x.pdf} target="_blank" rel="noreferrer">PDF</a>{' '}
                        <button className="btn primary sm" onClick={() => setDeciding(x.id)}>Review</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {v.certifier.decided_variations.length > 0 && (
            <details className="decided-vars">
              <summary className="small">Decided variations ({v.certifier.decided_variations.length})</summary>
              <ul className="small">
                {v.certifier.decided_variations.map((x) => (
                  <li key={x.id}>
                    <b>{x.code}</b> {x.title}: {x.status === 'approved' ? `approved ${money(x.agreed_amount, v.certifier.currency)}${x.agreed_days ? `, ${x.agreed_days} days` : ''}` : 'rejected'} by {x.decided_by} · <a href={x.pdf} target="_blank" rel="noreferrer">PDF</a>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
      {deciding && (
        <DecideVariationModal
          id={deciding}
          cur={v.certifier.currency}
          onClose={() => setDeciding(null)}
          onDone={(msg) => { setDeciding(null); setNotice(msg); onReload?.(); }}
        />
      )}
      {certifying && (
        <CertifyModal
          id={certifying}
          cur={v.certifier.currency}
          onClose={() => setCertifying(null)}
          onDone={(msg) => { setCertifying(null); setNotice(msg); onReload?.(); }}
        />
      )}

      {v.certificates && (
        <section className="card">
          <h2 className="no-margin">Payment certificates</h2>
          {v.certificates.list.length === 0 ? (
            <p className="muted">No payment certificates have been issued yet.</p>
          ) : (
            <>
              <div className="pay-strip small">
                <span>Certified for payment <b>{money(v.certificates.certified_due, v.certificates.currency)}</b></span>
                <span>Paid <b>{money(v.certificates.paid, v.certificates.currency)}</b></span>
                <span>Outstanding <b>{money(v.certificates.outstanding, v.certificates.currency)}</b></span>
                <span>Retention held <b>{money(v.certificates.retention_held, v.certificates.currency)}</b></span>
              </div>
              <div className="table-scroll">
                <table className="table stack-mobile">
                  <thead><tr><th>Certificate</th><th>Valued to</th><th className="num">Amount certified</th><th>Paid</th><th /></tr></thead>
                  <tbody>
                    {v.certificates.list.map((c) => (
                      <tr key={c.id}>
                        <td className="cell-title"><b>Certificate No. {c.number}</b>{c.cert_by && <div className="muted small">Certified by {c.cert_by}</div>}</td>
                        <td data-label="Valued to">{d(c.date)}</td>
                        <td className="num" data-label="Amount due">{money(c.amount_due, v.certificates.currency)}</td>
                        <td data-label="Paid">{c.paid_amount != null ? `${money(c.paid_amount, v.certificates.currency)} · ${d(c.paid_date)}` : 'Not yet'}</td>
                        <td className="right"><a className="btn ghost sm" href={c.pdf} target="_blank" rel="noreferrer">PDF</a></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}

      {v.photos.length > 0 && (
        <section className="card">
          <h2 className="no-margin">Site photos</h2>
          <div className="portal-photos">
            {v.photos.map((p) => (
              <a key={p.url} href={p.url} target="_blank" rel="noreferrer" className="portal-photo">
                <img src={p.url} alt={p.caption || 'Site photo'} loading="lazy" />
                {p.caption && <span>{p.caption}</span>}
              </a>
            ))}
          </div>
        </section>
      )}

      {v.daily_reports && (
        <section className="card">
          <h2 className="no-margin">Daily site reports</h2>
          {v.daily_reports.length === 0 ? (
            <p className="muted">No daily reports yet.</p>
          ) : (
            <div className="table-scroll">
              <table className="table stack-mobile">
                <thead><tr><th>Date</th><th className="num">Overall</th><th>Summary</th><th /></tr></thead>
                <tbody>
                  {v.daily_reports.map((r) => (
                    <tr key={r.id}>
                      <td className="cell-title nowrap"><b>{d(r.date)}</b></td>
                      <td className="num" data-label="Overall">{pct(r.overall)}</td>
                      <td data-label="Summary" className="muted small">{r.summary || '–'}</td>
                      <td className="right nowrap"><CommentsButton v={vc} type="daily_report" id={r.id} sm onOpen={() => setCommenting({ type: 'daily_report', id: r.id, title: `Daily site report ${d(r.date)}`, pdf: r.pdf })} /> <a className="btn ghost sm" href={r.pdf} target="_blank" rel="noreferrer">PDF</a></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {v.issues && (
        <section className="card">
          <h2 className="no-margin">Site issues (last 30 days)</h2>
          {v.issues.length === 0 ? (
            <p className="muted">No site issues recorded.</p>
          ) : (
            <div className="table-scroll">
              <table className="table stack-mobile">
                <thead><tr><th>Date</th><th>Issue</th><th>Severity</th><th>Action</th></tr></thead>
                <tbody>
                  {v.issues.map((i, k) => (
                    <tr key={k}>
                      <td className="nowrap cell-title">{d(i.date)}</td>
                      <td data-label="Issue">{i.description}{i.category && <span className="muted small"> · {i.category}</span>}</td>
                      <td data-label="Severity" className={i.severity === 'High' ? 'bad-text' : ''}>{i.severity || '–'}</td>
                      <td data-label="Action" className="muted">{i.action || '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {v.attendance && (
        <section className="card">
          <h2 className="no-margin">Workers on site (last 14 days)</h2>
          {v.attendance.history.length === 0 ? (
            <p className="muted">No attendance taken in the last 14 days.</p>
          ) : (
            <div className="portal-bars" role="img" aria-label="Workers on site per day">
              {(() => {
                const max = Math.max(1, ...v.attendance.history.map((h) => h.present + h.late));
                return v.attendance.history.map((h) => (
                  <div key={h.date} className="pbar-col" title={`${d(h.date)}: ${h.present + h.late} on site`}>
                    <span className="pbar-val">{h.present + h.late}</span>
                    <i style={{ height: `${((h.present + h.late) / max) * 100}%` }} />
                    <span className="pbar-day">{new Date(h.date + 'T00:00:00').getDate()}</span>
                  </div>
                ));
              })()}
            </div>
          )}
        </section>
      )}

      {v.materials && (
        <section className="card">
          <h2 className="no-margin">Materials on site</h2>
          {v.materials.length === 0 ? (
            <p className="muted">No materials recorded.</p>
          ) : (
            <div className="table-scroll">
              <table className="table compact">
                <thead><tr><th>Material</th><th className="num">In stock</th><th /></tr></thead>
                <tbody>
                  {v.materials.map((m) => (
                    <tr key={m.name}>
                      <td>{m.name}</td>
                      <td className="num">{Math.round(m.in_stock * 100) / 100} {m.unit}</td>
                      <td>{m.low && <span className="badge sm warn-badge">low</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/** The certifier reviews a payment application and certifies the amount (in the client portal). */
function CertifyModal({ id, cur, onClose, onDone }) {
  const [a, setA] = useState(null);
  const [who, setWho] = useState({ by: '', org: '', date: todayISO(), notes: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    Promise.all([api.get(`/api/portal/applications/${id}`), api.get('/api/portal/me')])
      .then(([app, me]) => {
        setA(forCertifying(app));
        setWho((w) => ({ ...w, by: me.client?.name || me.name || '' }));
      })
      .catch((e) => setError(e.message));
  }, [id]);
  const [sign, setSign] = useState(false);
  const certify = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await api.post(`/api/portal/applications/${id}/certify`, {
        cert_by: who.by, cert_org: who.org, cert_date: who.date, cert_notes: who.notes,
        retention_pct: a.cert_retention_pct, mos: a.cert_mos, advance: a.cert_advance, other_ded: a.cert_other_ded, other_note: a.cert_other_note,
        items: a.items.map((i) => ({ id: i.id, cert_pct: i.cert_pct })),
        sign,
      });
      onDone(`Application No. ${out.number} certified for ${money(out.certified.due, cur)}. The contractor has been notified.`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title={a ? `Certify Payment Application No. ${a.number}` : 'Payment application'}
      wide
      onClose={onClose}
      footer={a && <><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !who.by.trim()} onClick={() => confirm('Certify this amount? The contractor will be notified and the certificate issued.') && certify()}>{busy ? 'Certifying…' : 'Certify'}</button></>}
    >
      <ErrorNote error={error} onClose={() => setError(null)} />
      {!a ? (
        !error && <Spinner label="Loading…" />
      ) : (
        <>
          <p className="muted small">The contractor's figures are filled in. Change the certified % on any line or the deductions if you don't agree; the amount certified is what the client pays.</p>
          <ApplicationFigures a={a} cur={cur} mode="certify" onChange={setA} />
          <div className="adj-grid">
            <Field label="Your name"><input value={who.by} onChange={(e) => setWho({ ...who, by: e.target.value })} maxLength={120} /></Field>
            <Field label="Organisation / role" className="span2"><input value={who.org} onChange={(e) => setWho({ ...who, org: e.target.value })} maxLength={160} placeholder="e.g. Quantity Surveyor, ABC Consultants" /></Field>
            <Field label="Date"><input type="date" value={who.date} max={todayISO()} onChange={(e) => setWho({ ...who, date: e.target.value })} /></Field>
          </div>
          <Field label="Notes to the contractor (optional)"><textarea rows={2} value={who.notes} onChange={(e) => setWho({ ...who, notes: e.target.value })} maxLength={2000} placeholder="e.g. Roofing reduced to 20%: sheets delivered but not fixed." /></Field>
          <SignHere base={PORTAL_SIG} sign={sign} setSign={setSign} as="Certified by" name={who.by} />
        </>
      )}
    </Modal>
  );
}

const REASON_FALLBACK = '';
/** The certifier approves (with the agreed amount and days) or rejects a variation. */
function DecideVariationModal({ id, cur, onClose, onDone }) {
  const [x, setX] = useState(null);
  const [f, setF] = useState({ decision: 'approve', amount: '', days: '', by: '', org: '', date: todayISO(), notes: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    Promise.all([api.get(`/api/portal/variations/${id}`), api.get('/api/portal/me')])
      .then(([vv, me]) => {
        setX(vv);
        setF((o) => ({ ...o, amount: String(Math.abs(vv.quote)), days: String(vv.days_claimed || 0), by: me.client?.name || '' }));
      })
      .catch((e) => setError(e.message));
  }, [id]);
  const reject = f.decision === 'reject';
  const [sign, setSign] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await api.post(`/api/portal/variations/${id}/decide`, { decision: f.decision, agreed_amount: f.amount, agreed_days: f.days, decided_by: f.by, decided_org: f.org, decided_date: f.date, notes: f.notes, sign });
      onDone(out.status === 'approved' ? `${out.code} approved for ${money(out.agreed_amount, cur)}. The contractor has been notified.` : `${out.code} rejected. The contractor has been notified.`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const total = x ? x.items.reduce((s, i) => s + i.amount, 0) : 0;
  return (
    <Modal
      title={x ? `${x.code} ${x.title}` : 'Variation'}
      wide
      onClose={onClose}
      footer={x && <><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !f.by.trim() || (reject && !f.notes.trim())} onClick={() => confirm(reject ? 'Reject this variation?' : 'Approve this variation? It will be added to the contract value.') && submit()}>{busy ? 'Saving…' : reject ? 'Reject' : 'Approve'}</button></>}
    >
      <ErrorNote error={error} onClose={() => setError(null)} />
      {!x ? (!error && <Spinner label="Loading…" />) : (
        <>
          <p className="small"><b>{x.change_type === 'omission' ? 'Omission' : 'Addition'}</b> · {x.reason_name || REASON_FALLBACK}{x.instruction_ref ? ` · Instruction ${x.instruction_ref}` : ''}{x.instruction_by ? ` from ${x.instruction_by}` : ''}{x.instruction_date ? `, ${d(x.instruction_date)}` : ''}</p>
          {x.description && <p className="pre-wrap">{x.description}</p>}
          {x.files.length > 0 && (
            <p className="small">Files: {x.files.map((fl, i) => <span key={fl.id}>{i ? ', ' : ''}<a href={`/api/portal/variations/${x.id}/files/${fl.id}`} target="_blank" rel="noreferrer">{fl.original_name || 'file'}</a></span>)}</p>
          )}
          <div className="table-scroll">
            <table className="table compact">
              <thead><tr><th>Description</th><th className="num">Qty</th><th>Unit</th><th className="num">Rate</th><th className="num">Amount</th></tr></thead>
              <tbody>
                {x.items.map((i) => <tr key={i.id}><td>{i.description}</td><td className="num">{i.qty ?? ''}</td><td>{i.unit || ''}</td><td className="num">{i.rate != null ? money(i.rate, cur) : ''}</td><td className="num">{money(i.amount, cur)}</td></tr>)}
                <tr className="total"><td>{x.change_type === 'omission' ? 'Total omitted' : 'Total quoted'}</td><td /><td /><td /><td className="num">{money(total, cur)}</td></tr>
              </tbody>
            </table>
          </div>
          <p className="small">Extra days claimed: <b>{x.days_claimed || 0}</b>{x.quote_notes ? ` · ${x.quote_notes}` : ''}</p>
          <div className="segmented">
            {[['approve', 'Approve'], ['reject', 'Reject']].map(([k, l]) => (
              <label key={k} className={f.decision === k ? 'on' : ''}><input type="radio" checked={f.decision === k} onChange={() => setF({ ...f, decision: k })} /> {l}</label>
            ))}
          </div>
          <div className="adj-grid">
            {!reject && <Field label={`Agreed amount (${cur === 'USD' ? '$' : '₦'})`}><input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>}
            {!reject && <Field label="Agreed extra days"><input type="number" min="0" step="1" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></Field>}
            <Field label="Your name"><input value={f.by} onChange={(e) => setF({ ...f, by: e.target.value })} maxLength={120} /></Field>
            <Field label="Organisation / role"><input value={f.org} onChange={(e) => setF({ ...f, org: e.target.value })} maxLength={160} placeholder="e.g. Quantity Surveyor" /></Field>
          </div>
          <Field label={reject ? 'Reason (required)' : 'Notes to the contractor (optional)'}><textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} maxLength={2000} /></Field>
          <SignedBy signatures={x.signatures} labels={{ submitted: 'Submitted by', decided: false }} />
          <SignHere base={PORTAL_SIG} sign={sign} setSign={setSign} as={reject ? 'Rejected by' : 'Approved by'} name={f.by} />
        </>
      )}
    </Modal>
  );
}

/** The client's consultant reviews an inspection's checklist and photos and approves or rejects the hold point. */
function HoldModal({ id, onClose, onDone }) {
  const [i, setI] = useState(null);
  const [f, setF] = useState({ decision: 'approve', by: '', org: '', note: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    Promise.all([api.get(`/api/portal/inspections/${id}`), api.get('/api/portal/me')])
      .then(([x, me]) => { setI(x); setF((o) => ({ ...o, by: me.client?.name || '' })); })
      .catch((e) => setError(e.message));
  }, [id]);
  const reject = f.decision === 'reject';
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await api.post(`/api/portal/inspections/${id}/decide`, { ...f, sign });
      onDone(`${out.code} ${out.hold_decision === 'approved' ? 'approved' : 'not approved'}. The contractor has been notified.`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const [sign, setSign] = useState(false);
  const R = { pass: 'Pass', fail: 'Fail', na: 'N/A' };
  return (
    <Modal
      title={i ? `${i.code} ${i.template_name}` : 'Inspection'}
      wide
      onClose={onClose}
      footer={i && <><a className="btn ghost" href={`/api/portal/inspections/${id}/pdf?inline=1`} target="_blank" rel="noreferrer">PDF</a><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !f.by.trim() || (reject && !f.note.trim())} onClick={submit}>{reject ? 'Not approved' : 'Approve'}</button></>}
    >
      <ErrorNote error={error} onClose={() => setError(null)} />
      {!i ? (!error && <Spinner label="Loading…" />) : (
        <>
          <p className="small">{[i.location, i.activity?.name, i.inspected_by && `inspected by ${i.inspected_by}`].filter(Boolean).join(' · ')}</p>
          <ol className="checklist">
            {i.items.map((it) => (
              <li key={it.id} className={it.result || ''}>
                <div className="check-text">{it.text}{it.hold && <span className="badge sm hold">hold point</span>} <b className={it.result === 'fail' ? 'bad-text' : 'good-text'}>{R[it.result]}</b></div>
                {it.comment && <div className="small muted">{it.comment}</div>}
                <div className="row wrap gap">{i.photos.filter((p) => p.item_id === it.id).map((p) => <a key={p.id} className="inc-photo" href={p.url} target="_blank" rel="noreferrer"><img src={p.url} alt="" /></a>)}</div>
              </li>
            ))}
          </ol>
          {i.photos.some((p) => !p.item_id) && <div className="row wrap gap">{i.photos.filter((p) => !p.item_id).map((p) => <a key={p.id} className="inc-photo" href={p.url} target="_blank" rel="noreferrer"><img src={p.url} alt="" /></a>)}</div>}
          <div className="segmented">{[['approve', 'Approve'], ['reject', 'Not approved']].map(([k, l]) => <label key={k} className={f.decision === k ? 'on' : ''}><input type="radio" checked={f.decision === k} onChange={() => setF({ ...f, decision: k })} /> {l}</label>)}</div>
          <div className="adj-grid">
            <Field label="Your name"><input value={f.by} onChange={(e) => setF({ ...f, by: e.target.value })} maxLength={120} /></Field>
            <Field label="Organisation / role" className="span2"><input value={f.org} onChange={(e) => setF({ ...f, org: e.target.value })} maxLength={160} placeholder="e.g. Structural engineer, ABC Consultants" /></Field>
          </div>
          <Field label={reject ? 'What needs fixing? (required)' : 'Note (optional)'}><textarea rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} maxLength={1000} /></Field>
          <SignedBy signatures={i.signatures} labels={{ inspected: 'Inspected by', hold: false }} />
          <SignHere base={PORTAL_SIG} sign={sign} setSign={setSign} as={reject ? 'Hold point not approved by' : 'Hold point approved by'} name={f.by} />
        </>
      )}
    </Modal>
  );
}

function SnagVerify({ sn, onDone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const act = async (body, msg) => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/portal/snags/${sn.id}/verify`, body);
      onDone(msg);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <div className="sugg">
      <b>{sn.code} {sn.title}</b>
      <p className="small muted">{[sn.location, sn.trade, sn.fixed_by && `fixed by ${sn.fixed_by}`].filter(Boolean).join(' · ')}</p>
      {sn.fixed_note && <p className="small">{sn.fixed_note}</p>}
      <div className="row wrap gap">{sn.photos.map((p, k) => <a key={k} className="inc-photo" href={p.url} target="_blank" rel="noreferrer" title={p.kind === 'after' ? 'After' : 'Before'}><img src={p.url} alt={p.kind} /></a>)}</div>
      <ErrorNote error={error} />
      <div className="row gap">
        <button className="btn primary sm" disabled={busy} onClick={() => act({}, `${sn.code} verified and closed.`)}>Accept fix</button>
        <button className="btn ghost sm" disabled={busy} onClick={() => { const note = prompt('What still needs doing?'); if (note) act({ decision: 'reopen', note }, `${sn.code} sent back to the contractor.`); }}>Not fixed</button>
      </div>
    </div>
  );
}

function RaiseNcrModal({ projectId, labels, onClose, onDone }) {
  const [f, setF] = useState({ title: '', location: '', category: 'workmanship', severity: 'major', requirement: '', found: '', by: '', org: '' });
  const [files, setFiles] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get('/api/portal/me').then((me) => setF((o) => ({ ...o, by: me.client?.name || '' }))).catch(() => {});
  }, []);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      Object.entries(f).forEach(([k, val]) => fd.append(k, val));
      for (const file of files) fd.append('photos', file);
      const out = await api.post(`/api/portal/projects/${projectId}/ncrs`, fd);
      onDone(`${out.code} raised. The contractor has been notified.`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <Modal title="Raise a non-conformance (NCR)" wide onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !f.title.trim() || !f.found.trim()} onClick={submit}>Raise NCR</button></>}>
      <ErrorNote error={error} />
      <Field label="Title"><input value={f.title} onChange={set('title')} maxLength={160} placeholder="e.g. Column C4 out of plumb" /></Field>
      <div className="adj-grid">
        <Field label="Location" className="span2"><input value={f.location} onChange={set('location')} maxLength={160} /></Field>
        <Field label="Category"><select value={f.category} onChange={set('category')}>{Object.entries(labels.ncr_categories).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Severity"><select value={f.severity} onChange={set('severity')}>{Object.entries(labels.ncr_severity).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      </div>
      <Field label="Requirement (specification / drawing)"><textarea rows={2} value={f.requirement} onChange={set('requirement')} maxLength={3000} /></Field>
      <Field label="What you found"><textarea rows={2} value={f.found} onChange={set('found')} maxLength={3000} /></Field>
      <div className="adj-grid">
        <Field label="Your name"><input value={f.by} onChange={set('by')} maxLength={120} /></Field>
        <Field label="Organisation / role" className="span2"><input value={f.org} onChange={set('org')} maxLength={160} /></Field>
        <Field label="Photos"><input type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={(e) => setFiles([...e.target.files])} /></Field>
      </div>
    </Modal>
  );
}

function NcrCloseout({ n, onDone }) {
  const [busy, setBusy] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [sign, setSign] = useState(false);
  const [error, setError] = useState(null);
  const act = async (body, msg) => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/portal/ncrs/${n.id}/closeout`, body);
      onDone(msg);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const ST = { open: 'Open: with the contractor', awaiting_closeout: 'Ready for your close-out', closed: 'Closed' };
  return (
    <div className="sugg">
      <b>{n.code} {n.title}</b>
      <p className={`small ${n.status === 'awaiting_closeout' ? 'warn-text' : n.status === 'closed' ? 'good-text' : 'muted'}`}>{ST[n.status]}</p>
      {n.corrective_action && <p className="small"><b>Corrective action:</b> {n.corrective_action}</p>}
      <ErrorNote error={error} />
      <div className="row gap wrap">
        <a className="btn ghost sm" href={`${n.pdf}?inline=1`} target="_blank" rel="noreferrer">PDF</a>
        {n.status === 'awaiting_closeout' && !accepting && <button className="btn primary sm" disabled={busy} onClick={() => setAccepting(true)}>Accept close-out</button>}
        {n.status === 'awaiting_closeout' && !accepting && <button className="btn ghost sm" disabled={busy} onClick={() => { const note = prompt('What still needs doing?'); if (note) act({ decision: 'reject', note }, `${n.code} returned to the contractor.`); }}>Not yet</button>}
      </div>
      {accepting && (
        <div className="stack">
          <SignHere base={PORTAL_SIG} sign={sign} setSign={setSign} as="Close-out accepted by" />
          <div className="row gap">
            <button className="btn primary sm" disabled={busy} onClick={() => act({ sign }, `${n.code} closed out.`)}>{sign ? 'Sign and accept' : 'Accept close-out'}</button>
            <button className="btn ghost sm" onClick={() => setAccepting(false)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** A consultant answers an RFI, with sketches or marked-up drawings if needed. */
function AnswerRfiModal({ r, onClose, onDone }) {
  const [f, setF] = useState({ answer: '', by: '', org: '' });
  const [files, setFiles] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get('/api/portal/me').then((me) => setF((o) => ({ ...o, by: me.client?.name || '' }))).catch(() => {});
  }, []);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      Object.entries(f).forEach(([k, val]) => fd.append(k, val));
      for (const file of files) fd.append('files', file);
      const out = await api.post(`/api/portal/rfis/${r.id}/answer`, fd);
      onDone(`${out.code} answered. The contractor has been notified.`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const qFiles = r.files.filter((x) => x.kind === 'question');
  return (
    <Modal title={`${r.code} ${r.subject}`} wide onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !f.answer.trim() || !f.by.trim()} onClick={submit}>Send answer</button></>}>
      <ErrorNote error={error} />
      <p className="muted small">{[r.discipline, r.location, r.task, `raised by ${r.raised_by}`, r.needed_by ? `needed by ${d(r.needed_by)}` : null].filter(Boolean).join(' · ')}</p>
      <div className="rfi-question"><p style={{ whiteSpace: 'pre-line', margin: 0 }}>{r.question}</p></div>
      {(r.documents.length > 0 || qFiles.length > 0) && (
        <div className="row wrap gap">
          {r.documents.map((x) => (x.url ? <a key={x.id} className="file-chip" href={x.url} target="_blank" rel="noreferrer">{x.doc_number} rev {x.rev}</a> : <span key={x.id} className="file-chip">{x.doc_number}</span>))}
          {qFiles.map((x) => <a key={x.url} className="file-chip" href={x.url} target="_blank" rel="noreferrer">{x.name || 'Attachment'}</a>)}
        </div>
      )}
      {(r.cost_impact === 'yes' || r.time_impact === 'yes') && <p className="small warn-text">The contractor expects this could affect {[r.cost_impact === 'yes' && 'the cost', r.time_impact === 'yes' && 'the programme'].filter(Boolean).join(' and ')}.</p>}
      <Field label="Your answer"><textarea rows={5} value={f.answer} onChange={set('answer')} maxLength={6000} /></Field>
      <div className="adj-grid">
        <Field label="Your name"><input value={f.by} onChange={set('by')} maxLength={120} /></Field>
        <Field label="Organisation / role" className="span2"><input value={f.org} onChange={set('org')} maxLength={160} placeholder="e.g. Adeyemi Architects" /></Field>
      </div>
      <Field label="Sketches or marked-up drawings" hint="PDF or photos, optional"><input type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => setFiles([...e.target.files])} /></Field>
    </Modal>
  );
}

// ------------------------------------------------------------------ site instructions
const SI_TONE = { issued: 'risk', unconfirmed: 'behind', disputed: 'behind', acknowledged: 'risk', complied: 'ahead', withdrawn: 'neutral' };
function PortalInstructions({ v, onReload }) {
  const [issuing, setIssuing] = useState(false);
  const [confirming, setConfirming] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const si = v.instructions;
  const toConfirm = si.list.filter((x) => x.to_confirm);
  const open = si.list.filter((x) => !x.to_confirm && ['issued', 'acknowledged'].includes(x.status));
  const closed = si.list.filter((x) => ['complied', 'withdrawn'].includes(x.status));
  const done = (msg) => { setNotice(msg); setIssuing(false); setConfirming(null); onReload?.(); };
  const withdraw = async (x) => {
    const note = prompt(`Withdraw ${x.code}? Say why (optional):`);
    if (note === null) return;
    try {
      await api.post(`/api/portal/instructions/${x.id}/withdraw`, { note });
      done(`${x.code} withdrawn. The contractor has been told.`);
    } catch (e) {
      setError(e.message);
    }
  };
  const row = (x) => (
    <div key={x.id} className={`si-item ${x.urgent && x.status !== 'complied' ? 'urgent' : ''}`}>
      <div className="row between wrap gap">
        <b>{x.code} {x.title}{x.urgent && <span className="badge sm urgent">Urgent</span>}</b>
        <span className={`status-tag ${x.overdue ? 'behind' : SI_TONE[x.status]}`}>{x.overdue ? `Overdue · ${x.status_label}` : x.status_label}</span>
      </div>
      <div className="muted small">{[x.kind === 'instruction' ? `Issued by ${x.issued_by}${x.issued_role ? ` (${x.issued_role})` : ''}, ${d(x.issued_at.slice(0, 10))}` : `${x.kind === 'verbal' ? 'Given verbally' : 'Given in writing'} by ${x.given_by}, ${d(x.given_on)}; recorded by ${x.issued_by}`, x.category, x.location, x.required_by && `required by ${d(x.required_by)}`].filter(Boolean).join(' · ')}</div>
      {x.description && <div className="small pre-wrap">{x.description}</div>}
      {x.files.length > 0 && <div className="row wrap gap">{x.files.map((f, k) => <a key={k} className="file-chip" href={f.url} target="_blank" rel="noreferrer">{f.kind === 'complied' ? 'Done: ' : ''}{f.name || 'File'}</a>)}</div>}
      {x.ack_at && x.kind === 'instruction' && <div className="small"><b>Contractor:</b> {x.response || 'acknowledged'} ({x.ack_by}, {d(x.ack_at.slice(0, 10))}){x.ack_note ? `. ${x.ack_note}` : ''}</div>}
      {x.confirmed_at && <div className="small good-text">Confirmed by {x.confirmed_by}, {d(x.confirmed_at.slice(0, 10))}</div>}
      {x.status === 'disputed' && <div className="small bad-text">Disputed: {x.dispute_note}</div>}
      {x.complied_at && <div className="small good-text"><b>Complied</b> {d(x.complied_at.slice(0, 10))} ({x.complied_by}){x.complied_note ? `: ${x.complied_note}` : ''}</div>}
      {x.status === 'withdrawn' && <div className="small muted">Withdrawn by {x.withdrawn_by}{x.withdrawn_note ? `: ${x.withdrawn_note}` : ''}</div>}
      <SignedBy signatures={x.signatures} labels={{ issued: 'Issued by', recorded: 'Recorded by', acknowledged: 'Acknowledged by', confirmed: 'Confirmed by', complied: 'Complied with' }} />
      <div className="row gap wrap">
        <a className="btn ghost sm" href={x.pdf} target="_blank" rel="noreferrer">PDF</a>
        {x.to_confirm && <button className="btn primary sm" onClick={() => setConfirming(x)}>{x.status === 'disputed' ? 'Review again' : 'Confirm or dispute'}</button>}
        {x.mine && ['issued', 'acknowledged'].includes(x.status) && <button className="btn ghost sm" onClick={() => withdraw(x)}>Withdraw</button>}
      </div>
    </div>
  );
  return (
    <section className="card certifier-card">
      <div className="row between wrap gap">
        <h2 className="no-margin">Site instructions</h2>
        <div className="row gap wrap">
          {si.list.length > 0 && <a className="btn ghost sm" href={`/api/portal/projects/${v.project.id}/instructions/register.pdf`} target="_blank" rel="noreferrer">Register PDF</a>}
          <button className="btn primary sm" onClick={() => setIssuing(true)}>+ Issue an instruction</button>
        </div>
      </div>
      <p className="muted small">Instruct the contractor in writing. They acknowledge it, tell you if it may cost more or take longer, and record when it’s done. Verbal instructions given on site appear here for you to confirm.</p>
      {notice && <div className="note success"><span>{notice}</span></div>}
      <ErrorNote error={error} onClose={() => setError(null)} />
      {toConfirm.length > 0 && <><h3 className="list-head">To confirm</h3><div className="stack">{toConfirm.map(row)}</div></>}
      {open.length > 0 && <><h3 className="list-head">Open</h3><div className="stack">{open.map(row)}</div></>}
      {!toConfirm.length && !open.length && <p className="muted small">No open instructions.</p>}
      {closed.length > 0 && (
        <details className="rfi-answered" open={showAll} onToggle={(e) => setShowAll(e.target.open)}>
          <summary className="small">Complied and withdrawn ({closed.length})</summary>
          <div className="stack">{closed.map(row)}</div>
        </details>
      )}
      {issuing && <IssueInstructionModal v={v} onClose={() => setIssuing(false)} onDone={done} />}
      {confirming && <ConfirmInstructionModal x={confirming} onClose={() => setConfirming(null)} onDone={done} />}
    </section>
  );
}

function IssueInstructionModal({ v, onClose, onDone }) {
  const cats = v.instructions.labels.categories;
  const [f, setF] = useState({ title: '', description: '', category: 'other', location: '', required_by: '', urgent: false, by: '', org: '' });
  const [files, setFiles] = useState([]);
  const [sign, setSign] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get('/api/portal/me').then((me) => setF((o) => ({ ...o, by: me.client?.name || '' }))).catch(() => {});
  }, []);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      Object.entries(f).forEach(([k, val]) => fd.append(k, String(val ?? '')));
      if (sign) fd.append('sign', 'true');
      for (const x of files) fd.append('files', x);
      const out = await api.post(`/api/portal/projects/${v.project.id}/instructions`, fd);
      onDone(`${out.code} issued. The contractor has been notified and will acknowledge it.`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <Modal title="Issue a site instruction" wide onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !f.title.trim() || !f.description.trim() || !f.by.trim()} onClick={submit}>{busy ? 'Issuing…' : sign ? 'Sign and issue' : 'Issue'}</button></>}>
      <ErrorNote error={error} />
      <Field label="Instruction (short title)"><input value={f.title} onChange={set('title')} maxLength={160} placeholder="e.g. Move kitchen door D4 600 mm east" /></Field>
      <Field label="What should the contractor do?"><textarea rows={4} value={f.description} onChange={set('description')} maxLength={6000} /></Field>
      <div className="adj-grid">
        <Field label="Category"><select value={f.category} onChange={set('category')}>{Object.entries(cats).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Location" hint="Optional"><input value={f.location} onChange={set('location')} maxLength={160} /></Field>
        <Field label="Required by" hint="Optional"><input type="date" value={f.required_by} min={todayISO()} onChange={set('required_by')} /></Field>
        <Field label="Your name"><input value={f.by} onChange={set('by')} maxLength={120} /></Field>
        <Field label="Organisation / role" className="span2"><input value={f.org} onChange={set('org')} maxLength={160} placeholder="e.g. Architect, ABC Associates" /></Field>
      </div>
      <label className="check"><input type="checkbox" checked={f.urgent} onChange={(e) => setF({ ...f, urgent: e.target.checked })} /><span>Urgent</span></label>
      <Field label="Sketches, marked-up drawings or photos" hint="Optional"><input type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => setFiles([...e.target.files])} /></Field>
      <p className="muted small">If this changes the scope, the contractor may raise a variation for the cost or time; you approve variations separately.</p>
      <SignHere base={PORTAL_SIG} sign={sign} setSign={setSign} as="Issued by" name={f.by} />
    </Modal>
  );
}

function ConfirmInstructionModal({ x, onClose, onDone }) {
  const [decision, setDecision] = useState('confirm');
  const [f, setF] = useState({ by: '', org: '', note: '' });
  const [sign, setSign] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get('/api/portal/me').then((me) => setF((o) => ({ ...o, by: me.client?.name || '' }))).catch(() => {});
  }, []);
  const dispute = decision === 'dispute';
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/portal/instructions/${x.id}/confirm`, { decision, ...f, sign: !dispute && sign });
      onDone(dispute ? `${x.code} disputed. The contractor has been told.` : `${x.code} confirmed.`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <Modal title={`${x.code} ${x.title}`} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !f.by.trim() || (dispute && !f.note.trim())} onClick={submit}>{dispute ? 'Dispute' : sign ? 'Sign and confirm' : 'Confirm'}</button></>}>
      <ErrorNote error={error} />
      <p className="small muted">{x.issued_by} recorded this instruction as given verbally by {x.given_by} on {d(x.given_on)}:</p>
      <div className="si-text pre-wrap">{x.description || x.title}</div>
      <div className="segmented">{[['confirm', 'This is correct'], ['dispute', 'This is not right']].map(([k, l]) => <label key={k} className={decision === k ? 'on' : ''}><input type="radio" checked={decision === k} onChange={() => setDecision(k)} /> {l}</label>)}</div>
      <div className="adj-grid">
        <Field label="Your name"><input value={f.by} onChange={(e) => setF({ ...f, by: e.target.value })} maxLength={120} /></Field>
        <Field label="Organisation / role" className="span2"><input value={f.org} onChange={(e) => setF({ ...f, org: e.target.value })} maxLength={160} /></Field>
      </div>
      {dispute ? (
        <Field label="What is wrong?"><textarea rows={3} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} maxLength={2000} placeholder="e.g. I asked for green, not blue." /></Field>
      ) : (
        <SignHere base={PORTAL_SIG} sign={sign} setSign={setSign} as="Confirmed by" name={f.by} />
      )}
    </Modal>
  );
}

function CommentsButton({ v, type, id, sm, onOpen }) {
  const n = v.comment_counts?.[`${type}:${id}`]?.total || 0;
  if (v.view_only && !n) return null; // view-only portal: nothing to read, and no posting
  return (
    <button className={`btn ghost sm comments-btn${sm ? '' : ' pr-comments'}`} onClick={onOpen}>
      💬 {n ? `Comments (${n})` : 'Comment'}
    </button>
  );
}
