// Quality (Business plan): checklist templates, inspections (pass / fail / N/A per item, hold points signed off by the
// client's inspector in the portal), and snag lists (open → fixed → verified). Failed inspection items become snags.
// Everyone on the team runs inspections and reports snags; admins manage templates, verify snags and delete records.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { db, tx, UPLOAD_DIR } from './db.js';
import { brandingForProject, companyProject, isPlatformAdmin, projectScope } from './auth.js';
import { planOf, planWith } from './plans.js';
import { notifyQuality } from './notifications.js';
import { appUrl, sendMail, holdPointEmail } from './mail.js';
import { renderInspectionPdf, renderSnagListPdf } from './qualityPdf.js';

db.exec(`
CREATE TABLE IF NOT EXISTS qa_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT,
  items TEXT NOT NULL,                     -- JSON [{text, hold}]
  archived INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS inspections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  template_name TEXT NOT NULL,
  activity_id INTEGER REFERENCES activities(id) ON DELETE SET NULL,
  location TEXT,
  planned_date TEXT,
  status TEXT NOT NULL DEFAULT 'open',     -- open | awaiting_approval | passed | failed
  notes TEXT,
  inspected_by TEXT, inspected_at TEXT,
  hold_by TEXT, hold_org TEXT, hold_decision TEXT, hold_note TEXT, hold_at TEXT,
  reinspect_of INTEGER,
  created_by TEXT, user_id INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(project_id, number)
);
CREATE TABLE IF NOT EXISTS inspection_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inspection_id INTEGER NOT NULL REFERENCES inspections(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  hold INTEGER NOT NULL DEFAULT 0,
  result TEXT,                             -- pass | fail | na
  comment TEXT,
  snag_id INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS qa_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inspection_id INTEGER REFERENCES inspections(id) ON DELETE CASCADE,
  item_id INTEGER,
  snag_id INTEGER REFERENCES snags(id) ON DELETE CASCADE,
  kind TEXT,                               -- before | after (snags)
  filename TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS snags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  location TEXT,
  trade TEXT,
  subcontractor TEXT,
  priority TEXT NOT NULL DEFAULT 'medium', -- low | medium | high
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'open',     -- open | fixed | closed
  fixed_note TEXT, fixed_by TEXT, fixed_at TEXT,
  verified_by TEXT, verified_org TEXT, verified_at TEXT, verified_method TEXT,   -- site | portal
  reopened INTEGER NOT NULL DEFAULT 0, reopen_note TEXT,
  inspection_id INTEGER, item_id INTEGER,
  raised_by TEXT, user_id INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(project_id, number)
);
CREATE INDEX IF NOT EXISTS idx_inspections_project ON inspections(project_id, status);
CREATE INDEX IF NOT EXISTS idx_snags_project ON snags(project_id, status);
`);
if (!db.prepare('PRAGMA table_info(projects)').all().some((c) => c.name === 'qa_require_inspection')) {
  db.exec('ALTER TABLE projects ADD COLUMN qa_require_inspection INTEGER NOT NULL DEFAULT 0'); // tasks can't reach 100% until inspected
}

// ------------------------------------------------------------------ starter templates
const H = (text) => ({ text, hold: true });
export const STARTER_TEMPLATES = [
  ['Setting out', 'Substructure', ['Benchmarks and grid lines checked against the drawings', 'Building corners and levels checked', 'Profiles and pegs protected', H('Setting out approved by the client’s representative')]],
  ['Excavation and foundations', 'Substructure', ['Excavation to the correct depth and dimensions', 'Formation level clean, dry and compacted', 'Ground conditions as expected (no soft spots)', 'Blinding to the correct thickness and level', H('Formation inspected and approved before concreting')]],
  ['Reinforcement (pre-pour)', 'Structure', ['Bar sizes, spacing and laps as per bar schedule', 'Cover spacers fixed at the correct cover', 'Starter bars and chairs in place', 'Formwork clean, tight and propped', 'Embedded services and sleeves in place', H('Reinforcement approved by the engineer before pouring')]],
  ['Concrete pour', 'Structure', ['Concrete grade and slump checked on delivery', 'Delivery tickets recorded', 'Cube samples taken and labelled', 'Concrete vibrated and levelled', 'Curing started and protected']],
  ['Blockwork', 'Structure', ['Blocks of the specified type and strength', 'Mortar mix as specified', 'Walls plumb, level and in line', 'Joints filled, 10 mm and consistent', 'Wall ties and reinforcement at the specified courses', 'Lintels over openings, with bearing']],
  ['Roofing', 'Envelope', ['Trusses or rafters to drawing, braced and fixed', 'Purlins at the specified spacing', 'Roof sheets lapped and fixed as specified', 'Flashings and ridge caps sealed', 'Gutters and downpipes falling to outlets', H('Roof structure approved before covering')]],
  ['Plastering and rendering', 'Finishes', ['Background clean and wetted', 'Mix as specified', 'Thickness and finish to specification', 'Corners and edges straight', 'No cracks, hollows or blemishes']],
  ['Tiling', 'Finishes', ['Tiles of the approved type and colour', 'Substrate level and sound', 'Setting out and joints even', 'Falls to drains (wet areas)', 'Grouting complete and clean', 'No hollow or cracked tiles']],
  ['Waterproofing', 'Envelope', ['Surface clean, dry and primed', 'Membrane laps and upstands as specified', 'Detailing at pipes, drains and corners', H('Flood test passed (24 hours) and approved')]],
  ['Plumbing pressure test', 'Services', ['Pipework sizes and routes as per drawings', 'Supports and brackets at correct spacing', 'Pressure test applied for the specified time', 'No drop in pressure or leaks', H('Pressure test witnessed and approved before covering')]],
  ['Electrical first fix', 'Services', ['Conduits and boxes as per the layout', 'Cable sizes as specified', 'Circuits labelled and separated', 'Earthing in place', H('First fix approved before plastering')]],
  ['Painting', 'Finishes', ['Surfaces prepared and filled', 'Primer / undercoat applied', 'Number of coats as specified', 'Even colour, no runs or patches', 'Adjacent surfaces clean']],
];

/** Gives a company its starter templates the first time it uses Quality. */
function ensureTemplates(companyId) {
  if (db.prepare('SELECT 1 FROM qa_templates WHERE company_id = ? LIMIT 1').get(companyId)) return;
  tx(() => {
    for (const [name, category, items] of STARTER_TEMPLATES) {
      db.prepare('INSERT INTO qa_templates (company_id, name, category, items, updated_by) VALUES (?,?,?,?,?)').run(
        companyId, name, category, JSON.stringify(items.map((i) => (typeof i === 'string' ? { text: i, hold: false } : i))), 'Proj4D'
      );
    }
  });
}

// ------------------------------------------------------------------ helpers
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
const isAdmin = (req) => req.user.role === 'admin' || isPlatformAdmin(req.user);
export const icode = (i) => `INS-${String(i.number).padStart(3, '0')}`;
export const scode = (s) => `SN-${String(s.number).padStart(3, '0')}`;
export const PRIORITY = { low: 'Low', medium: 'Medium', high: 'High' };

/** The project, if its owner's plan includes Quality (Business; also during the trial). */
function qaProject(req, id) {
  const p = companyProject(req, id);
  if (!isPlatformAdmin(req.user) && !planOf(p.company_id).features.quality) {
    const e = new HttpError(402, `Quality checks are included in the ${planWith('quality')?.name || 'Business'} plan. Upgrade for inspections, hold points and snag lists.`);
    e.code = 'upgrade';
    throw e;
  }
  return p;
}

const upload = multer({
  storage: multer.diskStorage({ destination: UPLOAD_DIR, filename: (_r, f, cb) => cb(null, `qa-${Date.now()}-${crypto.randomBytes(5).toString('hex')}${path.extname(f.originalname).toLowerCase()}`) }),
  limits: { fileSize: 15 * 1024 * 1024, files: 10 },
  fileFilter: (_r, f, cb) => cb(null, /^image\/(jpeg|png|webp)$/.test(f.mimetype)),
});
const drop = (files) => (files || []).forEach((f) => fs.rm(f.path, { force: true }, () => {}));

// ------------------------------------------------------------------ loading
export function loadInspection(id) {
  const i = db.prepare('SELECT * FROM inspections WHERE id = ?').get(id);
  if (!i) return null;
  const items = db.prepare('SELECT * FROM inspection_items WHERE inspection_id = ? ORDER BY sort_order, id').all(i.id).map((x) => ({ ...x, hold: Boolean(x.hold) }));
  const photos = db.prepare('SELECT id, item_id FROM qa_photos WHERE inspection_id = ? ORDER BY id').all(i.id).map((x) => ({ ...x }));
  const act = i.activity_id ? db.prepare('SELECT id, name, section FROM activities WHERE id = ?').get(i.activity_id) : null;
  const counts = { pass: 0, fail: 0, na: 0, todo: 0 };
  for (const x of items) counts[x.result || 'todo']++;
  return { ...i, code: icode(i), items, photos, activity: act ? { ...act } : null, counts, has_hold: items.some((x) => x.hold) };
}
export function loadSnag(id) {
  const s = db.prepare('SELECT * FROM snags WHERE id = ?').get(id);
  if (!s) return null;
  const photos = db.prepare('SELECT id, kind FROM qa_photos WHERE snag_id = ? ORDER BY id').all(s.id).map((x) => ({ ...x }));
  const insp = s.inspection_id ? db.prepare('SELECT id, number FROM inspections WHERE id = ?').get(s.inspection_id) : null;
  return { ...s, code: scode(s), photos, inspection: insp ? { id: insp.id, code: icode(insp) } : null, overdue: s.status === 'open' && Boolean(s.due_date) && s.due_date < today() };
}

/** Numbers for the dashboard card and the page header. */
export function qualitySummary(projectId) {
  const insp = db.prepare("SELECT status FROM inspections WHERE project_id = ? AND status != 'open'").all(projectId);
  const done = insp.length;
  // First-time pass rate: inspections passed without being a re-inspection of a failed one.
  const firstPass = db.prepare("SELECT COUNT(*) n FROM inspections WHERE project_id = ? AND status = 'passed' AND reinspect_of IS NULL").get(projectId).n;
  const first = db.prepare("SELECT COUNT(*) n FROM inspections WHERE project_id = ? AND status IN ('passed','failed') AND reinspect_of IS NULL").get(projectId).n;
  const snags = db.prepare("SELECT status, trade, due_date FROM snags WHERE project_id = ? AND status != 'closed'").all(projectId);
  const byTrade = {};
  for (const s of snags.filter((x) => x.status === 'open')) byTrade[s.trade || 'Unassigned'] = (byTrade[s.trade || 'Unassigned'] || 0) + 1;
  return {
    inspections_done: done,
    first_time_pass: first ? Math.round((firstPass / first) * 100) : null,
    awaiting_approval: insp.filter((x) => x.status === 'awaiting_approval').length,
    open_inspections: db.prepare("SELECT COUNT(*) n FROM inspections WHERE project_id = ? AND status = 'open'").get(projectId).n,
    overdue_inspections: db.prepare("SELECT COUNT(*) n FROM inspections WHERE project_id = ? AND status = 'open' AND planned_date < ?").get(projectId, today()).n,
    snags_open: snags.filter((x) => x.status === 'open').length,
    snags_fixed: snags.filter((x) => x.status === 'fixed').length,
    snags_overdue: snags.filter((x) => x.status === 'open' && x.due_date && x.due_date < today()).length,
    by_trade: Object.entries(byTrade).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([trade, n]) => ({ trade, n })),
  };
}

/** The client's inspectors on a project (client portal users with the inspector role). */
export function inspectorsOf(projectId) {
  try {
    return db.prepare("SELECT cu.* FROM project_clients pc JOIN client_users cu ON cu.id = pc.client_user_id WHERE pc.project_id = ? AND pc.role = 'inspector'").all(projectId).map((c) => ({ ...c }));
  } catch {
    return [];
  }
}

function inspectionFor(req, iid) {
  const row = db
    .prepare(`SELECT i.id, i.project_id FROM inspections i JOIN projects p ON p.id = i.project_id WHERE i.id = ? AND ${projectScope(req).sql}`)
    .get(iid, ...projectScope(req).params);
  if (!row) throw new HttpError(404, 'Inspection not found');
  return { i: loadInspection(row.id), p: qaProject(req, row.project_id) };
}
function snagFor(req, sid) {
  const row = db.prepare(`SELECT s.id, s.project_id FROM snags s JOIN projects p ON p.id = s.project_id WHERE s.id = ? AND ${projectScope(req).sql}`).get(sid, ...projectScope(req).params);
  if (!row) throw new HttpError(404, 'Snag not found');
  return { s: loadSnag(row.id), p: qaProject(req, row.project_id) };
}

// ------------------------------------------------------------------ routes: overview and templates
export const qualityRouter = express.Router();

qualityRouter.get('/projects/:id/quality', (req, res) => {
  const p = qaProject(req, req.params.id);
  ensureTemplates(p.company_id);
  res.json({
    project: { id: p.id, name: p.name },
    role: isAdmin(req) ? 'admin' : 'member',
    me: req.user.id,
    require_inspection: Boolean(p.qa_require_inspection),
    summary: qualitySummary(p.id),
    templates: db.prepare('SELECT id, name, category, items FROM qa_templates WHERE company_id = ? AND archived = 0 ORDER BY category, name').all(p.company_id).map((t) => ({ ...t, items: JSON.parse(t.items) })),
    activities: db.prepare('SELECT id, name, section, progress FROM activities WHERE project_id = ? ORDER BY sort_order, id').all(p.id).map((a) => ({ ...a })),
    inspections: db.prepare('SELECT id FROM inspections WHERE project_id = ? ORDER BY (status = \'passed\'), COALESCE(planned_date, created_at) DESC, number DESC').all(p.id).map((r) => {
      const { items, ...rest } = loadInspection(r.id);
      return rest;
    }),
    snags: db.prepare("SELECT id FROM snags WHERE project_id = ? ORDER BY (status = 'closed'), CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, COALESCE(due_date, '9999'), number").all(p.id).map((r) => loadSnag(r.id)),
    trades: db.prepare("SELECT DISTINCT trade FROM snags WHERE project_id = ? AND trade IS NOT NULL ORDER BY trade").all(p.id).map((r) => r.trade),
    subcontractors: db.prepare("SELECT DISTINCT subcontractor FROM snags WHERE project_id = ? AND subcontractor IS NOT NULL ORDER BY subcontractor").all(p.id).map((r) => r.subcontractor),
    inspectors: inspectorsOf(p.id).map((c) => ({ name: c.name, email: c.email })),
  });
});

qualityRouter.get('/projects/:id/quality/summary', (req, res) => {
  const p = companyProject(req, req.params.id);
  if (!isPlatformAdmin(req.user) && !planOf(p.company_id).features.quality) return res.json({ available: false });
  res.json({ available: true, ...qualitySummary(p.id) });
});

qualityRouter.put('/projects/:id/quality/settings', (req, res) => {
  const p = qaProject(req, req.params.id);
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can change quality settings.');
  db.prepare('UPDATE projects SET qa_require_inspection = ? WHERE id = ?').run(req.body?.require_inspection ? 1 : 0, p.id);
  res.json({ ok: true });
});

function readTemplate(b) {
  const name = line1(b.name, 120);
  if (!name) throw new HttpError(400, 'Give the checklist a name.');
  const items = (Array.isArray(b.items) ? b.items : []).map((i) => ({ text: line1(i.text, 300), hold: Boolean(i.hold) })).filter((i) => i.text).slice(0, 80);
  if (!items.length) throw new HttpError(400, 'Add at least one item to check.');
  return { name, category: line1(b.category, 60), items };
}
qualityRouter.post('/projects/:id/quality/templates', (req, res) => {
  const p = qaProject(req, req.params.id);
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can manage checklists.');
  const t = readTemplate(req.body || {});
  const id = db.prepare('INSERT INTO qa_templates (company_id, name, category, items, updated_by) VALUES (?,?,?,?,?)').run(p.company_id, t.name, t.category, JSON.stringify(t.items), req.user.name).lastInsertRowid;
  res.status(201).json({ id: Number(id), ...t });
});
function templateFor(req, tid) {
  const t = db.prepare('SELECT * FROM qa_templates WHERE id = ?').get(tid);
  if (!t) throw new HttpError(404, 'Checklist not found');
  if (!isPlatformAdmin(req.user) && t.company_id !== req.company.id) throw new HttpError(404, 'Checklist not found');
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can manage checklists.');
  return t;
}
qualityRouter.put('/quality/templates/:tid', (req, res) => {
  const t0 = templateFor(req, req.params.tid);
  const t = readTemplate(req.body || {});
  db.prepare("UPDATE qa_templates SET name = ?, category = ?, items = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?").run(t.name, t.category, JSON.stringify(t.items), req.user.name, t0.id);
  res.json({ id: t0.id, ...t });
});
qualityRouter.delete('/quality/templates/:tid', (req, res) => {
  const t = templateFor(req, req.params.tid);
  db.prepare('UPDATE qa_templates SET archived = 1 WHERE id = ?').run(t.id); // inspections keep their own copy of the items
  res.json({ ok: true });
});

// ------------------------------------------------------------------ inspections
function nextNumber(table, projectId) {
  return (db.prepare(`SELECT MAX(number) m FROM ${table} WHERE project_id = ?`).get(projectId).m || 0) + 1;
}

// Start or schedule an inspection from a checklist (its items are copied, so later template edits don't change it).
qualityRouter.post('/projects/:id/inspections', (req, res) => {
  const p = qaProject(req, req.params.id);
  const b = req.body || {};
  const t = db.prepare('SELECT * FROM qa_templates WHERE id = ? AND company_id = ?').get(b.template_id, p.company_id);
  if (!t) throw new HttpError(400, 'Choose a checklist.');
  const act = b.activity_id ? db.prepare('SELECT id FROM activities WHERE id = ? AND project_id = ?').get(b.activity_id, p.id) : null;
  if (b.activity_id && !act) throw new HttpError(400, 'Choose a task from this project.');
  const planned = b.planned_date && isDate(b.planned_date) ? b.planned_date : null;
  const id = tx(() => {
    const iid = db
      .prepare('INSERT INTO inspections (project_id, number, template_name, activity_id, location, planned_date, created_by, user_id) VALUES (?,?,?,?,?,?,?,?)')
      .run(p.id, nextNumber('inspections', p.id), t.name, act?.id || null, line1(b.location, 160), planned, req.user.name, req.user.id).lastInsertRowid;
    JSON.parse(t.items).forEach((it, k) => db.prepare('INSERT INTO inspection_items (inspection_id, text, hold, sort_order) VALUES (?,?,?,?)').run(iid, it.text, it.hold ? 1 : 0, k));
    return Number(iid);
  });
  res.status(201).json(loadInspection(id));
});

qualityRouter.get('/inspections/:iid', (req, res) => res.json(inspectionFor(req, req.params.iid).i));

// Record results while the inspection is open: item results/comments, location, task, notes.
qualityRouter.put('/inspections/:iid', (req, res) => {
  const { i, p } = inspectionFor(req, req.params.iid);
  if (i.status !== 'open') throw new HttpError(400, 'This inspection has been signed off.');
  const b = req.body || {};
  tx(() => {
    if (b.location !== undefined || b.notes !== undefined || b.planned_date !== undefined || b.activity_id !== undefined) {
      const act = b.activity_id ? db.prepare('SELECT id FROM activities WHERE id = ? AND project_id = ?').get(b.activity_id, p.id) : null;
      db.prepare('UPDATE inspections SET location = ?, notes = ?, planned_date = ?, activity_id = ? WHERE id = ?').run(
        b.location === undefined ? i.location : line1(b.location, 160),
        b.notes === undefined ? i.notes : text(b.notes, 2000),
        b.planned_date === undefined ? i.planned_date : isDate(b.planned_date) ? b.planned_date : null,
        b.activity_id === undefined ? i.activity_id : act?.id || null,
        i.id
      );
    }
    for (const it of Array.isArray(b.items) ? b.items : []) {
      const result = ['pass', 'fail', 'na'].includes(it.result) ? it.result : null;
      db.prepare('UPDATE inspection_items SET result = ?, comment = ? WHERE id = ? AND inspection_id = ?').run(result, text(it.comment, 1000), it.id, i.id);
    }
  });
  res.json(loadInspection(i.id));
});

qualityRouter.post(
  '/inspections/:iid/photos',
  upload.array('photos', 10),
  wrap(async (req, res) => {
    try {
      const { i } = inspectionFor(req, req.params.iid);
      if (!req.files?.length) throw new HttpError(400, 'Choose photos (JPEG or PNG).');
      const itemId = req.body?.item_id ? db.prepare('SELECT id FROM inspection_items WHERE id = ? AND inspection_id = ?').get(req.body.item_id, i.id)?.id || null : null;
      for (const f of req.files) db.prepare('INSERT INTO qa_photos (inspection_id, item_id, filename) VALUES (?,?,?)').run(i.id, itemId, f.filename);
      res.json(loadInspection(i.id));
    } catch (e) {
      drop(req.files);
      throw e;
    }
  })
);

export function sendQaPhoto(id, res, where) {
  const ph = db.prepare(`SELECT * FROM qa_photos WHERE id = ? AND ${where.sql}`).get(id, ...where.params);
  if (!ph) throw new HttpError(404, 'Photo not found');
  res.set('Cache-Control', 'private, max-age=604800');
  res.sendFile(path.join(UPLOAD_DIR, ph.filename));
}
qualityRouter.get('/inspections/:iid/photos/:pid', (req, res) => {
  const { i } = inspectionFor(req, req.params.iid);
  sendQaPhoto(req.params.pid, res, { sql: 'inspection_id = ?', params: [i.id] });
});

/** Turns failed items into snags (once each); photos of the item go with it. */
function snagsFromFailures(i, byName, userId) {
  const made = [];
  for (const it of i.items.filter((x) => x.result === 'fail' && !x.snag_id)) {
    const sid = db
      .prepare('INSERT INTO snags (project_id, number, title, description, location, priority, inspection_id, item_id, raised_by, user_id) VALUES (?,?,?,?,?,?,?,?,?,?)')
      // The comment says what's wrong (the defect); the check it failed goes in the details.
      .run(i.project_id, nextNumber('snags', i.project_id), (it.comment || `Not acceptable: ${it.text}`).slice(0, 160), `Failed check in ${icode(i)} ${i.template_name}: ${it.text}`, i.location, it.hold ? 'high' : 'medium', i.id, it.id, byName, userId).lastInsertRowid;
    db.prepare('UPDATE inspection_items SET snag_id = ? WHERE id = ?').run(sid, it.id);
    for (const ph of i.photos.filter((x) => x.item_id === it.id)) {
      const src = db.prepare('SELECT filename FROM qa_photos WHERE id = ?').get(ph.id).filename;
      const copy = `qa-${Date.now()}-${crypto.randomBytes(5).toString('hex')}${path.extname(src)}`;
      try {
        fs.copyFileSync(path.join(UPLOAD_DIR, src), path.join(UPLOAD_DIR, copy));
        db.prepare("INSERT INTO qa_photos (snag_id, kind, filename) VALUES (?, 'before', ?)").run(sid, copy);
      } catch {}
    }
    made.push(Number(sid));
  }
  return made;
}

// Sign off: every item needs a result. Failures → failed (and snags); hold points → awaiting the inspector; else passed.
qualityRouter.post(
  '/inspections/:iid/submit',
  wrap(async (req, res) => {
    const { i, p } = inspectionFor(req, req.params.iid);
    if (i.status !== 'open') throw new HttpError(400, 'Already signed off.');
    if (i.counts.todo) throw new HttpError(400, `Mark every item as pass, fail or N/A (${i.counts.todo} left).`);
    const failed = i.counts.fail > 0;
    const hold = !failed && i.items.some((x) => x.hold && x.result === 'pass');
    const status = failed ? 'failed' : hold ? 'awaiting_approval' : 'passed';
    let snags = [];
    tx(() => {
      db.prepare("UPDATE inspections SET status = ?, inspected_by = ?, inspected_at = datetime('now') WHERE id = ?").run(status, req.user.name, i.id);
      if (failed) snags = snagsFromFailures(i, req.user.name, req.user.id);
    });
    let emailed = 0;
    if (hold) {
      const base = appUrl(req) || `${req.protocol}://${req.get('host')}`;
      const company = db.prepare('SELECT name FROM companies WHERE id = ?').get(p.company_id)?.name || '';
      for (const c of inspectorsOf(p.id)) {
        try {
          if (await sendMail({ to: c.email, ...holdPointEmail({ name: c.name, company, project: p.name, code: icode(i), checklist: i.template_name, location: i.location, link: `${base}/portal/projects/${p.id}` }) })) emailed++;
        } catch (e) {
          console.error('Hold point email failed:', e.message);
        }
      }
    }
    res.json({ ...loadInspection(i.id), snags_created: snags.length, emailed });
  })
);

/** The inspector's decision on a hold point (portal), or the site recording it. */
export function decideHold(i, b, { by, org }) {
  if (i.status !== 'awaiting_approval') throw new HttpError(400, 'This inspection is not waiting for approval.');
  const approve = b.decision !== 'reject';
  const note = text(b.note, 1000);
  if (!approve && !note) throw new HttpError(400, 'Say what needs fixing before it can be approved.');
  if (!by) throw new HttpError(400, 'Enter your name.');
  db.prepare("UPDATE inspections SET status = ?, hold_by = ?, hold_org = ?, hold_decision = ?, hold_note = ?, hold_at = datetime('now') WHERE id = ?").run(
    approve ? 'passed' : 'failed', line1(by, 120), line1(org, 160), approve ? 'approved' : 'rejected', note, i.id
  );
  if (!approve) {
    // The rejection becomes a snag so the work gets fixed and re-inspected.
    db.prepare('INSERT INTO snags (project_id, number, title, description, location, priority, inspection_id, raised_by) VALUES (?,?,?,?,?,?,?,?)').run(
      i.project_id, nextNumber('snags', i.project_id), `Hold point not approved: ${i.template_name}`.slice(0, 160), note, i.location, 'high', i.id, line1(by, 120)
    );
  }
  return loadInspection(i.id);
}
export function notifyHold(p, i) {
  notifyQuality({
    project: p,
    userId: i.user_id || null,
    key: `hold:${i.id}`,
    title: `${icode(i)} ${i.hold_decision === 'approved' ? 'approved' : 'not approved'}`,
    body: `${i.hold_by} ${i.hold_decision === 'approved' ? 'approved the hold point' : 'did not approve the hold point'} on ${i.template_name}${i.location ? ` (${i.location})` : ''}${i.hold_note ? `: ${i.hold_note}` : '.'}`,
  });
  notifyQuality({ project: p, key: `hold-admin:${i.id}`, title: `${icode(i)} hold point ${i.hold_decision}`, body: `${p.name}: ${i.template_name}${i.location ? `, ${i.location}` : ''}, by ${i.hold_by}.` });
}

// Site records the hold-point decision (e.g. the engineer signed it off on paper on site).
qualityRouter.post('/inspections/:iid/hold', (req, res) => {
  const { i } = inspectionFor(req, req.params.iid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can record a hold-point decision.');
  res.json(decideHold(i, req.body || {}, { by: line1(req.body?.by, 120), org: line1(req.body?.org, 160) }));
});

// Re-inspect a failed inspection: a fresh copy of the checklist for the same task and location.
qualityRouter.post('/inspections/:iid/reinspect', (req, res) => {
  const { i, p } = inspectionFor(req, req.params.iid);
  if (i.status !== 'failed') throw new HttpError(400, 'Only failed inspections are re-inspected.');
  const id = tx(() => {
    const nid = db
      .prepare('INSERT INTO inspections (project_id, number, template_name, activity_id, location, planned_date, reinspect_of, created_by, user_id) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(p.id, nextNumber('inspections', p.id), i.template_name, i.activity_id, i.location, today(), i.id, req.user.name, req.user.id).lastInsertRowid;
    i.items.forEach((it, k) => db.prepare('INSERT INTO inspection_items (inspection_id, text, hold, sort_order) VALUES (?,?,?,?)').run(nid, it.text, it.hold ? 1 : 0, k));
    return Number(nid);
  });
  res.status(201).json(loadInspection(id));
});

qualityRouter.delete('/inspections/:iid', (req, res) => {
  const { i } = inspectionFor(req, req.params.iid);
  if (!isAdmin(req) && !(i.status === 'open' && i.user_id === req.user.id)) throw new HttpError(403, 'Only company admins can delete signed-off inspections.');
  const files = db.prepare('SELECT filename FROM qa_photos WHERE inspection_id = ?').all(i.id);
  db.prepare('DELETE FROM inspections WHERE id = ?').run(i.id);
  for (const f of files) fs.rm(path.join(UPLOAD_DIR, f.filename), { force: true }, () => {});
  res.json({ ok: true });
});

qualityRouter.get('/inspections/:iid/pdf', (req, res) => {
  const { i, p } = inspectionFor(req, req.params.iid);
  sendInspectionPdf(i, p, brandingForProject(p), res, Boolean(req.query.inline));
});
export function sendInspectionPdf(i, p, branding, res, inline) {
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${String(p.name).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 50)}_${icode(i)}.pdf"`);
  const photos = i.photos.map((ph) => ({ ...ph, path: path.join(UPLOAD_DIR, db.prepare('SELECT filename FROM qa_photos WHERE id = ?').get(ph.id).filename) }));
  renderInspectionPdf({ project: p, i: { ...i, photos }, branding }, res);
}

/** Blocks reporting a task 100% complete while its inspection hasn't passed (when the project asks for it). */
export function inspectionBlock(projectId, activityId) {
  const p = db.prepare('SELECT qa_require_inspection, company_id FROM projects WHERE id = ?').get(projectId);
  if (!p?.qa_require_inspection || !planOf(p.company_id).features.quality) return null;
  const list = db.prepare('SELECT status FROM inspections WHERE activity_id = ?').all(activityId);
  if (!list.length || list.some((x) => x.status === 'passed')) return null;
  return 'This task can’t be marked 100% complete until its inspection has passed.';
}

// ------------------------------------------------------------------ snags
function readSnag(b, cur = {}) {
  const d = (k) => (b[k] === undefined ? cur[k] : b[k]);
  const title = line1(d('title'), 160);
  if (!title) throw new HttpError(400, 'Say what the snag is.');
  const due = d('due_date');
  if (due && !isDate(due)) throw new HttpError(400, 'Enter a valid due date.');
  return {
    title, description: b.description === undefined ? cur.description ?? null : text(b.description, 2000), location: line1(d('location'), 160),
    trade: line1(d('trade'), 60), subcontractor: line1(d('subcontractor'), 120), priority: PRIORITY[d('priority')] ? d('priority') : 'medium', due_date: due || null,
  };
}

qualityRouter.post(
  '/projects/:id/snags',
  upload.array('photos', 10),
  wrap(async (req, res) => {
    try {
      const p = qaProject(req, req.params.id);
      const f = readSnag(req.body || {});
      const id = tx(() => {
        const sid = db
          .prepare('INSERT INTO snags (project_id, number, title, description, location, trade, subcontractor, priority, due_date, raised_by, user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
          .run(p.id, nextNumber('snags', p.id), f.title, f.description, f.location, f.trade, f.subcontractor, f.priority, f.due_date, req.user.name, req.user.id).lastInsertRowid;
        for (const file of req.files || []) db.prepare("INSERT INTO qa_photos (snag_id, kind, filename) VALUES (?, 'before', ?)").run(sid, file.filename);
        return Number(sid);
      });
      res.status(201).json(loadSnag(id));
    } catch (e) {
      drop(req.files);
      throw e;
    }
  })
);

qualityRouter.get('/snags/:sid', (req, res) => res.json(snagFor(req, req.params.sid).s));

qualityRouter.put('/snags/:sid', (req, res) => {
  const { s } = snagFor(req, req.params.sid);
  if (s.status === 'closed') throw new HttpError(400, 'Reopen the snag to change it.');
  const f = readSnag(req.body || {}, s);
  db.prepare('UPDATE snags SET title=?, description=?, location=?, trade=?, subcontractor=?, priority=?, due_date=? WHERE id=?').run(f.title, f.description, f.location, f.trade, f.subcontractor, f.priority, f.due_date, s.id);
  res.json(loadSnag(s.id));
});

// Photos: 'before' while open, 'after' with the fix.
qualityRouter.post(
  '/snags/:sid/photos',
  upload.array('photos', 10),
  wrap(async (req, res) => {
    try {
      const { s } = snagFor(req, req.params.sid);
      if (!req.files?.length) throw new HttpError(400, 'Choose photos (JPEG or PNG).');
      const kind = req.body?.kind === 'after' ? 'after' : 'before';
      for (const f of req.files) db.prepare('INSERT INTO qa_photos (snag_id, kind, filename) VALUES (?,?,?)').run(s.id, kind, f.filename);
      res.json(loadSnag(s.id));
    } catch (e) {
      drop(req.files);
      throw e;
    }
  })
);
qualityRouter.get('/snags/:sid/photos/:pid', (req, res) => {
  const { s } = snagFor(req, req.params.sid);
  sendQaPhoto(req.params.pid, res, { sql: 'snag_id = ?', params: [s.id] });
});

// Mark fixed (anyone, ideally with an 'after' photo).
qualityRouter.post('/snags/:sid/fixed', (req, res) => {
  const { s, p } = snagFor(req, req.params.sid);
  if (s.status !== 'open') throw new HttpError(400, 'Only open snags can be marked fixed.');
  db.prepare("UPDATE snags SET status = 'fixed', fixed_note = ?, fixed_by = ?, fixed_at = datetime('now') WHERE id = ?").run(text(req.body?.note, 1000), req.user.name, s.id);
  notifyQuality({ project: p, key: `snag-fixed:${s.id}:${s.reopened}`, title: `${scode(s)} fixed – please verify`, body: `${p.name}: ${s.title}${s.location ? ` (${s.location})` : ''}, marked fixed by ${req.user.name}.` });
  res.json(loadSnag(s.id));
});

/** Verify (close) or reject a fix: site admins in the app, or the inspector in the portal. */
export function verifySnag(s, b, { by, org, method }) {
  if (s.status !== 'fixed') throw new HttpError(400, 'Only snags marked fixed can be verified.');
  if (b.decision === 'reopen') {
    const note = text(b.note, 1000);
    if (!note) throw new HttpError(400, 'Say what still needs doing.');
    db.prepare("UPDATE snags SET status = 'open', reopened = reopened + 1, reopen_note = ?, fixed_at = NULL, fixed_by = NULL, fixed_note = NULL WHERE id = ?").run(`${note} (${by})`, s.id);
  } else {
    db.prepare("UPDATE snags SET status = 'closed', verified_by = ?, verified_org = ?, verified_at = datetime('now'), verified_method = ? WHERE id = ?").run(line1(by, 120), line1(org, 160), method, s.id);
  }
  return loadSnag(s.id);
}
qualityRouter.post('/snags/:sid/verify', (req, res) => {
  const { s } = snagFor(req, req.params.sid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins (or the client’s inspector) can verify snags.');
  res.json(verifySnag(s, req.body || {}, { by: req.user.name, org: null, method: 'site' }));
});
qualityRouter.post('/snags/:sid/reopen', (req, res) => {
  const { s } = snagFor(req, req.params.sid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can reopen closed snags.');
  if (s.status !== 'closed') throw new HttpError(400, 'Only closed snags can be reopened.');
  db.prepare("UPDATE snags SET status = 'open', reopened = reopened + 1, reopen_note = ?, verified_by = NULL, verified_at = NULL, verified_method = NULL, fixed_at = NULL, fixed_by = NULL WHERE id = ?").run(text(req.body?.note, 1000), s.id);
  res.json(loadSnag(s.id));
});
qualityRouter.delete('/snags/:sid', (req, res) => {
  const { s } = snagFor(req, req.params.sid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can delete snags.');
  const files = db.prepare('SELECT filename FROM qa_photos WHERE snag_id = ?').all(s.id);
  db.prepare('UPDATE inspection_items SET snag_id = NULL WHERE snag_id = ?').run(s.id);
  db.prepare('DELETE FROM snags WHERE id = ?').run(s.id);
  for (const f of files) fs.rm(path.join(UPLOAD_DIR, f.filename), { force: true }, () => {});
  res.json({ ok: true });
});

// Snag list PDF: all open snags, or one subcontractor's / trade's (to hand over).
qualityRouter.get('/projects/:id/snags.pdf', (req, res) => {
  const p = qaProject(req, req.params.id);
  const where = ["project_id = ?", req.query.all ? '1=1' : "status != 'closed'"];
  const params = [p.id];
  if (req.query.subcontractor) { where.push('subcontractor = ?'); params.push(String(req.query.subcontractor)); }
  if (req.query.trade) { where.push('trade = ?'); params.push(String(req.query.trade)); }
  const list = db.prepare(`SELECT id FROM snags WHERE ${where.join(' AND ')} ORDER BY COALESCE(location, ''), number`).all(...params).map((r) => {
    const s = loadSnag(r.id);
    return { ...s, photo_paths: s.photos.filter((x) => x.kind === 'before').slice(0, 1).map((ph) => path.join(UPLOAD_DIR, db.prepare('SELECT filename FROM qa_photos WHERE id = ?').get(ph.id).filename)) };
  });
  const forWho = req.query.subcontractor || req.query.trade || null;
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="${String(p.name).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 50)}_Snag_list${forWho ? `_${String(forWho).replace(/[^\w]+/g, '_')}` : ''}.pdf"`);
  renderSnagListPdf({ project: p, list, forWho, branding: brandingForProject(p) }, res);
});

// ------------------------------------------------------------------ reminders: overdue snags (daily, to admins)
setInterval(() => {
  try {
    const t = today();
    for (const p of db.prepare("SELECT DISTINCT p.* FROM projects p JOIN snags s ON s.project_id = p.id WHERE s.status = 'open' AND s.due_date < ?").all(t)) {
      if (!p.company_id || !planOf(p.company_id).features.quality) continue;
      const n = db.prepare("SELECT COUNT(*) n FROM snags WHERE project_id = ? AND status = 'open' AND due_date < ?").get(p.id, t).n;
      notifyQuality({ project: p, key: `snags-overdue:${p.id}:${t}`, title: `${n} overdue snag${n === 1 ? '' : 's'} – ${p.name}`, body: 'Open the snag list to chase the trades responsible.' });
    }
  } catch (e) {
    console.warn('Snag reminders failed:', e.message);
  }
}, 6 * 3600000).unref();
