// One-off paid extras, bought online with Paystack (no subscription):
// - AI programme credits: one AI work programme each, used once the plan's monthly (or trial) allowance has run out, on any
//   plan including Free. Sold one at a time or in packs; they don't expire. A generation that fails gives its credit back.
// - Set-up package: per project, our team sets the project up (programme, budget, client portal) and trains the company's
//   team. While the package is paid and not finished, the platform company's team can work on that project.
import express from 'express';
import { db } from './db.js';
import { isPlatformAdmin, projectScope } from './auth.js';
import { appUrl, sendMail } from './mail.js';
import { ADDON_DEFAULT_PRICES, CURRENCIES, PAID, checkoutCurrency, companyCurrency, foundingStatus, priceList, pricesIn } from './plans.js';
import { onPaystackEvent, paystack, paystackEnabled, toMinor } from './billing.js';
import { sendToUser } from './notifications.js';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

db.exec(`
CREATE TABLE IF NOT EXISTS programme_credits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL,
  change INTEGER NOT NULL,             -- +n bought or given, -1 used
  reason TEXT NOT NULL,                -- purchase | used | admin
  reference TEXT,                      -- Paystack reference, or gen:<programme_generations.id>
  note TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_credits_company ON programme_credits(company_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_credits_purchase ON programme_credits(reference) WHERE reason = 'purchase';
CREATE TABLE IF NOT EXISTS setup_packages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending (awaiting payment) | paid | in_progress | done | cancelled
  reference TEXT UNIQUE,
  currency TEXT,
  amount REAL,
  notes TEXT,
  contact_phone TEXT,
  requested_by TEXT,
  requested_by_email TEXT,
  admin_note TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  paid_at TEXT,
  started_at TEXT,
  done_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_setup_project ON setup_packages(project_id);
`);

// ---------- prices (in plan_prices, interval 'once', seeded by plans.js and editable by the platform admin)

export const CREDIT_PACKS = [1, 5, 10];
export const creditKey = (size) => `credits_${size}`;
export const SETUP_KEY = 'setup';
const priceOf = (key, currency) => priceList()[key]?.[currency]?.once ?? ADDON_DEFAULT_PRICES[key]?.[currency];
export const creditPacks = () => CREDIT_PACKS.map((size) => ({ size, prices: Object.fromEntries(CURRENCIES.map((c) => [c, priceOf(creditKey(size), c)])) }));
export const setupPrices = () => Object.fromEntries(CURRENCIES.map((c) => [c, priceOf(SETUP_KEY, c)]));

export const SETUP_SCOPE = [
  'Project set-up: details, team, working days and reminders',
  'Your programme imported or built with AI, and checked with you',
  'Budget imported from your BOQ (Professional and Business)',
  'Client portal set up and your client invited',
  'An online training session for your site and office team',
];

// ---------- credits

export function creditBalance(companyId) {
  return db.prepare('SELECT COALESCE(SUM(change), 0) n FROM programme_credits WHERE company_id = ?').get(companyId).n;
}
/** Whether the company has ever had credits (it can then use the generator on any plan, to edit and download its programmes). */
export function hasCredits(companyId) {
  return Boolean(db.prepare('SELECT 1 FROM programme_credits WHERE company_id = ? AND change > 0 LIMIT 1').get(companyId));
}
/** Uses one credit for a programme generation (call inside the check that the balance is > 0). */
export function useCredit(companyId, generationId) {
  db.prepare("INSERT INTO programme_credits (company_id, change, reason, reference) VALUES (?, -1, 'used', ?)").run(companyId, `gen:${generationId}`);
}
/** Gives back the credit a failed generation used. */
export function refundCredit(generationId) {
  db.prepare("DELETE FROM programme_credits WHERE reason = 'used' AND reference = ?").run(`gen:${generationId}`);
}

const money = (amount, cur) => (cur === 'USD' ? '$' : '₦') + Number(amount).toLocaleString('en-US');
const base = (req) => appUrl(req) || (req ? `${req.protocol}://${req.get('host')}` : (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, ''));

function alertOwner({ title, body, text }) {
  const email = (process.env.PLATFORM_ADMIN_EMAIL || '').trim().toLowerCase();
  if (!email) return;
  const owner = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (owner) sendToUser(owner.id, { title, body, url: '/admin', tag: 'addon' }).catch(() => {});
  sendMail({ to: email, subject: title, text: text || body }).catch((e) => console.warn('Add-on alert email failed:', e.message));
}

const recordPayment = (companyId, t, plan) =>
  db
    .prepare(
      `INSERT INTO payments (company_id, reference, plan, interval, currency, amount, status, paid_at, channel) VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT(reference) DO UPDATE SET status = excluded.status, paid_at = excluded.paid_at, amount = excluded.amount, channel = excluded.channel`
    )
    .run(companyId, t.reference, plan, 'once', t.currency, (t.amount || 0) / 100, 'success', t.paid_at || t.paidAt || new Date().toISOString(), t.channel || null);

/** Adds the credits a successful Paystack transaction paid for. Safe to call more than once for the same payment. */
function applyCredits(t) {
  const companyId = Number(t.metadata?.company_id);
  const size = Number(t.metadata?.pack);
  if (!companyId || !CREDIT_PACKS.includes(size)) return false;
  const added = db
    .prepare("INSERT OR IGNORE INTO programme_credits (company_id, change, reason, reference, note) VALUES (?, ?, 'purchase', ?, ?)")
    .run(companyId, size, t.reference, `${size} ${size === 1 ? 'credit' : 'credits'}, ${money((t.amount || 0) / 100, t.currency)}`).changes;
  recordPayment(companyId, t, creditKey(size));
  if (added) {
    const c = db.prepare('SELECT name FROM companies WHERE id = ?').get(companyId);
    alertOwner({ title: `AI programme credits bought: ${c?.name}`, body: `${size} ${size === 1 ? 'credit' : 'credits'} for ${money((t.amount || 0) / 100, t.currency)}` });
  }
  return true;
}

/** Marks a set-up package paid from a successful Paystack transaction. Safe to call more than once. */
function applySetup(t) {
  const s = db.prepare('SELECT * FROM setup_packages WHERE reference = ?').get(t.reference);
  if (!s) return false;
  recordPayment(s.company_id, t, SETUP_KEY);
  if (s.status !== 'pending') return true;
  db.prepare("UPDATE setup_packages SET status = 'paid', paid_at = datetime('now'), currency = ?, amount = ? WHERE id = ?").run(t.currency, (t.amount || 0) / 100, s.id);
  setupBooked(s, (t.amount || 0) / 100, t.currency);
  return true;
}

/** Tell the platform owner and the buyer that a set-up package was paid for (or booked free). */
function setupBooked(s, amount, currency) {
  const free = !amount;
  const p = db.prepare('SELECT p.name, c.name AS company FROM projects p JOIN companies c ON c.id = p.company_id WHERE p.id = ?').get(s.project_id);
  const price = free ? 'Free (founding company, yearly plan)' : money(amount, currency);
  alertOwner({
    title: `Set-up package ${free ? 'booked' : 'paid'}: ${p.name} (${p.company})`,
    body: `${s.requested_by} · ${price}`,
    text: `A set-up package was ${free ? 'booked' : 'paid'}.\n\nCompany: ${p.company}\nProject: ${p.name}\nBy: ${s.requested_by} <${s.requested_by_email}>\nPhone: ${s.contact_phone || '-'}\nAmount: ${price}\n\n${s.notes || ''}\n\nManage it on the Platform admin page.`,
  });
  if (s.requested_by_email) {
    sendMail({
      to: s.requested_by_email,
      subject: `Your Proj4D set-up package for ${p.name}`,
      text: `Hello ${s.requested_by},\n\nThank you: ${free ? `your free set-up package for ${p.name} is booked` : `we've received your payment for the set-up package for ${p.name}`}. We'll call you within one working day to agree the details and book your team's training session.\n\nWhile we set the project up, our team can open ${p.name} in your account. That access ends when we mark the set-up complete.\n\nProj4D`,
    }).catch(() => {});
  }
}

/**
 * Founding companies on a yearly Professional or Business plan get one set-up package free (their first), while their
 * founding price runs. Everyone else pays the set-up price.
 */
export function freeSetupAvailable(companyId) {
  if (!foundingStatus(companyId).active) return false;
  const c = db.prepare('SELECT plan, billing_interval, current_period_end FROM companies WHERE id = ?').get(companyId);
  if (!c || !PAID.includes(c.plan) || c.billing_interval !== 'annually' || !(Date.parse(c.current_period_end || 0) > Date.now())) return false;
  return !db.prepare("SELECT 1 FROM setup_packages WHERE company_id = ? AND amount = 0 AND status IN ('paid', 'in_progress', 'done')").get(companyId);
}

onPaystackEvent(async (event, data) => {
  if (event !== 'charge.success') return false;
  if (data.metadata?.kind === 'credits') return applyCredits(data);
  if (data.metadata?.kind === 'setup') return applySetup(data);
  return false;
});

async function verifyTransaction(reference, kind) {
  const t = await paystack('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
  if (t.status !== 'success') {
    db.prepare('UPDATE payments SET status = ? WHERE reference = ? AND status != ?').run(t.status || 'failed', reference, 'success');
    return { ok: false, message: t.gateway_response || 'The payment was not completed.' };
  }
  if (t.metadata?.kind !== kind) throw new HttpError(400, 'This payment is for something else.');
  return { ok: true, t };
}

function requireAdmin(req, what) {
  if (req.user.role !== 'admin') throw new HttpError(403, `Only company admins can ${what}.`);
  if (!paystackEnabled()) throw new HttpError(503, 'Online payments are not set up yet. Please contact us.');
}

// ---------- routes (logged-in company users)

export const addonsRouter = express.Router();

function creditsView(req) {
  const history = db
    .prepare('SELECT change, reason, note, created_at FROM programme_credits WHERE company_id = ? ORDER BY id DESC LIMIT 20')
    .all(req.company.id)
    .map((r) => ({ ...r }));
  const cur = companyCurrency(req.company.id) || 'USD';
  return { balance: creditBalance(req.company.id), packs: creditPacks().map((pk) => ({ ...pk, prices: { [cur]: pk.prices[cur] } })), currency: companyCurrency(req.company.id), history, payments_enabled: paystackEnabled(), is_admin: req.user.role === 'admin' };
}

addonsRouter.get('/credits', (req, res) => res.json(creditsView(req)));

addonsRouter.post(
  '/credits/checkout',
  wrap(async (req, res) => {
    requireAdmin(req, 'buy credits');
    const size = Number(req.body?.pack);
    if (!CREDIT_PACKS.includes(size)) throw new HttpError(400, 'Choose a pack.');
    const currency = checkoutCurrency(req.company.id);
    const amount = priceOf(creditKey(size), currency);
    if (!(amount > 0)) throw new HttpError(400, 'That currency is not available.');
    const reference = `p4dcr_${req.company.id}_${Date.now()}`;
    const t = await paystack('POST', '/transaction/initialize', {
      email: req.user.email,
      amount: toMinor(amount),
      currency,
      reference,
      callback_url: `${base(req)}/billing`,
      metadata: {
        kind: 'credits',
        pack: size,
        company_id: req.company.id,
        custom_fields: [{ display_name: 'Item', variable_name: 'item', value: `${size} AI programme ${size === 1 ? 'credit' : 'credits'}` }],
      },
    });
    db.prepare('INSERT INTO payments (company_id, reference, plan, interval, currency, amount, status) VALUES (?,?,?,?,?,?,?)').run(req.company.id, reference, creditKey(size), 'once', currency, amount, 'pending');
    res.json({ url: t.authorization_url, reference });
  })
);

addonsRouter.post(
  '/credits/verify',
  wrap(async (req, res) => {
    const reference = String(req.body?.reference || '');
    const own = db.prepare("SELECT * FROM payments WHERE reference = ? AND company_id = ? AND plan LIKE 'credits_%'").get(reference, req.company.id);
    if (!own) throw new HttpError(404, 'Payment not found.');
    if (own.status !== 'success') {
      const v = await verifyTransaction(reference, 'credits');
      if (!v.ok) return res.json({ ok: false, message: v.message, ...creditsView(req) });
      if (Number(v.t.metadata?.company_id) !== req.company.id) throw new HttpError(400, 'This payment is for something else.');
      applyCredits(v.t);
    }
    const size = Number(own.plan.split('_')[1]);
    res.json({ ok: true, added: size, ...creditsView(req) });
  })
);

// Set-up package, per project
const ownProject = (req) => {
  // The company's own projects only (not ones the platform team manages), and only those this member may open.
  const sc = projectScope({ ...req, managedProjectIds: [] }, 'p');
  const p = db.prepare(`SELECT p.* FROM projects p WHERE p.id = ? AND ${sc.sql}`).get(req.params.id, ...sc.params);
  if (!p) throw new HttpError(404, 'Project not found');
  return p;
};
const latestSetup = (projectId) => db.prepare("SELECT * FROM setup_packages WHERE project_id = ? AND status != 'pending' ORDER BY id DESC LIMIT 1").get(projectId) || null;
const setupOut = (s) =>
  s && { id: s.id, status: s.status, currency: s.currency, amount: s.amount, notes: s.notes, requested_by: s.requested_by, admin_note: s.admin_note, paid_at: s.paid_at, started_at: s.started_at, done_at: s.done_at };

function setupView(req, p) {
  return {
    project: { id: p.id, name: p.name },
    prices: pricesIn({ x: setupPrices() }, companyCurrency(p.company_id) || 'USD').x || {},
    free: freeSetupAvailable(p.company_id),
    currency: companyCurrency(p.company_id),
    scope: SETUP_SCOPE,
    package: setupOut(latestSetup(p.id)),
    payments_enabled: paystackEnabled(),
    is_admin: req.user.role === 'admin',
  };
}

addonsRouter.get('/projects/:id/setup', (req, res) => res.json(setupView(req, ownProject(req))));

addonsRouter.post(
  '/projects/:id/setup/checkout',
  wrap(async (req, res) => {
    const p = ownProject(req);
    if (req.user.role !== 'admin') throw new HttpError(403, 'Only company admins can buy the set-up package.');
    const open = latestSetup(p.id);
    if (open && ['paid', 'in_progress'].includes(open.status)) throw new HttpError(409, 'A set-up package for this project is already under way.');
    const notes = String(req.body?.notes || '').trim().slice(0, 3000);
    const phone = String(req.body?.phone || '').trim().slice(0, 40);
    if (freeSetupAvailable(req.company.id)) {
      // Free for a founding company on a yearly plan: booked straight away, no payment.
      const id = db
        .prepare("INSERT INTO setup_packages (company_id, project_id, status, reference, currency, amount, notes, contact_phone, requested_by, requested_by_email, paid_at) VALUES (?,?,'paid',?,?,0,?,?,?,?, datetime('now'))")
        .run(req.company.id, p.id, `p4dsu_free_${p.id}_${Date.now()}`, companyCurrency(req.company.id) || 'NGN', notes, phone, req.user.name, req.user.email).lastInsertRowid;
      setupBooked(db.prepare('SELECT * FROM setup_packages WHERE id = ?').get(id), 0, null);
      return res.json({ booked: true, ...setupView(req, p) });
    }
    requireAdmin(req, 'buy the set-up package'); // paying needs Paystack switched on
    const currency = checkoutCurrency(req.company.id);
    const amount = setupPrices()[currency];
    const reference = `p4dsu_${p.id}_${Date.now()}`;
    db.prepare('INSERT INTO setup_packages (company_id, project_id, reference, currency, amount, notes, contact_phone, requested_by, requested_by_email) VALUES (?,?,?,?,?,?,?,?,?)').run(
      req.company.id, p.id, reference, currency, amount, notes, phone, req.user.name, req.user.email
    );
    const t = await paystack('POST', '/transaction/initialize', {
      email: req.user.email,
      amount: toMinor(amount),
      currency,
      reference,
      callback_url: `${base(req)}/projects/${p.id}/setup`,
      metadata: {
        kind: 'setup',
        project_id: p.id,
        company_id: req.company.id,
        custom_fields: [
          { display_name: 'Item', variable_name: 'item', value: 'Set-up package' },
          { display_name: 'Project', variable_name: 'project', value: p.name },
        ],
      },
    });
    db.prepare('INSERT INTO payments (company_id, reference, plan, interval, currency, amount, status) VALUES (?,?,?,?,?,?,?)').run(req.company.id, reference, SETUP_KEY, 'once', currency, amount, 'pending');
    res.json({ url: t.authorization_url, reference });
  })
);

addonsRouter.post(
  '/projects/:id/setup/verify',
  wrap(async (req, res) => {
    const p = ownProject(req);
    const reference = String(req.body?.reference || '');
    const s = db.prepare('SELECT * FROM setup_packages WHERE reference = ? AND project_id = ?').get(reference, p.id);
    if (!s) throw new HttpError(404, 'Payment not found.');
    if (s.status === 'pending') {
      const v = await verifyTransaction(reference, 'setup');
      if (!v.ok) return res.json({ ok: false, message: v.message, ...setupView(req, p) });
      applySetup(v.t);
    }
    res.json({ ok: true, ...setupView(req, p) });
  })
);

/** Projects whose set-up package is paid and not finished: the platform team may work on them (see auth.js). */
export function setupProjectIds() {
  return db.prepare("SELECT DISTINCT project_id FROM setup_packages WHERE status IN ('paid', 'in_progress')").all().map((r) => r.project_id);
}

// ---------- platform admin

export const addonsAdminRouter = express.Router();
addonsAdminRouter.use((req, _res, next) => (isPlatformAdmin(req.user) ? next() : next(new HttpError(403, 'Not allowed.'))));

addonsAdminRouter.get('/setup-packages', (req, res) => {
  const rows = db
    .prepare(
      `SELECT s.*, p.name AS project_name, c.name AS company_name FROM setup_packages s JOIN projects p ON p.id = s.project_id JOIN companies c ON c.id = s.company_id
        WHERE s.status != 'pending' ORDER BY (s.status IN ('paid', 'in_progress')) DESC, s.id DESC LIMIT 200`
    )
    .all();
  res.json({ packages: rows.map((r) => ({ ...setupOut(r), project_id: r.project_id, project_name: r.project_name, company_name: r.company_name, requested_by_email: r.requested_by_email, contact_phone: r.contact_phone })) });
});

addonsAdminRouter.put(
  '/setup-packages/:sid',
  wrap(async (req, res) => {
    const s = db.prepare('SELECT * FROM setup_packages WHERE id = ?').get(req.params.sid);
    if (!s || s.status === 'pending') throw new HttpError(404, 'Not found');
    const action = req.body?.action;
    const note = String(req.body?.note || '').trim().slice(0, 2000) || null;
    if (action === 'start' && s.status === 'paid') {
      db.prepare("UPDATE setup_packages SET status = 'in_progress', started_at = datetime('now'), admin_note = COALESCE(?, admin_note) WHERE id = ?").run(note, s.id);
    } else if (action === 'done' && ['paid', 'in_progress'].includes(s.status)) {
      db.prepare("UPDATE setup_packages SET status = 'done', done_at = datetime('now'), admin_note = COALESCE(?, admin_note) WHERE id = ?").run(note, s.id);
      const p = db.prepare('SELECT name FROM projects WHERE id = ?').get(s.project_id);
      if (s.requested_by_email) {
        sendMail({
          to: s.requested_by_email,
          subject: `Set-up complete: ${p.name}`,
          text: `Hello ${s.requested_by},\n\nWe've finished setting up ${p.name} in Proj4D.${note ? `\n\n${note}` : ''}\n\nOur team no longer has access to the project. Open it here: ${base(req)}/projects/${s.project_id}\n\nProj4D`,
        }).catch(() => {});
      }
    } else {
      throw new HttpError(400, 'That change is not possible for this package.');
    }
    const r = db.prepare('SELECT * FROM setup_packages WHERE id = ?').get(s.id);
    res.json({ package: setupOut(r) });
  })
);

/** Credits given by the platform admin (e.g. a goodwill credit or a refund). */
addonsAdminRouter.post('/companies/:cid/credits', (req, res) => {
  const n = Math.round(Number(req.body?.credits));
  if (!db.prepare('SELECT 1 FROM companies WHERE id = ?').get(req.params.cid)) throw new HttpError(404, 'Company not found');
  if (!n || Math.abs(n) > 1000) throw new HttpError(400, 'Enter a number of credits.');
  if (n < 0 && creditBalance(req.params.cid) + n < 0) throw new HttpError(400, 'That would take the balance below 0.');
  db.prepare("INSERT INTO programme_credits (company_id, change, reason, note) VALUES (?, ?, 'admin', ?)").run(req.params.cid, n, String(req.body?.note || '').trim().slice(0, 200) || 'Given by Proj4D');
  res.json({ balance: creditBalance(req.params.cid) });
});
