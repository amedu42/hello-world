// Cost control: a project's budget (cost lines), costs incurred (typed in, or priced material deliveries),
// value of work done from progress, forecast final cost and the cost S-curve.
// Admins see and manage everything; members can only record costs and see what they recorded.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import Papa from 'papaparse';
import { db, tx, PROGRESS_ORDER, UPLOAD_DIR } from './db.js';
import { companyProject, isPlatformAdmin, isProjectAdmin, projectScope } from './auth.js';
import { planOf, planWith } from './plans.js';
import { costCurrency, costCurrencyChoices, defaultCostCurrency, isCostCurrency } from './costCurrency.js';
import { formatMoney } from './currency.js';
import './materials.js'; // creates the materials tables this module extends (load order on a fresh database)
import { readXlsx } from './programme.js';
import { aiEnabled, describeAIError, extractBoqWithAI } from './ai.js';
import { renderApplicationPdf, renderCertificatePdf } from './valuationPdf.js';
import { notifyCostAlert } from './notifications.js';
import { appUrl, applicationSubmittedEmail, sendMail } from './mail.js';
import { appEvents } from './events.js';
import { brandingForProject } from './auth.js';
import { maybeSign, requireSaved, signaturesPublic, userSigner, voidSignatures, wantsSign } from './signatures.js';

// ------------------------------------------------------------------ schema
{
  const pcols = db.prepare('PRAGMA table_info(projects)').all().map((c) => c.name);
  if (!pcols.includes('cost_currency')) db.exec("ALTER TABLE projects ADD COLUMN cost_currency TEXT NOT NULL DEFAULT 'NGN'");
  const mcols = db.prepare('PRAGMA table_info(materials)').all().map((c) => c.name);
  if (!mcols.includes('unit_price')) db.exec('ALTER TABLE materials ADD COLUMN unit_price REAL');
  if (!mcols.includes('cost_line_id')) db.exec('ALTER TABLE materials ADD COLUMN cost_line_id INTEGER');
  const mvcols = db.prepare('PRAGMA table_info(material_movements)').all().map((c) => c.name);
  if (!mvcols.includes('unit_price')) db.exec('ALTER TABLE material_movements ADD COLUMN unit_price REAL'); // price when delivered
  if (!pcols.includes('cost_share_certificates')) db.exec('ALTER TABLE projects ADD COLUMN cost_share_certificates INTEGER NOT NULL DEFAULT 0');
  const acols = db.prepare('PRAGMA table_info(activities)').all().map((c) => c.name);
  if (!acols.includes('variation_id')) db.exec('ALTER TABLE activities ADD COLUMN variation_id INTEGER'); // task added for / linked to a variation
  if (!pcols.includes('cost_self_certify')) db.exec('ALTER TABLE projects ADD COLUMN cost_self_certify INTEGER NOT NULL DEFAULT 0'); // we are the certifier (consultants)
}
db.exec(`
CREATE TABLE IF NOT EXISTS cost_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'overall',     -- section: follows a programme section | overall: follows overall progress | contingency
  section TEXT,
  budget REAL NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_cost_lines_project ON cost_lines(project_id, sort_order);
CREATE TABLE IF NOT EXISTS costs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  line_id INTEGER REFERENCES cost_lines(id) ON DELETE SET NULL,
  date TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'other',
  description TEXT NOT NULL,
  amount REAL NOT NULL,
  supplier TEXT,
  reference TEXT,
  receipt_filename TEXT,
  recorded_by TEXT,
  user_id INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_costs_project_date ON costs(project_id, date);
-- Payment applications: the contractor values the work and applies for payment; the certifier (client's QS /
-- consultant) certifies, possibly a different amount. All money figures are cumulative to date.
CREATE TABLE IF NOT EXISTS payment_applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  date TEXT NOT NULL,                        -- work valued up to this date
  status TEXT NOT NULL DEFAULT 'draft',      -- draft | submitted | certified | paid
  retention_pct REAL NOT NULL DEFAULT 5,
  mos REAL NOT NULL DEFAULT 0,               -- materials on site
  advance REAL NOT NULL DEFAULT 0,           -- advance payment recovered to date
  other_ded REAL NOT NULL DEFAULT 0,         -- other deductions / withholdings to date
  other_note TEXT,
  gross REAL, retention REAL, net REAL, previous REAL, amount_due REAL,   -- applied, frozen on submit
  notes TEXT,
  prepared_by TEXT, submitted_at TEXT, submitted_by TEXT,
  cert_retention_pct REAL, cert_mos REAL, cert_advance REAL, cert_other_ded REAL, cert_other_note TEXT,
  cert_gross REAL, cert_retention REAL, cert_net REAL, cert_previous REAL, cert_due REAL,
  cert_by TEXT, cert_org TEXT, cert_date TEXT, cert_method TEXT,          -- portal | recorded | self
  cert_notes TEXT, cert_file TEXT, cert_file_name TEXT, certified_at TEXT,
  paid_amount REAL, paid_date TEXT, payment_ref TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(project_id, number)
);
CREATE TABLE IF NOT EXISTS payment_application_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id INTEGER NOT NULL REFERENCES payment_applications(id) ON DELETE CASCADE,
  line_id INTEGER,
  name TEXT NOT NULL,
  budget REAL NOT NULL DEFAULT 0,
  progress REAL,                             -- recorded progress when the application was prepared
  pct REAL NOT NULL DEFAULT 0,               -- % applied for
  cert_pct REAL,                             -- % certified
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_pai ON payment_application_items(application_id, sort_order);
`);
if (!db.prepare('PRAGMA table_info(cost_lines)').all().some((c) => c.name === 'variation_id')) db.exec('ALTER TABLE cost_lines ADD COLUMN variation_id INTEGER'); // kind = 'variation'
// Once: projects outside Nigeria still on the old naira default, with no figures yet, move to the company's own currency
// (naira is now a choice for everyone, so the default would otherwise read as chosen).
db.exec("CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, ran_at TEXT DEFAULT (datetime('now')))");
if (!db.prepare("SELECT 1 FROM migrations WHERE name = 'cost_currency_own'").get()) {
  tx(() => {
    const rows = db
      .prepare(`SELECT p.id, p.company_id FROM projects p JOIN companies c ON c.id = p.company_id
                WHERE p.cost_currency = 'NGN' AND c.in_nigeria = 0 AND COALESCE(c.country, '') != 'NG'
                  AND NOT EXISTS (SELECT 1 FROM cost_lines l WHERE l.project_id = p.id) AND NOT EXISTS (SELECT 1 FROM costs k WHERE k.project_id = p.id)`)
      .all();
    for (const r of rows) db.prepare('UPDATE projects SET cost_currency = ? WHERE id = ?').run(defaultCostCurrency(r.company_id), r.id);
    db.prepare("INSERT INTO migrations (name) VALUES ('cost_currency_own')").run();
  });
}

export const CATEGORIES = { labour: 'Labour', materials: 'Materials', plant: 'Plant and equipment', subcontract: 'Subcontract', overheads: 'Site overheads', other: 'Other' };

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !isNaN(Date.parse(d));
const clean = (v, max = 160) => (v == null ? null : String(v).trim().replace(/\s+/g, ' ').slice(0, max) || null);
const money = (v) => {
  if (v === '' || v == null) return null;
  const n = Number(String(v).replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};
const r2 = (n) => Math.round(n * 100) / 100;
const r1 = (n) => Math.round(n * 10) / 10;
const today = () => new Date().toISOString().slice(0, 10);
const DAY = 86400000;
const addDays = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
const isAdmin = (req) => isProjectAdmin(req); // global admins, and project admins on this request's project

/** The project, checked for access and for the plan (the owner company's plan, also for the remote PM team). */
function costProject(req, id) {
  const p = companyProject(req, id);
  if (!isPlatformAdmin(req.user) && !planOf(p.company_id).features.costs) {
    const e = new HttpError(402, `Cost control is included in the ${planWith('costs')?.name || 'Professional'} plan and above. Upgrade to track budgets and costs.`);
    e.code = 'upgrade';
    throw e;
  }
  return p;
}
function requireCostAdmin(req) {
  if (!isAdmin(req)) throw new HttpError(403, 'Only admins can see and change budgets and cost totals.');
}
function lineFor(projectId, id) {
  if (id == null || id === '') return null;
  const l = db.prepare('SELECT * FROM cost_lines WHERE id = ? AND project_id = ?').get(id, projectId);
  if (!l) throw new HttpError(400, 'Choose a budget line from this project.');
  return l.id;
}
function costFor(req, cid) {
  const c = db
    .prepare(`SELECT c.* FROM costs c JOIN projects p ON p.id = c.project_id WHERE c.id = ? AND ${projectScope(req).sql}`)
    .get(cid, ...projectScope(req).params);
  if (!c) throw new HttpError(404, 'Cost not found');
  costProject(req, c.project_id);
  if (!isAdmin(req) && c.user_id !== req.user.id) throw new HttpError(403, 'You can only change costs you recorded.');
  return { ...c };
}

// ------------------------------------------------------------------ calculations

/** Activity-level planned % at a date: straight line from start to finish. null when the activity has no dates. */
function plannedPct(a, date) {
  if (!a.start_date || !a.end_date) return null;
  if (date < a.start_date) return 0;
  if (date >= a.end_date) return 100;
  const span = Math.max(1, (Date.parse(a.end_date) - Date.parse(a.start_date)) / DAY + 1);
  return Math.min(100, (((Date.parse(date) - Date.parse(a.start_date)) / DAY + 1) / span) * 100);
}
const weighted = (acts, pctOf) => {
  let w = 0, wp = 0;
  for (const a of acts) {
    const p = pctOf(a);
    if (p == null) continue;
    w += a.weight;
    wp += a.weight * p;
  }
  return w ? wp / w : null;
};

/** For each line: the activities whose progress it follows (empty for contingency). */
function lineActivities(lines, acts) {
  const out = new Map();
  for (const l of lines) {
    if (l.kind === 'contingency') out.set(l.id, []);
    else if (l.kind === 'variation') out.set(l.id, acts.filter((a) => a.variation_id != null && a.variation_id === l.variation_id));
    else if (l.kind === 'section') out.set(l.id, acts.filter((a) => (a.section || '').toLowerCase() === (l.section || '').toLowerCase()));
    else out.set(l.id, acts);
  }
  return out;
}

/** Every cost entry: typed-in costs plus priced material deliveries. */
function allCosts(projectId, upTo = null) {
  const manual = db
    .prepare(`SELECT * FROM costs WHERE project_id = ? ${upTo ? 'AND date <= ?' : ''} ORDER BY date DESC, id DESC`)
    .all(...(upTo ? [projectId, upTo] : [projectId]))
    .map((c) => ({ ...c, source: 'manual' }));
  const deliveries = db
    .prepare(
      `SELECT mm.id, mm.date, mm.quantity, mm.supplier, mm.reference, mm.recorded_by, COALESCE(mm.unit_price, m.unit_price) AS price,
              m.name, m.unit, m.cost_line_id AS line_id
       FROM material_movements mm JOIN materials m ON m.id = mm.material_id
       WHERE mm.project_id = ? AND mm.type = 'delivered' AND COALESCE(mm.unit_price, m.unit_price) IS NOT NULL ${upTo ? 'AND mm.date <= ?' : ''}`
    )
    .all(...(upTo ? [projectId, upTo] : [projectId]))
    .map((d) => ({
      id: `m${d.id}`,
      project_id: projectId,
      line_id: d.line_id,
      date: d.date,
      category: 'materials',
      description: `${d.name}: ${+d.quantity} ${d.unit} delivered`,
      amount: r2(d.quantity * d.price),
      supplier: d.supplier,
      reference: d.reference,
      recorded_by: d.recorded_by,
      source: 'material',
    }));
  return [...manual, ...deliveries].sort((a, b) => b.date.localeCompare(a.date) || String(b.id).localeCompare(String(a.id)));
}

/** Progress of every activity at each of the given dates (ascending), replayed from the daily reports. */
function progressHistory(projectId, dates) {
  const items = db
    .prepare(
      `SELECT date, activity_id, progress FROM progress_events WHERE project_id = ? ORDER BY ${PROGRESS_ORDER}` // daily reports and direct updates
    )
    .all(projectId);
  const state = new Map();
  const out = [];
  let i = 0;
  for (const d of dates) {
    while (i < items.length && items[i].date <= d) {
      state.set(items[i].activity_id, items[i].progress);
      i++;
    }
    out.push(new Map(state));
  }
  return out;
}

/** The whole cost picture for a project (admins only). */
export function costSummary(project, asOf = today()) {
  const lines = db.prepare('SELECT * FROM cost_lines WHERE project_id = ? ORDER BY sort_order, id').all(project.id).map((l) => ({ ...l }));
  const acts = db.prepare('SELECT id, section, start_date, end_date, weight, progress, variation_id FROM activities WHERE project_id = ?').all(project.id).map((a) => ({ ...a }));
  const byLine = lineActivities(lines, acts);
  const costs = allCosts(project.id);
  const spent = new Map();
  let unallocated = 0;
  for (const c of costs) {
    if (c.date > asOf) continue;
    if (c.line_id != null && lines.some((l) => l.id === c.line_id)) spent.set(c.line_id, (spent.get(c.line_id) || 0) + c.amount);
    else unallocated += c.amount;
  }

  const rows = lines.map((l) => {
    const la = byLine.get(l.id);
    const omission = l.kind === 'variation' && l.budget < 0; // an omission reduces the contract as soon as it's agreed
    const progress = l.kind === 'contingency' ? null : omission ? 100 : weighted(la, (a) => a.progress) ?? 0;
    const planned = l.kind === 'contingency' ? null : weighted(la, (a) => plannedPct(a, asOf));
    const cost = r2(spent.get(l.id) || 0);
    const value = l.kind === 'contingency' ? null : r2((l.budget * progress) / 100);
    // Forecast final cost: what's spent plus the budget for the work still to do. Savings only count once the work is
    // complete, so costs not yet recorded never make a line look cheaper than its budget. Contingency: what's been drawn.
    const forecast =
      l.kind === 'contingency' ? cost : omission ? r2(l.budget + cost) : progress >= 100 ? cost : r2(Math.max(l.budget, cost + Math.max(0, l.budget - value)));
    const variance = r2(l.budget - forecast);
    // over: already spent more than the budget · forecast: heading over · watch: spending faster than the work
    let status = 'ok';
    if (omission) status = cost > 0 ? 'watch' : 'ok';
    else if (cost > l.budget * 1.001) status = 'over';
    else if (l.kind !== 'contingency' && forecast > l.budget * 1.001 && l.budget > 0) status = 'forecast';
    else if (value != null && cost > value * 1.05 && cost - value > l.budget * 0.02) status = 'watch';
    return {
      ...l,
      activity_count: la.length,
      progress: progress == null ? null : r1(progress),
      planned: planned == null ? null : r1(planned),
      cost,
      value,
      forecast,
      variance,
      status,
    };
  });

  const work = rows.filter((r) => r.kind !== 'contingency');
  const cont = rows.filter((r) => r.kind === 'contingency');
  const sum = (arr, k) => r2(arr.reduce((s, r) => s + (r[k] || 0), 0));
  const budget = sum(rows, 'budget');
  const workBudget = sum(work, 'budget');
  const cost = r2(sum(rows, 'cost') + unallocated);
  const value = sum(work, 'value');
  const plannedValue = r2(work.reduce((s, r) => s + (r.planned == null ? 0 : (r.budget * r.planned) / 100), 0));
  const forecast = r2(sum(rows, 'forecast') + unallocated);
  const vars = rows.filter((r) => r.kind === 'variation');
  const totals = {
    budget,
    original_budget: r2(budget - sum(vars, 'budget')),
    variations: sum(vars, 'budget'),
    variation_count: vars.length,
    work_budget: workBudget,
    contingency: sum(cont, 'budget'),
    contingency_used: sum(cont, 'cost'),
    planned_value: plannedValue,
    value,
    cost,
    unallocated: r2(unallocated),
    forecast,
    variance: r2(budget - forecast),
    progress: workBudget ? r1((value / workBudget) * 100) : null,
    spent_pct: budget ? r1((cost / budget) * 100) : null,
  };

  // Cost S-curve: planned value over the programme, value earned and actual cost to date.
  const starts = acts.map((a) => a.start_date).filter(Boolean).sort();
  const ends = acts.map((a) => a.end_date).filter(Boolean).sort();
  const firstCost = costs.length ? costs[costs.length - 1].date : null;
  const start = [project.start_date, starts[0], firstCost].filter(Boolean).sort()[0] || null;
  const finish = [project.end_date, ends[ends.length - 1]].filter(Boolean).sort().pop() || null;
  let curve = [];
  if (start) {
    const last = [finish, asOf].filter(Boolean).sort().pop();
    const span = Math.max(1, (Date.parse(last) - Date.parse(start)) / DAY);
    const step = Math.max(1, Math.round(span / 48));
    const dates = [];
    for (let d = addDays(start, -1); d < last; d = addDays(d, step)) dates.push(d);
    dates.push(last);
    if (!dates.includes(asOf) && asOf > start) dates.push(asOf);
    dates.sort();
    const hist = progressHistory(project.id, dates);
    const costsAsc = [...costs].sort((a, b) => a.date.localeCompare(b.date));
    let ci = 0, running = 0;
    curve = dates.map((d, i) => {
      while (ci < costsAsc.length && costsAsc[ci].date <= d) running += costsAsc[ci++].amount;
      const st = hist[i];
      const pv = work.reduce((s, l) => {
        const p = weighted(byLine.get(l.id), (a) => plannedPct(a, d));
        return s + (p == null ? 0 : (l.budget * p) / 100);
      }, 0);
      const ev = work.reduce((s, l) => s + (l.budget * (weighted(byLine.get(l.id), (a) => st.get(a.id) ?? 0) ?? 0)) / 100, 0);
      const past = d <= asOf;
      return { date: d, planned: r2(pv), value: past ? r2(ev) : null, cost: past ? r2(running) : null };
    });
    if (!acts.some((a) => a.start_date && a.end_date)) curve = curve.map((c) => ({ ...c, planned: null }));
  }

  return { currency: costCurrency(project), as_of: asOf, lines: rows, totals, curve };
}

/** Lines to start a budget from: one per programme section, plus preliminaries and contingency. */
function suggestedLines(projectId) {
  const sections = db
    .prepare("SELECT section, MIN(sort_order) o FROM activities WHERE project_id = ? AND COALESCE(section, '') != '' GROUP BY lower(section) ORDER BY o")
    .all(projectId)
    .map((r) => r.section);
  const hasPrelims = sections.some((s) => /^preliminar/i.test(s));
  return [
    ...(hasPrelims ? [] : [{ name: 'Preliminaries', kind: 'overall', section: null, budget: 0 }]),
    ...sections.map((s) => ({ name: s, kind: 'section', section: s, budget: 0 })),
    { name: 'Contingency', kind: 'contingency', section: null, budget: 0 },
  ];
}

/** Programme sections, for linking lines. */
const sectionsOf = (projectId) =>
  db
    .prepare("SELECT section, COUNT(*) n FROM activities WHERE project_id = ? AND COALESCE(section, '') != '' GROUP BY lower(section) ORDER BY MIN(sort_order)")
    .all(projectId)
    .map((r) => ({ name: r.section, activities: r.n }));

function readLine(projectId, b) {
  const name = clean(b.name, 120);
  if (!name) throw new HttpError(400, 'Give the budget line a name.');
  const kind = ['section', 'overall', 'contingency'].includes(b.kind) ? b.kind : 'overall';
  let section = null;
  if (kind === 'section') {
    section = clean(b.section, 160);
    if (!section || !sectionsOf(projectId).some((s) => s.name.toLowerCase() === section.toLowerCase())) throw new HttpError(400, `Choose a programme section for “${name}”.`);
  }
  const budget = money(b.budget);
  if (budget == null || Number.isNaN(budget) || budget < 0) throw new HttpError(400, `Enter a budget for “${name}” (0 or more).`);
  return { name, kind, section, budget };
}

// ------------------------------------------------------------------ BOQ import (Excel / CSV)
const AMOUNT = /^(amount|total|total amount|value|sum|cost|budget|total cost|amount \(.*\)|total \(.*\)|price|contract sum)$/i;
const DESC = /^(description|item|items|element|section|bill|name|trade|work|works|bill description|description of work|particulars)$/i;

function linesFromRows(rows) {
  let hi = -1, di = -1, ai = -1;
  for (let i = 0; i < Math.min(rows.length, 25) && hi < 0; i++) {
    const r = rows[i].map((c) => String(c ?? '').trim());
    // Prefer a real description column over an item-number column ("Item", "No.").
    const cands = r.map((c, j) => (DESC.test(c) ? j : -1)).filter((j) => j >= 0);
    const texty = (j) => rows.slice(i + 1, i + 40).filter((row) => /[a-z]{3}/i.test(String(row[j] ?? ''))).length;
    const d = cands.sort((a, b) => texty(b) - texty(a))[0] ?? -1;
    // the rightmost amount-like column (BOQs often have rate then amount)
    let a = -1;
    r.forEach((c, j) => AMOUNT.test(c) && (a = j));
    if (d >= 0 && a >= 0) [hi, di, ai] = [i, d, a];
  }
  if (hi < 0) return null;
  const out = [];
  for (const r of rows.slice(hi + 1)) {
    const name = clean(r[di], 120);
    const amt = money(r[ai]);
    if (!name || amt == null || Number.isNaN(amt) || amt <= 0) continue;
    if (/^(grand )?total|^carried to|^sub-?total|^brought forward|^collection/i.test(name)) continue;
    out.push({ name, budget: amt });
  }
  return out;
}

/** BOQ files already uploaded to this project's AI programme generator. */
function programmeBoqs(projectId) {
  const row = db.prepare('SELECT files FROM programme_drafts WHERE project_id = ?').get(projectId);
  let files = [];
  try {
    files = JSON.parse(row?.files || '[]');
  } catch {}
  return files
    .filter((f) => f.kind === 'boq' && /\.(pdf|xlsx|xlsm|csv)$/i.test(f.original_name || '') && fs.existsSync(path.join(UPLOAD_DIR, f.filename)))
    .map((f) => ({ id: f.filename, name: f.original_name }));
}

const tmpUpload = multer({
  storage: multer.diskStorage({ destination: UPLOAD_DIR, filename: (_r, f, cb) => cb(null, `boq-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${path.extname(f.originalname).toLowerCase()}`) }),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
});
const receiptUpload = multer({
  storage: multer.diskStorage({ destination: UPLOAD_DIR, filename: (_r, f, cb) => cb(null, `receipt-${Date.now()}-${crypto.randomBytes(5).toString('hex')}${path.extname(f.originalname).toLowerCase()}`) }),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_r, f, cb) => cb(null, /^(image\/(jpeg|png)|application\/pdf)$/.test(f.mimetype)),
});
const removeFile = (name) => name && fs.rm(path.join(UPLOAD_DIR, name), { force: true }, () => {});

// ------------------------------------------------------------------ routes
export const costsRouter = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const lineNames = (projectId) => db.prepare('SELECT id, name, kind FROM cost_lines WHERE project_id = ? ORDER BY sort_order, id').all(projectId).map((l) => ({ ...l }));
const mine = (projectId, userId) =>
  db.prepare('SELECT * FROM costs WHERE project_id = ? AND user_id = ? ORDER BY date DESC, id DESC LIMIT 200').all(projectId, userId).map((c) => ({ ...c, source: 'manual' }));

costsRouter.get('/projects/:id/costs', (req, res) => {
  const p = costProject(req, req.params.id);
  const base = { project: { id: p.id, name: p.name, company_id: p.company_id }, currency: costCurrency(p), categories: CATEGORIES, lines: lineNames(p.id) };
  if (!isAdmin(req)) return res.json({ ...base, role: 'member', costs: mine(p.id, req.user.id) });
  const summary = costSummary(p);
  const materials = db
    .prepare('SELECT id, name, unit, unit_price, cost_line_id, active FROM materials WHERE project_id = ? ORDER BY active DESC, lower(name)')
    .all(p.id)
    .map((m) => ({ ...m, active: Boolean(m.active) }));
  res.json({
    ...base,
    role: 'admin',
    ...summary,
    costs: allCosts(p.id).slice(0, 500),
    sections: sectionsOf(p.id),
    suggested: summary.lines.length ? null : suggestedLines(p.id),
    materials,
    ...costCurrencyChoices(p),
    programme_boqs: programmeBoqs(p.id),
    ai: aiEnabled(),
    applications: applicationList(p.id),
    share_certificates: Boolean(p.cost_share_certificates),
    self_certify: Boolean(p.cost_self_certify),
    certifiers: certifiersOf(p.id).map((c) => ({ name: c.name, email: c.email })),
  });
});

// Budget: replace all lines at once (the budget editor saves the whole table).
costsRouter.put(
  '/projects/:id/cost-budget',
  wrap(async (req, res) => {
    const p = costProject(req, req.params.id);
    requireCostAdmin(req);
    const b = req.body || {};
    if (b.currency !== undefined) {
      if (!isCostCurrency(p, b.currency)) throw new HttpError(400, 'Choose a currency from the list.');
    }
    const incoming = (Array.isArray(b.lines) ? b.lines : []).filter((l) => l.kind !== 'variation'); // variation lines come from approved variations
    if (incoming.length > 300) throw new HttpError(400, 'A budget can have up to 300 lines. Combine some items into bill totals.');
    const rows = incoming.map((l) => ({ id: l.id ? Number(l.id) : null, ...readLine(p.id, l) }));
    tx(() => {
      if (b.currency) db.prepare('UPDATE projects SET cost_currency = ? WHERE id = ?').run(b.currency, p.id);
      const existing = new Set(db.prepare("SELECT id FROM cost_lines WHERE project_id = ? AND kind != 'variation'").all(p.id).map((r) => r.id));
      const keep = new Set();
      rows.forEach((r, i) => {
        if (r.id && existing.has(r.id)) {
          db.prepare('UPDATE cost_lines SET name = ?, kind = ?, section = ?, budget = ?, sort_order = ? WHERE id = ?').run(r.name, r.kind, r.section, r.budget, i, r.id);
          keep.add(r.id);
        } else {
          const id = db.prepare('INSERT INTO cost_lines (project_id, name, kind, section, budget, sort_order) VALUES (?,?,?,?,?,?)').run(p.id, r.name, r.kind, r.section, r.budget, i).lastInsertRowid;
          keep.add(Number(id));
        }
      });
      for (const id of existing) {
        if (keep.has(id)) continue;
        // Costs and materials on a removed line become unallocated, never deleted.
        db.prepare('UPDATE costs SET line_id = NULL WHERE line_id = ?').run(id);
        db.prepare('UPDATE materials SET cost_line_id = NULL WHERE cost_line_id = ?').run(id);
        db.prepare('DELETE FROM cost_lines WHERE id = ?').run(id);
      }
    });
    res.json({ ok: true });
  })
);

// Read budget lines from a BOQ or budget spreadsheet; returns them for review (nothing is saved).
costsRouter.post(
  '/projects/:id/cost-budget/import',
  tmpUpload.single('file'),
  wrap(async (req, res) => {
    try {
      const p = costProject(req, req.params.id);
      requireCostAdmin(req);
      // The file: uploaded now, or a BOQ already uploaded to the AI programme generator for this project.
      let filePath, name;
      if (req.file) [filePath, name] = [req.file.path, req.file.originalname];
      else if (req.body?.from_programme) {
        const f = programmeBoqs(p.id).find((x) => x.id === req.body.from_programme);
        if (!f) throw new HttpError(404, 'That BOQ is no longer in the programme generator.');
        [filePath, name] = [path.join(UPLOAD_DIR, f.id), f.name];
      } else throw new HttpError(400, 'Choose your BOQ: Excel (.xlsx), CSV or PDF.');
      const ext = path.extname(name).toLowerCase();
      let lines = null, method = 'columns', currency = null;
      if (ext === '.pdf') {
        if (!aiEnabled()) throw new HttpError(400, 'Reading PDF BOQs uses AI, which is not switched on for this server. Upload the BOQ as Excel or CSV instead.');
        try {
          const got = await extractBoqWithAI({ pdfPath: filePath });
          lines = got.lines;
          currency = isCostCurrency(p, got.currency) ? got.currency : null;
          method = 'ai';
        } catch (e) {
          throw new HttpError(502, `The AI couldn't read this BOQ: ${describeAIError(e)}`);
        }
        if (!lines.length) throw new HttpError(400, 'No bills or amounts were found in this PDF. Check it is the priced BOQ, or upload it as Excel.');
      } else {
        let sets;
        if (ext === '.xlsx' || ext === '.xlsm') sets = await readXlsx(filePath);
        else if (ext === '.csv' || ext === '.txt' || ext === '.tsv') sets = [Papa.parse(fs.readFileSync(filePath, 'utf8').trim(), { skipEmptyLines: true }).data];
        else throw new HttpError(400, 'Upload the BOQ or budget as Excel (.xlsx), CSV or PDF.');
        for (const rows of sets) {
          const got = linesFromRows(rows);
          if (got?.length && (!lines || got.length > lines.length)) lines = got;
        }
        if (!lines?.length) throw new HttpError(400, 'No budget lines found. The sheet needs a description column (e.g. “Description”) and an amount column (e.g. “Amount” or “Total”).');
      }
      const sections = sectionsOf(p.id);
      const out = lines.slice(0, 300).map((l) => {
        const s = sections.find((x) => x.name.toLowerCase() === l.name.toLowerCase());
        return s ? { ...l, kind: 'section', section: s.name } : { ...l, kind: /contingenc/i.test(l.name) ? 'contingency' : 'overall', section: null };
      });
      res.json({ lines: out, method, currency, truncated: lines.length > 300, total: r2(out.reduce((s, l) => s + l.budget, 0)) });
    } finally {
      if (req.file) removeFile(req.file.filename);
    }
  })
);

// Material prices: deliveries in the materials register become costs automatically.
costsRouter.put('/projects/:id/cost-materials', (req, res) => {
  const p = costProject(req, req.params.id);
  requireCostAdmin(req);
  const items = Array.isArray(req.body?.materials) ? req.body.materials : [];
  tx(() => {
    for (const it of items) {
      const m = db.prepare('SELECT * FROM materials WHERE id = ? AND project_id = ?').get(it.id, p.id);
      if (!m) continue;
      const price = money(it.unit_price);
      if (Number.isNaN(price) || (price != null && price < 0)) throw new HttpError(400, `Enter a valid unit price for ${m.name}.`);
      const line = lineFor(p.id, it.cost_line_id);
      db.prepare('UPDATE materials SET unit_price = ?, cost_line_id = ? WHERE id = ?').run(price, line, m.id);
      // Deliveries recorded before a price was set take this price; later price changes don't rewrite history.
      if (price != null) db.prepare("UPDATE material_movements SET unit_price = ? WHERE material_id = ? AND type = 'delivered' AND unit_price IS NULL").run(price, m.id);
    }
  });
  res.json({ ok: true });
});

function readCost(req, projectId, b) {
  const date = isDate(b.date) ? b.date : null;
  if (!date) throw new HttpError(400, 'Enter the date of the cost.');
  const description = clean(b.description, 200);
  if (!description) throw new HttpError(400, 'Describe what the cost is for.');
  const amount = money(b.amount);
  if (amount == null || Number.isNaN(amount) || amount <= 0) throw new HttpError(400, 'Enter an amount greater than 0.');
  if (amount > 1e13) throw new HttpError(400, 'That amount is too large.');
  const category = CATEGORIES[b.category] ? b.category : 'other';
  return { date, description, amount, category, line_id: lineFor(projectId, b.line_id), supplier: clean(b.supplier, 120), reference: clean(b.reference, 80) };
}

costsRouter.post(
  '/projects/:id/costs',
  receiptUpload.single('receipt'),
  wrap(async (req, res) => {
    try {
      const p = costProject(req, req.params.id);
      const v = readCost(req, p.id, req.body || {});
      const id = db
        .prepare('INSERT INTO costs (project_id, line_id, date, category, description, amount, supplier, reference, receipt_filename, recorded_by, user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .run(p.id, v.line_id, v.date, v.category, v.description, v.amount, v.supplier, v.reference, req.file?.filename || null, req.user.name, req.user.id).lastInsertRowid;
      res.status(201).json({ ok: true, id: Number(id) });
      checkCostAlerts(p.id, req.user);
    } catch (e) {
      if (req.file) removeFile(req.file.filename);
      throw e;
    }
  })
);

costsRouter.put(
  '/costs/:cid',
  receiptUpload.single('receipt'),
  wrap(async (req, res) => {
    try {
      const c = costFor(req, req.params.cid);
      const v = readCost(req, c.project_id, req.body || {});
      let receipt = c.receipt_filename;
      if (req.file || req.body?.remove_receipt === '1') {
        removeFile(c.receipt_filename);
        receipt = req.file?.filename || null;
      }
      db.prepare('UPDATE costs SET line_id = ?, date = ?, category = ?, description = ?, amount = ?, supplier = ?, reference = ?, receipt_filename = ? WHERE id = ?').run(
        v.line_id, v.date, v.category, v.description, v.amount, v.supplier, v.reference, receipt, c.id
      );
      res.json({ ok: true });
      checkCostAlerts(c.project_id, req.user);
    } catch (e) {
      if (req.file) removeFile(req.file.filename);
      throw e;
    }
  })
);

costsRouter.delete('/costs/:cid', (req, res) => {
  const c = costFor(req, req.params.cid);
  db.prepare('DELETE FROM costs WHERE id = ?').run(c.id);
  removeFile(c.receipt_filename);
  res.json({ ok: true });
});

costsRouter.get('/costs/:cid/receipt', (req, res) => {
  const c = costFor(req, req.params.cid);
  if (!c.receipt_filename) throw new HttpError(404, 'No receipt');
  res.set('Cache-Control', 'private, max-age=86400');
  res.sendFile(path.join(UPLOAD_DIR, c.receipt_filename));
});


// ================================================================== payment applications and certificates
// The contractor prepares a payment application (value of work per budget line, materials on site, retention and
// deductions, all cumulative to date) and submits it. The certifier (the client's QS / consultant) certifies it,
// possibly for a different amount: in the client portal, or the contractor records the certifier's certificate.
// Companies that are themselves the certifier on a project can certify directly ("We certify on this project").
// The next application deducts what was actually certified before.

const r4 = (n) => Math.round(n * 10000) / 10000;
const num0 = (v) => {
  const n = money(v);
  return n == null || Number.isNaN(n) ? 0 : n;
};

/** Gross, retention, net, previous and due from items and adjustments. which: 'applied' | 'cert'. */
function figures(a, items, which) {
  const c = which === 'cert';
  const pctOf = (i) => (c ? i.cert_pct ?? i.pct : i.pct);
  const mos = c ? a.cert_mos ?? a.mos : a.mos;
  const work = items.reduce((s, i) => s + (i.budget * pctOf(i)) / 100, 0);
  const gross = r2(work + mos);
  const retPct = c ? a.cert_retention_pct ?? a.retention_pct : a.retention_pct;
  const retention = r2((gross * retPct) / 100);
  const advance = c ? a.cert_advance ?? a.advance : a.advance;
  const other = c ? a.cert_other_ded ?? a.other_ded : a.other_ded;
  const net = r2(gross - retention - advance - other);
  const prev = db
    .prepare("SELECT cert_net FROM payment_applications WHERE project_id = ? AND status IN ('certified','paid') AND number < ? ORDER BY number DESC LIMIT 1")
    .get(a.project_id, a.number);
  const previous = prev ? r2(prev.cert_net) : 0;
  return { work: r2(work), mos, gross, retention_pct: retPct, retention, advance, other, net, previous, due: r2(net - previous) };
}

export function loadApplication(id) {
  const a = db.prepare('SELECT * FROM payment_applications WHERE id = ?').get(id);
  if (!a) return null;
  const items = db
    .prepare('SELECT * FROM payment_application_items WHERE application_id = ? ORDER BY sort_order, id')
    .all(a.id)
    .map((i) => ({ ...i, value: r2((i.budget * i.pct) / 100), cert_value: i.cert_pct == null ? null : r2((i.budget * i.cert_pct) / 100) }));
  // Drafts are live; submitted applications use the frozen applied figures.
  const applied = a.status === 'draft' ? figures(a, items, 'applied') : { work: r2(a.gross - a.mos), mos: a.mos, gross: a.gross, retention_pct: a.retention_pct, retention: a.retention, advance: a.advance, other: a.other_ded, net: a.net, previous: a.previous, due: a.amount_due };
  const certified = ['certified', 'paid'].includes(a.status)
    ? { work: r2(a.cert_gross - a.cert_mos), mos: a.cert_mos, gross: a.cert_gross, retention_pct: a.cert_retention_pct, retention: a.cert_retention, advance: a.cert_advance, other: a.cert_other_ded, net: a.cert_net, previous: a.cert_previous, due: a.cert_due }
    : null;
  return { ...a, items, applied, certified, signatures: { ...signaturesPublic('application', a.id), ...Object.fromEntries(Object.entries(signaturesPublic('certificate', a.id)).map(([k, v]) => [`cert_${k}`, v])) } };
}

const summaryOf = (a) => ({
  id: a.id, number: a.number, date: a.date, status: a.status,
  applied_gross: a.applied.gross, applied_due: a.applied.due,
  cert_gross: a.certified?.gross ?? null, cert_due: a.certified?.due ?? null, cert_retention: a.certified?.retention ?? null,
  cert_by: a.cert_by, cert_org: a.cert_org, cert_date: a.cert_date, cert_method: a.cert_method, has_cert_file: Boolean(a.cert_file),
  submitted_at: a.submitted_at, paid_amount: a.paid_amount, paid_date: a.paid_date,
});

/** All applications of a project (newest first). */
export function applicationList(projectId, { certifiedOnly = false, upTo = null, includeDrafts = true } = {}) {
  const where = certifiedOnly ? "AND status IN ('certified','paid')" : includeDrafts ? '' : "AND status != 'draft'";
  return db
    .prepare(`SELECT id FROM payment_applications WHERE project_id = ? ${where} ${upTo ? 'AND date <= ?' : ''} ORDER BY number DESC`)
    .all(...(upTo ? [projectId, upTo] : [projectId]))
    .map((r) => summaryOf(loadApplication(r.id)));
}

/** Payment position from certified figures (dashboard, reports and the client portal). */
export function paymentPosition(projectId, upTo = null) {
  const list = applicationList(projectId, { certifiedOnly: true, upTo });
  const latest = list[0];
  const worksValue = r2(db.prepare("SELECT COALESCE(SUM(budget), 0) b FROM cost_lines WHERE project_id = ? AND kind != 'contingency'").get(projectId).b);
  const certifiedDue = r2(list.reduce((s, v) => s + v.cert_due, 0));
  const paid = r2(list.reduce((s, v) => s + (v.paid_amount || 0), 0));
  const pending = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(amount_due), 0) s FROM payment_applications WHERE project_id = ? AND status = 'submitted'").get(projectId);
  return {
    works_value: worksValue,
    certificates: list.length,
    gross_certified: latest ? latest.cert_gross : 0,
    retention_held: latest ? latest.cert_retention : 0,
    certified_due: certifiedDue,
    paid,
    outstanding: r2(certifiedDue - paid),
    awaiting: { count: pending.n, amount: r2(pending.s) },
    list,
  };
}

/** The client's certifiers on a project (client portal users with the certifier role). */
export function certifiersOf(projectId) {
  try {
    return db
      .prepare("SELECT cu.* FROM project_clients pc JOIN client_users cu ON cu.id = pc.client_user_id WHERE pc.project_id = ? AND pc.role = 'certifier'")
      .all(projectId)
      .map((c) => ({ ...c }));
  } catch {
    return []; // portal tables not created yet
  }
}

function applicationFor(req, aid) {
  const row = db
    .prepare(`SELECT a.id, a.project_id FROM payment_applications a JOIN projects p ON p.id = a.project_id WHERE a.id = ? AND ${projectScope(req).sql}`)
    .get(aid, ...projectScope(req).params);
  if (!row) throw new HttpError(404, 'Payment application not found');
  const p = costProject(req, row.project_id);
  requireCostAdmin(req);
  return { a: loadApplication(row.id), p };
}

/** Adjustments (materials on site, retention, deductions) from a request body, falling back to `base`. */
function readAdjust(b, base, prefix = '') {
  const pick = (k, dflt) => (b[k] === undefined ? dflt : b[k]);
  const ret = Number(pick('retention_pct', base[`${prefix}retention_pct`] ?? base.retention_pct));
  if (!(ret >= 0 && ret <= 20)) throw new HttpError(400, 'Retention must be between 0% and 20%.');
  const vals = {
    retention_pct: ret,
    mos: num0(pick('mos', base[`${prefix}mos`] ?? base.mos)),
    advance: num0(pick('advance', base[`${prefix}advance`] ?? base.advance)),
    other_ded: num0(pick('other_ded', base[`${prefix}other_ded`] ?? base.other_ded)),
    other_note: b.other_note === undefined ? base[`${prefix}other_note`] ?? base.other_note : clean(b.other_note, 200),
  };
  if (vals.mos < 0 || vals.advance < 0 || vals.other_ded < 0) throw new HttpError(400, 'Amounts cannot be negative.');
  return vals;
}
const readPct = (v) => {
  const n = Number(v);
  if (!(n >= 0 && n <= 100)) throw new HttpError(400, 'Each line must be between 0% and 100%.');
  return r4(n);
};

costsRouter.post('/projects/:id/applications', (req, res) => {
  const p = costProject(req, req.params.id);
  requireCostAdmin(req);
  const id = createApplicationDraft(p, { date: isDate(req.body?.date) ? req.body.date : today(), preparedBy: req.user.name });
  res.status(201).json(loadApplication(id));
});

/** A draft payment application valued from the recorded progress (also made by the done-for-you services queue). */
export function createApplicationDraft(p, { date, preparedBy }) {
  if (db.prepare("SELECT 1 FROM payment_applications WHERE project_id = ? AND status IN ('draft','submitted')").get(p.id)) {
    throw new HttpError(409, 'There is already an application in draft or awaiting certification. Finish that one first.');
  }
  const lines = db.prepare("SELECT * FROM cost_lines WHERE project_id = ? AND kind != 'contingency' ORDER BY sort_order, id").all(p.id);
  if (!lines.length) throw new HttpError(400, 'Set up the budget first: applications value the work on each budget line.');
  const last = db.prepare('SELECT * FROM payment_applications WHERE project_id = ? ORDER BY number DESC LIMIT 1').get(p.id);
  // Start from the recorded progress, never below what was certified (or applied for) last time.
  const lastItems = last ? new Map(db.prepare('SELECT line_id, pct, cert_pct FROM payment_application_items WHERE application_id = ?').all(last.id).map((i) => [i.line_id, i.cert_pct ?? i.pct])) : new Map();
  const prog = new Map(costSummary(p, date).lines.map((l) => [l.id, l.progress ?? 0]));
  return tx(() => {
    const aid = db
      .prepare('INSERT INTO payment_applications (project_id, number, date, retention_pct, advance, other_ded, prepared_by) VALUES (?,?,?,?,?,?,?)')
      .run(p.id, (last?.number || 0) + 1, date, last ? last.cert_retention_pct ?? last.retention_pct : 5, last ? last.cert_advance ?? last.advance : 0, last ? last.cert_other_ded ?? last.other_ded : 0, preparedBy).lastInsertRowid;
    lines.forEach((l, i) => {
      const progress = prog.get(l.id) ?? 0;
      db.prepare('INSERT INTO payment_application_items (application_id, line_id, name, budget, progress, pct, sort_order) VALUES (?,?,?,?,?,?,?)').run(
        aid, l.id, l.name, l.budget, progress, r4(Math.max(progress, lastItems.get(l.id) ?? 0)), i
      );
    });
    return Number(aid);
  });
}

costsRouter.get('/applications/:aid', (req, res) => res.json(applicationFor(req, req.params.aid).a));

costsRouter.put('/applications/:aid', (req, res) => {
  const { a } = applicationFor(req, req.params.aid);
  if (a.status !== 'draft') throw new HttpError(400, 'Only draft applications can be changed. Withdraw it first.');
  const b = req.body || {};
  if (b.date !== undefined && !isDate(b.date)) throw new HttpError(400, 'Enter the date the work is valued to.');
  const adj = readAdjust(b, a);
  tx(() => {
    db.prepare('UPDATE payment_applications SET date = ?, retention_pct = ?, mos = ?, advance = ?, other_ded = ?, other_note = ?, notes = ? WHERE id = ?').run(
      b.date || a.date, adj.retention_pct, adj.mos, adj.advance, adj.other_ded, adj.other_note, b.notes === undefined ? a.notes : clean(b.notes, 2000), a.id
    );
    for (const it of Array.isArray(b.items) ? b.items : []) db.prepare('UPDATE payment_application_items SET pct = ? WHERE id = ? AND application_id = ?').run(readPct(it.pct), it.id, a.id);
  });
  res.json(loadApplication(a.id));
});

costsRouter.post(
  '/applications/:aid/submit',
  wrap(async (req, res) => {
    const { a, p } = applicationFor(req, req.params.aid);
    if (a.status !== 'draft') throw new HttpError(400, 'Already submitted.');
    const f = a.applied;
    if (f.gross <= 0) throw new HttpError(400, 'Value some work before submitting.');
    const signer = userSigner(req, 'For the contractor');
    if (wantsSign(req)) requireSaved(signer);
    db.prepare("UPDATE payment_applications SET status = 'submitted', gross = ?, retention = ?, net = ?, previous = ?, amount_due = ?, submitted_at = datetime('now'), submitted_by = ? WHERE id = ?").run(
      f.gross, f.retention, f.net, f.previous, f.due, req.user.name, a.id
    );
    maybeSign(req, { type: 'application', id: a.id, slot: 'submitted', signer });
    // Let the client's certifiers know (they certify in the client portal).
    let emailed = 0;
    const base = appUrl(req) || `${req.protocol}://${req.get('host')}`;
    const company = db.prepare('SELECT name FROM companies WHERE id = ?').get(p.company_id)?.name || '';
    const fmt = (n) => formatMoney(Math.round(n), costCurrency(p));
    for (const c of certifiersOf(p.id)) {
      try {
        if (await sendMail({ to: c.email, ...applicationSubmittedEmail({ name: c.name, company, project: p.name, number: a.number, amount: fmt(f.due), link: `${base}/portal/projects/${p.id}` }) })) emailed++;
      } catch (e) {
        console.error('Certifier email failed:', e.message);
      }
    }
    res.json({ ...loadApplication(a.id), emailed });
  })
);

costsRouter.post('/applications/:aid/withdraw', (req, res) => {
  const { a } = applicationFor(req, req.params.aid);
  if (a.status !== 'submitted') throw new HttpError(400, 'Only applications awaiting certification can be withdrawn.');
  db.prepare("UPDATE payment_applications SET status = 'draft', gross = NULL, retention = NULL, net = NULL, previous = NULL, amount_due = NULL, submitted_at = NULL, submitted_by = NULL WHERE id = ?").run(a.id);
  voidSignatures('application', a.id, 'Withdrawn');
  res.json(loadApplication(a.id));
});

/**
 * Certify an application. method: 'portal' (the certifier in the client portal), 'recorded' (the contractor enters
 * the certifier's certificate) or 'self' (the company is the certifier on this project).
 */
export function certifyApplication(a, b, { method, by, org }) {
  if (a.status !== 'submitted') throw new HttpError(400, a.status === 'draft' ? 'Submit the application first.' : 'Already certified.');
  const adj = readAdjust(b, a);
  const certDate = isDate(b.cert_date) ? b.cert_date : today();
  const pcts = new Map((Array.isArray(b.items) ? b.items : []).map((it) => [Number(it.id), readPct(it.cert_pct)]));
  const items = a.items.map((i) => ({ ...i, cert_pct: pcts.has(i.id) ? pcts.get(i.id) : i.pct }));
  const f = figures({ ...a, cert_retention_pct: adj.retention_pct, cert_mos: adj.mos, cert_advance: adj.advance, cert_other_ded: adj.other_ded }, items, 'cert');
  if (!by) throw new HttpError(400, "Enter the certifier's name.");
  tx(() => {
    for (const i of items) db.prepare('UPDATE payment_application_items SET cert_pct = ? WHERE id = ?').run(i.cert_pct, i.id);
    db.prepare(
      `UPDATE payment_applications SET status = 'certified', cert_retention_pct = ?, cert_mos = ?, cert_advance = ?, cert_other_ded = ?, cert_other_note = ?,
        cert_gross = ?, cert_retention = ?, cert_net = ?, cert_previous = ?, cert_due = ?, cert_by = ?, cert_org = ?, cert_date = ?, cert_method = ?, cert_notes = ?,
        certified_at = datetime('now') WHERE id = ?`
    ).run(adj.retention_pct, adj.mos, adj.advance, adj.other_ded, adj.other_note, f.gross, f.retention, f.net, f.previous, f.due, clean(by, 120), clean(org, 160), certDate, method, clean(b.cert_notes, 2000), a.id);
  });
  return loadApplication(a.id);
}

const certFileUpload = multer({
  storage: multer.diskStorage({ destination: UPLOAD_DIR, filename: (_r, f, cb) => cb(null, `cert-${Date.now()}-${crypto.randomBytes(5).toString('hex')}${path.extname(f.originalname).toLowerCase()}`) }),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (_r, f, cb) => cb(null, /^(image\/(jpeg|png)|application\/pdf)$/.test(f.mimetype)),
});

// Contractor: record the certifier's certificate, or certify directly when the company certifies on this project.
costsRouter.post(
  '/applications/:aid/certify',
  certFileUpload.single('certificate'),
  wrap(async (req, res) => {
    try {
      const { a, p } = applicationFor(req, req.params.aid);
      const b = { ...req.body, items: typeof req.body?.items === 'string' ? JSON.parse(req.body.items || '[]') : req.body?.items };
      const self = b.method === 'self';
      if (self && !p.cost_self_certify) throw new HttpError(403, 'Turn on “We certify on this project” first, or record the certifier’s certificate.');
      const company = db.prepare('SELECT name FROM companies WHERE id = ?').get(p.company_id)?.name;
      // Only a self-certifying contractor signs the certificate here; a recorded certificate keeps the certifier's own paper copy.
      const signer = self ? userSigner(req, 'Certifier', clean(b.cert_org, 160) || company) : null;
      if (signer && wantsSign(req)) requireSaved(signer);
      const out = certifyApplication(a, b, self ? { method: 'self', by: clean(b.cert_by, 120) || req.user.name, org: clean(b.cert_org, 160) || company } : { method: 'recorded', by: clean(b.cert_by, 120), org: clean(b.cert_org, 160) });
      if (req.file) db.prepare('UPDATE payment_applications SET cert_file = ?, cert_file_name = ? WHERE id = ?').run(req.file.filename, clean(req.file.originalname, 160), a.id);
      if (signer) maybeSign(req, { type: 'certificate', id: a.id, slot: 'certified', signer });
      res.json(loadApplication(out.id));
    } catch (e) {
      if (req.file) removeFile(req.file.filename);
      throw e;
    }
  })
);

costsRouter.post('/applications/:aid/uncertify', (req, res) => {
  const { a } = applicationFor(req, req.params.aid);
  if (a.status !== 'certified') throw new HttpError(400, a.status === 'paid' ? 'Remove the payment first.' : 'Not certified.');
  if (a.cert_method === 'portal') throw new HttpError(403, 'This was certified by the certifier in the client portal. Ask them if it needs to change.');
  if (db.prepare('SELECT 1 FROM payment_applications WHERE project_id = ? AND number > ?').get(a.project_id, a.number)) throw new HttpError(400, 'Only the latest application can be changed.');
  removeFile(a.cert_file);
  db.prepare(
    `UPDATE payment_applications SET status = 'submitted', cert_retention_pct = NULL, cert_mos = NULL, cert_advance = NULL, cert_other_ded = NULL, cert_other_note = NULL,
      cert_gross = NULL, cert_retention = NULL, cert_net = NULL, cert_previous = NULL, cert_due = NULL, cert_by = NULL, cert_org = NULL, cert_date = NULL, cert_method = NULL,
      cert_notes = NULL, cert_file = NULL, cert_file_name = NULL, certified_at = NULL WHERE id = ?`
  ).run(a.id);
  db.prepare('UPDATE payment_application_items SET cert_pct = NULL WHERE application_id = ?').run(a.id);
  voidSignatures('certificate', a.id, 'Certificate withdrawn');
  res.json(loadApplication(a.id));
});

costsRouter.post('/applications/:aid/payment', (req, res) => {
  const { a } = applicationFor(req, req.params.aid);
  if (!['certified', 'paid'].includes(a.status)) throw new HttpError(400, 'Payments are recorded against certified amounts.');
  const b = req.body || {};
  if (b.remove) {
    db.prepare("UPDATE payment_applications SET status = 'certified', paid_amount = NULL, paid_date = NULL, payment_ref = NULL WHERE id = ?").run(a.id);
    return res.json(loadApplication(a.id));
  }
  const amount = money(b.amount);
  if (amount == null || Number.isNaN(amount) || amount <= 0) throw new HttpError(400, 'Enter the amount received.');
  if (!isDate(b.date)) throw new HttpError(400, 'Enter the date it was received.');
  db.prepare("UPDATE payment_applications SET status = 'paid', paid_amount = ?, paid_date = ?, payment_ref = ? WHERE id = ?").run(amount, b.date, clean(b.reference, 80), a.id);
  res.json(loadApplication(a.id));
});

costsRouter.delete('/applications/:aid', (req, res) => {
  const { a } = applicationFor(req, req.params.aid);
  if (a.status !== 'draft') throw new HttpError(400, 'Only draft applications can be deleted.');
  db.prepare('DELETE FROM payment_applications WHERE id = ?').run(a.id);
  res.json({ ok: true });
});

// Settings: share certificates in the client portal; we are the certifier on this project.
costsRouter.put('/projects/:id/cost-sharing', (req, res) => {
  const p = costProject(req, req.params.id);
  requireCostAdmin(req);
  const b = req.body || {};
  if (b.share_certificates !== undefined) db.prepare('UPDATE projects SET cost_share_certificates = ? WHERE id = ?').run(b.share_certificates ? 1 : 0, p.id);
  if (b.self_certify !== undefined) db.prepare('UPDATE projects SET cost_self_certify = ? WHERE id = ?').run(b.self_certify ? 1 : 0, p.id);
  res.json({ ok: true });
});

const fileName = (project, what, n, ext = 'pdf') => `${String(project.name).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 50)}_${what}_${n}.${ext}`;

/** The contractor's payment application PDF. */
export function sendApplicationPdf(a, project, branding, res, inline) {
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${fileName(project, 'Payment_application', a.number)}"`);
  renderApplicationPdf({ project, application: a, currency: costCurrency(project), branding }, res);
}
/**
 * The certificate: the certifier's own document when the contractor attached one, otherwise the certificate PDF
 * (in the certifier's name when certified in the portal; a "record" when entered by the contractor without a file).
 */
export function sendCertificate(a, project, branding, res, inline) {
  if (a.cert_file) {
    res.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${(a.cert_file_name || fileName(project, 'Certificate', a.number)).replace(/"/g, '')}"`);
    return res.sendFile(path.join(UPLOAD_DIR, a.cert_file));
  }
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${fileName(project, 'Payment_certificate', a.number)}"`);
  renderCertificatePdf({ project, application: a, currency: costCurrency(project), branding }, res);
}

costsRouter.get('/applications/:aid/pdf', (req, res) => {
  const { a, p } = applicationFor(req, req.params.aid);
  sendApplicationPdf(a, p, brandingForProject(p), res, Boolean(req.query.inline));
});
costsRouter.get('/applications/:aid/certificate', (req, res) => {
  const { a, p } = applicationFor(req, req.params.aid);
  if (!a.certified) throw new HttpError(404, 'Not certified yet');
  sendCertificate(a, p, a.cert_method === 'self' ? brandingForProject(p) : { name: a.cert_org || a.cert_by }, res, Boolean(req.query.inline));
});

// ================================================================== cost alerts (push)
// Admins are told once when a budget line goes over budget, and once a week while cost runs ahead of the work done.
const notifyCost = (a) => notifyCostAlert(a);
// Priced material deliveries change costs too.
appEvents.on('materials:changed', ({ projectId, user }) => checkCostAlerts(projectId, user));
export function checkCostAlerts(projectId, byUser = null) {
  try {
    const p = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
    if (!p?.company_id || !planOf(p.company_id).features.costs) return;
    const sm = costSummary({ ...p });
    if (!sm.lines.length) return;
    const cur = sm.currency;
    const fmt = (n) => formatMoney(Math.round(n), cur);
    for (const l of sm.lines.filter((x) => x.status === 'over')) {
      notifyCost({ project: p, key: `cost-over:${l.id}`, byUser, title: `Over budget – ${l.name}`, body: `${p.name}: ${fmt(l.cost)} spent against a budget of ${fmt(l.budget)}.` });
    }
    const t = sm.totals;
    if (t.cost > t.value * 1.05 && t.cost - t.value > t.budget * 0.01) {
      const week = (() => {
        const d = new Date();
        d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
        return d.toISOString().slice(0, 10);
      })();
      notifyCost({ project: p, key: `cost-ahead:${p.id}:${week}`, byUser, title: `Cost ahead of work – ${p.name}`, body: `${fmt(t.cost)} spent for ${fmt(t.value)} of work done. Forecast final cost ${fmt(t.forecast)} against a budget of ${fmt(t.budget)}.` });
    }
  } catch (e) {
    console.warn('Cost alert check failed:', e.message);
  }
}

// Shared with the variations module.
export { costProject, requireCostAdmin, isAdmin as isCostAdmin, HttpError as CostError, clean as cleanText, money as parseMoney, isDate as isISODate, r2 as round2, today as todayStr, removeFile as removeUpload, wrap as wrapAsync };
