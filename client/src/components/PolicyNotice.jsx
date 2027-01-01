// Platform admin: email every company admin about a Privacy Policy change, once. Hidden once everyone has it.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDate } from '../api.js';
import { ErrorNote } from './ui.jsx';

export default function PolicyNotice() {
  const [s, setS] = useState(null);
  const [error, setError] = useState(null);
  const [show, setShow] = useState(false);
  const timer = useRef(null);
  const load = () => api.get('/api/admin/policy-notice').then(setS).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    return () => clearTimeout(timer.current);
  }, []);
  useEffect(() => {
    if (s?.running) timer.current = setTimeout(load, 2000); // follow the send until it finishes
  }, [s]);
  if (!s || s.recipients === 0) return error ? <ErrorNote error={error} /> : null;
  const done = s.waiting === 0;
  const send = async () => {
    if (!confirm(`Email the Privacy Policy update to ${s.waiting} company admin${s.waiting === 1 ? '' : 's'}? Each person gets it once.`)) return;
    try {
      setS(await api.post('/api/admin/policy-notice/send', { notice: s.notice }));
    } catch (e) {
      setError(e.message);
    }
  };
  return (
    <section className="card policy-notice">
      <div className="row between wrap gap">
        <div>
          <h2 className="no-margin">Privacy Policy update email</h2>
          <p className="muted small no-margin">
            {done
              ? `Sent to all ${s.recipients} company admins${s.last_sent_at ? `, last on ${fmtDate(s.last_sent_at.slice(0, 10))}` : ''}.`
              : s.running
                ? `Sending… ${s.sent} of ${s.recipients} sent.`
                : s.sent
                  ? `${s.sent} of ${s.recipients} company admins have it. ${s.waiting} still to send${s.errors ? ` (${s.errors} failed last time)` : ''}.`
                  : `The policy promises to tell company admins about material changes. This emails all ${s.recipients} of them, once each.`}
          </p>
        </div>
        {!done && (
          <button className="btn primary" disabled={s.running || !s.mail_enabled} onClick={send}>
            {s.running ? 'Sending…' : s.sent ? `Send to the other ${s.waiting}` : 'Send the email'}
          </button>
        )}
      </div>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {!s.mail_enabled && <div className="note warn">Email sending isn't set up, so this can't be sent yet.</div>}
      {!s.effective_date_set && !done && (
        <div className="note info">
          The policy has no effective date yet. Set LEGAL_EFFECTIVE_DATE on Render first, so the email and the <Link to="/privacy">policy</Link> show it.
        </div>
      )}
      <button className="link-btn small" onClick={() => setShow(!show)} aria-expanded={show}>{show ? 'Hide' : 'Show'} the email</button>
      {show && (
        <div className="policy-preview">
          <b>{s.preview.subject}</b>
          <pre>{s.preview.text}</pre>
        </div>
      )}
    </section>
  );
}
