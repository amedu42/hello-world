// Subscriptions and payments through Paystack (settles to the business's Nigerian bank account).
// Flow: checkout → Paystack payment page → back to /billing?reference=… → verify; renewals, cancellations
// and failed payments arrive by webhook at /api/billing/paystack/webhook.
import express from 'express';
import crypto from 'node:crypto';
import { db } from './db.js';
import { isPlatformAdmin, requireCompany, requireUser } from './auth.js';
import { appUrl, foundingEndingEmail, foundingMoveFailedEmail, sendMail } from './mail.js';
import { CURRENCIES, FOUNDING_MONTHS, FOUNDING_PLANS, INTERVALS, PAID, PLANS, PM_DEFAULT_PRICES, ADDON_DEFAULT_PRICES, TRIAL_DAYS, billingSummary, checkoutCurrency, companyCurrency, pricesIn, setCompanyCountry, foundingOffer, foundingPlaces, foundingPriceList, priceList } from './plans.js';

const SECRET = () => process.env.PAYSTACK_SECRET_KEY || '';
const BASE = (process.env.PAYSTACK_BASE_URL || 'https://api.paystack.co').replace(/\/+$/, '');
export const paystackEnabled = () => Boolean(SECRET());

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function paystack(method, path, body) {
  let res;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: { Authorization: `Bearer ${SECRET()}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new HttpError(502, 'Could not reach Paystack. Please try again.');
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.status === false) {
    console.error('Paystack error', method, path, res.status, json.message);
    throw new HttpError(502, `Paystack: ${json.message || `request failed (${res.status})`}`);
  }
  return json.data;
}

// ------------------------------------------------------------------ helpers

export const toMinor = (amount) => Math.round(amount * 100); // kobo / cents
export const addInterval = (fromMs, interval) => {
  const d = new Date(fromMs);
  if (interval === 'annually') d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString();
};

/** The Paystack plan for a price (the list price, or the founding price), created the first time someone checks out at it. */
async function planCode(plan, currency, interval, founding = false) {
  const row = db.prepare('SELECT * FROM plan_prices WHERE plan = ? AND currency = ? AND interval = ?').get(plan, currency, interval);
  if (!row) throw new HttpError(400, 'That plan is not available.');
  if (founding && row.founding_amount == null) throw new HttpError(400, 'The founding price is not available for that plan.');
  const amount = founding ? row.founding_amount : row.amount;
  const col = founding ? 'founding_plan_code' : 'paystack_plan_code';
  if (row[col]) return { code: row[col], amount };
  const created = await paystack('POST', '/plan', {
    name: `Proj4D ${PLANS[plan].name}${founding ? ' founding price' : ''} (${interval === 'annually' ? 'annual' : 'monthly'}, ${currency} ${amount})`,
    interval,
    amount: toMinor(amount),
    currency,
    send_invoices: true,
    send_sms: false,
  });
  db.prepare(`UPDATE plan_prices SET ${col} = ? WHERE plan = ? AND currency = ? AND interval = ?`).run(created.plan_code, plan, currency, interval);
  return { code: created.plan_code, amount };
}

function planForCode(code) {
  if (!code) return null;
  const r = db.prepare('SELECT plan, currency, interval, founding_plan_code = ? AS founding FROM plan_prices WHERE paystack_plan_code = ? OR founding_plan_code = ?').get(code, code, code);
  return r ? { ...r } : null;
}

/** Keep the card authorization from a payment, so a subscription can later be moved to another price. */
function saveAuthorization(companyId, t) {
  const a = t.authorization;
  if (a?.reusable && a.authorization_code) db.prepare('UPDATE companies SET paystack_authorization = ? WHERE id = ?').run(a.authorization_code, companyId);
}

function logEvent(event, companyId, payload) {
  db.prepare('INSERT INTO billing_events (event, company_id, payload) VALUES (?,?,?)').run(event, companyId ?? null, JSON.stringify(payload).slice(0, 20000));
}

function recordPayment(companyId, t, { plan, interval }) {
  const amount = (t.amount || 0) / 100;
  db.prepare(
    `INSERT INTO payments (company_id, reference, plan, interval, currency, amount, status, paid_at, channel) VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(reference) DO UPDATE SET status = excluded.status, paid_at = excluded.paid_at, amount = excluded.amount, channel = excluded.channel`
  ).run(companyId, t.reference, plan, interval, t.currency, amount, t.status, t.paid_at || t.paidAt || null, t.channel || null);
}

const alreadyApplied = (reference) => db.prepare("SELECT 1 FROM payments WHERE reference = ? AND status = 'success'").get(reference);

/** Looks up the subscription Paystack created for this customer and plan (it is created just after the first charge). */
export async function findSubscription(customerId, code) {
  if (!customerId) return null;
  try {
    const subs = await paystack('GET', `/subscription?customer=${encodeURIComponent(customerId)}&perPage=50`);
    return (subs || [])
      .filter((s) => s.plan?.plan_code === code && ['active', 'non-renewing', 'attention'].includes(s.status))
      .sort((a, b) => Date.parse(b.createdAt || b.created_at || 0) - Date.parse(a.createdAt || a.created_at || 0))[0] || null;
  } catch {
    return null;
  }
}

export async function disableSubscription(code, token) {
  if (!code || !token) return;
  try {
    await paystack('POST', '/subscription/disable', { code, token });
  } catch (e) {
    console.error('Could not disable old subscription', code, e.message);
  }
}

/** A first payment for a plan succeeded: switch the company to it. Safe to call twice for the same payment. */
async function activateFromTransaction(companyId, t) {
  if (alreadyApplied(t.reference)) return;
  const meta = t.metadata || {};
  const plan = PAID.includes(meta.plan) ? meta.plan : planForCode(t.plan?.plan_code || t.plan)?.plan;
  const interval = INTERVALS.includes(meta.interval) ? meta.interval : planForCode(t.plan?.plan_code || t.plan)?.interval || 'monthly';
  if (!plan) throw new HttpError(400, 'This payment is not for a subscription plan.');
  const code = meta.plan_code || t.plan?.plan_code || (typeof t.plan === 'string' ? t.plan : null);
  const old = db.prepare('SELECT paystack_subscription_code, paystack_email_token FROM companies WHERE id = ?').get(companyId);
  const paidAt = Date.parse(t.paid_at || t.paidAt || '') || Date.now();

  db.prepare(
    `UPDATE companies SET plan = ?, billing_interval = ?, billing_currency = ?, subscription_status = 'active', current_period_end = ?,
       paystack_customer_code = COALESCE(?, paystack_customer_code) WHERE id = ?`
  ).run(plan, interval, t.currency, addInterval(paidAt, interval), t.customer?.customer_code || null, companyId);
  recordPayment(companyId, t, { plan, interval });
  saveAuthorization(companyId, t);
  // Founding price: the company's lock starts with its first founding payment and is never restarted.
  const founding = meta.founding === true || meta.founding === 'true';
  if (founding) {
    const until = new Date(paidAt);
    until.setUTCMonth(until.getUTCMonth() + FOUNDING_MONTHS);
    db.prepare(
      `UPDATE companies SET founding_at = COALESCE(founding_at, ?), founding_until = COALESCE(founding_until, ?), on_founding_price = 1,
         founding_notice_at = NULL, founding_moved_at = NULL, founding_move_failed_at = NULL, founding_stopped_at = NULL WHERE id = ?`
    ).run(new Date(paidAt).toISOString(), until.toISOString(), companyId);
  } else {
    db.prepare('UPDATE companies SET on_founding_price = 0 WHERE id = ?').run(companyId);
  }

  const sub = await findSubscription(t.customer?.id, code);
  if (sub) {
    db.prepare('UPDATE companies SET paystack_subscription_code = ?, paystack_email_token = ? WHERE id = ?').run(sub.subscription_code, sub.email_token, companyId);
    if (sub.next_payment_date) db.prepare('UPDATE companies SET current_period_end = ? WHERE id = ?').run(new Date(sub.next_payment_date).toISOString(), companyId);
  }
  // Changing plan: stop the previous subscription so the company isn't billed twice.
  if (old?.paystack_subscription_code && old.paystack_subscription_code !== sub?.subscription_code) {
    await disableSubscription(old.paystack_subscription_code, old.paystack_email_token);
    if (!sub) db.prepare('UPDATE companies SET paystack_subscription_code = NULL, paystack_email_token = NULL WHERE id = ?').run(companyId);
  }
}

// Other paid services (e.g. the PM team add-on) handle their own Paystack events. A handler returns true
// when the event was theirs.
const webhookHandlers = [];
export const onPaystackEvent = (fn) => webhookHandlers.push(fn);

// ------------------------------------------------------------------ routes

export const billingRouter = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const requireCompanyAdmin = (req, _res, next) => (req.user?.role === 'admin' ? next() : next(new HttpError(403, 'Only company admins can manage the plan.')));
const requirePlatformAdmin = (req, _res, next) => (isPlatformAdmin(req.user) ? next() : next(new HttpError(403, 'Not allowed.')));

// Paystack webhook: no login; trusted only when the signature matches our secret key.
billingRouter.post(
  '/paystack/webhook',
  wrap(async (req, res) => {
    const sig = req.headers['x-paystack-signature'];
    const expected = SECRET() && req.rawBody ? crypto.createHmac('sha512', SECRET()).update(req.rawBody).digest('hex') : '';
    if (!sig || !expected || sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      return res.status(401).json({ error: 'Bad signature' });
    }
    const { event, data = {} } = req.body || {};
    const byCustomer = (cc) => (cc ? db.prepare('SELECT id FROM companies WHERE paystack_customer_code = ?').get(cc)?.id : null);
    const bySub = (sc) => (sc ? db.prepare('SELECT id FROM companies WHERE paystack_subscription_code = ?').get(sc)?.id : null);
    let companyId = Number(data.metadata?.company_id) || bySub(data.subscription_code || data.subscription?.subscription_code) || byCustomer(data.customer?.customer_code);
    if (companyId && !db.prepare('SELECT 1 FROM companies WHERE id = ?').get(companyId)) companyId = null;
    logEvent(event, companyId, data);

    try {
      for (const h of webhookHandlers) if (await h(event, data)) return res.json({ ok: true });
      if (event === 'charge.success' && companyId) {
        if (data.metadata?.company_id) {
          await activateFromTransaction(companyId, data); // first payment (if the browser didn't confirm it already)
        } else if (!alreadyApplied(data.reference)) {
          // Renewal: extend the paid period from whichever is later, the old end date or today.
          const p = planForCode(data.plan?.plan_code) || {};
          const c = db.prepare('SELECT plan, billing_interval, current_period_end FROM companies WHERE id = ?').get(companyId);
          const plan = p.plan || c.plan;
          const interval = p.interval || c.billing_interval || 'monthly';
          const from = Math.max(Date.parse(c.current_period_end || 0) || 0, Date.parse(data.paid_at || '') || Date.now());
          db.prepare("UPDATE companies SET plan = ?, billing_interval = ?, billing_currency = ?, subscription_status = 'active', current_period_end = ? WHERE id = ?").run(
            plan, interval, data.currency, addInterval(from, interval), companyId
          );
          recordPayment(companyId, data, { plan, interval });
          saveAuthorization(companyId, data);
        }
      } else if (event === 'subscription.create' && companyId) {
        const p = planForCode(data.plan?.plan_code);
        const c = db.prepare('SELECT plan FROM companies WHERE id = ?').get(companyId);
        if (!p || p.plan === c.plan) {
          db.prepare('UPDATE companies SET paystack_subscription_code = ?, paystack_email_token = ?, paystack_customer_code = COALESCE(?, paystack_customer_code) WHERE id = ?').run(
            data.subscription_code, data.email_token, data.customer?.customer_code || null, companyId
          );
          if (data.next_payment_date) db.prepare('UPDATE companies SET current_period_end = ? WHERE id = ?').run(new Date(data.next_payment_date).toISOString(), companyId);
        }
      } else if (['subscription.not_renew', 'subscription.disable'].includes(event) && companyId) {
        // Only the company's current subscription matters (an old one is disabled when changing plan).
        db.prepare('UPDATE companies SET subscription_status = ? WHERE id = ? AND paystack_subscription_code = ?').run(
          event === 'subscription.disable' ? 'cancelled' : 'non-renewing', companyId, data.subscription_code
        );
      } else if (event === 'invoice.payment_failed' && companyId) {
        db.prepare("UPDATE companies SET subscription_status = 'attention' WHERE id = ? AND paystack_subscription_code = ?").run(companyId, data.subscription?.subscription_code);
      }
    } catch (e) {
      console.error('Paystack webhook handling failed:', event, e);
    }
    res.json({ ok: true }); // always acknowledge so Paystack doesn't retry forever
  })
);

billingRouter.use(requireUser, requireCompany);

billingRouter.get('/', (req, res) => {
  const payments = db
    .prepare("SELECT reference, plan, interval, currency, amount, status, paid_at, channel FROM payments WHERE company_id = ? AND status = 'success' AND client_user_id IS NULL ORDER BY COALESCE(paid_at, created_at) DESC LIMIT 50")
    .all(req.company.id)
    .map((r) => ({ ...r }));
  // A company sees only the prices in its own currency (US dollars until it says where it is based).
  const shown = companyCurrency(req.company.id) || 'USD';
  const admin = isPlatformAdmin(req.user);
  res.json({
    billing: billingSummary(req.company.id),
    plans: Object.values(PLANS),
    prices: admin ? priceList() : pricesIn(priceList(), shown),
    founding_prices: admin ? foundingPriceList() : pricesIn(foundingPriceList(), shown),
    founding_months: FOUNDING_MONTHS,
    ...(isPlatformAdmin(req.user) ? { founding_amounts: foundingAmounts(), founding_places: foundingPlaces() } : {}),
    currencies: admin ? CURRENCIES : [shown],
    currency: companyCurrency(req.company.id), // null until the company says where it is based
    country: db.prepare('SELECT country FROM companies WHERE id = ?').get(req.company.id).country,
    trial_days: TRIAL_DAYS,
    payments_enabled: paystackEnabled(),
    payments,
    is_admin: req.user.role === 'admin',
  });
});

// Where the company is based, which sets the currency it pays in: Nigeria (naira) or outside Nigeria (US dollars).
// Where the company is based (for companies from before signup asked). Its first country sets the currency it pays in.
billingRouter.put('/country', requireCompanyAdmin, (req, res) => {
  const currency = setCompanyCountry(req.company.id, String(req.body?.country || '').toUpperCase());
  res.cookie('p4d_region', currency === 'NGN' ? 'ng' : 'intl', { path: '/', maxAge: 365 * 86400000, sameSite: 'lax' });
  res.json({ currency, country: db.prepare('SELECT country FROM companies WHERE id = ?').get(req.company.id).country });
});

billingRouter.post(
  '/checkout',
  requireCompanyAdmin,
  wrap(async (req, res) => {
    if (!paystackEnabled()) throw new HttpError(503, 'Online payments are not set up yet. Please contact us to subscribe.');
    const { plan, interval = 'monthly' } = req.body || {};
    if (!PAID.includes(plan) || !INTERVALS.includes(interval)) throw new HttpError(400, 'Choose a plan and billing period.');
    const currency = checkoutCurrency(req.company.id); // naira in Nigeria, US dollars outside
    const cur = billingSummary(req.company.id).subscription;
    if (cur?.active && cur.plan === plan && cur.interval === interval && cur.status === 'active') throw new HttpError(409, `You're already on the ${PLANS[plan].name} plan.`);

    // The founding price while the company's lock runs, or while founding places are left.
    const founding = Boolean(foundingOffer(req.company.id, plan, currency, interval));
    const { code, amount } = await planCode(plan, currency, interval, founding);
    const reference = `p4d_${req.company.id}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const base = appUrl(req) || `${req.protocol}://${req.get('host')}`;
    const t = await paystack('POST', '/transaction/initialize', {
      email: req.user.email,
      amount: toMinor(amount),
      currency,
      plan: code,
      reference,
      callback_url: `${base}/billing`,
      metadata: {
        company_id: req.company.id,
        user_id: req.user.id,
        plan,
        interval,
        plan_code: code,
        founding,
        custom_fields: [
          { display_name: 'Company', variable_name: 'company', value: req.company.name },
          { display_name: 'Plan', variable_name: 'plan', value: `${PLANS[plan].name} (${interval})${founding ? ', founding price' : ''}` },
        ],
      },
    });
    db.prepare('INSERT INTO payments (company_id, reference, plan, interval, currency, amount, status) VALUES (?,?,?,?,?,?,?)').run(
      req.company.id, reference, plan, interval, currency, amount, 'pending'
    );
    res.json({ url: t.authorization_url, reference });
  })
);

billingRouter.post(
  '/verify',
  wrap(async (req, res) => {
    const reference = String(req.body?.reference || '');
    if (!/^[\w.=-]{6,100}$/.test(reference)) throw new HttpError(400, 'Invalid payment reference.');
    const own = db.prepare('SELECT * FROM payments WHERE reference = ? AND company_id = ?').get(reference, req.company.id);
    if (!own) throw new HttpError(404, 'Payment not found.');
    if (own.status !== 'success') {
      const t = await paystack('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
      if (t.status !== 'success') {
        db.prepare('UPDATE payments SET status = ? WHERE reference = ?').run(t.status || 'failed', reference);
        return res.json({ ok: false, status: t.status, message: t.gateway_response || 'The payment was not completed.', billing: billingSummary(req.company.id) });
      }
      if (Number(t.metadata?.company_id) !== req.company.id) throw new HttpError(400, 'This payment belongs to another account.');
      await activateFromTransaction(req.company.id, t);
    }
    res.json({ ok: true, billing: billingSummary(req.company.id) });
  })
);

billingRouter.post(
  '/manage-link',
  requireCompanyAdmin,
  wrap(async (req, res) => {
    const c = db.prepare('SELECT paystack_subscription_code FROM companies WHERE id = ?').get(req.company.id);
    if (!c?.paystack_subscription_code) throw new HttpError(404, 'There is no subscription to manage yet.');
    const d = await paystack('GET', `/subscription/${encodeURIComponent(c.paystack_subscription_code)}/manage/link`);
    res.json({ url: d.link });
  })
);

billingRouter.post(
  '/cancel',
  requireCompanyAdmin,
  wrap(async (req, res) => {
    const c = db.prepare('SELECT paystack_subscription_code, paystack_email_token FROM companies WHERE id = ?').get(req.company.id);
    if (!c?.paystack_subscription_code) throw new HttpError(404, 'There is no subscription to cancel.');
    await paystack('POST', '/subscription/disable', { code: c.paystack_subscription_code, token: c.paystack_email_token });
    db.prepare("UPDATE companies SET subscription_status = 'cancelled' WHERE id = ?").run(req.company.id);
    res.json({ ok: true, billing: billingSummary(req.company.id) });
  })
);

// ---------- platform admin: prices and complimentary plans

/** Every founding price as set, including ones not lower than the list price (for the price editor). */
const foundingAmounts = () => {
  const out = {};
  for (const r of db.prepare('SELECT plan, currency, interval, founding_amount FROM plan_prices WHERE founding_amount IS NOT NULL').all()) {
    if (FOUNDING_PLANS.includes(r.plan)) ((out[r.plan] ??= {})[r.currency] ??= {})[r.interval] = r.founding_amount;
  }
  return out;
};

billingRouter.put('/admin/prices', requirePlatformAdmin, (req, res) => {
  const rows = Array.isArray(req.body?.prices) ? req.body.prices : [];
  const upd = db.prepare('UPDATE plan_prices SET amount = ?, paystack_plan_code = NULL WHERE plan = ? AND currency = ? AND interval = ? AND amount != ?');
  const updFounding = db.prepare(
    'UPDATE plan_prices SET founding_amount = ?, founding_plan_code = NULL WHERE plan = ? AND currency = ? AND interval = ? AND founding_amount IS NOT ?'
  );
  for (const r of rows) {
    if (r.kind === 'founding') {
      // Founding prices (Professional and Business): empty means no founding price for that currency and period.
      const blank = r.amount === '' || r.amount == null;
      const f = blank ? null : Math.round(Number(r.amount) * 100) / 100;
      if (!FOUNDING_PLANS.includes(r.plan) || !CURRENCIES.includes(r.currency) || !INTERVALS.includes(r.interval) || (!blank && !(f > 0))) {
        throw new HttpError(400, 'A founding price must be more than 0, or left empty for none.');
      }
      updFounding.run(f, r.plan, r.currency, r.interval, f);
      continue;
    }
    const amount = Math.round(Number(r.amount) * 100) / 100;
    const ok =
      (PAID.includes(r.plan) && INTERVALS.includes(r.interval)) ||
      (PM_DEFAULT_PRICES[r.plan] && r.interval === 'monthly') ||
      (ADDON_DEFAULT_PRICES[r.plan] && r.interval === 'once');
    if (!ok || !CURRENCIES.includes(r.currency) || !(amount > 0)) throw new HttpError(400, 'Every price must be more than 0.');
    upd.run(amount, r.plan, r.currency, r.interval, amount); // a new Paystack plan is created at the next checkout; existing subscribers keep their price
  }
  res.json({ prices: priceList(), founding_prices: foundingPriceList(), founding_amounts: foundingAmounts() });
});

billingRouter.put('/admin/companies/:cid', requirePlatformAdmin, (req, res) => {
  const c = db.prepare('SELECT * FROM companies WHERE id = ?').get(req.params.cid);
  if (!c) throw new HttpError(404, 'Company not found');
  const b = req.body || {};
  if (b.plan_override !== undefined) {
    const v = PAID.includes(b.plan_override) ? b.plan_override : null;
    db.prepare('UPDATE companies SET plan_override = ? WHERE id = ?').run(v, c.id);
  }
  if (b.currency !== undefined) {
    if (!CURRENCIES.includes(b.currency)) throw new HttpError(400, 'Choose NGN or USD.');
    db.prepare('UPDATE companies SET in_nigeria = ? WHERE id = ?').run(b.currency === 'NGN' ? 1 : 0, c.id);
  }
  if (b.extend_trial_days) {
    const days = Math.min(90, Math.max(1, Math.round(Number(b.extend_trial_days))));
    const from = Math.max(Date.now(), Date.parse(c.trial_ends_at || 0) || 0);
    db.prepare('UPDATE companies SET trial_ends_at = ? WHERE id = ?').run(new Date(from + days * 86400000).toISOString(), c.id);
  }
  res.json({ billing: billingSummary(c.id) });
});

// ------------------------------------------------------------------ end of the founding price

const NOTICE_DAYS = 14; // admins are told this long before the first renewal at the list price
const MOVE_DAYS = 3; // the subscription is moved to the list price this long before that renewal
const DAY = 86400000;

/**
 * A founding company's subscription renews at the founding price until its lock ends. Paystack charges a subscription
 * its plan's amount, so before the first renewal after the lock the subscription is replaced by one at the list price,
 * starting on that renewal date and charged to the same card, and the founding one is stopped. A company with no reusable
 * card (paid by bank transfer or USSD) has its founding subscription stopped instead: it keeps its plan to the end of the
 * period it paid for, then chooses the plan again at the list price. Admins are emailed NOTICE_DAYS before. If Paystack
 * refuses, it is retried on the next run and the platform admin is told once.
 */
export async function runFoundingJob(now = Date.now()) {
  if (!paystackEnabled()) return { notices: 0, moved: 0, stopped: 0, failed: 0 };
  const rows = db
    .prepare(
      `SELECT * FROM companies WHERE on_founding_price = 1 AND founding_until IS NOT NULL AND subscription_status = 'active'
         AND plan IN (${FOUNDING_PLANS.map(() => '?').join(',')}) AND paystack_subscription_code IS NOT NULL`
    )
    .all(...FOUNDING_PLANS);
  let notices = 0, moved = 0, stopped = 0, failed = 0;
  for (const c of rows) {
    const renewal = Date.parse(c.current_period_end || 0);
    // Only the first renewal on or after the end of the lock (a day's allowance for Paystack's exact payment time).
    if (!(renewal >= Date.parse(c.founding_until) - DAY) || renewal < now) continue;
    const list = db.prepare('SELECT amount, founding_amount FROM plan_prices WHERE plan = ? AND currency = ? AND interval = ?').get(c.plan, c.billing_currency, c.billing_interval);
    if (!list) continue;
    if (!c.founding_notice_at && renewal <= now + NOTICE_DAYS * DAY) {
      notices += await emailFoundingEnding(c, list, renewal);
      db.prepare("UPDATE companies SET founding_notice_at = ? WHERE id = ?").run(new Date(now).toISOString(), c.id);
    }
    if (renewal <= now + MOVE_DAYS * DAY) {
      try {
        if (c.paystack_authorization) {
          await moveToListPrice(c);
          moved++;
        } else {
          await stopFoundingSubscription(c);
          stopped++;
        }
      } catch (e) {
        failed++;
        logEvent('founding.move_failed', c.id, { error: e.message });
        console.error(`Could not move company #${c.id} to the list price:`, e.message);
        if (!c.founding_move_failed_at) {
          db.prepare('UPDATE companies SET founding_move_failed_at = ? WHERE id = ?').run(new Date(now).toISOString(), c.id);
          const to = (process.env.PLATFORM_ADMIN_EMAIL || '').trim();
          if (to) {
            await sendMail({ to, ...foundingMoveFailedEmail({ company: c.name, plan: PLANS[c.plan].name, renewOn: niceDate(renewal), error: e.message }) }).catch((err) =>
              console.error('Founding move alert failed:', err.message)
            );
          }
        }
      }
    }
  }
  return { notices, moved, stopped, failed };
}

/**
 * No reusable card (the company paid by bank transfer or USSD): the founding subscription is stopped instead, so it does
 * not renew. The company keeps its plan until the end of the period it paid for, then chooses the plan again at the list
 * price from Plan & billing (the notice email told its admins this).
 */
async function stopFoundingSubscription(c) {
  await paystack('POST', '/subscription/disable', { code: c.paystack_subscription_code, token: c.paystack_email_token });
  db.prepare(
    "UPDATE companies SET subscription_status = 'cancelled', on_founding_price = 0, founding_stopped_at = datetime('now'), founding_move_failed_at = NULL WHERE id = ?"
  ).run(c.id);
  logEvent('founding.stopped', c.id, { subscription: c.paystack_subscription_code });
}

async function moveToListPrice(c) {
  if (!c.paystack_customer_code) throw new Error('No Paystack customer saved for this company.');
  const { code } = await planCode(c.plan, c.billing_currency, c.billing_interval, false);
  const created = await paystack('POST', '/subscription', {
    customer: c.paystack_customer_code,
    plan: code,
    authorization: c.paystack_authorization,
    start_date: new Date(c.current_period_end).toISOString(),
  });
  // Stop the founding subscription; if Paystack won't, cancel the new one too so the company is never charged twice.
  try {
    await paystack('POST', '/subscription/disable', { code: c.paystack_subscription_code, token: c.paystack_email_token });
  } catch (e) {
    await disableSubscription(created.subscription_code, created.email_token);
    db.prepare('UPDATE companies SET paystack_subscription_code = ?, paystack_email_token = ? WHERE id = ?').run(c.paystack_subscription_code, c.paystack_email_token, c.id);
    throw new Error(`Could not stop the founding-price subscription: ${e.message}`);
  }
  db.prepare(
    "UPDATE companies SET paystack_subscription_code = ?, paystack_email_token = ?, on_founding_price = 0, founding_moved_at = datetime('now'), founding_move_failed_at = NULL WHERE id = ?"
  ).run(created.subscription_code, created.email_token, c.id);
  logEvent('founding.moved', c.id, { from: c.paystack_subscription_code, to: created.subscription_code, plan: code });
}

const niceDate = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

async function emailFoundingEnding(c, list, renewal) {
  const admins = db
    .prepare("SELECT u.name, u.email FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? AND m.role = 'admin' AND m.status = 'active' ORDER BY m.id")
    .all(c.id);
  const base = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
  // What they pay now: their last payment for this plan, or the founding price.
  const last = db.prepare("SELECT amount FROM payments WHERE company_id = ? AND plan = ? AND currency = ? AND status = 'success' ORDER BY COALESCE(paid_at, created_at) DESC LIMIT 1").get(c.id, c.plan, c.billing_currency);
  let sent = 0;
  for (const a of admins) {
    try {
      await sendMail({
        to: a.email,
        ...foundingEndingEmail({
          name: a.name, company: c.name, plan: PLANS[c.plan].name, interval: c.billing_interval, currency: c.billing_currency,
          foundingPrice: last?.amount ?? list.founding_amount, listPrice: list.amount, lockedUntil: niceDate(Date.parse(c.founding_until)), renewOn: niceDate(renewal), renews: Boolean(c.paystack_authorization),
          link: base ? `${base}/billing` : null,
        }),
      });
      sent++;
    } catch (e) {
      console.error('Founding price email failed:', e.message);
    }
  }
  return sent;
}

if (process.env.PROJ4D_BILLING_JOBS !== 'off') {
  const run = () => runFoundingJob().catch((e) => console.error('Founding price job failed:', e));
  setTimeout(run, 90000).unref();
  setInterval(run, 6 * 3600000).unref();
}
