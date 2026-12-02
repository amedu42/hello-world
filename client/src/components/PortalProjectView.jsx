// The client portal's project page. Used by clients in the portal and by the contractor's "Preview as client".
import { fmtDate } from '../api.js';
import ProgressChart from './ProgressChart.jsx';
import { ProgressBar } from './ui.jsx';

const pct = (n) => (n == null ? '–' : `${n}%`);
const d = (iso) => (iso ? fmtDate(iso) : '–');
const statusCls = (s) => (/late|overdue|risk/i.test(s || '') ? 'bad-text' : /on time|complete/i.test(s || '') ? 'good-text' : '');

const money = (n, cur) => (n == null ? '–' : `${cur === 'USD' ? '$' : '₦'}${Math.round(n).toLocaleString()}`);

export default function PortalProjectView({ v }) {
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
            {v.project.end_date && <div><span>Planned completion</span><b>{d(v.project.end_date)}</b></div>}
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
              <a key={r.id} className="portal-report" href={r.pdf} target="_blank" rel="noreferrer">
                <span className="pr-type">{r.type_name}</span>
                <b>{r.title}</b>
                <span className="muted small">{r.period_from ? `${d(r.period_from)} – ${d(r.period_to)}` : `As of ${d(r.period_to)}`}</span>
                <span className="pr-open">Open PDF ↗</span>
              </a>
            ))}
          </div>
        )}
      </section>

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
                  <thead><tr><th>Certificate</th><th>Valued to</th><th className="num">Amount due</th><th>Paid</th><th /></tr></thead>
                  <tbody>
                    {v.certificates.list.map((c) => (
                      <tr key={c.id}>
                        <td className="cell-title"><b>Valuation No. {c.number}</b></td>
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
                      <td className="right"><a className="btn ghost sm" href={r.pdf} target="_blank" rel="noreferrer">PDF</a></td>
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
