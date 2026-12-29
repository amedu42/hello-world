// Platform admin: what one AI programme costs to make, from recorded attempts, against what a credit or a plan earns
// per programme.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { ErrorNote } from './ui.jsx';

const usd = (n) => (n == null ? '–' : `${n < 0 ? '−' : ''}$${Math.abs(n).toFixed(Math.abs(n) >= 100 ? 0 : 2)}`);
const ngn = (n) => (n == null ? '–' : `₦${Math.round(n).toLocaleString()}`);
const margin = (n) => (n == null ? '–' : <b className={n < 0 ? 'bad-text' : 'good-text'}>{usd(n)}</b>);
const when = (t) => new Date(t.replace(' ', 'T') + 'Z').toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const monthLabel = (m) => new Date(m + '-01T00:00:00Z').toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });

export default function ProgrammeCosts() {
  const thisMonth = new Date().toISOString().slice(0, 7);
  const [month, setMonth] = useState('all');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [rate, setRate] = useState(null); // the naira rate being edited
  const [showRuns, setShowRuns] = useState(false);
  const load = useCallback(() => api.get(`/api/admin/ai-programme-costs?month=${month}`).then(setData).catch((e) => setError(e.message)), [month]);
  useEffect(() => {
    load();
  }, [load]);

  const saveRate = async (e) => {
    e.preventDefault();
    try {
      await api.put('/api/admin/ai-settings', { ngn_per_usd: Number(rate) });
      setRate(null);
      load();
    } catch (err) {
      setError(err.message);
    }
  };
  const months = [];
  for (let d = new Date(thisMonth + '-01T00:00:00Z'); months.length < 12; d.setUTCMonth(d.getUTCMonth() - 1)) months.push(d.toISOString().slice(0, 7));
  const s = data?.stats;

  return (
    <section className="card">
      <div className="row between wrap gap">
        <h2 className="no-margin">Cost per AI programme</h2>
        <select className="auto-width" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Period">
          <option value="all">All time</option>
          {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
      </div>
      <p className="muted small">
        Every AI programme attempt is recorded with the drawings and BOQ that went in, and what its AI calls cost at Anthropic’s list prices. To measure one, generate a programme on a test project in your own company: it isn’t counted against an allowance.
      </p>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {!data ? null : (
        <>
          {s.done === 0 ? (
            <p className="muted small">
              No AI programmes generated {month === 'all' ? 'yet' : `in ${monthLabel(month)}`}
              {s.failed ? ` (${s.failed} failed, ${usd(s.failed_cost_usd)})` : ''}.
            </p>
          ) : (
            <div className="cost-stats">
              <div><span className="muted small">Average</span><b>{usd(s.average_usd)}</b><span className="muted small">{ngn(s.average_usd * data.ngn_per_usd)}</span></div>
              <div><span className="muted small">Middle (median)</span><b>{usd(s.median_usd)}</b><span className="muted small">{ngn(s.median_usd * data.ngn_per_usd)}</span></div>
              <div><span className="muted small">Highest</span><b>{usd(s.highest_usd)}</b><span className="muted small">{ngn(s.highest_usd * data.ngn_per_usd)}</span></div>
              <div><span className="muted small">With failed attempts</span><b>{usd(s.loaded_usd)}</b><span className="muted small">{s.failed} failed, {usd(s.failed_cost_usd)}</span></div>
              <div><span className="muted small">Programmes</span><b>{s.done}</b><span className="muted small">avg {s.average_mb.toFixed(1)} MB in · {Math.round(s.average_tasks)} tasks · {Math.round(s.average_seconds)} s</span></div>
            </div>
          )}

          <h3 className="cost-h">What one programme earns</h3>
          <div className="muted small">
            Naira prices less {Math.round(data.vat * 1000) / 10}% VAT, at{' '}
            {rate == null ? (
              <>
                <b>₦{data.ngn_per_usd.toLocaleString()}</b> to $1{' '}
                <button className="link-btn" onClick={() => setRate(String(data.ngn_per_usd))}>Change the rate</button>
              </>
            ) : (
              <form className="rate-form" onSubmit={saveRate}>
                ₦<input type="number" min="100" max="100000" value={rate} onChange={(e) => setRate(e.target.value)} aria-label="Naira per US dollar" autoFocus /> to $1
                <button className="btn sm primary">Save</button>
                <button type="button" className="btn sm ghost" onClick={() => setRate(null)}>Cancel</button>
              </form>
            )}
            . Margin is against the average cost including failed attempts; worst case against the most expensive programme, also with failed attempts. Payment fees aren’t included. Plans assume the company uses its whole monthly allowance.
          </div>
          <div className="table-scroll">
            <table className="table compact stack-mobile">
              <thead>
                <tr><th>Per programme</th><th className="num">Naira price</th><th className="num">After VAT</th><th className="num">Margin</th><th className="num">Worst case</th><th className="num">Dollar price</th><th className="num">Margin</th><th className="num">Worst case</th></tr>
              </thead>
              <tbody>
                {data.earn.map((e) => (
                  <tr key={e.label}>
                    <td className="cell-title">{e.label}</td>
                    <td className="num" data-label="Naira price">{ngn(e.ngn)}</td>
                    <td className="num" data-label="After VAT">{usd(e.ngn_net_usd)}</td>
                    <td className="num" data-label="Margin (naira)">{margin(e.margin_ngn_usd)}</td>
                    <td className="num" data-label="Worst case (naira)">{margin(e.worst_ngn_usd)}</td>
                    <td className="num" data-label="Dollar price">{usd(e.usd)}</td>
                    <td className="num" data-label="Margin (dollars)">{margin(e.margin_usd)}</td>
                    <td className="num" data-label="Worst case (dollars)">{margin(e.worst_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {data.runs.length > 0 && (
            <>
              <button className="btn ghost sm cost-runs-btn" onClick={() => setShowRuns(!showRuns)} aria-expanded={showRuns}>
                {showRuns ? 'Hide' : 'Show'} the attempts ({data.runs.length}{data.runs.length === 30 ? ', latest' : ''})
              </button>
              {showRuns && (
                <div className="table-scroll">
                  <table className="table compact stack-mobile">
                    <thead>
                      <tr><th>When</th><th>Company · project</th><th>Paid with</th><th className="num">Files</th><th className="num">Tasks</th><th className="num">Tokens in / out</th><th className="num">Time</th><th className="num">Cost</th></tr>
                    </thead>
                    <tbody>
                      {data.runs.map((r) => (
                        <tr key={r.id}>
                          <td className="small nowrap">{when(r.at)}</td>
                          <td className="cell-title">
                            {r.company}
                            <div className="muted small">
                              {r.project}
                              {r.status === 'failed' ? <span className="bad-text"> · failed{r.error ? `: ${r.error}` : ''}</span> : null}
                            </div>
                          </td>
                          <td data-label="Paid with" className="small">{r.paid_with === 'credit' ? 'Credit' : r.paid_with === 'platform' ? 'Platform (free)' : `${r.plan || ''} allowance`}</td>
                          <td className="num" data-label="Files">{r.files} · {r.mb.toFixed(1)} MB</td>
                          <td className="num" data-label="Tasks">{r.tasks ?? '–'}</td>
                          <td className="num" data-label="Tokens">{r.input_tokens.toLocaleString()} / {r.output_tokens.toLocaleString()}</td>
                          <td className="num" data-label="Time">{r.seconds != null ? `${Math.round(r.seconds)} s` : '–'}</td>
                          <td className="num" data-label="Cost"><b>{usd(r.cost_usd)}</b></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
