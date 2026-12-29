// What each company's AI use costs. Every AI call (ai.js) records its feature, model and token counts here, with an
// estimated cost in US dollars at Anthropic's list prices, so the platform admin can see AI cost per account.
// The company comes from the request that started the call: aiContext() keeps the request in AsyncLocalStorage, which
// also follows work the request starts in the background (e.g. programme generation).
import express from 'express';
import { AsyncLocalStorage } from 'node:async_hooks';
import { db } from './db.js';
import { isPlatformAdmin, requireUser } from './auth.js';
import { PLANS, companyBilling, priceList, programmeAllowance } from './plans.js';

db.exec(`
CREATE TABLE IF NOT EXISTS ai_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER,
  feature TEXT NOT NULL,
  model TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ai_usage_company ON ai_usage (company_id, created_at);
`);
// ref ties a call to the piece of work it was for (e.g. 'programme_run:12'), so one programme's cost can be added up.
if (!db.prepare('PRAGMA table_info(ai_usage)').all().some((c) => c.name === 'ref')) db.exec('ALTER TABLE ai_usage ADD COLUMN ref TEXT');
db.exec(`
CREATE INDEX IF NOT EXISTS ai_usage_ref ON ai_usage (ref);
-- Every AI programme attempt, kept even when it fails (the generation itself is then given back), with what went in,
-- what came out and what the AI calls cost.
CREATE TABLE IF NOT EXISTS programme_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER,
  project_id INTEGER,
  paid_with TEXT,                    -- allowance | credit | platform
  plan TEXT,                         -- the company's plan at the time
  files INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'running',   -- running | done | failed
  tasks INTEGER,
  calls INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  seconds REAL,
  error TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS programme_runs_created ON programme_runs (created_at);
CREATE TABLE IF NOT EXISTS platform_settings (key TEXT PRIMARY KEY, value TEXT);
`);
// A restart interrupts any programme that was running.
db.prepare("UPDATE programme_runs SET status = 'failed', error = 'Interrupted by a server restart' WHERE status = 'running'").run();

export const AI_FEATURES = {
  programme: 'AI work programmes',
  programme_import: 'Reading PDF programmes',
  boq_import: 'Reading BOQs',
  site_notes: 'Reports from site notes',
  report_summary: 'Report summaries',
  insights: 'Project insights',
  progress_report: 'Weekly, monthly and status reports',
  risk_suggestions: 'Risk suggestions',
  minutes: 'Meeting minutes',
};

// US dollars per million tokens (Anthropic list prices). Cache writes are priced at 1.25x input (5-minute cache).
// A model not listed is priced as the default model, so the estimate errs on the high side for cheaper models.
const PRICES = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01 },
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2 },
};
const DEFAULT_PRICE = PRICES['claude-opus-5-5'];

export function estimateCost(model, u = {}) {
  const p = PRICES[model] || PRICES[String(model || '').replace(/-\d{8}$/, '')] || DEFAULT_PRICE;
  const usd =
    ((u.input_tokens || 0) * p.input + (u.output_tokens || 0) * p.output + (u.cache_creation_input_tokens || 0) * p.input * 1.25 + (u.cache_read_input_tokens || 0) * p.cacheRead) /
    1e6;
  return Math.round(usd * 1e6) / 1e6;
}

const als = new AsyncLocalStorage();

/** Express middleware: lets AI calls made while handling this request (or work it starts) find the company. */
export const aiContext = (req, _res, next) => als.run({ req }, next);

/** Called by ai.js after every response from the API. Never throws: usage tracking must not break a feature. */
export function recordAIUsage(feature, response) {
  try {
    const u = response?.usage;
    if (!u) return;
    const store = als.getStore();
    const companyId = store?.req?.company?.id ?? null;
    db.prepare(
      'INSERT INTO ai_usage (company_id, feature, model, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens, cost_usd, ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      companyId,
      feature || 'other',
      response.model || null,
      u.input_tokens || 0,
      u.output_tokens || 0,
      u.cache_creation_input_tokens || 0,
      u.cache_read_input_tokens || 0,
      estimateCost(response.model, u),
      store?.ref ?? null
    );
  } catch (e) {
    console.error('Could not record AI usage:', e.message);
  }
}

/** Runs fn with every AI call inside it tagged with ref (and still counted to the request's company). */
export const withAIRef = (ref, fn) => als.run({ ...(als.getStore() || {}), ref }, fn);

/** Start recording one AI programme attempt; returns its id. */
export function startProgrammeRun({ companyId, projectId, paidWith, plan, files, bytes }) {
  return Number(
    db.prepare('INSERT INTO programme_runs (company_id, project_id, paid_with, plan, files, bytes) VALUES (?,?,?,?,?,?)').run(companyId, projectId, paidWith, plan, files, bytes).lastInsertRowid
  );
}

/** Finish an attempt: add up the AI calls tagged with it. Never throws. */
export function finishProgrammeRun(id, { status, tasks = null, error = null, startedAt }) {
  try {
    const u = db
      .prepare('SELECT COUNT(*) calls, COALESCE(SUM(input_tokens + cache_write_tokens + cache_read_tokens), 0) inp, COALESCE(SUM(output_tokens), 0) outp, COALESCE(SUM(cost_usd), 0) cost FROM ai_usage WHERE ref = ?')
      .get(`programme_run:${id}`);
    db.prepare('UPDATE programme_runs SET status = ?, tasks = ?, error = ?, calls = ?, input_tokens = ?, output_tokens = ?, cost_usd = ?, seconds = ? WHERE id = ?').run(
      status, tasks, error ? String(error).slice(0, 300) : null, u.calls, u.inp, u.outp, u.cost, startedAt ? Math.round((Date.now() - startedAt) / 100) / 10 : null, id
    );
  } catch (e) {
    console.error('Could not record the programme run:', e.message);
  }
}

// The naira to dollar rate used to compare naira prices with AI costs (set by the platform admin).
const DEFAULT_NGN_PER_USD = 1550;
export const ngnPerUsd = () => Number(db.prepare("SELECT value FROM platform_settings WHERE key = 'ngn_per_usd'").get()?.value) || DEFAULT_NGN_PER_USD;
const NG_VAT = 0.075; // naira prices include VAT

const median = (xs) => {
  if (!xs.length) return 0;
  const a = [...xs].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

/**
 * What an AI programme costs to make (from recorded attempts in the month, or all time) against what one earns: a
 * credit (single or from a pack), or a plan's monthly price shared over its allowance (if the company uses it all).
 */
export function programmeCostReport(month) {
  const range = month === 'all' ? ['0000', '9999'] : monthRange(month);
  const runs = db
    .prepare(
      `SELECT r.*, c.name AS company_name, p.name AS project_name FROM programme_runs r LEFT JOIN companies c ON c.id = r.company_id LEFT JOIN projects p ON p.id = r.project_id
       WHERE r.created_at >= ? AND r.created_at < ? AND r.status != 'running' ORDER BY r.id DESC`
    )
    .all(...range);
  const done = runs.filter((r) => r.status === 'done');
  const failed = runs.filter((r) => r.status === 'failed');
  const costs = done.map((r) => r.cost_usd);
  const sum = (xs) => xs.reduce((t, x) => t + x, 0);
  // Failed attempts are given back to the customer, so their cost is spread over the programmes that worked.
  const failedCost = sum(failed.map((r) => r.cost_usd));
  const stats = {
    done: done.length,
    failed: failed.length,
    average_usd: done.length ? sum(costs) / done.length : 0,
    median_usd: median(costs),
    highest_usd: costs.length ? Math.max(...costs) : 0,
    failed_cost_usd: failedCost,
    loaded_usd: done.length ? (sum(costs) + failedCost) / done.length : 0, // average including failures
    worst_usd: done.length ? Math.max(...costs) + failedCost / done.length : 0, // the dearest programme, plus its share of failures
    average_mb: done.length ? sum(done.map((r) => r.bytes)) / done.length / 1048576 : 0,
    average_tasks: done.length ? sum(done.map((r) => r.tasks || 0)) / done.length : 0,
    average_seconds: done.length ? sum(done.map((r) => r.seconds || 0)) / done.length : 0,
  };
  const rate = ngnPerUsd();
  const prices = priceList();
  const per = (key, interval, n) => ({ NGN: prices[key]?.NGN?.[interval] != null ? prices[key].NGN[interval] / n : null, USD: prices[key]?.USD?.[interval] != null ? prices[key].USD[interval] / n : null });
  const earn = [
    ['1 credit', per('credits_1', 'once', 1)],
    ['Pack of 5 credits', per('credits_5', 'once', 5)],
    ['Pack of 10 credits', per('credits_10', 'once', 10)],
    ...['starter', 'professional', 'business'].map((k) => [`${PLANS[k].name} (${PLANS[k].programmes_per_month} a month, all used)`, per(k, 'monthly', PLANS[k].programmes_per_month)]),
  ].map(([label, r]) => {
    const ngnNet = r.NGN != null ? r.NGN / (1 + NG_VAT) / rate : null; // in dollars, after VAT
    return {
      label,
      ngn: r.NGN,
      usd: r.USD,
      ngn_net_usd: ngnNet,
      margin_ngn_usd: ngnNet != null && done.length ? ngnNet - stats.loaded_usd : null,
      margin_usd: r.USD != null && done.length ? r.USD - stats.loaded_usd : null,
      worst_ngn_usd: ngnNet != null && done.length ? ngnNet - stats.worst_usd : null,
      worst_usd: r.USD != null && done.length ? r.USD - stats.worst_usd : null,
    };
  });
  return {
    month,
    ngn_per_usd: rate,
    vat: NG_VAT,
    stats,
    earn,
    runs: runs.slice(0, 30).map((r) => ({
      id: r.id, at: r.created_at, company: r.company_name, project: r.project_name, status: r.status, paid_with: r.paid_with, plan: r.plan ? PLANS[r.plan]?.name || r.plan : null,
      files: r.files, mb: r.bytes / 1048576, tasks: r.tasks, calls: r.calls, input_tokens: r.input_tokens, output_tokens: r.output_tokens, cost_usd: r.cost_usd, seconds: r.seconds, error: r.error,
    })),
  };
}

// ---------- platform admin

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const monthRange = (m) => {
  const [y, mo] = m.split('-').map(Number);
  const iso = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
  return [iso(new Date(Date.UTC(y, mo - 1, 1))), iso(new Date(Date.UTC(y, mo, 1)))];
};

/** AI use per company for one calendar month (UTC), most expensive first. */
export function aiUsageReport(month) {
  const [from, to] = monthRange(month);
  const rows = db
    .prepare(
      `SELECT company_id, feature, COUNT(*) calls, SUM(cost_usd) cost, SUM(input_tokens + cache_write_tokens + cache_read_tokens) input_tokens, SUM(output_tokens) output_tokens
         FROM ai_usage WHERE created_at >= ? AND created_at < ? GROUP BY company_id, feature`
    )
    .all(from, to);
  const programmes = new Map(
    db.prepare('SELECT company_id, COUNT(*) n FROM programme_generations WHERE created_at >= ? AND created_at < ? GROUP BY company_id').all(from, to).map((r) => [r.company_id, r.n])
  );
  const names = new Map(db.prepare('SELECT id, name FROM companies').all().map((c) => [c.id, c.name]));
  const byCompany = new Map();
  for (const r of rows) {
    const k = r.company_id ?? 0;
    if (!byCompany.has(k)) byCompany.set(k, { company_id: r.company_id, calls: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0, features: [] });
    const c = byCompany.get(k);
    c.calls += r.calls;
    c.cost_usd += r.cost || 0;
    c.input_tokens += r.input_tokens || 0;
    c.output_tokens += r.output_tokens || 0;
    c.features.push({ feature: r.feature, label: AI_FEATURES[r.feature] || r.feature, calls: r.calls, cost_usd: r.cost || 0 });
  }
  const isCurrent = month === new Date().toISOString().slice(0, 7);
  const companies = [...byCompany.values()].map((c) => {
    c.features.sort((a, b) => b.cost_usd - a.cost_usd);
    const out = { ...c, name: c.company_id ? names.get(c.company_id) || `Company #${c.company_id}` : 'No company (platform)', programmes: programmes.get(c.company_id) || 0 };
    if (c.company_id && names.has(c.company_id)) {
      const b = companyBilling(c.company_id);
      out.plan = b.plan.key;
      out.plan_name = PLANS[b.plan.key].name;
      out.source = b.source;
      // The allowance only makes sense for the month in progress.
      if (isCurrent) out.programme_limit = programmeAllowance(c.company_id).limit;
    }
    return out;
  });
  // Companies that generated programmes but have no recorded AI calls (e.g. before tracking started).
  for (const [id, n] of programmes) {
    if (!byCompany.has(id)) companies.push({ company_id: id, name: names.get(id) || `Company #${id}`, calls: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0, features: [], programmes: n });
  }
  companies.sort((a, b) => b.cost_usd - a.cost_usd || b.programmes - a.programmes);
  const total = companies.reduce((t, c) => ({ calls: t.calls + c.calls, cost_usd: t.cost_usd + c.cost_usd, programmes: t.programmes + c.programmes }), { calls: 0, cost_usd: 0, programmes: 0 });
  return { month, companies, total };
}

export const aiUsageRouter = express.Router();
const requirePlatformAdmin = (req, res, next) => (isPlatformAdmin(req.user) ? next() : res.status(403).json({ error: 'Not allowed.' }));

aiUsageRouter.get('/admin/ai-usage', requireUser, requirePlatformAdmin, (req, res) => {
  const month = MONTH_RE.test(req.query.month || '') ? req.query.month : new Date().toISOString().slice(0, 7);
  const first = db.prepare('SELECT MIN(created_at) t FROM ai_usage').get().t;
  res.json({ ...aiUsageReport(month), first_month: first ? first.slice(0, 7) : null });
});

aiUsageRouter.get('/admin/ai-programme-costs', requireUser, requirePlatformAdmin, (req, res) => {
  const month = req.query.month === 'all' || MONTH_RE.test(req.query.month || '') ? req.query.month : new Date().toISOString().slice(0, 7);
  res.json(programmeCostReport(month));
});

aiUsageRouter.put('/admin/ai-settings', requireUser, requirePlatformAdmin, express.json(), (req, res) => {
  const rate = Number(req.body?.ngn_per_usd);
  if (!(rate >= 100 && rate <= 100000)) return res.status(400).json({ error: 'Enter how many naira make one US dollar, e.g. 1550.' });
  db.prepare("INSERT INTO platform_settings (key, value) VALUES ('ngn_per_usd', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(rate));
  res.json({ ok: true, ngn_per_usd: rate });
});
