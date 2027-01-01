// Done-for-you services for one project: the Reports service, Reports + valuations, the Remote PM team and Owner monitoring.
// Choose and request one, pay once approved, then see who from Proj4D can open the project and what they did.
import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, fmtDate } from '../api.js';
import { ErrorNote, Field, Spinner } from '../components/ui.jsx';
import { CompanyCountry } from '../components/CompanyCountry.jsx';
import ServiceSchedule from '../components/ServiceSchedule.jsx';
import OwnerMonitoring from '../components/OwnerMonitoring.jsx';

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
  const [informed, setInformed] = useState(false); // owner monitoring: the contractor will tell their site staff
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
  const byOwner = Boolean(s?.paid_by_owner); // owner monitoring the owner asked for, and pays for, in the client portal
  // The price: a quoted service's agreed price, else the list price.
  const priceLine = (o, q) => (o?.quote ? (q ? money(q.amount, q.currency) : 'Priced per project') : money(o?.price, cur));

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
                {o.quote ? (
                  <>
                    <div className="pm-price"><b>Priced per project</b></div>
                    <p className="muted small">We agree the price with you after a short call. Billed monthly; cancel any time.</p>
                  </>
                ) : (
                  <>
                    <div className="pm-price"><b>{money(o.price, cur)}</b><span> per project / month</span></div>
                    <p className="muted small">Including VAT. Billed monthly; cancel any time.{o.type === 'pm' && o.business_price != null && o.business_price !== o.price ? ` ${money(o.business_price, cur)} a month on Business.` : ''}</p>
                  </>
                )}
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
                <Field label="About the project" hint={chosen.quote ? 'Where the site is, what is being built, the stage it is at, and who the contractor is.' : "Scope, stage, site location, and what you'd like us to take on."}>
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
            {/* What the owner pays is between them and Proj4D: not shown to the contractor. */}
            {!byOwner && <div className="pm-price"><b>{priceLine(current, s.quote)}</b>{(!current?.quote || s.quote) && <span> per project / month</span>}</div>}
            <p className="muted small">{byOwner ? `Requested and paid for by ${s.requested_by}, the project's owner, from your client portal. It costs you nothing.` : `${current?.quote ? '' : 'Including VAT. '}Billed monthly; cancel any time.`}</p>
            {current && (
              <>
                <h3>What's included</h3>
                <ul className="ticks">{current.scope.map((t) => <li key={t}>{t}</li>)}</ul>
              </>
            )}
            <p className="muted small">Our team works only on this project, for as long as the service is active. Your clients and your own team keep working as normal.</p>
          </section>

          <section className="card pm-status">
            {status === 'consent' ? (
              <>
                <span className="status-tag risk">Needs your answer</span>
                <h2>{s.requested_by} asked for owner monitoring</h2>
                <p>
                  {s.requested_by}, who follows this project in your client portal, wants an independent weekly progress report from your daily reports and
                  site photos. They pay for it. If you agree, a Proj4D engineer can read this project (not your other projects) while it runs, your site
                  team's app records where and when each photo is taken, and every visit is logged below. You can withdraw permission at any time.
                </p>
                {s.notes && <blockquote className="pm-notes">{s.notes}</blockquote>}
                <div className="note info staff-notice">
                  <span>
                    <b>Tell your site staff first.</b> On this project, the app records when and where each site photo is taken and, if they allow it, their
                    phone's location when they add the photo. The owner sees these checks in their reports. Let the people who take photos for this project
                    know before the service starts, and that they can say no to sharing their phone's location when it asks.
                  </span>
                </div>
                {data.is_admin ? (
                  <>
                  <label className="check staff-check">
                    <input type="checkbox" checked={informed} onChange={(e) => setInformed(e.target.checked)} />
                    <span>We will tell our site staff on this project that the time and place of their photos are recorded and shared with the owner.</span>
                  </label>
                  <div className="row gap">
                    <button className="btn primary" disabled={busy || !informed} title={informed ? undefined : 'Tick the box above first'} onClick={() => run(async () => { setData(await api.post(`${base}/consent`, { accept: true, staff_informed: true })); setNotice(`Thanks. We'll agree the price with ${s.requested_by}.`); })}>Agree</button>
                    <button className="btn ghost" disabled={busy} onClick={() => confirm(`Decline owner monitoring? ${s.requested_by} will be told.`) && run(async () => setData(await api.post(`${base}/consent`, { accept: false })))}>Decline</button>
                  </div>
                  </>
                ) : (
                  <div className="note info">A company admin needs to answer this request.</div>
                )}
              </>
            ) : byOwner && ['requested', 'approved'].includes(status) ? (
              <>
                <span className="status-tag risk">{status === 'requested' ? 'Agreed' : 'Waiting for the owner'}</span>
                <h2>{status === 'requested' ? `We're agreeing the price with ${s.requested_by}` : `Waiting for ${s.requested_by} to start it`}</h2>
                <p className="muted">It starts once {s.requested_by} pays. You'll see who from Proj4D can open the project here.</p>
                {s.consent && <p className="muted small">Agreed by {s.consent.by.replace(/\s*<.*>$/, '')} on {d(s.consent.at)}, who confirmed your site staff will be told their photos' time and place are recorded.</p>}
                {data.is_admin && <button className="btn ghost sm" disabled={busy} onClick={() => confirm('Withdraw your permission? The request ends.') && run(async () => setData(await api.post(`${base}/withdraw`)))}>Withdraw permission</button>}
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
                {!data.currency && !s.quote && <CompanyCountry canEdit={data.is_admin} onChange={() => api.get(base).then(setData)} onError={setError} />}
                {(data.currency || s.quote) && <p className="pm-price"><b>{priceLine(current, s.quote)}</b><span> a month{s.quote ? '' : ', including VAT'}</span></p>}
                {!data.payments_enabled && <div className="note info">Online payment isn't switched on yet. We'll send you payment details.</div>}
                {data.is_admin ? (
                  <button
                    className="btn primary"
                    disabled={busy || !data.payments_enabled || !(data.currency || s.quote)}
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
                {byOwner && data.is_admin && (
                  <button className="btn ghost sm danger-text" disabled={busy} onClick={() => confirm(`Withdraw permission for owner monitoring? It stops now and ${s.requested_by} is told.`) && run(async () => setData(await api.post(`${base}/cancel`)))}>
                    Withdraw permission
                  </button>
                )}
                {status === 'active' && data.is_admin && !byOwner && (
                  <button className="btn ghost sm danger-text" disabled={busy} onClick={() => confirm(`Cancel the ${s.type_name} for ${data.project.name}? Our team keeps working until ${d(s.current_period_end)}.`) && run(async () => setData(await api.post(`${base}/cancel`)))}>
                    Cancel the service
                  </button>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {s?.type === 'owner_monitoring' && ['requested', 'approved', 'active', 'cancelled'].includes(status) && (
        <OwnerMonitoring base={base} data={data} setData={setData} onError={setError} onNotice={setNotice} ownProject={!byOwner} />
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
