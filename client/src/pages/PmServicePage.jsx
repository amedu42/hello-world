// Done-for-you services for one project: the Reports service, Reports + valuations and the Remote PM team.
// Choose and request one, pay once approved, then see who from Proj4D can open the project and what they did.
import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, fmtDate } from '../api.js';
import { ErrorNote, Field, Spinner } from '../components/ui.jsx';
import { CompanyCountry } from '../components/CompanyCountry.jsx';
import ServiceSchedule from '../components/ServiceSchedule.jsx';

const money = (amount, cur) => (amount == null ? '–' : (cur === 'USD' ? '$' : '₦') + Number(amount).toLocaleString());
const d = (iso) => (iso ? fmtDate(iso.slice(0, 10)) : '–');
// Log times are stored in UTC ("2026-12-29 10:15:00"); show them in the viewer's time.
const when = (t) => new Date(t.replace(' ', 'T') + 'Z').toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function PmServicePage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ notes: '', phone: '' });
  const [choice, setChoice] = useState(params.get('service') || null);
  const verified = useRef(false);
  const formRef = useRef(null);
  const base = `/api/projects/${id}/pm-service`;

  const reference = params.get('reference') || params.get('trxref');
  useEffect(() => {
    (async () => {
      try {
        if (reference && !verified.current) {
          verified.current = true;
          const r = await api.post(`${base}/verify`, { reference });
          setData(r);
          if (r.ok) setNotice(`Payment received. ${r.service?.type_name || 'The service'} has started and our team will be in touch shortly.`);
          else setError(`The payment was not completed${r.message ? ` (${r.message})` : ''}. You have not been charged; please try again.`);
          setParams({}, { replace: true });
        } else setData(await api.get(base));
      } catch (e) {
        setError(e.message);
      }
    })();
  }, [base, reference, setParams]);

  useEffect(() => {
    if (choice) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [choice]);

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
  const cur = data.currency || 'USD'; // prices come only in the company's own currency
  const open = !s || ['declined', 'ended'].includes(status);
  const current = s && data.services.find((x) => x.type === s.type);
  const chosen = data.services.find((x) => x.type === choice && x.eligible);

  return (
    <div className="pm-page">
      <nav className="crumbs">
        <Link to="/">Projects</Link> / <Link to={`/projects/${id}`}>{data.project.name}</Link> / <span>Done-for-you services</span>
      </nav>
      <div className="page-head">
        <div>
          <h1>Done-for-you services</h1>
          <p className="muted">Our team prepares, reviews and signs the work for <b>{data.project.name}</b> from your site data, inside Proj4D.</p>
        </div>
      </div>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {notice && <div className="note success"><span>{notice}</span><button className="icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss">✕</button></div>}

      {open ? (
        <>
          {status === 'declined' && <div className="note warn">Your last request ({s.type_name}) was declined{s.admin_message ? `: ${s.admin_message}` : '.'} You can send a new one.</div>}
          {status === 'ended' && <div className="note info">The {s.type_name} for this project ended on {d(s.current_period_end)}.</div>}
          <div className="svc-grid">
            {data.services.map((o) => (
              <section key={o.type} className={`card svc-card ${choice === o.type ? 'chosen' : ''}`}>
                <h2 className="no-margin">{o.name} {!o.eligible && <span className="premium-tag">{o.min_plan}</span>}</h2>
                <div className="pm-price"><b>{money(o.price, cur)}</b><span> per project / month</span></div>
                <p className="muted small">Including VAT. Billed monthly; cancel any time.{o.type === 'pm' && o.business_price != null && o.business_price !== o.price ? ` ${money(o.business_price, cur)} a month on Business.` : ''}</p>
                <p>{o.blurb}</p>
                <ul className="ticks">
                  {o.scope.map((t) => <li key={t}>{t}</li>)}
                </ul>
                <div className="svc-foot">
                  {!o.eligible ? (
                    <><p className="muted small">Available on the {o.min_plan} plan and above.</p><Link className="btn ghost sm" to="/billing">See plans</Link></>
                  ) : data.is_admin ? (
                    <button className={`btn ${choice === o.type ? 'primary' : 'ghost'} sm`} onClick={() => setChoice(o.type)} aria-pressed={choice === o.type}>
                      {choice === o.type ? 'Chosen' : `Choose ${o.name}`}
                    </button>
                  ) : null}
                </div>
              </section>
            ))}
          </div>
          {!data.is_admin && <div className="note info">Ask a company admin to request a service.</div>}
          {data.is_admin && chosen && (
            <section className="card" ref={formRef}>
              <h2 className="no-margin">Request the {chosen.name}</h2>
              <p className="muted">Tell us about the project. We'll review it, call you to agree the scope, then you can start the service online.</p>
              <form
                className="stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  run(async () => {
                    setData(await api.post(`${base}/request`, { ...form, type: chosen.type }));
                    setNotice("Request sent. We'll be in touch within one working day.");
                  });
                }}
              >
                <Field label="About the project" hint="Scope, stage, site location, and what you'd like us to take on.">
                  <textarea rows={5} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} required placeholder="e.g. 4-storey office block, frame stage. Weekly reports to the client every Friday and a monthly report by the 5th." />
                </Field>
                <Field label="Phone / WhatsApp for our call"><input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="Phone number with country code" /></Field>
                <div className="row gap">
                  <button className="btn primary" disabled={busy}>{busy ? 'Sending…' : 'Send request'}</button>
                  <button type="button" className="btn ghost" onClick={() => setChoice(null)}>Cancel</button>
                </div>
              </form>
            </section>
          )}
        </>
      ) : (
        <div className="pm-grid">
          <section className="card pm-offer">
            <h2 className="no-margin">{s.type_name}</h2>
            <div className="pm-price"><b>{money(current?.price, cur)}</b><span> per project / month</span></div>
            <p className="muted small">Including VAT. Billed monthly; cancel any time.</p>
            {current && (
              <>
                <h3>What's included</h3>
                <ul className="ticks">{current.scope.map((t) => <li key={t}>{t}</li>)}</ul>
              </>
            )}
            <p className="muted small">Our team works only on this project, for as long as the service is active. Your clients and your own team keep working as normal.</p>
          </section>

          <section className="card pm-status">
            {status === 'requested' ? (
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
                {!data.currency && <CompanyCountry canEdit={data.is_admin} onChange={() => api.get(base).then(setData)} onError={setError} />}
                {data.currency && <p className="pm-price"><b>{money(current?.price, cur)}</b><span> a month, including VAT</span></p>}
                {!data.payments_enabled && <div className="note info">Online payment isn't switched on yet. We'll send you payment details.</div>}
                {data.is_admin ? (
                  <button
                    className="btn primary"
                    disabled={busy || !data.payments_enabled || !data.currency}
                    onClick={() => run(async () => { const { url } = await api.post(`${base}/checkout`); window.location.assign(url); })}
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
                <h2>{status === 'active' ? `${s.type_name} is running on this project` : 'Service cancelled'}</h2>
                <p className="muted">
                  {status === 'active'
                    ? `Started ${d(s.activated_at)}. Renews monthly${s.current_period_end ? `, next on ${d(s.current_period_end)}` : ''}${s.currency ? ` (${s.currency})` : ''}.`
                    : `Our team keeps working until ${d(s.current_period_end)}, then their access ends.`}
                </p>
                {s.subscription_status === 'attention' && <div className="note warn">The last renewal payment failed. Paystack will retry; you can update your card from Plan &amp; billing.</div>}
                {status === 'active' && data.is_admin && (
                  <button className="btn ghost sm danger-text" disabled={busy} onClick={() => confirm(`Cancel the ${s.type_name} for ${data.project.name}? Our team keeps working until ${d(s.current_period_end)}.`) && run(async () => setData(await api.post(`${base}/cancel`)))}>
                    Cancel the service
                  </button>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {s && ['requested', 'approved', 'active', 'cancelled'].includes(status) && s.schedule && (
        <section className="card">
          <ServiceSchedule
            schedule={s.schedule}
            editable={data.is_admin}
            onSave={async (body) => {
              setData(await api.put(`${base}/schedule`, body));
              setNotice('Schedule saved.');
            }}
          />
        </section>
      )}
      {data.access && (
        <section className="card svc-access">
          <h2 className="no-margin">Who from Proj4D can open this project</h2>
          <p>
            <b>{data.access.who}</b>{data.access.reviewer ? ', your reviewer' : ''}, until {d(data.access.until)}. Access ends automatically when the service ends.
          </p>
          {data.is_admin && (
            data.access.log.length === 0 ? (
              <p className="muted small">Nothing has been opened or changed yet.</p>
            ) : (
              <div className="table-scroll">
                <table className="table stack-mobile">
                  <thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead>
                  <tbody>
                    {data.access.log.map((l, i) => (
                      <tr key={i}>
                        <td data-label="When" className="small nowrap">{when(l.at)}</td>
                        <td data-label="Who">{l.user_name}</td>
                        <td data-label="What">{l.method === 'GET' ? 'Viewed' : 'Changed'} {l.area === 'Project' ? 'the project' : l.area}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}
        </section>
      )}
    </div>
  );
}
