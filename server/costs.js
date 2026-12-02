// Cost control: a project's budget (cost lines), costs incurred (typed in, or priced material deliveries),
// value of work done from progress, forecast final cost and the cost S-curve.
// Admins see and manage everything; members can only record costs and see what they recorded.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import Papa from 'papaparse';
import { db, tx, UPLOAD_DIR } from './db.js';
import { companyProject, isPlatformAdmin, projectScope } from './auth.js';
import { planOf, planWith } from './plans.js';
import { readXlsx } from './programme.js';

// ------------------------------------------------------------------ schema
{
  const pcols = db.prepare('PRAGMA table_info(projects)').all().map((c) => c.name);
  if (!pcols.includes('cost_currency')) db.exec("ALTER TABLE projects ADD COLUMN cost_currency TEXT NOT NULL DEFAULT 'NGN'");
  const mcols = db.prepare('PRAGMA table_info(materials)').all().map((c) => c.name);
  if (!mcols.includes('unit_price')) db.exec('ALTER TABLE materials ADD COLUMN unit_price REAL');
  if (!mcols.includes('cost_line_id')) db.exec('ALTER TABLE materials ADD COLUMN cost_line_id INTEGER');
  const mvcols = db.prepare('PRAGMA table_info(material_movements)').all().map((c) => c.name);
  if (!mvcols.includes('unit_price')) db.exec('ALTER TABLE material_movements ADD COLUMN unit_price REAL'); // price when delivered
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
`);

export const CATEGORIES = { labour: 'Labour', materials: 'Materials', plant: 'Plant and equipment', subcontract: 'Subcontract', overheads: 'Site overheads', other: 'Other' };
export const COST_CURRENCIES = ['NGN', 'USD'];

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
  const n = Number(String(v).replace(/[,\s₦$]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};
const r2 = (n) => Math.round(n * 100) / 100;
const r1 = (n) => Math.round(n * 10) / 10;
const today = () => new Date().toISOString().slice(0, 10);
const DAY = 86400000;
const addDays = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
const isAdmin = (req) => req.user.role === 'admin' || isPlatformAdmin(req.user);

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
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can see and change budgets and cost totals.');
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
      `SELECT r.report_date AS date, ri.activity_id, ri.progress FROM report_items ri JOIN reports r ON r.id = ri.report_id
       WHERE r.project_id = ? AND ri.activity_id IS NOT NULL ORDER BY r.report_date, ri.id`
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
  const acts = db.prepare('SELECT id, section, start_date, end_date, weight, progress FROM activities WHERE project_id = ?').all(project.id).map((a) => ({ ...a }));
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
    const progress = l.kind === 'contingency' ? null : weighted(la, (a) => a.progress) ?? 0;
    const planned = l.kind === 'contingency' ? null : weighted(la, (a) => plannedPct(a, asOf));
    const cost = r2(spent.get(l.id) || 0);
    const value = l.kind === 'contingency' ? null : r2((l.budget * progress) / 100);
    // Forecast final cost: what's spent plus the budget for the work still to do. Savings only count once the work is
    // complete, so costs not yet recorded never make a line look cheaper than its budget. Contingency: what's been drawn.
    const forecast =
      l.kind === 'contingency' ? cost : progress >= 100 ? cost : r2(Math.max(l.budget, cost + Math.max(0, l.budget - value)));
    const variance = r2(l.budget - forecast);
    // over: already spent more than the budget · forecast: heading over · watch: spending faster than the work
    let status = 'ok';
    if (cost > l.budget * 1.001) status = 'over';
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
  const totals = {
    budget,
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

  return { currency: project.cost_currency || 'NGN', as_of: asOf, lines: rows, totals, curve };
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
  const base = { project: { id: p.id, name: p.name, company_id: p.company_id }, currency: p.cost_currency || 'NGN', categories: CATEGORIES, lines: lineNames(p.id) };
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
    currencies: COST_CURRENCIES,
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
      if (!COST_CURRENCIES.includes(b.currency)) throw new HttpError(400, 'Choose naira or US dollars.');
    }
    const incoming = Array.isArray(b.lines) ? b.lines : [];
    if (incoming.length > 300) throw new HttpError(400, 'A budget can have up to 300 lines. Combine some items into bill totals.');
    const rows = incoming.map((l) => ({ id: l.id ? Number(l.id) : null, ...readLine(p.id, l) }));
    tx(() => {
      if (b.currency) db.prepare('UPDATE projects SET cost_currency = ? WHERE id = ?').run(b.currency, p.id);
      const existing = new Set(db.prepare('SELECT id FROM cost_lines WHERE project_id = ?').all(p.id).map((r) => r.id));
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
      if (!req.file) throw new HttpError(400, 'Choose an Excel (.xlsx) or CSV file.');
      const ext = path.extname(req.file.originalname).toLowerCase();
      let sets;
      if (ext === '.xlsx' || ext === '.xlsm') sets = await readXlsx(req.file.path);
      else if (ext === '.csv' || ext === '.txt' || ext === '.tsv') sets = [Papa.parse(fs.readFileSync(req.file.path, 'utf8').trim(), { skipEmptyLines: true }).data];
      else throw new HttpError(400, 'Upload the BOQ or budget as Excel (.xlsx) or CSV. For a PDF, export it to Excel first.');
      let lines = null;
      for (const rows of sets) {
        const got = linesFromRows(rows);
        if (got?.length && (!lines || got.length > lines.length)) lines = got;
      }
      if (!lines?.length) throw new HttpError(400, 'No budget lines found. The sheet needs a description column (e.g. “Description”) and an amount column (e.g. “Amount” or “Total”).');
      const sections = sectionsOf(p.id);
      const out = lines.slice(0, 300).map((l) => {
        const s = sections.find((x) => x.name.toLowerCase() === l.name.toLowerCase());
        return s ? { ...l, kind: 'section', section: s.name } : { ...l, kind: /contingenc/i.test(l.name) ? 'contingency' : 'overall', section: null };
      });
      res.json({ lines: out, truncated: lines.length > 300, total: r2(out.reduce((s, l) => s + l.budget, 0)) });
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
