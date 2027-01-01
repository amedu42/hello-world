// Done-for-you services, per project per month: the Reports service (Starter and above), Reports + valuations
// (Professional and above) and the Remote PM team (Professional and Business; Professional pays more).
// Flow: the customer requests one for a project -> the platform admin approves (or declines) after agreeing the
// scope -> the customer pays monthly by Paystack -> while paid, the platform company's team can work on that
// project (see projectScope in auth.js); once a reviewer is assigned, only they and the platform admin can.
// What the team views or changes there is logged for the customer (service_access_log).
// Each service gets its own Paystack plan so renewals map to one project. One service per project at a time.
import express from 'express';
import { db } from './db.js';
import { companyProject, isPlatformAdmin, platformCompanyId } from './auth.js';
import { appUrl, ownerMonitoringConsentEmail, ownerMonitoringNoticeEmail, pmActivatedEmail, pmDecisionEmail, pmRequestAlertEmail, sendMail, serviceReviewerEmail, servicePriceDropEmail, serviceScheduleEmail } from './mail.js';
import { PLANS, PM_DEFAULT_PRICES, PM_PRICE_KEYS, checkoutCurrency, companyCurrency, planOf, priceList, pricesIn } from './plans.js';
import { addInterval, disableSubscription, findSubscription, onPaystackEvent, paystack, paystackEnabled, toMinor } from './billing.js';
import { sendToUser } from './notifications.js';
import { WEEKDAYS, dueLabel, nextDue, readSchedule, saveSchedule, scheduleOf } from './serviceDocs.js';
import { formatMoney } from './currency.js';
import { parseLocation, siteOf, verifyPeriod } from './monitoring.js';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
// 'consent': an owner asked for owner monitoring from the client portal; the contractor hasn't agreed yet.
const OPEN = ['consent', 'requested', 'approved', 'active', 'cancelled'];
const ADMIN_EMAIL = () => (process.env.PLATFORM_ADMIN_EMAIL || '').trim().toLowerCase();
const base = (req) => appUrl(req) || (req ? `${req.protocol}://${req.get('host')}` : (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, ''));
const money = (amount, cur) => (cur === 'USD' ? '$' : '₦') + Number(amount).toLocaleString('en-US');
const fmt = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');

export const PM_SCOPE = [
  'A dedicated remote project manager for this project',
  'Programme set-up and regular updates (including AI-generated programmes)',
  'Daily report review and follow-up with your site team',
  'Weekly and monthly client reports, prepared and published',
  'Milestone tracking, early warnings and recovery plans',
  'A weekly progress call with your team',
];

export const SERVICE_TYPES = {
  reports: {
    key: 'reports',
    name: 'Reports service',
    team: 'our reports team',
    min_plan: 'starter',
    price_key: 'svc_reports',
    blurb: 'Weekly and monthly client reports prepared from your site data, reviewed, signed and published on time.',
    scope: [
      'Weekly progress reports prepared from your daily site reports',
      'Monthly client reports with progress, photos and look-ahead',
      'Reviewed and signed by a Proj4D engineer before they are published',
      'Published to your client portal on time, every time',
      'Reminders to your site team when site data is missing',
    ],
  },
  reports_valuations: {
    key: 'reports_valuations',
    name: 'Reports + valuations',
    team: 'our reports and QS team',
    min_plan: 'professional',
    price_key: 'svc_reports_valuations',
    blurb: 'Everything in the Reports service, plus the monthly valuation and payment application, prepared and signed by a QS.',
    scope: [
      'Everything in the Reports service',
      'Monthly valuation of work done against your budget',
      'Payment application prepared and signed by a Proj4D QS',
      'Variations and cost reports kept up to date',
    ],
  },
  // For building owners, often abroad: priced per project by quote (set when the platform admin approves).
  owner_monitoring: {
    key: 'owner_monitoring',
    name: 'Owner monitoring',
    team: 'our monitoring team',
    min_plan: 'free',
    price_key: null,
    quote: true,
    blurb: 'An independent weekly progress report for you as the owner, with your contractor’s site photos checked for time and place, signed by a Proj4D engineer.',
    scope: [
      'Your contractor’s site team files daily reports and photos in Proj4D, free',
      'Each photo checked: taken on the day reported, at your site',
      'A verified weekly progress report with photos, signed by a Proj4D engineer',
      'Early warning when work slows, stops or the reports dry up',
    ],
  },
  pm: { key: 'pm', name: 'Remote PM team', team: 'our project management team', min_plan: 'professional', price_key: null, blurb: 'Our experienced project managers run the project with your site team, inside Proj4D.', scope: PM_SCOPE },
};
const ORDER = ['reports', 'reports_valuations', 'pm', 'owner_monitoring'];
const typeOf = (s) => SERVICE_TYPES[s?.service_type] || SERVICE_TYPES.pm;
/** The price key for a service type on the company's plan, or null when its plan can't have it. */
function priceKey(type, companyId) {
  if (type.quote) return null; // priced per project when approved
  const plan = planOf(companyId);
  if (plan.rank < PLANS[type.min_plan].rank) return null;
  return type.key === 'pm' ? PM_PRICE_KEYS[plan.key] || null : type.price_key;
}
/** The price to show: the company's own, or the entry plan's before upgrading. */
const shownKey = (type, companyId) => priceKey(type, companyId) || (type.key === 'pm' ? PM_PRICE_KEYS[type.min_plan] : type.price_key);
/** Whether the company's plan can have the service (quote services: any plan). */
const eligibleFor = (type, companyId) => Boolean(type.quote || priceKey(type, companyId));

/** The add-on's monthly price for a price key: { NGN: { monthly }, USD: { monthly } }. */
const pricesFor = (key) => {
  if (!key) return {};
  const set = priceList()[key];
  if (set) return set;
  const d = PM_DEFAULT_PRICES[key];
  return { NGN: { monthly: d.NGN }, USD: { monthly: d.USD } };
};
const allPrices = () => Object.fromEntries(Object.entries(PM_PRICE_KEYS).map(([plan, key]) => [plan, pricesFor(key)]));

/** The current (latest not-finished) service for a project, if any. */
export function currentService(projectId) {
  return db.prepare(`SELECT * FROM pm_services WHERE project_id = ? AND status IN (${OPEN.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 1`).get(projectId, ...OPEN) || null;
}
const lastService = (projectId) => db.prepare('SELECT * FROM pm_services WHERE project_id = ? ORDER BY id DESC LIMIT 1').get(projectId) || null;

/** Paid period still running (3 days' grace for renewals being retried). */
const running = (s) => s && ['active', 'cancelled'].includes(s.status) && s.current_period_end && Date.parse(s.current_period_end) + 3 * 86400000 > Date.now();

/** What a service's payments are recorded as (shown in the customer's billing history). */
const payKey = (s) => (typeOf(s).key === 'pm' ? 'pm_service' : typeOf(s).price_key || `svc_${typeOf(s).key}`);
const PAY_KEYS = ['pm_service', 'svc_reports', 'svc_reports_valuations', 'svc_owner_monitoring'];
const reviewerOf = (s) => (s?.reviewer_user_id ? db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(s.reviewer_user_id) || null : null);

/** What the service delivers and when: its schedule and the next due date of each deliverable. */
function scheduleView(s) {
  const sc = scheduleOf(s);
  const k = typeOf(s).key;
  const kinds = k === 'owner_monitoring' ? ['monitoring'] : k === 'reports_valuations' ? ['weekly', 'monthly', 'valuation'] : ['weekly', 'monthly'];
  const next = nextDue(kinds, sc);
  const names = { weekly: 'Weekly progress report', monthly: 'Monthly progress report', valuation: 'Valuation and payment application', monitoring: 'Verified progress report' };
  return {
    ...sc,
    weekday_name: WEEKDAYS[sc.weekly_day],
    items: kinds.map((k) => ({ kind: k, name: names[k], next: next[k] ? dueLabel(next[k].at, sc.timezone) : null })),
  };
}

function serviceView(s) {
  if (!s) return null;
  const r = reviewerOf(s);
  return {
    schedule: scheduleView(s),
    quote: s.quote_amount != null && !s.payer_client_id ? { amount: s.quote_amount, currency: s.quote_currency } : null, // an owner's price isn't shown to the contractor
    checkout_currency: checkoutCurrency(s.company_id),
    paid_by_owner: Boolean(s.payer_client_id), // owner monitoring requested and paid by the owner in the client portal
    consent: s.consent_at ? { by: s.consent_by, at: s.consent_at } : null, // the contractor agreed and will tell their site staff
    id: s.id,
    type: typeOf(s).key,
    type_name: typeOf(s).name,
    reviewer: r ? { id: r.id, name: r.name } : null,
    status: running(s) ? s.status : s.status === 'active' || s.status === 'cancelled' ? 'ended' : s.status,
    notes: s.notes,
    contact_phone: s.contact_phone,
    requested_by: s.requested_by,
    requested_at: s.requested_at,
    decided_at: s.decided_at,
    admin_message: s.admin_message,
    currency: s.currency,
    subscription_status: s.subscription_status,
    current_period_end: s.current_period_end,
    activated_at: s.activated_at,
    cancelled_at: s.cancelled_at,
  };
}

function adminUserId() {
  return ADMIN_EMAIL() ? db.prepare('SELECT id FROM users WHERE email = ?').get(ADMIN_EMAIL())?.id : null;
}
function alertAdmin({ title, body, email }) {
  const uid = adminUserId();
  if (uid) sendToUser(uid, { title, body, url: '/admin', urgency: 'high' }).catch(() => {});
  if (email && ADMIN_EMAIL()) sendMail({ to: ADMIN_EMAIL(), ...email }).catch((e) => console.error('PM alert email failed:', e.message));
}

/** First payment succeeded (from the browser's verify or the webhook). Safe to call twice. */
async function activate(t) {
  const s = db.prepare('SELECT * FROM pm_services WHERE id = ?').get(Number(t.metadata?.service_id));
  if (!s) return null;
  if (db.prepare("SELECT 1 FROM payments WHERE reference = ? AND status = 'success'").get(t.reference)) return s;
  const paidAt = Date.parse(t.paid_at || t.paidAt || '') || Date.now();
  db.prepare(
    `UPDATE pm_services SET status = 'active', subscription_status = 'active', current_period_end = ?, activated_at = COALESCE(activated_at, datetime('now')),
       paystack_customer_code = COALESCE(?, paystack_customer_code), currency = ? WHERE id = ?`
  ).run(addInterval(paidAt, 'monthly'), t.customer?.customer_code || null, t.currency, s.id);
  db.prepare(
    `INSERT INTO payments (company_id, reference, plan, interval, currency, amount, status, paid_at, channel) VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(reference) DO UPDATE SET status = excluded.status, paid_at = excluded.paid_at, amount = excluded.amount, channel = excluded.channel`
  ).run(s.company_id, t.reference, payKey(s), 'monthly', t.currency, (t.amount || 0) / 100, 'success', t.paid_at || t.paidAt || null, t.channel || null);
  if (s.payer_client_id) db.prepare('UPDATE payments SET client_user_id = ? WHERE reference = ?').run(s.payer_client_id, t.reference);
  const sub = await findSubscription(t.customer?.id, s.paystack_plan_code);
  if (sub) {
    db.prepare('UPDATE pm_services SET paystack_subscription_code = ?, paystack_email_token = ? WHERE id = ?').run(sub.subscription_code, sub.email_token, s.id);
    if (sub.next_payment_date) db.prepare('UPDATE pm_services SET current_period_end = ? WHERE id = ?').run(new Date(sub.next_payment_date).toISOString(), s.id);
  }
  const fresh = db.prepare('SELECT * FROM pm_services WHERE id = ?').get(s.id);
  const p = db.prepare('SELECT p.name, c.name AS company FROM projects p JOIN companies c ON c.id = p.company_id WHERE p.id = ?').get(s.project_id);
  if (s.requested_by_email) {
    sendMail({ to: s.requested_by_email, ...pmActivatedEmail({ name: s.requested_by, project: p.name, renews: fmt(fresh.current_period_end), link: `${base(null)}${s.payer_client_id ? '/portal' : ''}/projects/${s.project_id}`, service: typeOf(s).name, team: typeOf(s).team }) }).catch(() => {});
  }
  alertAdmin({ title: `${typeOf(s).name} started: ${p.name}`, body: `${s.payer_client_id ? `${s.requested_by} (owner)` : p.company} paid ${money((t.amount || 0) / 100, t.currency)}` });
  return fresh;
}

// Paystack events for PM services (renewals, subscription changes, failed payments).
onPaystackEvent(async (event, data) => {
  const byPlan = (code) => (code ? db.prepare('SELECT * FROM pm_services WHERE paystack_plan_code = ? ORDER BY id DESC LIMIT 1').get(code) : null);
  const bySub = (code) => (code ? db.prepare('SELECT * FROM pm_services WHERE paystack_subscription_code = ?').get(code) : null);
  if (event === 'charge.success') {
    if (data.metadata?.kind === 'pm_service') {
      await activate(data);
      return true;
    }
    const s = byPlan(data.plan?.plan_code);
    if (!s) return false;
    if (!db.prepare("SELECT 1 FROM payments WHERE reference = ? AND status = 'success'").get(data.reference)) {
      const from = Math.max(Date.parse(s.current_period_end || 0) || 0, Date.parse(data.paid_at || '') || Date.now());
      db.prepare("UPDATE pm_services SET status = 'active', subscription_status = 'active', current_period_end = ? WHERE id = ?").run(addInterval(from, 'monthly'), s.id);
      db.prepare('INSERT INTO payments (company_id, reference, plan, interval, currency, amount, status, paid_at, channel) VALUES (?,?,?,?,?,?,?,?,?)').run(
        s.company_id, data.reference, payKey(s), 'monthly', data.currency, (data.amount || 0) / 100, 'success', data.paid_at || null, data.channel || null
      );
      if (s.payer_client_id) db.prepare('UPDATE payments SET client_user_id = ? WHERE reference = ?').run(s.payer_client_id, data.reference);
    }
    return true;
  }
  if (event === 'subscription.create') {
    const s = byPlan(data.plan?.plan_code);
    if (!s) return false;
    db.prepare('UPDATE pm_services SET paystack_subscription_code = ?, paystack_email_token = ? WHERE id = ?').run(data.subscription_code, data.email_token, s.id);
    if (data.next_payment_date) db.prepare('UPDATE pm_services SET current_period_end = ? WHERE id = ?').run(new Date(data.next_payment_date).toISOString(), s.id);
    return true;
  }
  if (event === 'subscription.not_renew' || event === 'subscription.disable') {
    const s = bySub(data.subscription_code);
    if (!s) return false;
    db.prepare("UPDATE pm_services SET status = 'cancelled', subscription_status = ?, cancelled_at = COALESCE(cancelled_at, datetime('now')) WHERE id = ? AND status = 'active'").run(
      event === 'subscription.disable' ? 'cancelled' : 'non-renewing', s.id
    );
    return true;
  }
  if (event === 'invoice.payment_failed') {
    const s = bySub(data.subscription?.subscription_code);
    if (!s) return false;
    db.prepare("UPDATE pm_services SET subscription_status = 'attention' WHERE id = ?").run(s.id);
    const p = db.prepare('SELECT name FROM projects WHERE id = ?').get(s.project_id);
    alertAdmin({ title: `${typeOf(s).name} payment failed: ${p?.name}`, body: 'Paystack will retry the card.' });
    return true;
  }
  return false;
});

// ================================================================== customer side (/api/projects/:id/pm-service)

export const pmRouter = express.Router();

const ownProject = (req) => {
  const p = companyProject(req, req.params.id);
  if (p.company_id !== req.company.id) throw new HttpError(403, 'Only the company that owns this project can manage its services.');
  return p;
};

/** Who on the platform team can open the project now, and what they have done there (company admins only). */
function accessView(req, p, s) {
  if (!s || !running(s)) return null;
  const r = reviewerOf(s);
  const log = req.user.role === 'admin'
    ? db.prepare('SELECT user_name, method, area, at FROM service_access_log WHERE project_id = ? ORDER BY id DESC LIMIT 40').all(p.id).map((x) => ({ ...x }))
    : [];
  return { who: r ? r.name : 'The Proj4D team', reviewer: Boolean(r), until: s.current_period_end, log };
}

function customerView(req, p) {
  const s = currentService(p.id) || lastService(p.id);
  const cur = companyCurrency(p.company_id) || 'USD'; // prices only in the company's own currency (US dollars until it says where it is based)
  const priceOf = (key) => pricesIn({ x: pricesFor(key) }, cur).x?.[cur]?.monthly ?? null;
  return {
    project: { id: p.id, name: p.name },
    is_admin: req.user.role === 'admin',
    currency: companyCurrency(p.company_id),
    payments_enabled: paystackEnabled(),
    services: ORDER.map((k) => {
      const t = SERVICE_TYPES[k];
      return {
        type: k,
        name: t.name,
        blurb: t.blurb,
        scope: t.scope,
        min_plan: PLANS[t.min_plan].name,
        eligible: eligibleFor(t, p.company_id),
        quote: Boolean(t.quote),
        price: t.quote ? null : priceOf(shownKey(t, p.company_id)),
        // The PM team costs less on Business; say so to Professional customers.
        business_price: k === 'pm' ? priceOf(PM_PRICE_KEYS.business) : null,
      };
    }),
    service: serviceView(s),
    access: accessView(req, p, s),
    monitoring: s && typeOf(s).key === 'owner_monitoring' ? monitoringView(p, s) : null,
  };
}

/** Owner monitoring on the owner's page: the site location, this week's photo checks and the published reports. */
function monitoringView(p, s) {
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  const week = verifyPeriod(p, iso(Date.now() - 6 * 86400000), iso(Date.now()));
  const reports = db
    .prepare(
      `SELECT pr.id, pr.title, pr.period_from, pr.period_to, pr.published_at FROM service_deliverables d JOIN progress_reports pr ON pr.id = d.doc_id
       WHERE d.service_id = ? AND d.doc_type = 'progress_report' AND pr.status = 'published' ORDER BY pr.period_to DESC LIMIT 26`
    )
    .all(s.id);
  return {
    site: siteOf(p),
    week: { ...week, list: undefined },
    reports: reports.map((r) => ({ ...r, pdf: `/api/progress-reports/${r.id}/pdf` })),
  };
}

pmRouter.get('/projects/:id/pm-service', (req, res) => {
  res.json(customerView(req, ownProject(req)));
});

pmRouter.post(
  '/projects/:id/pm-service/request',
  wrap(async (req, res) => {
    const p = ownProject(req);
    if (req.user.role !== 'admin') throw new HttpError(403, 'Ask a company admin to request a service.');
    const type = SERVICE_TYPES[req.body?.type || 'pm'];
    if (!type) throw new HttpError(400, 'Choose a service.');
    if (!eligibleFor(type, p.company_id)) throw new HttpError(402, `The ${type.name} is available on the ${PLANS[type.min_plan].name} plan and above. Upgrade on the Plan & billing page.`);
    const cur = currentService(p.id);
    if (cur && (cur.status !== 'cancelled' || running(cur))) throw new HttpError(409, `This project already has a ${typeOf(cur).name} request or service. Cancel it first to change service.`);
    const notes = String(req.body?.notes || '').trim().slice(0, 3000);
    const phone = String(req.body?.phone || '').trim().slice(0, 40);
    const id = db
      .prepare('INSERT INTO pm_services (project_id, company_id, service_type, notes, contact_phone, requested_by, requested_by_email) VALUES (?,?,?,?,?,?,?)')
      .run(p.id, p.company_id, type.key, notes, phone, req.user.name, req.user.email).lastInsertRowid;
    alertAdmin({
      title: `${type.name} request: ${p.name}`,
      body: `${req.company.name} · ${req.user.name}`,
      email: pmRequestAlertEmail({ company: req.company.name, project: p.name, requester: req.user.name, email: req.user.email, phone, notes, adminLink: `${base(req)}/admin`, service: type.name }),
    });
    res.status(201).json({ ...customerView(req, p), id });
  })
);

// The deliverables' due days and time, set per project by the customer's admins (or by the platform admin).
const ordinal = (n) => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
/** What changed between two schedules, in words ("Weekly report: Monday 08:00 → Wednesday 09:30"). */
function scheduleChanges(a, b, withValuation) {
  const out = [];
  const tz = (x) => x.timezone.replace(/_/g, ' ');
  const at = (x, day) => `${day} ${x.due_time}`;
  const pair = (label, from, to) => from !== to && out.push(`${label}: ${from} → ${to}`);
  pair('Weekly report', at(a, WEEKDAYS[a.weekly_day]), at(b, WEEKDAYS[b.weekly_day]));
  pair('Monthly report', at(a, `the ${ordinal(a.monthly_day)}`), at(b, `the ${ordinal(b.monthly_day)}`));
  if (withValuation) pair('Valuation', at(a, `the ${ordinal(a.valuation_day)}`), at(b, `the ${ordinal(b.valuation_day)}`));
  pair('Time zone', tz(a), tz(b));
  return out;
}

/** Save a new schedule and tell the reviewer (or, with none assigned, the platform admin), unless they made the change. */
function applySchedule(req, s, body) {
  const before = scheduleOf(s);
  let after;
  try {
    after = readSchedule(body || {}, before);
    saveSchedule(s.id, after);
  } catch (e) {
    throw new HttpError(e.status || 400, e.message);
  }
  const changes = scheduleChanges(before, after, typeOf(s).key === 'reports_valuations');
  if (!changes.length || !['approved', 'active', 'cancelled'].includes(s.status)) return;
  const to = reviewerOf(s) || (ADMIN_EMAIL() ? db.prepare('SELECT id, name, email FROM users WHERE email = ?').get(ADMIN_EMAIL()) : null);
  if (!to || to.id === req.user.id) return;
  const p = db.prepare('SELECT p.name, c.name AS company FROM projects p JOIN companies c ON c.id = p.company_id WHERE p.id = ?').get(s.project_id);
  const by = req.company.id === s.company_id ? `${req.user.name} (${p.company})` : req.user.name;
  const service = typeOf(s).name;
  sendToUser(to.id, { title: `Schedule changed: ${p.name}`, body: changes.join(' · '), url: '/review-queue', urgency: 'high' }).catch(() => {});
  sendMail({ to: to.email, ...serviceScheduleEmail({ name: to.name, by, service, project: p.name, changes, link: `${base(req)}/review-queue` }) }).catch((e) => console.error('Schedule email failed:', e.message));
}
pmRouter.put('/projects/:id/pm-service/schedule', (req, res) => {
  const p = ownProject(req);
  if (req.user.role !== 'admin') throw new HttpError(403, 'Only company admins can change the schedule.');
  const s = currentService(p.id);
  if (!s || ['ended', 'declined'].includes(s.status)) throw new HttpError(400, 'There is no service on this project.');
  applySchedule(req, s, req.body);
  res.json(customerView(req, p));
});

// The site's location, which owner monitoring checks photos against (company admins).
pmRouter.put('/projects/:id/pm-service/site', (req, res) => {
  const p = ownProject(req);
  if (req.user.role !== 'admin') throw new HttpError(403, 'Only company admins can set the site location.');
  const b = req.body || {};
  const loc = b.lat != null && b.lng != null ? parseLocation(`${b.lat}, ${b.lng}`) : parseLocation(b.location);
  if (!loc) throw new HttpError(400, 'Paste the site’s coordinates (for example 6.4281, 3.4219) or a Google Maps link to the site.');
  db.prepare('UPDATE projects SET site_lat = ?, site_lng = ? WHERE id = ?').run(loc.lat, loc.lng, p.id);
  res.json(customerView(req, db.prepare('SELECT * FROM projects WHERE id = ?').get(p.id)));
});

/** End owner monitoring paid by the owner: stop billing and access now, and tell the other side. */
async function endOwnerMonitoring(req, s, p, why) {
  if (!['consent', 'requested', 'approved', 'active', 'cancelled'].includes(s.status)) throw new HttpError(400, 'There is no owner monitoring to end.');
  await disableSubscription(s.paystack_subscription_code, s.paystack_email_token);
  db.prepare("UPDATE pm_services SET status = 'ended', subscription_status = 'cancelled', cancelled_at = COALESCE(cancelled_at, datetime('now')), current_period_end = datetime('now') WHERE id = ?").run(s.id);
  const company = db.prepare('SELECT name FROM companies WHERE id = ?').get(p.company_id)?.name;
  if (why === 'withdrawn' || why === 'declined') {
    const declined = why === 'declined';
    const body = declined
      ? `${company} did not agree to owner monitoring on ${p.name}, so we can't start it. You have not been charged. You can still follow the project in the portal.`
      : `${company} withdrew permission for owner monitoring on ${p.name}, so it has stopped and you won't be charged again. You can still follow the project in the portal.`;
    if (s.requested_by_email) sendMail({ to: s.requested_by_email, ...ownerMonitoringNoticeEmail({ name: s.requested_by, subject: `Owner monitoring ${declined ? 'not agreed' : 'stopped'}: ${p.name}`, body, link: `${base(req)}/portal/projects/${p.id}` }) }).catch(() => {});
    if (s.status !== 'consent') alertAdmin({ title: `Owner monitoring ${declined ? 'declined' : 'stopped'}: ${p.name}`, body: `${company} ${declined ? 'declined' : 'withdrew permission'}` });
  } else {
    alertAdmin({ title: `Owner monitoring stopped: ${p.name}`, body: `${s.requested_by} (owner) stopped it` });
  }
}

// The contractor's admins agree to (or decline) owner monitoring an owner asked for in the client portal.
pmRouter.post(
  '/projects/:id/pm-service/consent',
  wrap(async (req, res) => {
    const p = ownProject(req);
    if (req.user.role !== 'admin') throw new HttpError(403, 'Only company admins can answer this request.');
    const s = currentService(p.id);
    if (!s || s.status !== 'consent') throw new HttpError(400, 'There is no request waiting for your permission.');
    if (!req.body?.accept) {
      await endOwnerMonitoring(req, s, p, 'declined');
      db.prepare("UPDATE pm_services SET status = 'declined' WHERE id = ?").run(s.id);
      return res.json(customerView(req, p));
    }
    // Site staff's photo and phone locations are recorded, so the contractor confirms they will tell them.
    if (req.body?.staff_informed !== true) throw new HttpError(400, 'Please confirm that you will tell your site staff that the time and place of their photos are recorded.');
    db.prepare("UPDATE pm_services SET status = 'requested', admin_message = NULL, consent_by = ?, consent_at = datetime('now') WHERE id = ?").run(`${req.user.name} <${req.user.email}>`, s.id);
    alertAdmin({
      title: `Owner monitoring request: ${p.name}`,
      body: `${s.requested_by} (owner) · agreed by ${req.company.name}`,
      email: pmRequestAlertEmail({ company: `${req.company.name} (contractor, agreed by ${req.user.name})`, project: p.name, requester: `${s.requested_by} (owner, client portal)`, email: s.requested_by_email, phone: s.contact_phone, notes: s.notes, adminLink: `${base(req)}/admin`, service: 'Owner monitoring' }),
    });
    if (s.requested_by_email) {
      sendMail({ to: s.requested_by_email, ...ownerMonitoringNoticeEmail({ name: s.requested_by, subject: `Owner monitoring agreed: ${p.name}`, body: `${req.company.name} agreed to owner monitoring on ${p.name}. We'll send you our price shortly; nothing is charged until you accept it.`, link: `${base(req)}/portal/projects/${p.id}` }) }).catch(() => {});
    }
    res.json(customerView(req, p));
  })
);

// ================================================================== owner side, in the client portal
// An owner who follows a contractor's project in the client portal can ask for owner monitoring and pay for it themselves.
// The contractor's admins must agree first, since the Proj4D reviewer will read their project.
export function ownerMonitoringPortalRoutes(router, requireClient, clientProject) {
  const owned = (req) => {
    const p = clientProject(req, Number(req.params.id));
    if (p.pc_role !== 'client') throw new HttpError(403, 'Only the project’s clients can ask for owner monitoring.');
    return p;
  };
  const mine = (req, p) => {
    const s = currentService(p.id) || lastService(p.id);
    return s && s.service_type === 'owner_monitoring' && s.payer_client_id === req.portalClient.id ? s : null;
  };
  const view = (req, p) => {
    const cur = currentService(p.id);
    const s = mine(req, p);
    const t = SERVICE_TYPES.owner_monitoring;
    return {
      offer: { name: t.name, blurb: t.blurb, scope: t.scope },
      // Another service (or another client's request) is on the project: monitoring can't be asked for now.
      available: !cur || (cur.status === 'cancelled' && !running(cur)) || Boolean(s && cur.id === s.id),
      payments_enabled: paystackEnabled(),
      service: s ? { ...serviceView(s), price: s.quote_amount != null ? money(s.quote_amount, s.quote_currency) : null } : null,
      monitoring: s && ['active', 'cancelled'].includes(s.status) && running(s)
        ? (({ reports, ...m }) => ({ ...m, reports: reports.map((r) => ({ ...r, pdf: `/api/portal/progress-reports/${r.id}/pdf` })) }))(monitoringView(p, s))
        : null,
    };
  };
  router.get('/projects/:id/monitoring', requireClient, (req, res) => res.json(view(req, owned(req))));
  router.post(
    '/projects/:id/monitoring/request',
    requireClient,
    wrap(async (req, res) => {
      const p = owned(req);
      const cur = currentService(p.id);
      if (cur && (cur.status !== 'cancelled' || running(cur))) throw new HttpError(409, 'Owner monitoring can’t be requested on this project right now. Please contact us.');
      const notes = String(req.body?.notes || '').trim().slice(0, 3000);
      const phone = String(req.body?.phone || '').trim().slice(0, 40);
      db.prepare(
        "INSERT INTO pm_services (project_id, company_id, service_type, status, notes, contact_phone, requested_by, requested_by_email, payer_client_id) VALUES (?,?,'owner_monitoring','consent',?,?,?,?,?)"
      ).run(p.id, p.company_id, notes, phone, req.portalClient.name, req.portalClient.email, req.portalClient.id);
      const admins = db
        .prepare("SELECT u.name, u.email FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? AND m.status = 'active' AND m.role = 'admin'")
        .all(p.company_id);
      for (const a of admins) {
        sendMail({ to: a.email, ...ownerMonitoringConsentEmail({ name: a.name, owner: req.portalClient.name, project: p.name, link: `${base(req)}/projects/${p.id}/pm-service` }) }).catch(() => {});
      }
      res.status(201).json(view(req, p));
    })
  );
  router.post(
    '/projects/:id/monitoring/checkout',
    requireClient,
    wrap(async (req, res) => {
      const p = owned(req);
      const s = mine(req, p);
      if (!s || s.status !== 'approved' || !(s.quote_amount > 0)) throw new HttpError(400, 'We need to send you our price before you can pay.');
      if (!paystackEnabled()) throw new HttpError(503, 'Online payments are not set up yet. Please contact us to start the service.');
      const currency = s.quote_currency;
      const amount = Number(s.quote_amount);
      let code = s.currency === currency && Number(s.amount) === amount ? s.paystack_plan_code : null;
      if (!code) {
        const plan = await paystack('POST', '/plan', { name: `Proj4D Owner monitoring – ${p.name} (#${s.id})`.slice(0, 100), interval: 'monthly', amount: toMinor(amount), currency, send_invoices: true, send_sms: false });
        code = plan.plan_code;
        db.prepare('UPDATE pm_services SET paystack_plan_code = ?, currency = ?, amount = ? WHERE id = ?').run(code, currency, amount, s.id);
      }
      const reference = `p4dom_${s.id}_${Date.now()}`;
      const t = await paystack('POST', '/transaction/initialize', {
        email: req.portalClient.email,
        amount: toMinor(amount),
        currency,
        plan: code,
        reference,
        callback_url: `${base(req)}/portal/projects/${p.id}?monitoring=1`,
        metadata: { kind: 'pm_service', service_id: s.id, project_id: p.id, client_user_id: req.portalClient.id, custom_fields: [{ display_name: 'Service', variable_name: 'service', value: 'Owner monitoring' }, { display_name: 'Project', variable_name: 'project', value: p.name }] },
      });
      db.prepare('INSERT INTO payments (company_id, reference, plan, interval, currency, amount, status, client_user_id) VALUES (?,?,?,?,?,?,?,?)').run(p.company_id, reference, payKey(s), 'monthly', currency, amount, 'pending', req.portalClient.id);
      res.json({ url: t.authorization_url, reference });
    })
  );
  router.post(
    '/projects/:id/monitoring/verify',
    requireClient,
    wrap(async (req, res) => {
      const p = owned(req);
      const reference = String(req.body?.reference || '');
      const own = db.prepare('SELECT * FROM payments WHERE reference = ? AND client_user_id = ?').get(reference, req.portalClient.id);
      if (!own) throw new HttpError(404, 'Payment not found.');
      if (own.status !== 'success') {
        const t = await paystack('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
        if (t.status !== 'success') {
          db.prepare('UPDATE payments SET status = ? WHERE reference = ?').run(t.status || 'failed', reference);
          return res.json({ ok: false, message: t.gateway_response || 'The payment was not completed.', ...view(req, p) });
        }
        if (t.metadata?.kind !== 'pm_service' || Number(t.metadata?.project_id) !== p.id) throw new HttpError(400, 'This payment is for something else.');
        await activate(t);
      }
      res.json({ ok: true, ...view(req, p) });
    })
  );
  // The owner withdraws a request, or stops the service (it stops now; nothing more is charged).
  router.post(
    '/projects/:id/monitoring/stop',
    requireClient,
    wrap(async (req, res) => {
      const p = owned(req);
      const s = mine(req, p);
      if (!s || !OPEN.includes(s.status)) throw new HttpError(400, 'There is no owner monitoring to stop.');
      if (['consent', 'requested', 'approved'].includes(s.status)) {
        db.prepare("UPDATE pm_services SET status = 'ended', cancelled_at = datetime('now') WHERE id = ?").run(s.id);
      } else {
        // Paid to the end of the month: billing stops and the reports continue until then.
        await disableSubscription(s.paystack_subscription_code, s.paystack_email_token);
        db.prepare("UPDATE pm_services SET status = 'cancelled', subscription_status = 'cancelled', cancelled_at = datetime('now') WHERE id = ? AND status = 'active'").run(s.id);
        alertAdmin({ title: `Owner monitoring cancelled: ${p.name}`, body: `${s.requested_by} (owner) cancelled; reports end ${fmt(s.current_period_end)}` });
      }
      res.json(view(req, p));
    })
  );
}

pmRouter.post('/projects/:id/pm-service/withdraw', wrap(async (req, res) => {
  const p = ownProject(req);
  const s = currentService(p.id);
  if (s?.payer_client_id) {
    if (req.user.role !== 'admin') throw new HttpError(403, 'Only company admins can withdraw permission.');
    await endOwnerMonitoring(req, s, p, 'withdrawn');
    return res.json(customerView(req, p));
  }
  if (!s || !['requested', 'approved'].includes(s.status)) throw new HttpError(400, 'There is no pending request to withdraw.');
  db.prepare("UPDATE pm_services SET status = 'ended', cancelled_at = datetime('now') WHERE id = ?").run(s.id);
  res.json(customerView(req, p));
}));

pmRouter.post(
  '/projects/:id/pm-service/checkout',
  wrap(async (req, res) => {
    const p = ownProject(req);
    if (req.user.role !== 'admin') throw new HttpError(403, 'Only company admins can pay for a service.');
    if (!paystackEnabled()) throw new HttpError(503, 'Online payments are not set up yet. Please contact us to start the service.');
    const s = currentService(p.id);
    if (!s || s.status !== 'approved') throw new HttpError(400, 'The request needs to be approved before payment.');
    if (s.payer_client_id) throw new HttpError(400, 'The owner pays for owner monitoring from the client portal.');
    const type = typeOf(s);
    const key = priceKey(type, p.company_id);
    if (!key && !type.quote) throw new HttpError(402, `The ${type.name} is available on the ${PLANS[type.min_plan].name} plan and above.`);
    // A quoted service is billed at the price agreed when it was approved.
    const currency = type.quote ? s.quote_currency : checkoutCurrency(p.company_id);
    const amount = type.quote ? Number(s.quote_amount) : pricesFor(key)[currency]?.monthly;
    if (!(amount > 0)) throw new HttpError(400, 'That currency is not available.');
    // One Paystack plan per service (currency and price), so every renewal maps to this project. A new one is made if the
    // price changed since (a new price, or the company changed plan before paying).
    let code = s.currency === currency && Number(s.amount) === amount ? s.paystack_plan_code : null;
    if (!code) {
      const plan = await paystack('POST', '/plan', { name: `Proj4D ${type.name} – ${p.name} (#${s.id})`.slice(0, 100), interval: 'monthly', amount: toMinor(amount), currency, send_invoices: true, send_sms: false });
      code = plan.plan_code;
      db.prepare('UPDATE pm_services SET paystack_plan_code = ?, currency = ?, amount = ? WHERE id = ?').run(code, currency, amount, s.id);
    }
    const reference = `p4dpm_${s.id}_${Date.now()}`;
    const t = await paystack('POST', '/transaction/initialize', {
      email: req.user.email,
      amount: toMinor(amount),
      currency,
      plan: code,
      reference,
      callback_url: `${base(req)}/projects/${p.id}/pm-service`,
      metadata: {
        kind: 'pm_service',
        service_id: s.id,
        project_id: p.id,
        company_id: req.company.id,
        custom_fields: [
          { display_name: 'Service', variable_name: 'service', value: type.name },
          { display_name: 'Project', variable_name: 'project', value: p.name },
        ],
      },
    });
    db.prepare('INSERT INTO payments (company_id, reference, plan, interval, currency, amount, status) VALUES (?,?,?,?,?,?,?)').run(req.company.id, reference, payKey(s), 'monthly', currency, amount, 'pending');
    res.json({ url: t.authorization_url, reference });
  })
);

pmRouter.post(
  '/projects/:id/pm-service/verify',
  wrap(async (req, res) => {
    const p = ownProject(req);
    const reference = String(req.body?.reference || '');
    const own = db.prepare(`SELECT * FROM payments WHERE reference = ? AND company_id = ? AND plan IN (${PAY_KEYS.map(() => '?').join(',')})`).get(reference, req.company.id, ...PAY_KEYS);
    if (!own) throw new HttpError(404, 'Payment not found.');
    if (own.status !== 'success') {
      const t = await paystack('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
      if (t.status !== 'success') {
        db.prepare('UPDATE payments SET status = ? WHERE reference = ?').run(t.status || 'failed', reference);
        return res.json({ ok: false, message: t.gateway_response || 'The payment was not completed.', ...customerView(req, p) });
      }
      if (t.metadata?.kind !== 'pm_service' || Number(t.metadata?.project_id) !== p.id) throw new HttpError(400, 'This payment is for something else.');
      await activate(t);
    }
    res.json({ ok: true, ...customerView(req, p) });
  })
);

pmRouter.post(
  '/projects/:id/pm-service/cancel',
  wrap(async (req, res) => {
    const p = ownProject(req);
    if (req.user.role !== 'admin') throw new HttpError(403, 'Only company admins can cancel a service.');
    const s = currentService(p.id);
    // Owner monitoring the owner pays for: the contractor can withdraw permission, which ends it now.
    if (s?.payer_client_id) {
      await endOwnerMonitoring(req, s, p, 'withdrawn');
      return res.json(customerView(req, p));
    }
    if (!s || s.status !== 'active') throw new HttpError(400, 'There is no active service to cancel.');
    await disableSubscription(s.paystack_subscription_code, s.paystack_email_token);
    db.prepare("UPDATE pm_services SET status = 'cancelled', subscription_status = 'cancelled', cancelled_at = datetime('now') WHERE id = ?").run(s.id);
    const company = db.prepare('SELECT name FROM companies WHERE id = ?').get(p.company_id)?.name;
    alertAdmin({ title: `${typeOf(s).name} cancelled: ${p.name}`, body: `${company} cancelled; access ends ${fmt(s.current_period_end)}` });
    res.json(customerView(req, p));
  })
);

// ================================================================== platform admin (/api/admin/pm-services)

export const pmAdminRouter = express.Router();
pmAdminRouter.use((req, _res, next) => (isPlatformAdmin(req.user) ? next() : next(new HttpError(403, 'Not allowed.'))));

/** Active members of the platform owner's company: the people who can be assigned as reviewers. */
function platformTeam() {
  const cid = platformCompanyId();
  if (!cid) return [];
  return db
    .prepare("SELECT u.id, u.name, u.email FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? AND m.status = 'active' ORDER BY lower(u.name)")
    .all(cid)
    .map((u) => ({ ...u }));
}

pmAdminRouter.get('/', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT s.*, p.name AS project_name, c.name AS company_name FROM pm_services s JOIN projects p ON p.id = s.project_id JOIN companies c ON c.id = s.company_id
       ORDER BY CASE s.status WHEN 'requested' THEN 0 WHEN 'approved' THEN 1 WHEN 'active' THEN 2 WHEN 'cancelled' THEN 3 ELSE 4 END, s.id DESC LIMIT 200`
    )
    .all();
  res.json({
    services: rows.map((r) => {
      // Reviewer time on the service's deliverables in the last 30 days, against what the customer pays a month.
      const t = db.prepare("SELECT COALESCE(SUM(minutes), 0) m, COUNT(*) n FROM service_deliverables WHERE service_id = ? AND status = 'done' AND done_at > datetime('now', '-30 days')").get(r.id);
      return { ...serviceView(r), project_id: r.project_id, project_name: r.project_name, company_name: r.company_name, requested_by_email: r.requested_by_email, amount: r.amount, minutes_30d: t.m, done_30d: t.n };
    }),
    prices: allPrices(),
    reviewers: platformTeam(),
  });
});

pmAdminRouter.put(
  '/:sid',
  wrap(async (req, res) => {
    const s = db.prepare('SELECT * FROM pm_services WHERE id = ?').get(req.params.sid);
    if (!s) throw new HttpError(404, 'Request not found');
    const action = req.body?.action;
    const message = String(req.body?.message || '').trim().slice(0, 2000);
    const p = db.prepare('SELECT name FROM projects WHERE id = ?').get(s.project_id);
    const link = s.payer_client_id ? `${base(req)}/portal/projects/${s.project_id}` : `${base(req)}/projects/${s.project_id}/pm-service`;
    const type = typeOf(s);
    if (action === 'schedule') {
      applySchedule(req, s, req.body);
    } else if (action === 'assign') {
      // Assign (or clear) the reviewer. While one is set, only they and the platform admin can open the project.
      const uid = req.body?.reviewer_user_id ? Number(req.body.reviewer_user_id) : null;
      const person = uid ? platformTeam().find((u) => u.id === uid) : null;
      if (uid && !person) throw new HttpError(400, 'Choose someone in your team.');
      db.prepare('UPDATE pm_services SET reviewer_user_id = ? WHERE id = ?').run(uid, s.id);
      if (person && person.id !== s.reviewer_user_id) {
        const company = db.prepare('SELECT name FROM companies WHERE id = ?').get(s.company_id)?.name || '';
        sendMail({ to: person.email, ...serviceReviewerEmail({ name: person.name, service: type.name, project: p.name, company, link: `${base(req)}/projects/${s.project_id}` }) }).catch((e) => console.error('Reviewer email failed:', e.message));
        sendToUser(person.id, { title: `You're reviewing ${p.name}`, body: `${type.name} · ${company}`, url: `/projects/${s.project_id}` }).catch(() => {});
      }
    } else if (action === 'approve' || action === 'decline') {
      if (s.status !== 'requested') throw new HttpError(400, 'Only new requests can be approved or declined.');
      const approved = action === 'approve';
      // A quoted service needs its monthly price, in the currency the customer pays in.
      let cur = companyCurrency(s.company_id) || 'USD';
      let amount = pricesFor(shownKey(type, s.company_id))[cur]?.monthly;
      if (type.quote && approved) {
        // An owner in the portal may be anywhere, so the platform admin picks the currency; else the company's own.
        cur = s.payer_client_id && ['NGN', 'USD'].includes(req.body?.currency) ? req.body.currency : checkoutCurrency(s.company_id);
        amount = Math.round(Number(req.body?.price) * 100) / 100;
        if (!(amount > 0) || amount > 100000000) throw new HttpError(400, `Enter the monthly price in ${cur === 'NGN' ? 'naira' : 'US dollars'}.`);
        db.prepare('UPDATE pm_services SET quote_amount = ?, quote_currency = ? WHERE id = ?').run(amount, cur, s.id);
      }
      db.prepare("UPDATE pm_services SET status = ?, admin_message = ?, decided_at = datetime('now') WHERE id = ?").run(approved ? 'approved' : 'declined', message || null, s.id);
      if (s.requested_by_email) {
        sendMail({
          to: s.requested_by_email,
          ...pmDecisionEmail({ name: s.requested_by, project: p.name, approved, message, price: amount > 0 ? `${money(amount, cur)} a month` : null, link, service: type.name, team: type.team }),
        }).catch((e) => console.error('PM decision email failed:', e.message));
      }
    } else if (action === 'end') {
      // Stop the service straight away (e.g. agreed with the customer); also stops Paystack billing.
      if (!['active', 'cancelled', 'approved'].includes(s.status)) throw new HttpError(400, 'This service is not running.');
      await disableSubscription(s.paystack_subscription_code, s.paystack_email_token);
      db.prepare("UPDATE pm_services SET status = 'ended', current_period_end = datetime('now'), cancelled_at = COALESCE(cancelled_at, datetime('now')) WHERE id = ?").run(s.id);
    } else {
      throw new HttpError(400, 'Unknown action.');
    }
    const r = db.prepare('SELECT * FROM pm_services WHERE id = ?').get(s.id);
    res.json({ service: serviceView(r) });
  })
);

// ================================================================== access log

// What a request did, in words the customer understands, from the first path segment after the project.
const AREAS = {
  reports: 'Daily reports', 'report-today': 'Daily reports', 'progress-reports': 'Progress reports', costs: 'Cost control', 'cost-budget': 'Cost control',
  applications: 'Payments', variations: 'Variations', activities: 'Tasks and programme', programme: 'Tasks and programme', 'programme-generator': 'Tasks and programme',
  attendance: 'Attendance', workers: 'Attendance', materials: 'Materials', 'material-movements': 'Materials', quality: 'Quality', inspections: 'Quality',
  snags: 'Quality', ncrs: 'Quality', risks: 'Risks', incidents: 'Safety', rfis: 'RFIs', instructions: 'Site instructions', meetings: 'Meetings',
  documents: 'Documents', clients: 'Client portal', photos: 'Photos',
};
function areaOf(url) {
  const m = url.match(/^\/api\/projects\/\d+\/([\w-]+)/) || url.match(/^\/api\/([\w-]+)\/\d+/);
  return (m && AREAS[m[1]]) || 'Project';
}

/**
 * Logs the platform team's requests into customers' projects they reach through a service: every change, and at
 * most one "viewed" entry per person and project an hour. Runs after the response so it never slows the request.
 */
export function logManagedAccess(req, res, next) {
  if (!req.managedProjectIds?.length || !req.originalUrl.startsWith('/api/')) return next();
  res.on('finish', () => {
    try {
      if (res.statusCode >= 400) return;
      const url = req.originalUrl.split('?')[0];
      const m = url.match(/^\/api\/projects\/(\d+)/);
      const pid = req.currentProjectId ?? (m ? Number(m[1]) : null);
      if (!pid || !req.managedProjectIds.includes(pid)) return;
      const proj = db.prepare('SELECT company_id FROM projects WHERE id = ?').get(pid);
      if (!proj || proj.company_id === req.company?.id) return;
      const write = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
      const area = areaOf(url);
      if (!write && db.prepare("SELECT 1 FROM service_access_log WHERE project_id = ? AND user_id = ? AND method = 'GET' AND at > datetime('now', '-1 hour')").get(pid, req.user.id)) return;
      db.prepare('INSERT INTO service_access_log (project_id, service_id, user_id, user_name, method, area) VALUES (?,?,?,?,?,?)').run(
        pid, currentService(pid)?.id ?? null, req.user.id, req.user.name, write ? 'change' : 'GET', area
      );
    } catch (e) {
      console.error('Access log failed:', e.message);
    }
  });
  next();
}

// ------------------------------------------------------------------ moving subscribers to lower prices

/**
 * Running services paying more than today's price move down to it: their Paystack plan is updated (Paystack applies
 * it to the subscription from the next charge) and the customer is emailed. Prices only ever move down here; a higher
 * price applies to new requests only. Runs at start-up; a service Paystack couldn't update is tried again next time.
 */
export async function repriceServices() {
  const rows = db.prepare("SELECT * FROM pm_services WHERE status = 'active' AND subscription_status IN ('active', 'attention') AND paystack_plan_code IS NOT NULL AND amount > 0").all();
  for (const s of rows) {
    try {
      const key = priceKey(typeOf(s), s.company_id);
      const price = key ? pricesFor(key)[s.currency]?.monthly : null;
      if (!(price > 0) || price >= Number(s.amount)) continue;
      if (!paystackEnabled()) continue; // nothing to update without Paystack; try again once it's set up
      await paystack('PUT', `/plan/${encodeURIComponent(s.paystack_plan_code)}`, { amount: toMinor(price), update_existing_subscriptions: true });
      db.prepare('UPDATE pm_services SET amount = ? WHERE id = ?').run(price, s.id);
      const p = db.prepare('SELECT name FROM projects WHERE id = ?').get(s.project_id);
      const to = db.prepare('SELECT name, email FROM users WHERE email = ?').get(s.requested_by_email);
      if (to) {
        const fmt = (n) => formatMoney(n, s.currency);
        await sendMail({ to: to.email, ...servicePriceDropEmail({ name: to.name, service: typeOf(s).name, project: p?.name || 'your project', oldPrice: fmt(Number(s.amount)), newPrice: fmt(price), link: `${appUrl(null) || ''}/projects/${s.project_id}/pm-service` }) });
      }
      console.log(`Service #${s.id}: moved from ${s.amount} to ${price} ${s.currency} a month`);
    } catch (e) {
      console.error(`Could not move service #${s.id} to the new price:`, e.message);
    }
  }
}
