// Remote project management team (Professional and Business add-on, per project per month; Professional pays more).
// Flow: the customer requests it for a project -> the platform admin approves (or declines) after agreeing the
// scope -> the customer pays monthly by Paystack -> while paid, the platform company's team can work on that
// project (see projectScope in auth.js). Each service gets its own Paystack plan so renewals map to one project.
import express from 'express';
import { db } from './db.js';
import { companyProject, isPlatformAdmin } from './auth.js';
import { appUrl, pmActivatedEmail, pmDecisionEmail, pmRequestAlertEmail, sendMail } from './mail.js';
import { PLANS, PM_DEFAULT_PRICES, PM_PRICE_KEYS, checkoutCurrency, companyCurrency, planOf, priceList, pricesIn } from './plans.js';
import { addInterval, disableSubscription, findSubscription, onPaystackEvent, paystack, paystackEnabled, toMinor } from './billing.js';
import { sendToUser } from './notifications.js';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const OPEN = ['requested', 'approved', 'active', 'cancelled'];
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

/** The add-on's monthly price for a price key: { NGN: { monthly }, USD: { monthly } }. */
const pricesFor = (key) => {
  const set = priceList()[key];
  if (set) return set;
  const d = PM_DEFAULT_PRICES[key];
  return { NGN: { monthly: d.NGN }, USD: { monthly: d.USD } };
};
/** The price key for a company's plan, or null when its plan can't add the PM team. */
const pmKey = (companyId) => PM_PRICE_KEYS[planOf(companyId).key] || null;
/** The cheapest plan that can add the PM team (for upgrade messages and the price shown before upgrading). */
const pmPlan = () => Object.values(PLANS).sort((a, b) => a.rank - b.rank).find((x) => PM_PRICE_KEYS[x.key]);
const allPrices = () => Object.fromEntries(Object.entries(PM_PRICE_KEYS).map(([plan, key]) => [plan, pricesFor(key)]));

/** The current (latest not-finished) service for a project, if any. */
export function currentService(projectId) {
  return db.prepare(`SELECT * FROM pm_services WHERE project_id = ? AND status IN (${OPEN.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 1`).get(projectId, ...OPEN) || null;
}
const lastService = (projectId) => db.prepare('SELECT * FROM pm_services WHERE project_id = ? ORDER BY id DESC LIMIT 1').get(projectId) || null;

/** Paid period still running (3 days' grace for renewals being retried). */
const running = (s) => s && ['active', 'cancelled'].includes(s.status) && s.current_period_end && Date.parse(s.current_period_end) + 3 * 86400000 > Date.now();

function serviceView(s) {
  if (!s) return null;
  return {
    id: s.id,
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
  ).run(s.company_id, t.reference, 'pm_service', 'monthly', t.currency, (t.amount || 0) / 100, 'success', t.paid_at || t.paidAt || null, t.channel || null);
  const sub = await findSubscription(t.customer?.id, s.paystack_plan_code);
  if (sub) {
    db.prepare('UPDATE pm_services SET paystack_subscription_code = ?, paystack_email_token = ? WHERE id = ?').run(sub.subscription_code, sub.email_token, s.id);
    if (sub.next_payment_date) db.prepare('UPDATE pm_services SET current_period_end = ? WHERE id = ?').run(new Date(sub.next_payment_date).toISOString(), s.id);
  }
  const fresh = db.prepare('SELECT * FROM pm_services WHERE id = ?').get(s.id);
  const p = db.prepare('SELECT p.name, c.name AS company FROM projects p JOIN companies c ON c.id = p.company_id WHERE p.id = ?').get(s.project_id);
  if (s.requested_by_email) {
    sendMail({ to: s.requested_by_email, ...pmActivatedEmail({ name: s.requested_by, project: p.name, renews: fmt(fresh.current_period_end), link: `${base(null)}/projects/${s.project_id}` }) }).catch(() => {});
  }
  alertAdmin({ title: `PM team started: ${p.name}`, body: `${p.company} paid ${money((t.amount || 0) / 100, t.currency)}` });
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
        s.company_id, data.reference, 'pm_service', 'monthly', data.currency, (data.amount || 0) / 100, 'success', data.paid_at || null, data.channel || null
      );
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
    alertAdmin({ title: `PM team payment failed: ${p?.name}`, body: 'Paystack will retry the card.' });
    return true;
  }
  return false;
});

// ================================================================== customer side (/api/projects/:id/pm-service)

export const pmRouter = express.Router();

const ownProject = (req) => {
  const p = companyProject(req, req.params.id);
  if (p.company_id !== req.company.id) throw new HttpError(403, 'Only the company that owns this project can manage its PM team service.');
  return p;
};

function customerView(req, p) {
  const s = currentService(p.id) || lastService(p.id);
  return {
    project: { id: p.id, name: p.name },
    eligible: Boolean(pmKey(p.company_id)),
    is_admin: req.user.role === 'admin',
    currency: companyCurrency(p.company_id),
    payments_enabled: paystackEnabled(),
    // Only in the company's own currency (US dollars until it says where it is based).
    prices: pricesIn({ x: pricesFor(pmKey(p.company_id) || PM_PRICE_KEYS[pmPlan().key]) }, companyCurrency(p.company_id) || 'USD').x || {}, // this company's price (or the entry plan's, before upgrading)
    plan_prices: pricesIn(allPrices(), companyCurrency(p.company_id) || 'USD'), // { professional: {...}, business: {...} }
    min_plan: pmPlan().name,
    scope: PM_SCOPE,
    service: serviceView(s),
  };
}

pmRouter.get('/projects/:id/pm-service', (req, res) => {
  res.json(customerView(req, ownProject(req)));
});

pmRouter.post(
  '/projects/:id/pm-service/request',
  wrap(async (req, res) => {
    const p = ownProject(req);
    if (req.user.role !== 'admin') throw new HttpError(403, 'Ask a company admin to request the PM team.');
    if (!pmKey(p.company_id)) throw new HttpError(402, `The remote PM team is available on the ${pmPlan().name} and Business plans. Upgrade on the Plan & billing page.`);
    const cur = currentService(p.id);
    if (cur && (cur.status !== 'cancelled' || running(cur))) throw new HttpError(409, 'There is already a PM team request or service for this project.');
    const notes = String(req.body?.notes || '').trim().slice(0, 3000);
    const phone = String(req.body?.phone || '').trim().slice(0, 40);
    const id = db
      .prepare('INSERT INTO pm_services (project_id, company_id, notes, contact_phone, requested_by, requested_by_email) VALUES (?,?,?,?,?,?)')
      .run(p.id, p.company_id, notes, phone, req.user.name, req.user.email).lastInsertRowid;
    alertAdmin({
      title: `PM team request: ${p.name}`,
      body: `${req.company.name} · ${req.user.name}`,
      email: pmRequestAlertEmail({ company: req.company.name, project: p.name, requester: req.user.name, email: req.user.email, phone, notes, adminLink: `${base(req)}/admin` }),
    });
    res.status(201).json({ ...customerView(req, p), id });
  })
);

pmRouter.post('/projects/:id/pm-service/withdraw', (req, res) => {
  const p = ownProject(req);
  const s = currentService(p.id);
  if (!s || !['requested', 'approved'].includes(s.status)) throw new HttpError(400, 'There is no pending request to withdraw.');
  db.prepare("UPDATE pm_services SET status = 'ended', cancelled_at = datetime('now') WHERE id = ?").run(s.id);
  res.json(customerView(req, p));
});

pmRouter.post(
  '/projects/:id/pm-service/checkout',
  wrap(async (req, res) => {
    const p = ownProject(req);
    if (req.user.role !== 'admin') throw new HttpError(403, 'Only company admins can pay for the PM team.');
    if (!pmKey(p.company_id)) throw new HttpError(402, `The remote PM team is available on the ${pmPlan().name} and Business plans.`);
    if (!paystackEnabled()) throw new HttpError(503, 'Online payments are not set up yet. Please contact us to start the service.');
    const s = currentService(p.id);
    if (!s || s.status !== 'approved') throw new HttpError(400, 'The request needs to be approved before payment.');
    const currency = checkoutCurrency(p.company_id);
    const amount = pricesFor(pmKey(p.company_id))[currency]?.monthly;
    if (!(amount > 0)) throw new HttpError(400, 'That currency is not available.');
    // One Paystack plan per service (currency and price), so every renewal maps to this project. A new one is made if the
    // price changed since (a new price, or the company changed plan before paying).
    let code = s.currency === currency && Number(s.amount) === amount ? s.paystack_plan_code : null;
    if (!code) {
      const plan = await paystack('POST', '/plan', { name: `Proj4D PM team – ${p.name} (#${s.id})`.slice(0, 100), interval: 'monthly', amount: toMinor(amount), currency, send_invoices: true, send_sms: false });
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
          { display_name: 'Service', variable_name: 'service', value: 'Remote project management team' },
          { display_name: 'Project', variable_name: 'project', value: p.name },
        ],
      },
    });
    db.prepare('INSERT INTO payments (company_id, reference, plan, interval, currency, amount, status) VALUES (?,?,?,?,?,?,?)').run(req.company.id, reference, 'pm_service', 'monthly', currency, amount, 'pending');
    res.json({ url: t.authorization_url, reference });
  })
);

pmRouter.post(
  '/projects/:id/pm-service/verify',
  wrap(async (req, res) => {
    const p = ownProject(req);
    const reference = String(req.body?.reference || '');
    const own = db.prepare("SELECT * FROM payments WHERE reference = ? AND company_id = ? AND plan = 'pm_service'").get(reference, req.company.id);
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
    if (req.user.role !== 'admin') throw new HttpError(403, 'Only company admins can cancel the PM team.');
    const s = currentService(p.id);
    if (!s || s.status !== 'active') throw new HttpError(400, 'There is no active PM team service to cancel.');
    await disableSubscription(s.paystack_subscription_code, s.paystack_email_token);
    db.prepare("UPDATE pm_services SET status = 'cancelled', subscription_status = 'cancelled', cancelled_at = datetime('now') WHERE id = ?").run(s.id);
    const company = db.prepare('SELECT name FROM companies WHERE id = ?').get(p.company_id)?.name;
    alertAdmin({ title: `PM team cancelled: ${p.name}`, body: `${company} cancelled; access ends ${fmt(s.current_period_end)}` });
    res.json(customerView(req, p));
  })
);

// ================================================================== platform admin (/api/admin/pm-services)

export const pmAdminRouter = express.Router();
pmAdminRouter.use((req, _res, next) => (isPlatformAdmin(req.user) ? next() : next(new HttpError(403, 'Not allowed.'))));

pmAdminRouter.get('/', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT s.*, p.name AS project_name, c.name AS company_name FROM pm_services s JOIN projects p ON p.id = s.project_id JOIN companies c ON c.id = s.company_id
       ORDER BY CASE s.status WHEN 'requested' THEN 0 WHEN 'approved' THEN 1 WHEN 'active' THEN 2 WHEN 'cancelled' THEN 3 ELSE 4 END, s.id DESC LIMIT 200`
    )
    .all();
  res.json({ services: rows.map((r) => ({ ...serviceView(r), project_id: r.project_id, project_name: r.project_name, company_name: r.company_name, requested_by_email: r.requested_by_email })), prices: allPrices() });
});

pmAdminRouter.put(
  '/:sid',
  wrap(async (req, res) => {
    const s = db.prepare('SELECT * FROM pm_services WHERE id = ?').get(req.params.sid);
    if (!s) throw new HttpError(404, 'Request not found');
    const action = req.body?.action;
    const message = String(req.body?.message || '').trim().slice(0, 2000);
    const p = db.prepare('SELECT name FROM projects WHERE id = ?').get(s.project_id);
    const link = `${base(req)}/projects/${s.project_id}/pm-service`;
    if (action === 'approve' || action === 'decline') {
      if (s.status !== 'requested') throw new HttpError(400, 'Only new requests can be approved or declined.');
      const approved = action === 'approve';
      db.prepare("UPDATE pm_services SET status = ?, admin_message = ?, decided_at = datetime('now') WHERE id = ?").run(approved ? 'approved' : 'declined', message || null, s.id);
      const pr = pricesFor(pmKey(s.company_id) || 'pm_service');
      if (s.requested_by_email) {
        sendMail({
          to: s.requested_by_email,
          ...pmDecisionEmail({ name: s.requested_by, project: p.name, approved, message, price: `${money(pr.NGN.monthly, 'NGN')} or ${money(pr.USD.monthly, 'USD')} a month`, link }),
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
