// Plan & billing: current plan, trial, usage, plan choice (Paystack checkout), payment history.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, fmtDate } from '../api.js';
import { useAuth } from '../App.jsx';
import { SettingsTabs } from '../components/SectionPage.jsx';
import { ErrorNote, Spinner } from '../components/ui.jsx';
import { CompanyCountry, countryPrompt } from '../components/CompanyCountry.jsx';

const FEATURES = {
  free: ['Daily site reports and PDFs', 'Attendance and materials registers', 'Programme upload (Excel, CSV, MS Project)', 'Progress tracking and notifications', 'Electronic signatures and report comments'],
  starter: ['Everything in Free', 'AI report summaries', 'AI work programme generator (PDF and MS Project)', 'Read PDF programmes with AI', 'Weekly client progress reports with AI (Proj4D footer)', 'Client portal (1 client per project)'],
  professional: ['Everything in Starter', 'Cost control, variations and payment certificates', 'RFIs, site instructions, drawing register and transmittals', 'Meetings with AI minutes and action tracking', 'Monthly, status and milestone reports with AI', 'Fill reports from site notes and AI project insights', 'Client portal with certifiers and consultants (up to 10 per project)', 'Reports without Proj4D branding (your logo only)', 'Optional remote PM team (per project)'],
  business: ['Everything in Professional', 'Inspections, hold points, snags, NCRs and tests', 'Risk register with AI suggestions', 'Safety incidents and days since a lost-time injury', 'Client portal with unlimited clients', 'Priority support', 'Optional remote PM team (per project)'],
};
// What the current plan includes, shown under the plan name.
const MODULES = [
  ['AI', (f) => f.summaries],
  ['Cost control and payments', (f) => f.costs],
  ['RFIs, instructions and meetings', (f) => f.comms],
  ['Client portal', (f) => f.client_portal],
  ['Quality', (f) => f.quality],
  ['Risks and safety', (f) => f.risks],
];
const limitText = (n, word) => (n == null ? `Unlimited ${word}` : n === 1 ? `1 ${word.replace(/s$/, '')}` : `Up to ${n} ${word}`);

const guessCurrency = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone === 'Africa/Lagos' ? 'NGN' : 'USD';
  } catch {
    return 'NGN';
  }
};
// Symbols written out: some browsers show "NGN" instead of "₦".
const money = (amount, currency) =>
  (currency === 'NGN' ? '₦' : '$') +
  Number(amount || 0).toLocaleString(undefined, currency === 'NGN' || Number.isInteger(amount) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function paymentLabel(p, plans) {
  if (p.plan?.startsWith('credits_')) {
    const n = Number(p.plan.split('_')[1]);
    return `${n} AI programme ${n === 1 ? 'credit' : 'credits'}`;
  }
  if (p.plan === 'setup') return 'Set-up package';
  const name = p.plan?.startsWith('pm_service') ? 'Remote PM team' : plans.find((x) => x.key === p.plan)?.name || p.plan;
  return `${name} (${p.interval === 'annually' ? 'yearly' : 'monthly'})`;
}

export default function BillingPage() {
  const { me, reload } = useAuth();
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(null);
  const [currency, setCurrency] = useState(null);
  const [interval, setPeriod] = useState('monthly');
  const [askCountry, setAskCountry] = useState(false);
  const verified = useRef(false);

  const load = useCallback(async () => {
    try {
      const [d, credits] = await Promise.all([api.get('/api/billing'), api.get('/api/credits')]);
      setData({ ...d, credits });
      setCurrency(d.currency || guessCurrency()); // shown in the guessed currency until the company says where it is based
      if (d.billing.subscription?.interval) setPeriod((i) => (i === 'monthly' ? d.billing.subscription.interval : i));
    } catch (e) {
      setError(e.message);
    }
  }, []);

  // Back from Paystack: confirm the payment.
  const reference = params.get('reference') || params.get('trxref');
  useEffect(() => {
    if (!reference || verified.current) {
      load();
      return;
    }
    verified.current = true;
    (async () => {
      setBusy('verify');
      try {
        if (reference.startsWith('p4dcr_')) {
          // AI programme credits
          const r = await api.post('/api/credits/verify', { reference });
          if (r.ok) setNotice(`Payment received: ${r.added} AI programme ${r.added === 1 ? 'credit' : 'credits'} added. You have ${r.balance}. Thank you!`);
          else setError(`The payment was not completed${r.message ? ` (${r.message})` : ''}. No credits were bought; please try again.`);
        } else {
          const r = await api.post('/api/billing/verify', { reference });
          if (r.ok) {
            setNotice(`Payment received. You're now on the ${r.billing.plan_name} plan. Thank you!`);
            reload();
          } else setError(`The payment was not completed${r.message ? ` (${r.message})` : ''}. You have not been charged for the plan; please try again.`);
        }
      } catch (e) {
        setError(e.message);
      } finally {
        setBusy(null);
        setParams({}, { replace: true });
        load();
      }
    })();
  }, [reference, load, reload, setParams]);

  // Links such as /billing#credits open at that section once the page has loaded.
  const loaded = Boolean(data && currency);
  useEffect(() => {
    if (loaded && window.location.hash === '#credits') document.getElementById('credits')?.scrollIntoView({ block: 'start' });
  }, [loaded]);

  const run = async (key, fn) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  if (error && !data) return <ErrorNote error={error} />;
  if (!data || !currency) return <Spinner label={busy === 'verify' ? 'Confirming your payment…' : 'Loading…'} />;

  const b = data.billing;
  const founding = b.founding;
  const sub = b.subscription;
  const activeSub = sub?.active ? sub : null;

  // Paying needs the company's country, which sets the currency.
  const needCountry = () => {
    if (data.currency) return false;
    setAskCountry(true);
    document.querySelector('.company-country')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return true;
  };
  const setCountry = (c) => {
    setError(null);
    setData((d) => ({ ...d, currency: c }));
    setCurrency(c);
  };
  const choose = (plan) =>
    !needCountry() &&
    run(`plan:${plan.key}`, async () => {
      if (activeSub && !confirm(`Switch to ${plan.name}? The new plan starts today and is paid in full now; the time left on ${activeSub.plan_name} isn't refunded, and your ${activeSub.plan_name} subscription is stopped.`)) return;
      const { url } = await api.post('/api/billing/checkout', { plan: plan.key, interval, currency });
      window.location.assign(url);
    });

  const manage = () =>
    run('manage', async () => {
      const { url } = await api.post('/api/billing/manage-link');
      window.open(url, '_blank', 'noopener');
    });

  const cancel = () =>
    run('cancel', async () => {
      if (!confirm(`Cancel your ${sub.plan_name} subscription? You keep it until ${fmtDate(sub.current_period_end.slice(0, 10))}, then move to the Free plan. Your data is kept.`)) return;
      await api.post('/api/billing/cancel');
      setNotice(`Your subscription is cancelled. You keep ${sub.plan_name} until ${fmtDate(sub.current_period_end.slice(0, 10))}.`);
      reload();
      load();
    });

  const statusLine = () => {
    if (b.source === 'trial') return `Free trial with every feature: ${b.trial_days_left} day${b.trial_days_left === 1 ? '' : 's'} left (until ${fmtDate(b.trial_ends_at.slice(0, 10))}). No card needed. Choose a plan to keep your features after the trial.`;
    if (b.source === 'complimentary') return 'Provided free of charge by Proj4D.';
    if (activeSub) {
      const end = fmtDate(activeSub.current_period_end.slice(0, 10));
      if (activeSub.status === 'active') {
        const founding = b.founding?.on_founding_price && b.founding.until ? ` Founding price, locked until ${fmtDate(b.founding.until.slice(0, 10))}; renewals after that are at the list price.` : '';
        return `Paid ${activeSub.interval === 'annually' ? 'yearly' : 'monthly'} in ${activeSub.currency}. Renews automatically on ${end}.${founding}`;
      }
      if (activeSub.status === 'attention') return `Your last renewal payment failed. Update your card to keep this plan (paid until ${end}).`;
      if (b.founding?.stopped) return `Your founding price has ended. You paid by bank transfer or USSD, so this subscription doesn't renew automatically: you keep this plan until ${end}. Choose it again below to continue at the list price.`;
      return `Cancelled. You keep this plan until ${end}, then move to Free.`;
    }
    return 'Free forever. Upgrade any time for AI, cost control, quality and safety, and bigger teams.';
  };

  const usageRow = (label, used, limit) => (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{used}<span className="stat-of"> / {limit == null ? '∞' : limit}</span></div>
    </div>
  );

  return (
    <div className="billing">
      <SettingsTabs isAdmin={me?.user.role === 'admin'} />
      <div className="page-head">
        <div>
          <h1>Plan &amp; billing</h1>
          <p className="muted">Every plan starts with a {data.trial_days}-day free trial of all features. No card needed.</p>
        </div>
      </div>
      <ErrorNote error={error} onClose={() => setError(null)} />
      {notice && <div className="note success"><span>{notice}</span><button className="icon-btn" onClick={() => setNotice(null)} aria-label="Dismiss">✕</button></div>}
      {busy === 'verify' && <div className="note info"><Spinner label="Confirming your payment…" /></div>}

      <section className="card current-plan">
        <div className="current-plan-main">
          <div className="hero-label">Current plan</div>
          <div className="current-plan-name">
            {b.plan_name}
            {b.source === 'trial' && <span className="premium-tag">Trial</span>}
          </div>
          <p className="muted">{statusLine()}</p>
          <ul className="plan-modules" aria-label="What your plan includes">
            {MODULES.map(([label, on]) => (
              <li key={label} className={on(b.features) ? 'on' : 'off'}>
                <span aria-hidden="true">{on(b.features) ? '✓' : '–'}</span> {label}
                <span className="sr-only">{on(b.features) ? ' (included)' : ' (not included)'}</span>
              </li>
            ))}
          </ul>
          {data.is_admin && sub?.manageable && activeSub && (
            <div className="row gap wrap">
              <button className="btn ghost sm" onClick={manage} disabled={!!busy}>Update card</button>
              {activeSub.status !== 'cancelled' && <button className="btn ghost sm danger-text" onClick={cancel} disabled={!!busy}>Cancel subscription</button>}
            </div>
          )}
        </div>
        <div className="hero-stats">
          {usageRow('Members', b.usage.members, b.limits.members)}
          {usageRow('Projects', b.usage.projects, b.limits.projects)}
          {b.programmes ? (
            usageRow(b.programmes.trial ? 'AI programmes (trial)' : 'AI programmes this month', b.programmes.used, b.programmes.limit)
          ) : (
            <div className="stat">
              <div className="stat-label">Features</div>
              <div className="stat-value small-value">{Object.values(b.features).every(Boolean) ? 'All' : Object.values(b.features).some(Boolean) ? 'Some' : 'Core'}</div>
            </div>
          )}
        </div>
      </section>

      {!data.payments_enabled && (
        <div className="note info"><span>Online payment isn't switched on yet. <Link to="/home#demo">Contact us</Link> to subscribe.</span></div>
      )}
      {!data.is_admin && <div className="note info">Only your company admin can change the plan.</div>}

      {founding?.eligible && !founding.member && Object.keys(data.founding_prices || {}).length > 0 && (
        <div className="note founding-offer">
          <span>
            <b>Founding offer:</b> the first {founding.places} companies to choose Professional or Business pay the founding price for their first {data.founding_months} months, then the
            list price. <b>{founding.places_left} {founding.places_left === 1 ? 'place' : 'places'} left.</b>
          </span>
        </div>
      )}

      <div className="row between wrap gap plan-toggles">
        <div className="segmented" role="group" aria-label="Billing period">
          {[['monthly', 'Monthly'], ['annually', 'Yearly · 2 months free']].map(([k, label]) => (
            <label key={k} className={interval === k ? 'on' : ''}>
              <input type="radio" name="interval" checked={interval === k} onChange={() => setPeriod(k)} /> {label}
            </label>
          ))}
        </div>
        <CompanyCountry currency={data.currency} canEdit={data.is_admin} onChange={setCountry} onError={setError} />
        {askCountry && !data.currency && <div className="note warn country-ask">{countryPrompt}</div>}
      </div>

      <div className="plan-grid">
        {data.plans.map((p) => {
          const listPrice = data.prices[p.key]?.[currency]?.[interval];
          const foundingPrice = founding?.eligible ? data.founding_prices?.[p.key]?.[currency]?.[interval] : undefined;
          const price = foundingPrice ?? listPrice;
          const isCurrentPaid = activeSub && activeSub.plan === p.key && activeSub.interval === interval && activeSub.status === 'active';
          const isCurrent = p.key === b.plan && b.source !== 'trial';
          return (
            <section key={p.key} className={`card plan-card ${p.key === 'professional' ? 'featured' : ''} ${isCurrent ? 'current' : ''}`}>
              {p.key === 'professional' && <div className="plan-flag">Most popular</div>}
              <h2>{p.name}</h2>
              <p className="muted small plan-blurb">{p.blurb}</p>
              <div className="plan-price">
                {p.key === 'free' ? (
                  <>{money(0, currency)}<span> forever</span></>
                ) : (
                  <>
                    {money(price, currency)}
                    <span>/{interval === 'annually' ? 'year' : 'month'}</span>
                    {foundingPrice != null && ' '}
                    {foundingPrice != null && <s className="list-price">{money(listPrice, currency)}</s>}
                  </>
                )}
              </div>
              {foundingPrice != null && (
                <div className="founding-note small">
                  {founding.member
                    ? `Your founding price, until ${fmtDate(founding.until.slice(0, 10))}. `
                    : `Founding price${interval === 'annually' ? ' for your first year' : ` for your first ${data.founding_months} months`}. `}
                  Then {money(listPrice, currency)} a {interval === 'annually' ? 'year' : 'month'}.
                </div>
              )}
              {p.key !== 'free' && interval === 'annually' && <div className="muted small">{money(Math.round((price / 12) * 100) / 100, currency)} a month, billed yearly</div>}
              <ul className="plan-features">
                <li><b>{limitText(p.members, 'members')}</b></li>
                <li><b>{limitText(p.projects, 'projects')}</b></li>
                {p.programmes_per_month > 0 && <li><b>{`${p.programmes_per_month} AI programmes a month`}</b></li>}
                {FEATURES[p.key].map((f) => (
                  <li key={f}>{f}</li>
                ))}
                {p.key === 'free' && <li className="no">No AI features</li>}
              </ul>
              <div className="plan-cta">
                {p.key === 'free' ? (
                  <span className="muted small">{isCurrent ? 'Your current plan' : activeSub ? 'Cancel your subscription to move to Free' : 'Included after your trial'}</span>
                ) : isCurrentPaid ? (
                  <button className="btn ghost" disabled>Current plan</button>
                ) : (
                  <button
                    className={`btn ${p.key === 'professional' ? 'primary' : 'ghost'}`}
                    disabled={!data.is_admin || !data.payments_enabled || !!busy}
                    onClick={() => choose(p)}
                  >
                    {busy === `plan:${p.key}` ? 'Opening Paystack…' : activeSub ? (p.rank > (data.plans.find((x) => x.key === activeSub.plan)?.rank ?? 0) ? `Upgrade to ${p.name}` : `Switch to ${p.name}`) : `Choose ${p.name}`}
                  </button>
                )}
              </div>
            </section>
          );
        })}
      </div>
      <p className="muted small">
        Prices include VAT. Your naira price is held for at least 12 months while your subscription renews. Companies in Nigeria pay in naira; companies outside Nigeria pay in US dollars.
        Payments are processed securely by Paystack (card, bank transfer or USSD). Subscriptions renew automatically and you can cancel any time; you keep your plan until
        the end of the period you paid for. If you go over the Free plan's limits after a trial or cancellation, nothing is deleted: extra members are paused until you upgrade,
        and records from features your plan doesn't include stay saved until you upgrade again. <a href="/pricing#compare">Compare everything each plan includes</a>.
      </p>

      <section className="card credits-card" id="credits">
        <div className="row between wrap gap">
          <div>
            <h2 className="no-margin">AI programme credits</h2>
            <p className="muted small no-margin">
              Pay per programme, on any plan. Credits are used once your plan's monthly allowance runs out, never expire, and a generation that fails gives its credit back.
            </p>
          </div>
          <div className="credit-balance"><b>{data.credits.balance}</b> {data.credits.balance === 1 ? 'credit' : 'credits'} left</div>
        </div>
        <div className="credit-packs">
          {data.credits.packs.map((pk) => {
            const price = pk.prices[currency];
            const each = price / pk.size;
            return (
              <div key={pk.size} className="credit-pack">
                <div className="credit-size">{pk.size} {pk.size === 1 ? 'programme' : 'programmes'}</div>
                <div className="credit-price">{money(price, currency)}</div>
                <div className="muted small">{pk.size === 1 ? 'Single credit' : `${money(Math.round(each * 100) / 100, currency)} each`}</div>
                <button
                  className={`btn ${pk.size === 5 ? 'primary' : 'ghost'} sm`}
                  disabled={!data.is_admin || !data.payments_enabled || !!busy}
                  onClick={() => !needCountry() && run(`credits:${pk.size}`, async () => { const { url } = await api.post('/api/credits/checkout', { pack: pk.size, currency }); window.location.assign(url); })}
                >
                  {busy === `credits:${pk.size}` ? 'Opening Paystack…' : 'Buy'}
                </button>
              </div>
            );
          })}
        </div>
        {!data.is_admin && <p className="muted small">Only your company admin can buy credits.</p>}
      </section>

      {data.payments.length > 0 && (
        <section className="card">
          <h2 className="no-margin">Payments</h2>
          <div className="table-scroll">
            <table className="table stack-mobile">
              <thead><tr><th>Date</th><th>Plan</th><th className="num">Amount</th><th>Method</th><th>Reference</th></tr></thead>
              <tbody>
                {data.payments.map((p) => (
                  <tr key={p.reference}>
                    <td className="nowrap">{fmtDate((p.paid_at || '').slice(0, 10))}</td>
                    <td data-label="Plan">{paymentLabel(p, data.plans)}</td>
                    <td className="num" data-label="Amount">{money(p.amount, p.currency)}</td>
                    <td data-label="Method">{p.channel || '—'}</td>
                    <td className="muted small break" data-label="Reference">{p.reference}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">Paystack emails a receipt for each payment.</p>
        </section>
      )}
    </div>
  );
}
