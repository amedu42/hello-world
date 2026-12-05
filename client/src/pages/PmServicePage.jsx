// Remote project management team (Professional and Business add-on): request, pay, manage, for one project.
import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, fmtDate } from '../api.js';
import { ErrorNote, Field, Spinner } from '../components/ui.jsx';

const money = (amount, cur) => (cur === 'USD' ? '$' : '₦') + Number(amount).toLocaleString();
const d = (iso) => (iso ? fmtDate(iso.slice(0, 10)) : '–');
const guessCurrency = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone === 'Africa/Lagos' ? 'NGN' : 'USD';
  } catch {
    return 'NGN';
  }
};

export default function PmServicePage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ notes: '', phone: '' });
  const [currency, setCurrency] = useState(guessCurrency());
  const verified = useRef(false);
  const base = `/api/projects/${id}/pm-service`;

  const reference = params.get('reference') || params.get('trxref');
  useEffect(() => {
    (async () => {
      try {
        if (reference && !verified.current) {
          verified.current = true;
          const r = await api.post(`${base}/verify`, { reference });
          setData(r);
          if (r.ok) setNotice('Payment received. Our project management team is now on this project and will be in touch shortly.');
          else setError(`The payment was not completed${r.message ? ` (${r.message})` : ''}. You have not been charged; please try again.`);
          setParams({}, { replace: true });
        } else setData(await api.get(base));
      } catch (e) {
        setError(e.message);
      }
    })();
  }, [base, reference, setParams]);

  const run = async (fn) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (error && !data) return <ErrorNote error={error} />;
  if (!data) return <Spinner label="Loading…" />;
  const s = data.service;
  const status = s?.status;
  const ngn = data.prices.NGN?.monthly, usd = data.prices.USD?.monthly;

  return (
    <div className="pm-page">
      <nav className="crumbs">
        <Link to="/">Projects</Link> / <Link to={`/projects/${id}`}>{data.project.name}</Link> / <span>PM team</span>
      </nav>
      <div className="page-head">
        <div>
          <h1>Remote project management team {!data.eligible && <span className="premium-tag">{data.min_plan || 'Professional'}</span>}</h1>
          <p className="muted">Our experienced project managers run <b>{data.project.name}</b> with your site team, inside Proj4D.</p>
        </div>
      </div>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {notice && <div className="note success"><span>{notice}</span><button className="icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss">✕</button></div>}

      <div className="pm-grid">
        <section className="card pm-offer">
          <div className="pm-price">
            <b>{money(ngn, 'NGN')}</b><span> per project / month</span>
          </div>
          <p className="muted small">or {money(usd, 'USD')} a month in US dollars. Billed monthly by Paystack; cancel any time.</p>
          {data.plan_prices?.business && (
            <p className="muted small">
              {data.eligible && ngn === data.plan_prices.business.NGN?.monthly
                ? 'Business plan price.'
                : <>{data.eligible ? 'Professional plan price. ' : `On the ${data.min_plan || 'Professional'} plan. `}On Business it is {money(data.plan_prices.business.NGN?.monthly, 'NGN')} ({money(data.plan_prices.business.USD?.monthly, 'USD')}) a month.</>}
            </p>
          )}
          <h3>What's included</h3>
          <ul className="ticks">
            {data.scope.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <p className="muted small">The team works only on this project, for as long as the service is active. Your clients and your own team keep working as normal.</p>
        </section>

        <section className="card pm-status">
          {!data.eligible && !['active', 'cancelled'].includes(status) ? (
            <>
              <h2 className="no-margin">Available on the {data.min_plan || 'Professional'} and Business plans</h2>
              <p>Upgrade to add our remote project management team to any of your projects.</p>
              <Link className="btn primary" to="/billing">See plans</Link>
            </>
          ) : !s || ['declined', 'ended'].includes(status) ? (
            <>
              <h2 className="no-margin">Request the PM team</h2>
              {status === 'declined' && <div className="note warn">Your last request was declined{s.admin_message ? `: ${s.admin_message}` : '.'} You can send a new one.</div>}
              {status === 'ended' && <div className="note info">The previous PM team service for this project ended on {d(s.current_period_end)}.</div>}
              <p className="muted">Tell us about the project. We'll review it, call you to agree the scope, then you can start the service online.</p>
              {!data.is_admin ? (
                <div className="note info">Ask a company admin to request the PM team.</div>
              ) : (
                <form
                  className="stack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    run(async () => {
                      setData(await api.post(`${base}/request`, form));
                      setNotice("Request sent. We'll be in touch within one working day.");
                    });
                  }}
                >
                  <Field label="About the project" hint="Scope, stage, site location, what you'd like the team to take on.">
                    <textarea rows={5} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} required placeholder="e.g. 4-storey office block in Lekki, frame stage. We'd like weekly client reports, programme updates and a weekly call with our site manager." />
                  </Field>
                  <Field label="Phone / WhatsApp for our call"><input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+234…" /></Field>
                  <button className="btn primary" disabled={busy}>{busy ? 'Sending…' : 'Send request'}</button>
                </form>
              )}
            </>
          ) : status === 'requested' ? (
            <>
              <span className="status-tag risk">Under review</span>
              <h2>We're reviewing your request</h2>
              <p className="muted">Sent {d(s.requested_at)} by {s.requested_by}. We'll call you to agree the scope, then approve it so you can start the service.</p>
              {s.notes && <blockquote className="pm-notes">{s.notes}</blockquote>}
              {data.is_admin && <button className="btn ghost sm" disabled={busy} onClick={() => confirm('Withdraw this request?') && run(async () => setData(await api.post(`${base}/withdraw`)))}>Withdraw request</button>}
            </>
          ) : status === 'approved' ? (
            <>
              <span className="status-tag ahead">Approved</span>
              <h2>Ready to start</h2>
              {s.admin_message && <blockquote className="pm-notes">{s.admin_message}</blockquote>}
              <p>Pay the first month to start. Our team gets access to this project as soon as payment goes through, and the service renews monthly.</p>
              <div className="segmented" role="group" aria-label="Currency">
                {[['NGN', `${money(ngn, 'NGN')} / month`], ['USD', `${money(usd, 'USD')} / month`]].map(([c, label]) => (
                  <label key={c} className={currency === c ? 'on' : ''}>
                    <input type="radio" name="cur" checked={currency === c} onChange={() => setCurrency(c)} /> {label}
                  </label>
                ))}
              </div>
              {!data.payments_enabled && <div className="note info">Online payment isn't switched on yet. We'll send you payment details.</div>}
              {data.is_admin ? (
                <button
                  className="btn primary"
                  disabled={busy || !data.payments_enabled}
                  onClick={() => run(async () => { const { url } = await api.post(`${base}/checkout`, { currency }); window.location.assign(url); })}
                >
                  {busy ? 'Opening Paystack…' : 'Start the service'}
                </button>
              ) : (
                <div className="note info">A company admin can start the service.</div>
              )}
            </>
          ) : (
            <>
              <span className={`status-tag ${status === 'active' ? 'ahead' : 'risk'}`}>{status === 'active' ? 'Active' : 'Ending'}</span>
              <h2>{status === 'active' ? 'Our PM team is on this project' : 'Service cancelled'}</h2>
              <p className="muted">
                {status === 'active'
                  ? `Started ${d(s.activated_at)}. Renews monthly${s.current_period_end ? `, next on ${d(s.current_period_end)}` : ''}${s.currency ? ` (${s.currency})` : ''}.`
                  : `The team keeps working until ${d(s.current_period_end)}, then their access ends.`}
              </p>
              {s.subscription_status === 'attention' && <div className="note warn">The last renewal payment failed. Paystack will retry; you can update your card from Plan &amp; billing.</div>}
              {status === 'active' && data.is_admin && (
                <button className="btn ghost sm danger-text" disabled={busy} onClick={() => confirm(`Cancel the PM team for ${data.project.name}? They keep working until ${d(s.current_period_end)}.`) && run(async () => setData(await api.post(`${base}/cancel`)))}>
                  Cancel the service
                </button>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
