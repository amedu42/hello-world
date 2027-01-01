// Platform admin: the January pilot, the two groups compared week by week. Companies join a group from the list above.
import { useEffect, useState } from 'react';
import { api, fmtDate } from '../api.js';
import { ErrorNote } from './ui.jsx';

const dash = (v, unit = '') => (v == null ? '–' : `${v}${unit}`);
const mins = (m) => (m == null ? '–' : m >= 60 ? `${(m / 60).toFixed(1)} h` : `${m} min`);

export default function PilotPanel({ refresh }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [start, setStart] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    api.get('/api/admin/pilot').then(setD).catch((e) => setError(e.message));
  }, [refresh]);
  if (!d) return error ? <ErrorNote error={error} /> : null;
  const [a, b] = d.groups;
  const started = d.weeks.filter((w) => w.started);
  const rows = [
    ['Daily reports per company', (g, i) => dash(g.weekly[i]?.daily_reports), (g) => dash(g.overall.daily_reports_per_company_week, ' a week')],
    ['Client reports published', (g, i) => dash(g.weekly[i]?.published), () => ''],
    ['Published on time', (g, i) => dash(g.weekly[i]?.on_time_pct, '%'), (g) => dash(g.overall.on_time_pct, '%')],
    ['Reviewer time per report', (g, i) => mins(g.weekly[i]?.review_minutes_per_report), (g) => mins(g.overall.review_minutes_per_report)],
  ];
  return (
    <section className="card pilot-card">
      <div className="row between wrap">
        <div>
          <h2 className="no-margin">January pilot</h2>
          <p className="muted small no-margin">
            {fmtDate(d.start)} to {fmtDate(d.end)}, six weeks. Decide which services to launch by {fmtDate(d.decide_by)}.{' '}
            {start == null ? <button className="link-btn" onClick={() => setStart(d.start)}>Change the start date</button> : null}
          </p>
        </div>
      </div>
      {start != null && (
        <form
          className="row gap pilot-start"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              setD(await api.put('/api/admin/pilot', { start }));
              setStart(null);
            } catch (err) {
              setError(err.message);
            }
          }}
        >
          <label className="field"><span className="field-label">Pilot starts on</span><input type="date" value={start} onChange={(e) => setStart(e.target.value)} required /></label>
          <button className="btn primary sm">Save</button>
          <button type="button" className="btn ghost sm" onClick={() => setStart(null)}>Cancel</button>
        </form>
      )}
      <ErrorNote error={error} onClose={() => setError(null)} />
      {a.companies + b.companies === 0 ? (
        <p className="muted">No companies in the pilot yet. Choose a pilot group for each pilot contractor in the list above.</p>
      ) : (
        <>
          <div className="pilot-groups">
            {d.groups.map((g) => (
              <div key={g.key}>
                <b>{g.name}</b>
                <span className="muted small">{g.companies} {g.companies === 1 ? 'company' : 'companies'} · {g.overall.paid} paid since the start</span>
              </div>
            ))}
          </div>
          {started.length === 0 ? (
            <p className="muted">The pilot starts on {fmtDate(d.start)}. The comparison fills in week by week from then.</p>
          ) : (
            <div className="table-scroll">
              <table className="table pilot-table">
                <thead>
                  <tr>
                    <th>Measure</th>
                    <th>Group</th>
                    {started.map((w) => <th key={w.n} className="num" title={`${fmtDate(w.from)} to ${fmtDate(w.to)}`}>Week {w.n}{w.complete ? '' : ' (so far)'}</th>)}
                    <th className="num">Overall</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([label, cell, all]) =>
                    [a, b].map((g, gi) => (
                      <tr key={label + g.key} className={gi === 0 ? 'pilot-first' : ''}>
                        {gi === 0 && <td rowSpan={2} className="cell-title">{label}</td>}
                        <td className="muted small nowrap">{g.key === 'app' ? 'App' : 'Service'}</td>
                        {started.map((w, i) => <td key={w.n} className="num">{cell(g, i)}</td>)}
                        <td className="num"><b>{all(g)}</b></td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted small">
            Averages per company. A client report is on time when it is published within {d.on_time_days} days of the end of its period.
            "Paid" counts a plan, credits or a service paid for since the pilot started.
          </p>
          <button className="btn ghost sm" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide' : 'Show'} each company</button>
          {open && (
            <div className="table-scroll">
              <table className="table stack-mobile">
                <thead><tr><th>Company</th><th>Group</th><th className="num">Daily reports</th><th className="num">Client reports</th><th className="num">On time</th><th className="num">Reviewer time</th><th>Paid</th></tr></thead>
                <tbody>
                  {d.companies.map((c) => (
                    <tr key={c.id}>
                      <td className="cell-title">{c.name}</td>
                      <td data-label="Group" className="small">{c.group === 'app' ? 'App + training' : `App + reports service${c.service ? '' : ' (no service running)'}`}</td>
                      <td data-label="Daily reports" className="num">{c.totals.daily_reports}</td>
                      <td data-label="Client reports" className="num">{c.totals.published}</td>
                      <td data-label="On time" className="num">{c.totals.published ? `${Math.round((c.totals.on_time / c.totals.published) * 100)}%` : '–'}</td>
                      <td data-label="Reviewer time" className="num">{c.totals.reviewed ? mins(Math.round(c.totals.review_minutes / c.totals.reviewed)) : '–'}</td>
                      <td data-label="Paid">{c.paid ? <span className="good-text">Yes</span> : 'Not yet'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
