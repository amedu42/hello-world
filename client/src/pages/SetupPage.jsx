// Set-up package (one-off, per project): pay online, then our team sets the project up and trains the company's team.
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

export default function SetupPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ notes: '', phone: '' });
  const [currency, setCurrency] = useState(guessCurrency());
  const verified = useRef(false);
  const base = `/api/projects/${id}/setup`;

  const reference = params.get('reference') || params.get('trxref');
  useEffect(() => {
    (async () => {
      try {
        if (reference && !verified.current) {
          verified.current = true;
          const r = await api.post(`${base}/verify`, { reference });
          setData(r);
          if (r.ok) setNotice("Payment received. We'll call you within one working day to agree the details and book your team's training.");
          else setError(`The payment was not completed${r.message ? ` (${r.message})` : ''}. You have not been charged; please try again.`);
          setParams({}, { replace: true });
        } else setData(await api.get(base));
      } catch (e) {
        setError(e.message);
      }
    })();
  }, [base, reference, setParams]);

  if (error && !data) return <ErrorNote error={error} />;
  if (!data) return <Spinner label={reference ? 'Confirming your payment…' : 'Loading…'} />;
  const pkg = data.package;
  const running = pkg && ['paid', 'in_progress'].includes(pkg.status);

  const pay = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post(`${base}/checkout`, { currency, ...form });
      if (r.booked) {
        setData(r);
        setNotice("Your free set-up is booked. We'll call you within one working day.");
        setBusy(false);
        return;
      }
      window.location.assign(r.url);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <div className="pm-page">
      <nav className="crumbs">
        <Link to="/">Projects</Link> / <Link to={`/projects/${id}`}>{data.project.name}</Link> / <span>Set-up package</span>
      </nav>
      <div className="page-head">
        <div>
          <h1>Set-up package</h1>
          <p className="muted">We set <b>{data.project.name}</b> up for you in Proj4D and train your team, so you're running from day one.</p>
        </div>
      </div>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {notice && <div className="note success"><span>{notice}</span><button className="icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss">✕</button></div>}

      <div className="pm-grid">
        <section className="card pm-offer">
          {data.free ? (
            <>
              <div className="pm-price">
                <b>Free</b><span> for this project</span>
              </div>
              <p className="muted small">Included with your founding yearly plan: one set-up package free. Usually {money(data.prices.NGN, 'NGN')} per project.</p>
            </>
          ) : (
            <>
              <div className="pm-price">
                <b>{money(data.prices.NGN, 'NGN')}</b><span> per project, one-off</span>
              </div>
              <p className="muted small">or {money(data.prices.USD, 'USD')} in US dollars. Paid once by Paystack (card, bank transfer or USSD).</p>
            </>
          )}
          <h3>What's included</h3>
          <ul className="ticks">
            {data.scope.map((t) => <li key={t}>{t}</li>)}
          </ul>
          <p className="muted small">While we set the project up, our team can open this project in your account. That access ends when the set-up is complete.</p>
        </section>

        <section className="card pm-status">
          {running ? (
            <>
              <span className={`status-tag ${pkg.status === 'in_progress' ? 'ahead' : 'risk'}`}>{pkg.status === 'in_progress' ? 'In progress' : pkg.amount === 0 ? 'Booked' : 'Paid'}</span>
              <h2>{pkg.status === 'in_progress' ? "We're setting up your project" : "We'll be in touch"}</h2>
              <p className="muted">{pkg.amount === 0 ? 'Booked' : 'Paid'} {d(pkg.paid_at)} by {pkg.requested_by}. {pkg.status === 'in_progress' ? `Started ${d(pkg.started_at)}.` : "We'll call you within one working day to agree the details and book your team's training."}</p>
              {pkg.admin_note && <blockquote className="pm-notes">{pkg.admin_note}</blockquote>}
            </>
          ) : (
            <>
              {pkg?.status === 'done' && <div className="note success"><span>Set-up completed on {d(pkg.done_at)}.{pkg.admin_note ? ` ${pkg.admin_note}` : ''}</span></div>}
              <h2 className="no-margin">{pkg?.status === 'done' ? 'Need more help?' : 'Get set up'}</h2>
              <p className="muted">Tell us about the project{data.free ? '' : ' and pay online'}. We'll call you to agree the details.</p>
              {!data.is_admin ? (
                <div className="note info">Ask a company admin to buy the set-up package.</div>
              ) : (
                <form className="stack" onSubmit={(e) => { e.preventDefault(); pay(); }}>
                  <Field label="About the project" hint="What you have already (programme, BOQ, drawings) and what you'd like us to set up.">
                    <textarea rows={4} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="e.g. Duplex in Abuja. We have the BOQ in Excel and a programme in MS Project; please set up the client portal for the owner." />
                  </Field>
                  <Field label="Phone / WhatsApp for our call"><input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+234…" /></Field>
                  {!data.free && <div className="segmented" role="group" aria-label="Currency">
                    {[['NGN', money(data.prices.NGN, 'NGN')], ['USD', money(data.prices.USD, 'USD')]].map(([c, label]) => (
                      <label key={c} className={currency === c ? 'on' : ''}>
                        <input type="radio" name="cur" checked={currency === c} onChange={() => setCurrency(c)} /> {label}
                      </label>
                    ))}
                  </div>}
                  {!data.free && !data.payments_enabled && <div className="note info">Online payment isn't switched on yet. <Link to="/home#demo">Contact us</Link> to book the set-up.</div>}
                  {data.free ? (
                    <button className="btn primary" disabled={busy}>{busy ? 'Booking…' : 'Book my free set-up'}</button>
                  ) : (
                    <button className="btn primary" disabled={busy || !data.payments_enabled}>{busy ? 'Opening Paystack…' : `Pay ${money(data.prices[currency], currency)}`}</button>
                  )}
                </form>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
