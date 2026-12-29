// Risk register (Business plan): risks scored likelihood × impact on a 5×5 grid, owners, mitigation actions,
// reviews with score history, reminders, a register PDF, and AI-suggested risks to accept or dismiss.
// Everyone on the team can raise risks, re-score them and tick off their own actions; admins also close and delete
// risks and see cost exposure.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { db, tx, UPLOAD_DIR } from './db.js';
import { brandingForProject, companyProject, isPlatformAdmin, isProjectAdmin, memberOnProject, projectScope } from './auth.js';
import { planOf, planWith } from './plans.js';
import { aiEnabled, describeAIError, suggestRisksWithAI } from './ai.js';
import { notifyRisk } from './notifications.js';
import { renderRiskRegisterPdf } from './riskPdf.js';
import { costCurrency } from './costCurrency.js';

db.exec(`
CREATE TABLE IF NOT EXISTS risks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  cause TEXT, event TEXT, effect TEXT,
  category TEXT NOT NULL DEFAULT 'other',
  likelihood INTEGER NOT NULL DEFAULT 3,
  impact INTEGER NOT NULL DEFAULT 3,
  residual_likelihood INTEGER, residual_impact INTEGER,
  response TEXT NOT NULL DEFAULT 'reduce',          -- avoid | reduce | transfer | accept
  owner_user_id INTEGER, owner_name TEXT,
  cost_exposure REAL, time_exposure INTEGER,
  review_date TEXT,
  status TEXT NOT NULL DEFAULT 'open',              -- open | occurred | closed
  status_note TEXT,
  source TEXT NOT NULL DEFAULT 'manual',            -- manual | ai
  created_by TEXT, user_id INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  closed_at TEXT, closed_by TEXT,
  UNIQUE(project_id, number)
);
CREATE TABLE IF NOT EXISTS risk_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  risk_id INTEGER NOT NULL REFERENCES risks(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  owner_user_id INTEGER, owner_name TEXT,
  due_date TEXT,
  done_at TEXT, done_by TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS risk_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  risk_id INTEGER NOT NULL REFERENCES risks(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  likelihood INTEGER NOT NULL,
  impact INTEGER NOT NULL,
  note TEXT,
  by_name TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS risk_suggestions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  data TEXT NOT NULL,                               -- JSON {title, cause, event, effect, category, likelihood, impact, response, actions[], basis}
  status TEXT NOT NULL DEFAULT 'pending',           -- pending | accepted | dismissed
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_risks_project ON risks(project_id, status);
CREATE INDEX IF NOT EXISTS idx_risk_actions ON risk_actions(risk_id);
CREATE INDEX IF NOT EXISTS idx_risk_reviews ON risk_reviews(risk_id, date);
`);

export const CATEGORIES = {
  safety: 'Health and safety', programme: 'Programme / delay', cost: 'Cost', quality: 'Quality', design: 'Design', contract: 'Contract / commercial',
  supply: 'Supply / materials', weather: 'Weather', access: 'Site access / security', environmental: 'Environmental', permits: 'Permits / approvals', other: 'Other',
};
export const RESPONSES = { avoid: 'Avoid', reduce: 'Reduce', transfer: 'Transfer', accept: 'Accept' };
export const LIKELIHOOD = { 1: 'Rare', 2: 'Unlikely', 3: 'Possible', 4: 'Likely', 5: 'Almost certain' };
export const IMPACT = { 1: 'Minor', 2: 'Moderate', 3: 'Significant', 4: 'Major', 5: 'Severe' };
/** Rating on the 5×5 grid from the score (likelihood × impact). */
export const ratingOf = (score) => (score >= 15 ? 'critical' : score >= 10 ? 'high' : score >= 5 ? 'medium' : 'low');
export const RATINGS = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' };
export const code = (r) => `R-${String(r.number).padStart(3, '0')}`;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const today = () => new Date().toISOString().slice(0, 10);
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !isNaN(Date.parse(d));
const text = (v, max = 2000) => (v == null ? null : String(v).replace(/\r/g, '').trim().slice(0, max) || null);
const line1 = (v, max = 160) => (v == null ? null : String(v).trim().replace(/\s+/g, ' ').slice(0, max) || null);
const score15 = (v, label) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 5) throw new HttpError(400, `${label} must be 1 to 5.`);
  return n;
};
const isAdmin = (req) => isProjectAdmin(req); // global admins, and project admins on this request's project

/** The project, if its owner's plan includes the risk register (Business; also during the trial). */
function riskProject(req, id) {
  const p = companyProject(req, id);
  if (!isPlatformAdmin(req.user) && !planOf(p.company_id).features.risks) {
    const e = new HttpError(402, `The risk register is included in the ${planWith('risks')?.name || 'Business'} plan. Upgrade to track risks, actions and reviews.`);
    e.code = 'upgrade';
    throw e;
  }
  return p;
}

/** People who can own risks and actions: the project company's active members who may open the project. */
function teamOf(p) {
  return db
    .prepare(`SELECT u.id, u.name FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? AND m.status = 'active' AND ${memberOnProject('m')} ORDER BY lower(u.name)`)
    .all(p.company_id, p.id)
    .map((u) => ({ ...u }));
}
function ownerFrom(p, userId) {
  if (userId == null || userId === '') return { id: null, name: null };
  const u = teamOf(p).find((x) => x.id === Number(userId));
  if (!u) throw new HttpError(400, 'Choose an owner from your team.');
  return u;
}

// ------------------------------------------------------------------ loading

function loadRisk(id, { admin = true } = {}) {
  const r = db.prepare('SELECT * FROM risks WHERE id = ?').get(id);
  if (!r) return null;
  const actions = db.prepare("SELECT * FROM risk_actions WHERE risk_id = ? ORDER BY (done_at IS NOT NULL), COALESCE(due_date, '9999'), id").all(r.id).map((a) => ({ ...a }));
  const reviews = db.prepare('SELECT * FROM risk_reviews WHERE risk_id = ? ORDER BY date DESC, id DESC').all(r.id).map((v) => ({ ...v }));
  const score = r.likelihood * r.impact;
  const prev = reviews.find((v, i) => i > 0 && v.likelihood * v.impact !== score) || null;
  const t = today();
  const out = {
    ...r,
    code: code(r),
    score,
    rating: ratingOf(score),
    residual_score: r.residual_likelihood && r.residual_impact ? r.residual_likelihood * r.residual_impact : null,
    trend: !prev ? 'same' : prev.likelihood * prev.impact > score ? 'down' : 'up',
    actions,
    reviews,
    actions_open: actions.filter((a) => !a.done_at).length,
    actions_overdue: actions.filter((a) => !a.done_at && a.due_date && a.due_date < t).length,
    review_overdue: r.status === 'open' && Boolean(r.review_date) && r.review_date < t,
  };
  if (!admin) delete out.cost_exposure;
  return out;
}

function riskList(projectId, admin) {
  return db
    .prepare('SELECT id FROM risks WHERE project_id = ? ORDER BY (status = \'closed\'), likelihood * impact DESC, number')
    .all(projectId)
    .map((r) => loadRisk(r.id, { admin }));
}

/** Counts for the dashboard card. */
export function riskSummary(projectId) {
  const open = db.prepare("SELECT id FROM risks WHERE project_id = ? AND status != 'closed'").all(projectId).map((r) => loadRisk(r.id));
  return {
    open: open.filter((r) => r.status === 'open').length,
    occurred: open.filter((r) => r.status === 'occurred').length,
    critical: open.filter((r) => r.rating === 'critical').length,
    high: open.filter((r) => r.rating === 'high').length,
    overdue_actions: open.reduce((s, r) => s + r.actions_overdue, 0),
    overdue_reviews: open.filter((r) => r.review_overdue).length,
    top: open.filter((r) => r.status === 'open').slice(0, 3).map((r) => ({ id: r.id, code: r.code, title: r.title, score: r.score, rating: r.rating })),
  };
}

function riskFor(req, rid) {
  const row = db
    .prepare(`SELECT r.id, r.project_id FROM risks r JOIN projects p ON p.id = r.project_id WHERE r.id = ? AND ${projectScope(req).sql}`)
    .get(rid, ...projectScope(req).params);
  if (!row) throw new HttpError(404, 'Risk not found');
  const p = riskProject(req, row.project_id);
  return { r: loadRisk(row.id, { admin: isAdmin(req) }), p };
}

// ------------------------------------------------------------------ routes

export const risksRouter = express.Router();

risksRouter.get('/projects/:id/risks', (req, res) => {
  const p = riskProject(req, req.params.id);
  const admin = isAdmin(req);
  res.json({
    project: { id: p.id, name: p.name },
    role: admin ? 'admin' : 'member',
    me: req.user.id,
    currency: costCurrency(p),
    categories: CATEGORIES,
    responses: RESPONSES,
    likelihood: LIKELIHOOD,
    impact: IMPACT,
    team: teamOf(p),
    risks: riskList(p.id, admin),
    suggestions: db.prepare("SELECT id, data, created_at FROM risk_suggestions WHERE project_id = ? AND status = 'pending' ORDER BY id").all(p.id).map((s) => ({ id: s.id, created_at: s.created_at, ...JSON.parse(s.data) })),
    ai: aiEnabled(),
  });
});

risksRouter.get('/projects/:id/risks/summary', (req, res) => {
  const p = companyProject(req, req.params.id);
  if (!isPlatformAdmin(req.user) && !planOf(p.company_id).features.risks) return res.json({ available: false });
  res.json({ available: true, ...riskSummary(p.id) });
});

function readRisk(b, cur, p, admin) {
  const d = (k) => (b[k] === undefined ? cur[k] : b[k]);
  const title = line1(d('title'), 160);
  if (!title) throw new HttpError(400, 'Give the risk a short title.');
  const owner = b.owner_user_id === undefined ? { id: cur.owner_user_id ?? null, name: cur.owner_name ?? null } : ownerFrom(p, b.owner_user_id);
  const rl = d('residual_likelihood'), ri = d('residual_impact');
  const reviewDate = d('review_date') || null;
  if (reviewDate && !isDate(reviewDate)) throw new HttpError(400, 'Enter a valid review date.');
  const out = {
    title,
    cause: b.cause === undefined ? cur.cause ?? null : text(b.cause, 1000),
    event: b.event === undefined ? cur.event ?? null : text(b.event, 1000),
    effect: b.effect === undefined ? cur.effect ?? null : text(b.effect, 1000),
    category: CATEGORIES[d('category')] ? d('category') : 'other',
    likelihood: score15(d('likelihood') ?? 3, 'Likelihood'),
    impact: score15(d('impact') ?? 3, 'Impact'),
    residual_likelihood: rl == null || rl === '' ? null : score15(rl, 'Residual likelihood'),
    residual_impact: ri == null || ri === '' ? null : score15(ri, 'Residual impact'),
    response: RESPONSES[d('response')] ? d('response') : 'reduce',
    owner_user_id: owner.id,
    owner_name: owner.name,
    time_exposure: d('time_exposure') == null || d('time_exposure') === '' ? null : Math.max(0, Math.round(Number(d('time_exposure')) || 0)),
    review_date: reviewDate,
  };
  // Cost exposure is admin-only (like cost control).
  out.cost_exposure = admin && b.cost_exposure !== undefined ? (b.cost_exposure === '' || b.cost_exposure == null ? null : Math.max(0, Number(String(b.cost_exposure).replace(/[^\d.\-]/g, '')) || 0)) : cur.cost_exposure ?? null;
  return out;
}

function saveActions(p, riskId, actions, req) {
  for (const a of actions.slice(0, 30)) {
    const t = line1(a.text, 300);
    if (!t) continue;
    const owner = ownerFrom(p, a.owner_user_id ?? null);
    const due = a.due_date && isDate(a.due_date) ? a.due_date : null;
    db.prepare('INSERT INTO risk_actions (risk_id, text, owner_user_id, owner_name, due_date) VALUES (?,?,?,?,?)').run(riskId, t, owner.id, owner.name, due);
  }
}

export function createRisk(p, fields, actions, req, source = 'manual') {
  return tx(() => {
    const n = (db.prepare('SELECT MAX(number) m FROM risks WHERE project_id = ?').get(p.id).m || 0) + 1;
    const id = db
      .prepare(
        `INSERT INTO risks (project_id, number, title, cause, event, effect, category, likelihood, impact, residual_likelihood, residual_impact, response,
          owner_user_id, owner_name, cost_exposure, time_exposure, review_date, source, created_by, user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(p.id, n, fields.title, fields.cause, fields.event, fields.effect, fields.category, fields.likelihood, fields.impact, fields.residual_likelihood, fields.residual_impact,
        fields.response, fields.owner_user_id, fields.owner_name, fields.cost_exposure, fields.time_exposure, fields.review_date, source, req.user.name, req.user.id).lastInsertRowid;
    db.prepare('INSERT INTO risk_reviews (risk_id, date, likelihood, impact, note, by_name) VALUES (?,?,?,?,?,?)').run(id, today(), fields.likelihood, fields.impact, source === 'ai' ? 'Raised from an AI suggestion' : 'Raised', req.user.name);
    saveActions(p, id, actions || [], req);
    return Number(id);
  });
}

risksRouter.post('/projects/:id/risks', (req, res) => {
  const p = riskProject(req, req.params.id);
  const b = req.body || {};
  const fields = readRisk(b, { review_date: null }, p, isAdmin(req));
  const id = createRisk(p, fields, Array.isArray(b.actions) ? b.actions : [], req);
  res.status(201).json(loadRisk(id, { admin: isAdmin(req) }));
});

risksRouter.get('/risks/:rid', (req, res) => res.json(riskFor(req, req.params.rid).r));

// Edit details. A changed score is recorded as a review so the trend stays visible.
risksRouter.put('/risks/:rid', (req, res) => {
  const { r, p } = riskFor(req, req.params.rid);
  if (r.status === 'closed') throw new HttpError(400, 'Reopen the risk to change it.');
  const admin = isAdmin(req);
  // Members never see cost exposure, so keep the stored value when they edit.
  const stored = db.prepare('SELECT cost_exposure FROM risks WHERE id = ?').get(r.id).cost_exposure;
  const f = readRisk(req.body || {}, { ...r, cost_exposure: stored }, p, admin);
  tx(() => {
    db.prepare(
      `UPDATE risks SET title=?, cause=?, event=?, effect=?, category=?, likelihood=?, impact=?, residual_likelihood=?, residual_impact=?, response=?,
        owner_user_id=?, owner_name=?, cost_exposure=?, time_exposure=?, review_date=?, updated_at=datetime('now') WHERE id=?`
    ).run(f.title, f.cause, f.event, f.effect, f.category, f.likelihood, f.impact, f.residual_likelihood, f.residual_impact, f.response, f.owner_user_id, f.owner_name, f.cost_exposure, f.time_exposure, f.review_date, r.id);
    if (f.likelihood !== r.likelihood || f.impact !== r.impact) {
      db.prepare('INSERT INTO risk_reviews (risk_id, date, likelihood, impact, note, by_name) VALUES (?,?,?,?,?,?)').run(r.id, today(), f.likelihood, f.impact, 'Score changed', req.user.name);
    }
  });
  res.json(loadRisk(r.id, { admin }));
});

// Record a review: current score, a note and the next review date.
risksRouter.post('/risks/:rid/review', (req, res) => {
  const { r } = riskFor(req, req.params.rid);
  if (r.status === 'closed') throw new HttpError(400, 'Reopen the risk to review it.');
  const b = req.body || {};
  const l = score15(b.likelihood ?? r.likelihood, 'Likelihood');
  const i = score15(b.impact ?? r.impact, 'Impact');
  const next = b.next_review_date || null;
  if (next && !isDate(next)) throw new HttpError(400, 'Enter a valid next review date.');
  tx(() => {
    db.prepare('INSERT INTO risk_reviews (risk_id, date, likelihood, impact, note, by_name) VALUES (?,?,?,?,?,?)').run(r.id, today(), l, i, text(b.note, 1000) || 'Reviewed', req.user.name);
    db.prepare("UPDATE risks SET likelihood = ?, impact = ?, review_date = ?, updated_at = datetime('now') WHERE id = ?").run(l, i, next, r.id);
  });
  res.json(loadRisk(r.id, { admin: isAdmin(req) }));
});

// Status: anyone can mark a risk as occurred (or open again); only admins close and reopen closed risks.
risksRouter.post('/risks/:rid/status', (req, res) => {
  const { r } = riskFor(req, req.params.rid);
  const status = ['open', 'occurred', 'closed'].includes(req.body?.status) ? req.body.status : null;
  if (!status) throw new HttpError(400, 'Choose open, occurred or closed.');
  if ((status === 'closed' || r.status === 'closed') && !isAdmin(req)) throw new HttpError(403, 'Only admins can close or reopen risks.');
  db.prepare(`UPDATE risks SET status = ?, status_note = ?, closed_at = ${status === 'closed' ? "datetime('now')" : 'NULL'}, closed_by = ?, updated_at = datetime('now') WHERE id = ?`).run(
    status, text(req.body?.note, 1000), status === 'closed' ? req.user.name : null, r.id
  );
  db.prepare('INSERT INTO risk_reviews (risk_id, date, likelihood, impact, note, by_name) VALUES (?,?,?,?,?,?)').run(r.id, today(), r.likelihood, r.impact, `${{ open: 'Reopened', occurred: 'Marked as occurred', closed: 'Closed' }[status]}${req.body?.note ? `: ${text(req.body.note, 500)}` : ''}`, req.user.name);
  res.json(loadRisk(r.id, { admin: isAdmin(req) }));
});

risksRouter.delete('/risks/:rid', (req, res) => {
  const { r } = riskFor(req, req.params.rid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only admins can delete risks.');
  db.prepare('DELETE FROM risks WHERE id = ?').run(r.id);
  res.json({ ok: true });
});

risksRouter.post('/risks/:rid/actions', (req, res) => {
  const { r, p } = riskFor(req, req.params.rid);
  if (r.status === 'closed') throw new HttpError(400, 'Reopen the risk to add actions.');
  if (!line1(req.body?.text, 300)) throw new HttpError(400, 'Describe the action.');
  saveActions(p, r.id, [req.body], req);
  res.status(201).json(loadRisk(r.id, { admin: isAdmin(req) }));
});

function actionFor(req, aid) {
  const a = db.prepare('SELECT * FROM risk_actions WHERE id = ?').get(aid);
  if (!a) throw new HttpError(404, 'Action not found');
  const { r, p } = riskFor(req, a.risk_id);
  return { a, r, p };
}
// Tick off / edit an action: its owner, the risk's owner or an admin.
risksRouter.put('/risk-actions/:aid', (req, res) => {
  const { a, r, p } = actionFor(req, req.params.aid);
  const mine = a.owner_user_id === req.user.id || r.owner_user_id === req.user.id || r.user_id === req.user.id;
  if (!mine && !isAdmin(req)) throw new HttpError(403, 'Only the action’s owner, the risk owner or an admin can change this action.');
  const b = req.body || {};
  if (b.done !== undefined) db.prepare('UPDATE risk_actions SET done_at = ?, done_by = ? WHERE id = ?').run(b.done ? today() : null, b.done ? req.user.name : null, a.id);
  if (b.text !== undefined || b.due_date !== undefined || b.owner_user_id !== undefined) {
    const t = b.text === undefined ? a.text : line1(b.text, 300);
    if (!t) throw new HttpError(400, 'Describe the action.');
    const owner = b.owner_user_id === undefined ? { id: a.owner_user_id, name: a.owner_name } : ownerFrom(p, b.owner_user_id);
    const due = b.due_date === undefined ? a.due_date : b.due_date && isDate(b.due_date) ? b.due_date : null;
    db.prepare('UPDATE risk_actions SET text = ?, owner_user_id = ?, owner_name = ?, due_date = ? WHERE id = ?').run(t, owner.id, owner.name, due, a.id);
  }
  res.json(loadRisk(r.id, { admin: isAdmin(req) }));
});
risksRouter.delete('/risk-actions/:aid', (req, res) => {
  const { a, r } = actionFor(req, req.params.aid);
  if (!isAdmin(req) && r.user_id !== req.user.id) throw new HttpError(403, 'Only an admin or whoever raised the risk can remove actions.');
  db.prepare('DELETE FROM risk_actions WHERE id = ?').run(a.id);
  res.json(loadRisk(r.id, { admin: isAdmin(req) }));
});

risksRouter.get('/projects/:id/risks/register.pdf', (req, res) => {
  const p = riskProject(req, req.params.id);
  const admin = isAdmin(req);
  const list = riskList(p.id, admin).filter((r) => req.query.all || r.status !== 'closed');
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="${String(p.name).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 50)}_Risk_register.pdf"`);
  renderRiskRegisterPdf({ project: p, list, admin, currency: costCurrency(p), branding: brandingForProject(p), labels: { CATEGORIES, RESPONSES, RATINGS } }, res);
});

// ------------------------------------------------------------------ AI suggestions

/** A compact picture of the project for the AI: recent issues, slipping tasks, weather losses, stock, costs. */
function riskContext(p, admin) {
  const since = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10);
  const t = today();
  const reports = db.prepare('SELECT report_date, issues, weather, notes FROM reports WHERE project_id = ? AND report_date >= ? ORDER BY report_date DESC LIMIT 40').all(p.id, since);
  const parse = (s) => {
    try {
      return JSON.parse(s || 'null');
    } catch {
      return null;
    }
  };
  const issues = reports.flatMap((r) => (parse(r.issues) || []).map((i) => ({ date: r.report_date, category: i.category, severity: i.severity, description: i.description, action: i.action }))).slice(0, 40);
  const weather = reports.map((r) => ({ date: r.report_date, w: parse(r.weather) })).filter((x) => x.w?.hours_lost || x.w?.impact).map((x) => ({ date: x.date, condition: x.w.condition, hours_lost: x.w.hours_lost, impact: x.w.impact })).slice(0, 15);
  const notes = reports.filter((r) => r.notes).map((r) => ({ date: r.report_date, notes: String(r.notes).slice(0, 300) })).slice(0, 10);
  const acts = db.prepare('SELECT name, section, start_date, end_date, progress FROM activities WHERE project_id = ?').all(p.id);
  const planned = (a) => {
    if (!a.start_date || !a.end_date) return null;
    if (t < a.start_date) return 0;
    if (t >= a.end_date) return 100;
    return Math.round(((Date.parse(t) - Date.parse(a.start_date)) / Math.max(1, Date.parse(a.end_date) - Date.parse(a.start_date))) * 100);
  };
  const slipping = acts.map((a) => ({ ...a, planned: planned(a) })).filter((a) => a.planned != null && a.progress < 100 && a.planned - a.progress > 10).sort((a, b) => b.planned - b.progress - (a.planned - a.progress)).slice(0, 12).map((a) => ({ task: a.name, section: a.section, planned: a.planned, actual: a.progress, finish: a.end_date }));
  let lowStock = [];
  try {
    lowStock = db.prepare('SELECT name, unit, reorder_level FROM materials WHERE project_id = ? AND active = 1 AND reorder_level IS NOT NULL').all(p.id).map((m) => m.name).slice(0, 10);
  } catch {}
  const existing = db.prepare("SELECT title FROM risks WHERE project_id = ? AND status != 'closed'").all(p.id).map((r) => r.title);
  const ctx = { project: { name: p.name, start: p.start_date, finish: p.end_date, location: p.location }, today: t, site_issues: issues, weather_losses: weather, site_notes: notes, slipping_tasks: slipping, materials_with_reorder_levels: lowStock, existing_risks: existing };
  if (admin) {
    try {
      const lines = db.prepare("SELECT name, budget FROM cost_lines WHERE project_id = ? AND kind != 'contingency'").all(p.id);
      if (lines.length) ctx.budget_lines = lines.map((l) => l.name).slice(0, 20);
    } catch {}
  }
  return ctx;
}

risksRouter.post(
  '/projects/:id/risks/suggest',
  wrap(async (req, res) => {
    const p = riskProject(req, req.params.id);
    if (!aiEnabled()) throw new HttpError(400, 'AI is not switched on for this server.');
    let found;
    try {
      found = await suggestRisksWithAI({ context: riskContext(p, isAdmin(req)) });
    } catch (e) {
      throw new HttpError(502, `The AI couldn't suggest risks: ${describeAIError(e)}`);
    }
    const clamp = (n) => Math.min(5, Math.max(1, Math.round(Number(n) || 3)));
    const ids = tx(() =>
      found.slice(0, 6).filter((s) => s.title?.trim()).map((s) => {
        const data = {
          title: line1(s.title, 160), cause: text(s.cause, 600), event: text(s.event, 600), effect: text(s.effect, 600),
          category: CATEGORIES[s.category] ? s.category : 'other', likelihood: clamp(s.likelihood), impact: clamp(s.impact),
          response: RESPONSES[s.response] ? s.response : 'reduce', actions: (s.actions || []).map((a) => line1(a, 300)).filter(Boolean).slice(0, 3), basis: text(s.basis, 400),
        };
        return db.prepare('INSERT INTO risk_suggestions (project_id, data, created_by) VALUES (?,?,?)').run(p.id, JSON.stringify(data), req.user.name).lastInsertRowid;
      })
    );
    res.json({ added: ids.length });
  })
);

function suggestionFor(req, sid) {
  const s = db.prepare("SELECT * FROM risk_suggestions WHERE id = ? AND status = 'pending'").get(sid);
  if (!s) throw new HttpError(404, 'Suggestion not found');
  const p = riskProject(req, s.project_id);
  return { s: { ...s, data: JSON.parse(s.data) }, p };
}
risksRouter.post('/risk-suggestions/:sid/accept', (req, res) => {
  const { s, p } = suggestionFor(req, req.params.sid);
  const d = s.data;
  const id = createRisk(p, { ...d, residual_likelihood: null, residual_impact: null, owner_user_id: null, owner_name: null, cost_exposure: null, time_exposure: null, review_date: null }, d.actions.map((t) => ({ text: t })), req, 'ai');
  db.prepare("UPDATE risk_suggestions SET status = 'accepted' WHERE id = ?").run(s.id);
  res.status(201).json(loadRisk(id, { admin: isAdmin(req) }));
});
risksRouter.post('/risk-suggestions/:sid/dismiss', (req, res) => {
  const { s } = suggestionFor(req, req.params.sid);
  db.prepare("UPDATE risk_suggestions SET status = 'dismissed' WHERE id = ?").run(s.id);
  res.json({ ok: true });
});

// ------------------------------------------------------------------ reminders
// Hourly: owners are reminded once when a review falls due and once when an action becomes overdue; on Mondays,
// admins get a summary of new and worsening risks from the past week.
export function runRiskReminders(now = new Date()) {
  const t = now.toISOString().slice(0, 10);
  const projects = db.prepare("SELECT DISTINCT p.* FROM projects p JOIN risks r ON r.project_id = p.id WHERE r.status != 'closed' AND p.company_id IS NOT NULL AND p.deleted_at IS NULL").all();
  for (const p of projects) {
    if (!planOf(p.company_id).features.risks) continue;
    for (const r of db.prepare("SELECT * FROM risks WHERE project_id = ? AND status = 'open' AND review_date IS NOT NULL AND review_date <= ?").all(p.id, t)) {
      if (r.owner_user_id) notifyRisk({ project: p, userId: r.owner_user_id, key: `risk-review:${r.id}:${r.review_date}`, title: `Review due – ${code(r)} ${r.title}`, body: `${p.name}: this risk was due for review on ${r.review_date}.` });
    }
    for (const a of db.prepare("SELECT a.*, r.number, r.title, r.owner_user_id AS risk_owner FROM risk_actions a JOIN risks r ON r.id = a.risk_id WHERE r.project_id = ? AND r.status != 'closed' AND a.done_at IS NULL AND a.due_date IS NOT NULL AND a.due_date < ?").all(p.id, t)) {
      const to = a.owner_user_id || a.risk_owner;
      if (to) notifyRisk({ project: p, userId: to, key: `risk-action:${a.id}:${a.due_date}`, title: `Overdue action – ${code(a)}`, body: `${p.name}: “${a.text}” was due on ${a.due_date}.` });
    }
    if (now.getUTCDay() === 1) {
      const weekAgo = new Date(now.getTime() - 7 * 86400000).toISOString().slice(0, 10);
      const fresh = db.prepare("SELECT COUNT(*) n FROM risks WHERE project_id = ? AND substr(created_at,1,10) >= ?").get(p.id, weekAgo).n;
      const worse = db.prepare(
        `SELECT COUNT(DISTINCT v.risk_id) n FROM risk_reviews v JOIN risks r ON r.id = v.risk_id WHERE r.project_id = ? AND v.date >= ? AND r.status != 'closed'
           AND v.likelihood * v.impact > (SELECT v2.likelihood * v2.impact FROM risk_reviews v2 WHERE v2.risk_id = v.risk_id AND v2.id < v.id ORDER BY v2.id DESC LIMIT 1)`
      ).get(p.id, weekAgo).n;
      const s = riskSummary(p.id);
      if (fresh || worse || s.critical || s.overdue_actions) {
        notifyRisk({ project: p, key: `risk-week:${p.id}:${t}`, title: `Risk summary – ${p.name}`, body: `${fresh} new, ${worse} worse this week · ${s.critical} critical, ${s.high} high open · ${s.overdue_actions} overdue actions.` });
      }
    }
  }
}
setInterval(() => {
  try {
    runRiskReminders();
  } catch (e) {
    console.warn('Risk reminders failed:', e.message);
  }
}, 3600000).unref();

// ================================================================== site issue → risk
const ISSUE_CATEGORY = { safety: 'safety', delay: 'programme', quality: 'quality', 'design/rfi': 'design', design: 'design', resources: 'supply', access: 'access', utilities: 'other', environmental: 'environmental' };
const SEVERITY_SCORE = { high: [4, 4], medium: [3, 3], low: [2, 2] };

// A site issue from a daily report, as a pre-filled risk (nothing is saved until the person adds it).
risksRouter.get('/projects/:id/risks/from-issue', (req, res) => {
  const p = riskProject(req, req.params.id);
  const rep = db.prepare('SELECT report_date, issues FROM reports WHERE id = ? AND project_id = ?').get(req.query.report, p.id);
  if (!rep) throw new HttpError(404, 'Report not found');
  let issues = [];
  try {
    issues = JSON.parse(rep.issues || '[]');
  } catch {}
  const i = issues[Number(req.query.index)];
  if (!i) throw new HttpError(404, 'Issue not found');
  const [l, im] = SEVERITY_SCORE[String(i.severity || '').toLowerCase()] || [3, 3];
  res.json({
    title: line1(i.description, 120) || 'Site issue',
    cause: `Site issue reported on ${rep.report_date}: ${i.description || ''}`.slice(0, 1000),
    event: '',
    effect: '',
    category: ISSUE_CATEGORY[String(i.category || '').toLowerCase()] || 'other',
    likelihood: l,
    impact: im,
    actions: i.action ? [{ text: line1(i.action, 300), owner_user_id: '', due_date: '' }] : [],
  });
});

// ================================================================== health and safety incidents
db.exec(`
CREATE TABLE IF NOT EXISTS incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  type TEXT NOT NULL,                     -- near_miss | first_aid | medical | lost_time | dangerous | property | environmental
  date TEXT NOT NULL, time TEXT,
  location TEXT,
  description TEXT NOT NULL,
  people TEXT,                            -- people involved (names, trade / employer)
  injury TEXT,                            -- nature of injury and body part
  days_lost INTEGER,
  immediate_action TEXT,
  root_cause TEXT, corrective_action TEXT,
  status TEXT NOT NULL DEFAULT 'open',    -- open | closed
  investigated_by TEXT, closed_at TEXT,
  risk_id INTEGER,                        -- a risk raised from this incident
  reported_by TEXT, user_id INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(project_id, number)
);
CREATE TABLE IF NOT EXISTS incident_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  incident_id INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  original_name TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_incidents_project ON incidents(project_id, date);
`);

export const INCIDENT_TYPES = {
  near_miss: 'Near miss', first_aid: 'First aid injury', medical: 'Medical treatment injury', lost_time: 'Lost-time injury',
  dangerous: 'Dangerous occurrence', property: 'Property / plant damage', environmental: 'Environmental incident',
};
const INJURY = new Set(['first_aid', 'medical', 'lost_time']);
const icode = (n) => `INC-${String(n.number ?? n).padStart(3, '0')}`;

function loadIncident(id) {
  const i = db.prepare('SELECT * FROM incidents WHERE id = ?').get(id);
  if (!i) return null;
  const photos = db.prepare('SELECT id, original_name FROM incident_photos WHERE incident_id = ? ORDER BY id').all(i.id).map((x) => ({ ...x }));
  const risk = i.risk_id ? db.prepare('SELECT id, number, title FROM risks WHERE id = ?').get(i.risk_id) : null;
  return { ...i, code: icode(i), injury_type: INJURY.has(i.type), photos, risk: risk ? { id: risk.id, code: code(risk), title: risk.title } : null };
}

/** Safety statistics for a project (optionally only incidents up to a date). */
export function safetyStats(project, upTo = today()) {
  const all = db.prepare('SELECT type, date FROM incidents WHERE project_id = ? AND date <= ? ORDER BY date').all(project.id, upTo);
  const lastLti = [...all].reverse().find((i) => i.type === 'lost_time');
  const since = lastLti ? lastLti.date : project.start_date && project.start_date <= upTo ? project.start_date : null;
  const days = since ? Math.max(0, Math.round((Date.parse(upTo) - Date.parse(since)) / 86400000)) : null;
  const month = upTo.slice(0, 7);
  const byType = (list) => Object.fromEntries(Object.keys(INCIDENT_TYPES).map((k) => [k, list.filter((i) => i.type === k).length]));
  return {
    days_since_lti: days,
    since_lti_from: lastLti ? 'last_lti' : since ? 'start' : null,
    total: all.length,
    this_month: all.filter((i) => i.date.startsWith(month)).length,
    by_type: byType(all),
    month_by_type: byType(all.filter((i) => i.date.startsWith(month))),
    open: db.prepare("SELECT COUNT(*) n FROM incidents WHERE project_id = ? AND status = 'open'").get(project.id).n,
  };
}

function incidentFor(req, iid) {
  const row = db
    .prepare(`SELECT i.id, i.project_id FROM incidents i JOIN projects p ON p.id = i.project_id WHERE i.id = ? AND ${projectScope(req).sql}`)
    .get(iid, ...projectScope(req).params);
  if (!row) throw new HttpError(404, 'Incident not found');
  const p = riskProject(req, row.project_id);
  return { i: loadIncident(row.id), p };
}

const photoStore = multer({
  storage: multer.diskStorage({ destination: UPLOAD_DIR, filename: (_r, f, cb) => cb(null, `inc-${Date.now()}-${crypto.randomBytes(5).toString('hex')}${path.extname(f.originalname).toLowerCase()}`) }),
  limits: { fileSize: 15 * 1024 * 1024, files: 10 },
  fileFilter: (_r, f, cb) => cb(null, /^image\/(jpeg|png|webp)$/.test(f.mimetype)),
});
const dropFiles = (files) => (files || []).forEach((f) => fs.rm(f.path, { force: true }, () => {}));

function readIncident(b, cur = {}) {
  const d = (k) => (b[k] === undefined ? cur[k] : b[k]);
  const type = INCIDENT_TYPES[d('type')] ? d('type') : null;
  if (!type) throw new HttpError(400, 'Choose the type of incident.');
  const date = d('date');
  if (!isDate(date)) throw new HttpError(400, 'Enter the date of the incident.');
  if (date > today()) throw new HttpError(400, 'The incident date can’t be in the future.');
  const description = text(d('description'), 4000);
  if (!description) throw new HttpError(400, 'Describe what happened.');
  const time = /^\d{2}:\d{2}$/.test(d('time') || '') ? d('time') : null;
  const daysLost = d('days_lost') === '' || d('days_lost') == null ? null : Math.max(0, Math.round(Number(d('days_lost')) || 0));
  return {
    type, date, time, description, location: line1(d('location'), 160), people: text(d('people'), 1000), injury: text(d('injury'), 1000), days_lost: daysLost,
    immediate_action: text(d('immediate_action'), 2000),
  };
}

risksRouter.get('/projects/:id/incidents', (req, res) => {
  const p = riskProject(req, req.params.id);
  res.json({
    types: INCIDENT_TYPES,
    stats: safetyStats(p),
    incidents: db.prepare('SELECT id FROM incidents WHERE project_id = ? ORDER BY date DESC, number DESC').all(p.id).map((r) => loadIncident(r.id)),
  });
});

// Anyone on the team reports an incident (usually from their phone, with photos). Injuries alert the admins.
risksRouter.post(
  '/projects/:id/incidents',
  photoStore.array('photos', 10),
  wrap(async (req, res) => {
    try {
      const p = riskProject(req, req.params.id);
      const f = readIncident(req.body || {});
      const id = tx(() => {
        const n = (db.prepare('SELECT MAX(number) m FROM incidents WHERE project_id = ?').get(p.id).m || 0) + 1;
        const iid = db
          .prepare('INSERT INTO incidents (project_id, number, type, date, time, location, description, people, injury, days_lost, immediate_action, reported_by, user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(p.id, n, f.type, f.date, f.time, f.location, f.description, f.people, f.injury, f.days_lost, f.immediate_action, req.user.name, req.user.id).lastInsertRowid;
        for (const file of req.files || []) db.prepare('INSERT INTO incident_photos (incident_id, filename, original_name) VALUES (?,?,?)').run(iid, file.filename, line1(file.originalname, 160));
        return Number(iid);
      });
      const inc = loadIncident(id);
      if (inc.injury_type || inc.type === 'dangerous') {
        notifyRisk({ project: p, key: `incident:${inc.id}`, title: `${INCIDENT_TYPES[inc.type]} – ${p.name}`, body: `${inc.code} reported by ${req.user.name}${inc.location ? ` at ${inc.location}` : ''}: ${inc.description.slice(0, 140)}`, url: `/projects/${p.id}/risks?tab=safety` });
      }
      res.status(201).json(inc);
    } catch (e) {
      dropFiles(req.files);
      throw e;
    }
  })
);

risksRouter.get('/incidents/:iid', (req, res) => res.json(incidentFor(req, req.params.iid).i));

// Edit the report (whoever reported it, or an admin) and record the investigation (admins).
risksRouter.put('/incidents/:iid', (req, res) => {
  const { i } = incidentFor(req, req.params.iid);
  const admin = isAdmin(req);
  if (!admin && i.user_id !== req.user.id) throw new HttpError(403, 'Only whoever reported it or an admin can change this incident.');
  if (i.status === 'closed') throw new HttpError(400, 'Reopen the incident to change it.');
  const b = req.body || {};
  const f = readIncident(b, i);
  db.prepare('UPDATE incidents SET type=?, date=?, time=?, location=?, description=?, people=?, injury=?, days_lost=?, immediate_action=? WHERE id=?').run(
    f.type, f.date, f.time, f.location, f.description, f.people, f.injury, f.days_lost, f.immediate_action, i.id
  );
  if (admin && (b.root_cause !== undefined || b.corrective_action !== undefined)) {
    db.prepare('UPDATE incidents SET root_cause = ?, corrective_action = ?, investigated_by = ? WHERE id = ?').run(
      b.root_cause === undefined ? i.root_cause : text(b.root_cause, 2000), b.corrective_action === undefined ? i.corrective_action : text(b.corrective_action, 2000), req.user.name, i.id
    );
  }
  res.json(loadIncident(i.id));
});

risksRouter.post('/incidents/:iid/photos', photoStore.array('photos', 10), wrap(async (req, res) => {
  try {
    const { i } = incidentFor(req, req.params.iid);
    if (!isAdmin(req) && i.user_id !== req.user.id) throw new HttpError(403, 'Only whoever reported it or an admin can add photos.');
    if (!req.files?.length) throw new HttpError(400, 'Choose photos (JPEG or PNG).');
    for (const file of req.files) db.prepare('INSERT INTO incident_photos (incident_id, filename, original_name) VALUES (?,?,?)').run(i.id, file.filename, line1(file.originalname, 160));
    res.json(loadIncident(i.id));
  } catch (e) {
    dropFiles(req.files);
    throw e;
  }
}));

risksRouter.get('/incidents/:iid/photos/:pid', (req, res) => {
  const { i } = incidentFor(req, req.params.iid);
  const ph = db.prepare('SELECT * FROM incident_photos WHERE id = ? AND incident_id = ?').get(req.params.pid, i.id);
  if (!ph) throw new HttpError(404, 'Photo not found');
  res.set('Cache-Control', 'private, max-age=604800');
  res.sendFile(path.join(UPLOAD_DIR, ph.filename));
});

// Close (admins, after the investigation) or reopen.
risksRouter.post('/incidents/:iid/status', (req, res) => {
  const { i } = incidentFor(req, req.params.iid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only admins can close or reopen incidents.');
  const close = req.body?.status === 'closed';
  if (close && (!i.root_cause || !i.corrective_action)) throw new HttpError(400, 'Record the root cause and corrective action before closing the incident.');
  db.prepare(`UPDATE incidents SET status = ?, closed_at = ${close ? "datetime('now')" : 'NULL'} WHERE id = ?`).run(close ? 'closed' : 'open', i.id);
  res.json(loadIncident(i.id));
});

risksRouter.delete('/incidents/:iid', (req, res) => {
  const { i } = incidentFor(req, req.params.iid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only admins can delete incidents.');
  const files = db.prepare('SELECT filename FROM incident_photos WHERE incident_id = ?').all(i.id);
  db.prepare('DELETE FROM incidents WHERE id = ?').run(i.id);
  for (const f of files) fs.rm(path.join(UPLOAD_DIR, f.filename), { force: true }, () => {});
  res.json({ ok: true });
});

// Raise a risk from an incident (pre-filled; linked back to the incident).
risksRouter.post('/incidents/:iid/raise-risk', (req, res) => {
  const { i, p } = incidentFor(req, req.params.iid);
  if (i.risk_id) throw new HttpError(409, 'A risk has already been raised from this incident.');
  const fields = readRisk(
    // The title can be shown to clients, so it names the type and place only; the details stay in the cause.
    { title: `Repeat of a ${INCIDENT_TYPES[i.type].toLowerCase()}${i.location ? ` at ${i.location}` : ''}`.slice(0, 150), cause: i.root_cause || `${icode(i)} on ${i.date}: ${i.description}`, event: 'A similar incident happens again', effect: i.injury_type ? 'Injury to workers; lost time and possible stop-work' : 'Damage, delay and cost', category: i.type === 'environmental' ? 'environmental' : 'safety', likelihood: 3, impact: i.type === 'lost_time' || i.type === 'dangerous' ? 5 : i.injury_type ? 4 : 3, review_date: null },
    { review_date: null },
    p,
    isAdmin(req)
  );
  const rid = createRisk(p, fields, i.corrective_action ? [{ text: i.corrective_action.slice(0, 300) }] : [], req);
  db.prepare('UPDATE incidents SET risk_id = ? WHERE id = ?').run(rid, i.id);
  res.status(201).json(loadRisk(rid, { admin: isAdmin(req) }));
});

// ================================================================== client-facing summaries (reports and the portal)
/** Open risks without cost exposure, plus incident numbers (no names or injury details). */
export function riskReport(project, asOf = today()) {
  const risks = db
    .prepare("SELECT id FROM risks WHERE project_id = ? AND status != 'closed' AND substr(created_at, 1, 10) <= ?")
    .all(project.id, asOf)
    .map((r) => loadRisk(r.id, { admin: false }))
    .sort((a, b) => b.score - a.score);
  const stats = safetyStats(project, asOf);
  if (!risks.length && !stats.total) return null;
  const count = (k) => risks.filter((r) => r.rating === k).length;
  return {
    counts: { critical: count('critical'), high: count('high'), medium: count('medium'), low: count('low'), occurred: risks.filter((r) => r.status === 'occurred').length },
    risks: risks.slice(0, 12).map((r) => ({ code: r.code, title: r.title, category: CATEGORIES[r.category], score: r.score, rating: r.rating, status: r.status, owner: r.owner_name, response: RESPONSES[r.response], actions_open: r.actions_open, actions: r.actions.length, trend: r.trend })),
    safety: { days_since_lti: stats.days_since_lti, total: stats.total, this_month: stats.this_month, by_type: stats.by_type },
  };
}
