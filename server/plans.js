// Subscription plans, prices and what each company is entitled to.
import { isCountry } from './countries.js';
import { db } from './db.js';

export const TRIAL_DAYS = 14;
export const PARTNER_TRIAL_DAYS = 30; // default trial for companies that sign up through a partner link
export const PARTNER_CODE_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const GRACE_DAYS = 3; // keep a paid plan this long after a renewal is due, while Paystack retries the card

/**
 * Plan limits and features. null = unlimited. Prices live in the plan_prices table so they can change without a release.
 * AI features: summaries (report summaries), programmes (AI programme generator), programme_pdf (read PDF programmes),
 * notes (fill reports from site notes), insights (AI project insights).
 */
const NO_AI = { summaries: false, programmes: false, programme_pdf: false, notes: false, insights: false, weekly_reports: false, progress_reports: false, white_label: false, client_portal: false, costs: false, comms: false };
// Starter: weekly reports only (with the Proj4D footer) and a client portal for one client per project (no consultant or
// certifier roles: Starter has no costs, RFIs or quality for them to act on).
const STARTER_AI = { ...NO_AI, summaries: true, programmes: true, programme_pdf: true, weekly_reports: true, client_portal: true };
const ALL_AI = { summaries: true, programmes: true, programme_pdf: true, notes: true, insights: true, weekly_reports: true, progress_reports: true, white_label: true, client_portal: true, costs: true, comms: true }; // comms: RFIs, documents, meetings // costs: cost control // white_label: PDFs without Proj4D branding
export const AI_FEATURE_NAMES = {
  summaries: 'AI report summaries',
  programmes: 'The AI work programme generator',
  programme_pdf: 'Reading PDF programmes with AI',
  notes: 'Filling reports from site notes with AI',
  insights: 'AI project insights',
  weekly_reports: 'Weekly progress reports',
  progress_reports: 'Monthly, status and milestone reports',
};
// Business also has risks (the risk register).
export const PLANS = {
  free: { key: 'free', name: 'Free', rank: 0, members: 3, projects: 1, features: NO_AI, programmes_per_month: 0, client_seats: 0, blurb: 'For small teams getting started' },
  starter: { key: 'starter', name: 'Starter', rank: 1, members: 10, projects: 10, features: STARTER_AI, programmes_per_month: 10, client_seats: 1, portal_roles: false, blurb: 'AI programmes and weekly client reports' },
  professional: { key: 'professional', name: 'Professional', rank: 2, members: 30, projects: 30, features: ALL_AI, programmes_per_month: 30, client_seats: 10, blurb: 'Costs, payments, RFIs, meetings and client reports' },
  business: { key: 'business', name: 'Business', rank: 3, members: null, projects: null, features: { ...ALL_AI, risks: true, quality: true }, programmes_per_month: 100, fair_use: true, client_seats: null, blurb: 'Adds quality and safety, for larger contractors' },
};
/** The cheapest plan that includes an AI feature (for upgrade messages). */
export const planWith = (feature) => Object.values(PLANS).sort((a, b) => a.rank - b.rank).find((p) => p.features[feature]);

export const PAID = ['starter', 'professional', 'business'];
export const CURRENCIES = ['NGN', 'USD'];
export const INTERVALS = ['monthly', 'annually'];

// Monthly prices in major units; annual = 10 × monthly (2 months free).
const DEFAULT_MONTHLY = { starter: { NGN: 25000, USD: 29 }, professional: { NGN: 75000, USD: 69 }, business: { NGN: 195000, USD: 179 } };
// Earlier US dollar list prices: prices still at these move to the new list (see initPlans).
const OLD_USD_MONTHLY = { starter: 19, professional: 45, business: 110 };

/**
 * Remote PM team add-on, per project per month: its price key in plan_prices for each plan that can add it. Professional
 * pays more than Business. Each currency has its own price (like the plans), not an exchange-rate conversion.
 */
export const PM_PRICE_KEYS = { professional: 'pm_service_professional', business: 'pm_service' };
/** One-off add-ons (addons.js): AI programme credit packs and the set-up package (per project). Interval 'once'. */
export const ADDON_DEFAULT_PRICES = {
  credits_1: { NGN: 7000, USD: 5 },
  credits_5: { NGN: 30000, USD: 20 },
  credits_10: { NGN: 50000, USD: 35 },
  setup: { NGN: 100000, USD: 100 },
};
export const PM_DEFAULT_PRICES = {
  pm_service: { NGN: 250000, USD: 420 },
  pm_service_professional: { NGN: 250000, USD: 420 },
  // Done-for-you services (pmService.js), per project per month.
  svc_reports: { NGN: 50000, USD: 85 },
  svc_reports_valuations: { NGN: 120000, USD: 200 },
};

/**
 * Founding offer: the first FOUNDING_COMPANIES companies to pay for Professional or Business pay the founding price for
 * their first FOUNDING_MONTHS months, then the list price. Yearly, the founding price is ten founding months (the same
 * two months free as the list price), as a year paid up front falls within the 12-month lock.
 */
export const FOUNDING_PLANS = ['professional', 'business'];
export const FOUNDING_MONTHS = 12;
export const foundingLimit = () => {
  const n = Number(process.env.FOUNDING_COMPANIES ?? 100);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 100;
};
const DEFAULT_FOUNDING_MONTHLY = { professional: { NGN: 60000 }, business: { NGN: 150000 } };
const foundingAnnual = (plan, cur) => DEFAULT_FOUNDING_MONTHLY[plan][cur] * 10;
// The yearly founding price while the lock was 3 months: the yearly list price less 3 months' saving.
const oldFoundingAnnual = (plan, cur) => DEFAULT_MONTHLY[plan][cur] * 10 - 3 * (DEFAULT_MONTHLY[plan][cur] - DEFAULT_FOUNDING_MONTHLY[plan][cur]);
const OLD_MONTHLY = { professional: { NGN: 60000 }, business: { NGN: 150000 } }; // list prices before the founding offer

/** Called by auth.js once the companies table exists. */
export function migrateBilling() {
  const cols = db.prepare('PRAGMA table_info(companies)').all().map((c) => c.name);
  const add = (name, def) => !cols.includes(name) && db.exec(`ALTER TABLE companies ADD COLUMN ${name} ${def}`);
  const isNew = !cols.includes('trial_ends_at');
  add('plan', "TEXT NOT NULL DEFAULT 'free'"); // plan being paid for
  add('billing_interval', 'TEXT');
  add('billing_currency', 'TEXT');
  add('subscription_status', 'TEXT'); // active | non-renewing | attention | cancelled
  add('current_period_end', 'TEXT'); // paid access runs until this date (ISO)
  add('trial_ends_at', 'TEXT');
  add('plan_override', 'TEXT'); // set by the platform admin: complimentary plan, no payment needed
  add('paystack_customer_code', 'TEXT');
  add('paystack_subscription_code', 'TEXT');
  add('paystack_email_token', 'TEXT');
  if (isNew) {
    // Companies that existed before plans get a fresh trial, so nobody loses features overnight.
    db.prepare('UPDATE companies SET trial_ends_at = ?').run(new Date(Date.now() + TRIAL_DAYS * 86400000).toISOString());
    // The old per-company premium switch becomes a complimentary Professional plan.
    if (cols.includes('premium_programmes')) db.exec("UPDATE companies SET plan_override = 'professional' WHERE premium_programmes = 1");
  }

  // Partner links (see partners.js): the partner a company signed up through, and the trial length it was given.
  db.exec(`
  CREATE TABLE IF NOT EXISTS partners (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,              -- in the link: /signup?partner=<code>
    name TEXT NOT NULL,                     -- shown to people signing up
    trial_days INTEGER NOT NULL DEFAULT ${PARTNER_TRIAL_DAYS},
    active INTEGER NOT NULL DEFAULT 1,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );`);
  add('partner_id', 'INTEGER REFERENCES partners(id) ON DELETE SET NULL');
  if (!isNew && !cols.includes('trial_days')) {
    // The trial went from 7 to 14 days: companies still on their first trial (never paid, no free plan) get the longer one.
    const ends14 = "strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+14 days')";
    db.exec(`UPDATE companies SET trial_ends_at = ${ends14}
             WHERE trial_ends_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') AND trial_ends_at < ${ends14}
               AND paystack_subscription_code IS NULL AND plan_override IS NULL`);
  }
  add('trial_days', 'INTEGER'); // length of the trial the company started with
  // Founding offer: when the company first paid a founding price, until when it keeps it, and whether its current
  // subscription is at the founding price (it is moved to the list price when the lock ends; see billing.js).
  const foundingIsNew = !cols.includes('founding_at');
  add('founding_at', 'TEXT');
  add('founding_until', 'TEXT');
  add('on_founding_price', 'INTEGER NOT NULL DEFAULT 0');
  add('founding_notice_at', 'TEXT');
  add('founding_moved_at', 'TEXT');
  add('founding_move_failed_at', 'TEXT');
  add('founding_stopped_at', 'TEXT'); // no reusable card: the founding subscription was stopped at the end of the lock
  add('paystack_authorization', 'TEXT'); // reusable card authorization, to move a subscription to a new price
  // Where the company is based: 1 Nigeria (pays in naira), 0 outside Nigeria (pays in US dollars), NULL not asked yet.
  if (!cols.includes('in_nigeria')) {
    db.exec('ALTER TABLE companies ADD COLUMN in_nigeria INTEGER');
    // Companies that have paid already: the currency they paid in tells us.
    db.exec("UPDATE companies SET in_nigeria = CASE billing_currency WHEN 'NGN' THEN 1 WHEN 'USD' THEN 0 END WHERE billing_currency IS NOT NULL");
  }
  // The country the company says it is based in (ISO code), chosen at signup and in Company settings.
  if (!cols.includes('country')) {
    db.exec('ALTER TABLE companies ADD COLUMN country TEXT');
    db.exec("UPDATE companies SET country = 'NG' WHERE in_nigeria = 1");
  }
  if (foundingIsNew && !isNew) {
    // Companies already paying for Professional or Business in naira paid the old prices, which become the founding
    // prices: they become founding companies from today.
    const until = new Date();
    until.setUTCMonth(until.getUTCMonth() + FOUNDING_MONTHS);
    db.prepare(
      `UPDATE companies SET founding_at = ?, founding_until = ?, on_founding_price = 1
       WHERE plan IN ('professional', 'business') AND billing_currency = 'NGN' AND paystack_subscription_code IS NOT NULL
         AND current_period_end > ? AND COALESCE(subscription_status, '') != 'cancelled'`
    ).run(new Date().toISOString(), until.toISOString(), new Date().toISOString());
  }

  db.exec(`
  CREATE TABLE IF NOT EXISTS plan_prices (
    plan TEXT NOT NULL,
    currency TEXT NOT NULL,
    interval TEXT NOT NULL,
    amount INTEGER NOT NULL,          -- major units (naira / dollars)
    paystack_plan_code TEXT,          -- created on first checkout at this price
    founding_amount REAL,             -- founding offer price (Professional and Business), or NULL for none
    founding_plan_code TEXT,          -- Paystack plan at the founding price
    PRIMARY KEY (plan, currency, interval)
  );
  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    reference TEXT NOT NULL UNIQUE,
    plan TEXT,
    interval TEXT,
    currency TEXT,
    amount REAL,                      -- major units
    status TEXT,
    paid_at TEXT,
    channel TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS billing_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event TEXT,
    company_id INTEGER,
    payload TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_payments_company ON payments(company_id, created_at);
  `);
  // Payments a client (a building owner in the client portal) made for a service on the contractor's project: not the company's own.
  if (!db.prepare('PRAGMA table_info(payments)').all().some((c) => c.name === 'client_user_id')) db.exec('ALTER TABLE payments ADD COLUMN client_user_id INTEGER');
  const priceCols = db.prepare('PRAGMA table_info(plan_prices)').all().map((c) => c.name);
  if (!priceCols.includes('founding_amount')) {
    db.exec('ALTER TABLE plan_prices ADD COLUMN founding_amount REAL');
    db.exec('ALTER TABLE plan_prices ADD COLUMN founding_plan_code TEXT');
    // New list prices. Prices still at the old defaults move up and the old price becomes the founding price; prices the
    // platform admin had changed are left as they are, without a founding price.
    const move = db.prepare(
      `UPDATE plan_prices SET amount = ?, founding_amount = ?, founding_plan_code = CASE WHEN ? THEN paystack_plan_code END, paystack_plan_code = NULL
       WHERE plan = ? AND currency = ? AND interval = ? AND amount = ?`
    );
    for (const [plan, byCur] of Object.entries(OLD_MONTHLY)) {
      for (const [cur, old] of Object.entries(byCur)) {
        move.run(DEFAULT_MONTHLY[plan][cur], DEFAULT_FOUNDING_MONTHLY[plan][cur], 1, plan, cur, 'monthly', old);
        move.run(DEFAULT_MONTHLY[plan][cur] * 10, foundingAnnual(plan, cur), 0, plan, cur, 'annually', old * 10);
      }
    }
  }
  // The platform owner's own company always has every feature, free of charge.
  const owner = (process.env.PLATFORM_ADMIN_EMAIL || '').trim().toLowerCase();
  if (owner) db.prepare("UPDATE companies SET plan_override = 'business' WHERE plan_override IS NULL AND id IN (SELECT m.company_id FROM company_members m JOIN users u ON u.id = m.user_id WHERE u.email = ?)").run(owner);
  // Remote PM team add-on (Professional and Business), per project per month.
  const insPm = db.prepare("INSERT OR IGNORE INTO plan_prices (plan, currency, interval, amount) VALUES (?, ?, 'monthly', ?)");
  for (const [key, byCur] of Object.entries(PM_DEFAULT_PRICES)) for (const [cur, amount] of Object.entries(byCur)) insPm.run(key, cur, amount);
  // Lower credit prices (once): credit prices still at the first defaults move to the new ones.
  db.exec('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, ran_at TEXT DEFAULT (datetime(\'now\')))');
  // Lower done-for-you service prices (once): prices still at the earlier defaults move to the new ones;
  // prices changed in Platform admin stay as they are.
  if (!db.prepare("SELECT 1 FROM migrations WHERE name = 'service_prices_2026_12'").get()) {
    const earlier = { pm_service: { NGN: 450000, USD: 750 }, pm_service_professional: { NGN: 550000, USD: 900 }, svc_reports: { NGN: 150000, USD: 250 }, svc_reports_valuations: { NGN: 250000, USD: 400 } };
    const up = db.prepare("UPDATE plan_prices SET amount = ? WHERE plan = ? AND currency = ? AND interval = 'monthly' AND amount = ?");
    for (const [key, byCur] of Object.entries(earlier)) for (const [cur, old] of Object.entries(byCur)) up.run(PM_DEFAULT_PRICES[key][cur], key, cur, old);
    db.prepare("INSERT INTO migrations (name) VALUES ('service_prices_2026_12')").run();
  }
  if (!db.prepare("SELECT 1 FROM migrations WHERE name = 'credit_prices_2026_12'").get()) {
    const first = { credits_1: { NGN: 15000, USD: 10 }, credits_5: { NGN: 60000, USD: 40 }, credits_10: { NGN: 100000, USD: 70 } };
    const up = db.prepare("UPDATE plan_prices SET amount = ? WHERE plan = ? AND currency = ? AND interval = 'once' AND amount = ?");
    for (const [key, byCur] of Object.entries(first)) for (const [cur, old] of Object.entries(byCur)) up.run(ADDON_DEFAULT_PRICES[key][cur], key, cur, old);
    db.prepare("INSERT INTO migrations (name) VALUES ('credit_prices_2026_12')").run();
  }
  const insOnce = db.prepare("INSERT OR IGNORE INTO plan_prices (plan, currency, interval, amount) VALUES (?, ?, 'once', ?)");
  for (const [key, byCur] of Object.entries(ADDON_DEFAULT_PRICES)) for (const [cur, amount] of Object.entries(byCur)) insOnce.run(key, cur, amount);
  // New US dollar list (once): prices still at the earlier defaults move up; prices the platform admin changed stay.
  // Existing subscribers keep the Paystack plan, and so the price, they subscribed at.
  db.exec('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, ran_at TEXT DEFAULT (datetime(\'now\')))');
  if (!db.prepare("SELECT 1 FROM migrations WHERE name = 'usd_list_2026_12'").get()) {
    const up = db.prepare("UPDATE plan_prices SET amount = ?, paystack_plan_code = NULL WHERE plan = ? AND currency = 'USD' AND interval = ? AND amount = ?");
    for (const [plan, old] of Object.entries(OLD_USD_MONTHLY)) {
      up.run(DEFAULT_MONTHLY[plan].USD, plan, 'monthly', old);
      up.run(DEFAULT_MONTHLY[plan].USD * 10, plan, 'annually', old * 10);
    }
    db.prepare("INSERT INTO migrations (name) VALUES ('usd_list_2026_12')").run();
  }
  // Founding lock from 3 to 12 months (once): yearly founding prices still at the 3-month default move to ten founding
  // months, and companies whose founding price is still running get the longer lock from their first founding payment.
  if (!db.prepare("SELECT 1 FROM migrations WHERE name = 'founding_12_months'").get()) {
    const up = db.prepare("UPDATE plan_prices SET founding_amount = ?, founding_plan_code = NULL WHERE plan = ? AND currency = ? AND interval = 'annually' AND founding_amount = ?");
    for (const [plan, byCur] of Object.entries(DEFAULT_FOUNDING_MONTHLY)) for (const cur of Object.keys(byCur)) up.run(foundingAnnual(plan, cur), plan, cur, oldFoundingAnnual(plan, cur));
    const running = db
      .prepare("SELECT id, founding_at FROM companies WHERE founding_at IS NOT NULL AND founding_moved_at IS NULL AND founding_stopped_at IS NULL AND founding_until > ?")
      .all(new Date().toISOString());
    const extend = db.prepare('UPDATE companies SET founding_until = ?, founding_notice_at = NULL WHERE id = ?');
    for (const c of running) {
      const until = new Date(c.founding_at);
      until.setUTCMonth(until.getUTCMonth() + FOUNDING_MONTHS);
      extend.run(until.toISOString(), c.id);
    }
    db.prepare("INSERT INTO migrations (name) VALUES ('founding_12_months')").run();
  }
  const ins = db.prepare('INSERT OR IGNORE INTO plan_prices (plan, currency, interval, amount, founding_amount) VALUES (?,?,?,?,?)');
  for (const [plan, byCur] of Object.entries(DEFAULT_MONTHLY)) {
    for (const [cur, monthly] of Object.entries(byCur)) {
      const f = DEFAULT_FOUNDING_MONTHLY[plan]?.[cur];
      ins.run(plan, cur, 'monthly', monthly, f ?? null);
      ins.run(plan, cur, 'annually', monthly * 10, f ? foundingAnnual(plan, cur) : null);
    }
  }
}

/** The currency a company pays in, from where it is based: NGN in Nigeria, USD outside; null until it has told us. */
export function companyCurrency(companyId) {
  const c = db.prepare('SELECT in_nigeria FROM companies WHERE id = ?').get(companyId);
  return c?.in_nigeria == null ? null : c.in_nigeria ? 'NGN' : 'USD';
}
/**
 * Set where a company is based. The first country chosen (normally at signup) sets its currency: naira for Nigeria,
 * US dollars anywhere else. Changing the country later doesn't change the currency; the platform admin can.
 */
export function setCompanyCountry(companyId, code) {
  if (!isCountry(code)) throw Object.assign(new Error('Choose the country where your company is based.'), { status: 400 });
  db.prepare('UPDATE companies SET country = ?, in_nigeria = COALESCE(in_nigeria, ?) WHERE id = ?').run(code, code === 'NG' ? 1 : 0, companyId);
  return companyCurrency(companyId);
}
/** Only the prices in one currency, so a company (or visitor) sees just its own: { key: { [currency]: {...} } }. */
export const pricesIn = (list, currency) =>
  Object.fromEntries(Object.entries(list || {}).filter(([, byCur]) => byCur?.[currency] != null).map(([k, byCur]) => [k, { [currency]: byCur[currency] }]));
export class CountryNeeded extends Error {
  constructor() {
    super('Choose the country where your company is based first.');
    this.status = 400;
    this.code = 'country_needed';
  }
}
/** The company's currency for a checkout, or throw if it hasn't said where it is based. */
export function checkoutCurrency(companyId) {
  const c = companyCurrency(companyId);
  if (!c) throw new CountryNeeded();
  return c;
}

/** The active partner for the code in a signup link, or null. */
export function activePartner(code) {
  const c = String(code || '').trim().toLowerCase();
  if (!PARTNER_CODE_RE.test(c)) return null;
  return db.prepare('SELECT * FROM partners WHERE code = ? AND active = 1').get(c) || null;
}

/** Founding prices that are lower than the list price: { plan: { currency: { interval: amount } } }. */
export function foundingPriceList() {
  const rows = db.prepare('SELECT plan, currency, interval, founding_amount FROM plan_prices WHERE founding_amount IS NOT NULL AND founding_amount < amount').all();
  const out = {};
  for (const r of rows) if (FOUNDING_PLANS.includes(r.plan)) ((out[r.plan] ??= {})[r.currency] ??= {})[r.interval] = r.founding_amount;
  return out;
}

/** How many founding places are taken and left. */
export function foundingPlaces() {
  const used = db.prepare('SELECT COUNT(*) n FROM companies WHERE founding_at IS NOT NULL').get().n;
  const limit = foundingLimit();
  return { used, limit, left: Math.max(0, limit - used) };
}

/**
 * A company's founding status: `active` while its lock runs (it pays founding prices for anything it buys), `eligible`
 * when it would get the founding price at checkout (lock running, or not yet founding and places left).
 */
export function foundingStatus(companyId) {
  const c = db.prepare('SELECT founding_at, founding_until, on_founding_price, founding_moved_at, founding_stopped_at FROM companies WHERE id = ?').get(companyId);
  if (!c) return { member: false, active: false, eligible: false };
  if (c.founding_at) {
    // Once the company has been moved to the list price (or its subscription stopped), the founding price is over for it.
    const ended = Boolean(c.founding_moved_at || c.founding_stopped_at);
    const active = !ended && Date.parse(c.founding_until || 0) > Date.now();
    return { member: true, active, eligible: active, since: c.founding_at, until: c.founding_until, on_founding_price: Boolean(c.on_founding_price), stopped: Boolean(c.founding_stopped_at) };
  }
  const places = foundingPlaces();
  return { member: false, active: false, eligible: places.left > 0, places_left: places.left, places: places.limit, months: FOUNDING_MONTHS };
}

/** The founding price this company would pay for a plan now, or null (list price). */
export function foundingOffer(companyId, plan, currency, interval) {
  if (!FOUNDING_PLANS.includes(plan)) return null;
  const amount = foundingPriceList()[plan]?.[currency]?.[interval];
  if (amount == null || !foundingStatus(companyId).eligible) return null;
  return { amount };
}

export function priceList() {
  const rows = db.prepare('SELECT plan, currency, interval, amount FROM plan_prices').all();
  const out = {};
  for (const r of rows) ((out[r.plan] ??= {})[r.currency] ??= {})[r.interval] = r.amount;
  return out;
}

const daysLeft = (iso) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86400000));

/**
 * What a company can use right now. Paid plan while the period (plus grace) runs; otherwise a complimentary
 * plan set by the platform admin; otherwise the trial (every paid feature); otherwise Free.
 */
export function companyBilling(companyId) {
  const c = db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId);
  if (!c) return { plan: PLANS.free, source: 'free' };
  const now = Date.now();
  // A renewal that is still being retried gets a few days' grace; a cancelled plan simply runs to the end of its period.
  const grace = ['active', 'attention'].includes(c.subscription_status) ? GRACE_DAYS * 86400000 : 0;
  const paidUntil = c.current_period_end ? Date.parse(c.current_period_end) + grace : 0;
  const paid = PAID.includes(c.plan) && paidUntil > now;
  const trialActive = c.trial_ends_at && Date.parse(c.trial_ends_at) > now;

  let plan = PLANS.free;
  let source = 'free';
  if (paid) {
    plan = PLANS[c.plan];
    source = 'paid';
  }
  if (c.plan_override && PLANS[c.plan_override] && PLANS[c.plan_override].rank > plan.rank) {
    plan = PLANS[c.plan_override];
    source = 'complimentary';
  }
  if (trialActive && plan.rank < PLANS.business.rank) {
    plan = PLANS.business;
    source = 'trial';
  }
  return {
    plan,
    source,
    trial_ends_at: c.trial_ends_at || null,
    trial_days_left: trialActive ? daysLeft(c.trial_ends_at) : 0,
    trial_used: Boolean(c.trial_ends_at),
    subscription: PAID.includes(c.plan) && c.current_period_end
      ? {
          plan: c.plan,
          plan_name: PLANS[c.plan]?.name,
          interval: c.billing_interval,
          currency: c.billing_currency,
          status: c.subscription_status,
          current_period_end: c.current_period_end,
          active: paid,
          manageable: Boolean(c.paystack_subscription_code),
        }
      : null,
    override: c.plan_override || null,
  };
}

export const planOf = (companyId) => companyBilling(companyId).plan;

/**
 * Members allowed to use the app when a company has more users than its plan allows
 * (e.g. after a trial ends): admins first, then the longest-standing members.
 */
export function allowedUserIds(companyId) {
  const limit = planOf(companyId).members;
  const ids = db
    .prepare("SELECT user_id AS id FROM company_members WHERE company_id = ? AND status = 'active' ORDER BY (role = 'admin') DESC, created_at, id")
    .all(companyId)
    .map((r) => r.id);
  return new Set(limit == null ? ids : ids.slice(0, limit));
}

export function usage(companyId) {
  return {
    members: db.prepare("SELECT COUNT(*) n FROM company_members WHERE company_id = ? AND status = 'active'").get(companyId).n,
    projects: db.prepare('SELECT COUNT(*) n FROM projects WHERE company_id = ? AND deleted_at IS NULL').get(companyId).n,
  };
}

// AI work programmes a company can generate per calendar month (UTC), up to programmes_per_month. `fair_use` marks the
// top plan (no "upgrade for more"); the trial gets TRIAL_PROGRAMMES whatever plan it shows. PROGRAMME_MONTHLY_LIMIT overrides both.
export const TRIAL_PROGRAMMES = 5;
const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const sqlTime = (d) => d.toISOString().slice(0, 19).replace('T', ' ');

export function programmeAllowance(companyId) {
  const b = companyBilling(companyId);
  const start = monthStart();
  const next = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  // A company that pays while still inside its trial gets its paid plan's allowance.
  const c = db.prepare('SELECT plan, current_period_end FROM companies WHERE id = ?').get(companyId);
  const paidPlan = c && PAID.includes(c.plan) && Date.parse(c.current_period_end || 0) > Date.now() ? PLANS[c.plan] : null;
  const trial = b.source === 'trial' && !paidPlan;
  const plan = b.source === 'trial' && paidPlan ? paidPlan : b.plan;
  const limit = Number(process.env.PROGRAMME_MONTHLY_LIMIT) || (trial ? TRIAL_PROGRAMMES : plan.programmes_per_month || 0);
  let used = 0;
  try {
    // The trial's allowance covers the whole trial, not each calendar month of it.
    used = db.prepare('SELECT COUNT(*) n FROM programme_generations WHERE company_id = ? AND created_at >= ? AND credit = 0').get(companyId, trial ? '0' : sqlTime(start)).n;
  } catch {
    // table not created yet (programmeGen.js creates it)
  }
  return { limit, used, left: Math.max(0, limit - used), fair_use: Boolean(plan.fair_use) && !trial, trial, resets_on: trial ? null : next.toISOString().slice(0, 10) };
}

const creditsOf = (companyId) => {
  try {
    return db.prepare('SELECT COALESCE(SUM(change), 0) n FROM programme_credits WHERE company_id = ?').get(companyId).n;
  } catch {
    return 0; // table not created yet (addons.js creates it)
  }
};

/** Public summary for /me and the billing page. */
export function billingSummary(companyId) {
  const b = companyBilling(companyId);
  const { plan } = b;
  return {
    plan: plan.key,
    plan_name: plan.name,
    source: b.source,
    trial_days_left: b.trial_days_left,
    trial_ends_at: b.trial_ends_at,
    limits: { members: plan.members, projects: plan.projects },
    features: { ...plan.features },
    usage: usage(companyId),
    programmes: plan.features.programmes ? programmeAllowance(companyId) : null,
    credits: creditsOf(companyId), // AI programme credits (addons.js)
    subscription: b.subscription,
    override: b.override,
    founding: foundingStatus(companyId),
  };
}
