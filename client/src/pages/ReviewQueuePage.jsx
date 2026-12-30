// The platform team's review queue for the done-for-you services: every report and valuation due on customers'
// projects, its due date, the draft (made two days ahead), and the time spent once it's done.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDate } from '../api.js';
import { ErrorNote, Spinner } from '../components/ui.jsx';

const STATE = {
  overdue: ['behind', 'Overdue'],
  ready: ['risk', 'Draft ready'],
  waiting: ['neutral', 'No draft yet'],
  reopened: ['behind', 'Reopened'],
  done: ['ahead', 'Done'],
};
const hours = (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim() : `${m} min`);
const dueText = (it) => {
  if (it.state === 'done') return `Done ${fmtDate(it.done_at.slice(0, 10))}`;
  if (it.state === 'overdue' || it.state === 'reopened') {
    const late = Math.max(1, 1 - it.days_left);
    return it.state === 'overdue' ? `${late} day${late === 1 ? '' : 's'} overdue` : 'Reopened';
  }
  return it.days_left <= 1 ? 'Due within a day' : `Due in ${it.days_left} days`;
};

export default function ReviewQueuePage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [done, setDone] = useState(null); // { id, minutes }
  const [show, setShow] = useState('open');

  const load = () => api.get('/api/service-queue').then(setData, setError);
  useEffect(() => { load(); }, []);
  const run = async (id, fn) => {
    setBusy(id);
    setError(null);
    try {
      setData({ ...data, ...(await fn()) });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  if (!data) return error ? <ErrorNote error={error} /> : <Spinner />;
  const open = data.items.filter((i) => i.state !== 'done');
  const list = show === 'open' ? open : data.items.filter((i) => i.state === 'done');
  const overdue = open.filter((i) => i.state === 'overdue').length;

  return (
    <div className="queue-page">
      <div className="page-head">
        <div>
          <h1>Review queue</h1>
          <p className="muted">
            Reports and valuations due on customers' done-for-you services. Each project's schedule sets the due dates. Drafts are made two days before, and the site team is reminded if daily reports are missing. Check the draft, publish and sign it, then mark it done with the time you spent.
          </p>
        </div>
      </div>
      <ErrorNote error={error} onClose={() => setError(null)} />
      <div className="queue-tabs" role="tablist">
        <button role="tab" aria-selected={show === 'open'} className={show === 'open' ? 'on' : ''} onClick={() => setShow('open')}>To do ({open.length}){overdue ? <span className="queue-overdue">{overdue} overdue</span> : null}</button>
        <button role="tab" aria-selected={show === 'done'} className={show === 'done' ? 'on' : ''} onClick={() => setShow('done')}>Done in the last 30 days ({data.items.length - open.length})</button>
      </div>
      {list.length === 0 ? (
        <section className="card"><p className="muted no-margin">{show === 'open' ? 'Nothing due in the next week.' : 'Nothing done in the last 30 days.'}</p></section>
      ) : (
        <div className="queue-list">
          {list.map((it) => {
            const [tone, label] = STATE[it.state];
            return (
              <section key={it.id} className={`card queue-item ${it.state}`}>
                <div className="queue-main">
                  <div className="queue-title">
                    <span className={`status-tag ${tone}`}>{label}</span>
                    <h2>{it.kind_name}</h2>
                  </div>
                  <p className="no-margin">
                    <Link to={`/projects/${it.project.id}`}>{it.project.name}</Link> <span className="muted">· {it.project.company} · {it.service}</span>
                  </p>
                  <p className="muted small no-margin">
                    {it.period_from ? `${fmtDate(it.period_from)} to ${fmtDate(it.period_to)}` : `To ${fmtDate(it.period_to)}`} · due {it.due_label}
                    {' · '}{it.reviewer ? `Reviewer: ${it.reviewer}` : 'Whole team'}
                    {it.minutes ? ` · ${hours(it.minutes)} recorded` : ''}
                  </p>
                  {it.draft_error && !it.doc && <p className="queue-warn small no-margin">The draft couldn't be made: {it.draft_error}</p>}
                  {it.verification && (
                    <p className={`small no-margin ${it.verification.mismatch || !it.verification.site_set ? 'queue-warn' : 'muted'}`}>
                      Photos: {it.verification.verified} of {it.verification.photos} verified, {it.verification.check} to check, {it.verification.mismatch} not matching · {it.verification.report_days} of {it.verification.work_days} days reported
                      {!it.verification.site_set && ' · site location not set'}
                    </p>
                  )}
                  {it.state === 'reopened' && <p className="queue-warn small no-margin">It was unpublished or withdrawn after it was marked done, so its signature no longer counts. Publish and sign it again.</p>}
                  {it.doc && !it.doc.missing && it.state !== 'done' && (
                    <p className="small no-margin">
                      {it.doc.finished ? (it.kind === 'valuation' ? 'Submitted' : 'Published') : 'Draft'} · {it.doc.signed ? 'signed' : 'not signed yet'}
                    </p>
                  )}
                </div>
                <div className="queue-side">
                  <span className={`queue-due ${it.state === 'overdue' ? 'late' : ''}`}>{dueText(it)}</span>
                  <div className="queue-actions">
                    {it.doc && !it.doc.missing && <Link className="btn sm" to={it.doc.link}>{it.state === 'done' ? 'Open' : 'Open draft'}</Link>}
                    {(!it.doc || it.doc.missing) && it.state !== 'done' && (
                      <button className="btn sm" disabled={busy === it.id} onClick={() => run(it.id, () => api.post(`/api/service-queue/${it.id}/draft`))}>Make the draft now</button>
                    )}
                    {it.state !== 'done' && it.state !== 'reopened' && it.doc?.finished && it.doc?.signed && (
                      <button className="btn sm primary" disabled={busy === it.id} onClick={() => setDone({ id: it.id, minutes: '' })}>Mark done</button>
                    )}
                  </div>
                  {done?.id === it.id && (
                    <form
                      className="queue-done"
                      onSubmit={(e) => {
                        e.preventDefault();
                        run(it.id, () => api.post(`/api/service-queue/${it.id}/done`, { minutes: Number(done.minutes || 0) })).then(() => setDone(null));
                      }}
                    >
                      <label className="field">
                        <span className="field-label">Time you spent (minutes)</span>
                        <input type="number" min="0" max="1440" inputMode="numeric" required value={done.minutes} onChange={(e) => setDone({ ...done, minutes: e.target.value })} autoFocus />
                      </label>
                      <div className="queue-actions">
                        <button className="btn sm primary" disabled={busy === it.id}>Save</button>
                        <button type="button" className="btn sm ghost" onClick={() => setDone(null)}>Cancel</button>
                      </div>
                    </form>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
