// What each company's AI use costs. Every AI call (ai.js) records its feature, model and token counts here, with an
// estimated cost in US dollars at Anthropic's list prices, so the platform admin can see AI cost per account.
// The company comes from the request that started the call: aiContext() keeps the request in AsyncLocalStorage, which
// also follows work the request starts in the background (e.g. programme generation).
import express from 'express';
import { AsyncLocalStorage } from 'node:async_hooks';
import { db } from './db.js';
import { isPlatformAdmin, requireUser } from './auth.js';
import { PLANS, companyBilling, programmeAllowance } from './plans.js';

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
    const companyId = als.getStore()?.req?.company?.id ?? null;
    db.prepare(
      'INSERT INTO ai_usage (company_id, feature, model, input_tokens, output_tokens, cache_write_tokens, cache_read_tokens, cost_usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      companyId,
      feature || 'other',
      response.model || null,
      u.input_tokens || 0,
      u.output_tokens || 0,
      u.cache_creation_input_tokens || 0,
      u.cache_read_input_tokens || 0,
      estimateCost(response.model, u)
    );
  } catch (e) {
    console.error('Could not record AI usage:', e.message);
  }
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
