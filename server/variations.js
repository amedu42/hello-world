// Variations (change orders): recorded from site, priced by the contractor, approved by the certifier.
// An approved variation becomes its own budget line (kind 'variation'); its value of work done follows the programme
// tasks linked to it, so it flows into the dashboard, forecast and payment applications like any other line.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { db, tx, UPLOAD_DIR, refreshProject } from './db.js';
import { brandingForProject, projectScope } from './auth.js';
import {
  certifiersOf, costProject, requireCostAdmin, isCostAdmin, CostError as HttpError, parseMoney, isISODate, round2 as r2, todayStr as today, removeUpload, wrapAsync as wrap,
} from './costs.js';
import { notifyCostAlert } from './notifications.js';
import { aiEnabled, describeAIError, draftVariationWithAI } from './ai.js';
import { planOf } from './plans.js';
import { appUrl, sendMail, variationSubmittedEmail } from './mail.js';
import { renderVariationPdf, renderRegisterPdf } from './variationPdf.js';

db.exec(`
CREATE TABLE IF NOT EXISTS variations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  reason TEXT NOT NULL DEFAULT 'client',          -- client | design | unforeseen | error | other
  initiated_by TEXT NOT NULL DEFAULT 'client',    -- client | consultant | contractor
  instruction_ref TEXT, instruction_by TEXT, instruction_date TEXT,
  change_type TEXT NOT NULL DEFAULT 'addition',   -- addition | omission
  status TEXT NOT NULL DEFAULT 'draft',           -- draft | submitted | approved | rejected | withdrawn
  days_claimed INTEGER NOT NULL DEFAULT 0,
  quote_notes TEXT,
  quote_amount REAL,                              -- signed (omissions negative), frozen on submit
  submitted_at TEXT, submitted_by TEXT,
  agreed_amount REAL, agreed_days INTEGER,        -- signed
  decided_by TEXT, decided_org TEXT, decided_date TEXT, decision_method TEXT,   -- portal | recorded | self
  decision_notes TEXT, decision_file TEXT, decision_file_name TEXT, decided_at TEXT,
  line_id INTEGER,                                -- the budget line created on approval
  created_by TEXT, user_id INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(project_id, number)
);
CREATE TABLE IF NOT EXISTS variation_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  variation_id INTEGER NOT NULL REFERENCES variations(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  qty REAL, unit TEXT, rate REAL,
  amount REAL NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS variation_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  variation_id INTEGER NOT NULL REFERENCES variations(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  original_name TEXT,
  mime TEXT,
  uploaded_by TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
`);

export const REASONS = { client: 'Client request', design: 'Design change', unforeseen: 'Unforeseen site conditions', error: 'Error or omission in the documents', other: 'Other' };
export const INITIATORS = { client: 'Client', consultant: 'Consultant / architect', contractor: 'Contractor' };
export const STATUS = { draft: 'Draft', submitted: 'Awaiting approval', approved: 'Approved', rejected: 'Rejected', withdrawn: 'Withdrawn' };
export const code = (v) => `V-${String(v.number).padStart(3, '0')}`;

const text = (v, max = 4000) => (v == null ? null : String(v).replace(/\r/g, '').trim().slice(0, max) || null);
const line1 = (v, max = 160) => (v == null ? null : String(v).trim().replace(/\s+/g, ' ').slice(0, max) || null);
const num = (v) => {
  const n = parseMoney(v);
  return n == null || Number.isNaN(n) ? null : n;
};

// ------------------------------------------------------------------ loading

function quoteTotal(v, items) {
  const sum = r2(items.reduce((s, i) => s + (i.amount || 0), 0));
  return v.change_type === 'omission' ? -sum : sum;
}

/** A variation with its quote lines, files, linked tasks and figures. `admin` false hides all amounts. */
export function loadVariation(id, { admin = true } = {}) {
  const v = db.prepare('SELECT * FROM variations WHERE id = ?').get(id);
  if (!v) return null;
  const items = db.prepare('SELECT * FROM variation_items WHERE variation_id = ? ORDER BY sort_order, id').all(v.id).map((i) => ({ ...i }));
  const files = db.prepare('SELECT id, original_name, mime, uploaded_by, created_at FROM variation_files WHERE variation_id = ? ORDER BY id').all(v.id).map((f) => ({ ...f }));
  const tasks = db
    .prepare('SELECT id, name, section, start_date, end_date, progress, weight FROM activities WHERE variation_id = ? ORDER BY sort_order, id')
    .all(v.id)
    .map((a) => ({ ...a }));
  const tw = tasks.reduce((s, a) => s + a.weight, 0);
  const exact = v.change_type === 'omission' ? (v.status === 'approved' ? 100 : 0) : tw ? tasks.reduce((s, a) => s + a.weight * a.progress, 0) / tw : 0;
  const progress = Math.round(exact * 10) / 10;
  const quote = v.status === 'draft' ? quoteTotal(v, items) : v.quote_amount;
  const out = { ...v, code: code(v), items, files, tasks, progress, quote };
  if (!admin) {
    for (const k of ['items', 'quote', 'quote_amount', 'agreed_amount', 'quote_notes']) delete out[k];
  } else if (v.status === 'approved') {
    out.value = r2((v.agreed_amount * exact) / 100); // same as the budget line's value of work done
  }
  return out;
}

export function variationList(projectId, { admin = true, userId = null } = {}) {
  const rows = db
    .prepare(`SELECT id FROM variations WHERE project_id = ? ${admin ? '' : 'AND user_id = ?'} ORDER BY number DESC`)
    .all(...(admin ? [projectId] : [projectId, userId]));
  return rows.map((r) => {
    const v = loadVariation(r.id, { admin });
    const { items, files, tasks, description, ...rest } = v;
    return { ...rest, file_count: files.length, task_count: tasks.length };
  });
}

/** Register totals (admins). */
export function variationTotals(projectId) {
  const list = variationList(projectId);
  const sum = (st, k) => r2(list.filter((v) => v.status === st).reduce((s, v) => s + (v[k] || 0), 0));
  return {
    approved: sum('approved', 'agreed_amount'),
    approved_count: list.filter((v) => v.status === 'approved').length,
    pending: sum('submitted', 'quote'),
    pending_count: list.filter((v) => v.status === 'submitted').length,
    draft_count: list.filter((v) => v.status === 'draft').length,
    rejected_count: list.filter((v) => v.status === 'rejected').length,
    days_agreed: list.filter((v) => v.status === 'approved').reduce((s, v) => s + (v.agreed_days || 0), 0),
    days_pending: list.filter((v) => v.status === 'submitted').reduce((s, v) => s + (v.days_claimed || 0), 0),
  };
}

function variationFor(req, vid) {
  const row = db
    .prepare(`SELECT v.id, v.project_id, v.user_id, v.status FROM variations v JOIN projects p ON p.id = v.project_id WHERE v.id = ? AND ${projectScope(req).sql}`)
    .get(vid, ...projectScope(req).params);
  if (!row) throw new HttpError(404, 'Variation not found');
  const p = costProject(req, row.project_id);
  const admin = isCostAdmin(req);
  if (!admin && row.user_id !== req.user.id) throw new HttpError(403, 'You can only open variations you recorded.');
  return { v: loadVariation(row.id, { admin }), p, admin };
}

// ------------------------------------------------------------------ uploads

const upload = multer({
  storage: multer.diskStorage({ destination: UPLOAD_DIR, filename: (_r, f, cb) => cb(null, `var-${Date.now()}-${crypto.randomBytes(5).toString('hex')}${path.extname(f.originalname).toLowerCase()}`) }),
  limits: { fileSize: 15 * 1024 * 1024, files: 10 },
  fileFilter: (_r, f, cb) => cb(null, /^(image\/(jpeg|png|webp)|application\/pdf)$/.test(f.mimetype)),
});

// ------------------------------------------------------------------ routes (app)

export const variationsRouter = express.Router();

variationsRouter.get('/projects/:id/variations', (req, res) => {
  const p = costProject(req, req.params.id);
  const admin = isCostAdmin(req);
  res.json({
    role: admin ? 'admin' : 'member',
    currency: p.cost_currency || 'NGN',
    reasons: REASONS,
    initiators: INITIATORS,
    variations: variationList(p.id, { admin, userId: req.user.id }),
    totals: admin ? variationTotals(p.id) : null,
    self_certify: Boolean(p.cost_self_certify),
    ai: aiEnabled() && Boolean(planOf(p.company_id).features.notes),
    certifiers: admin ? certifiersOf(p.id).map((c) => ({ name: c.name, email: c.email })) : [],
  });
});

function readDetails(b, cur = {}) {
  const title = line1(b.title ?? cur.title, 160);
  if (!title) throw new HttpError(400, 'Give the variation a short title.');
  const d = (k, dflt) => (b[k] === undefined ? cur[k] ?? dflt : b[k]);
  const instructionDate = d('instruction_date', null);
  if (instructionDate && !isISODate(instructionDate)) throw new HttpError(400, 'Enter a valid instruction date.');
  return {
    title,
    description: b.description === undefined ? cur.description ?? null : text(b.description),
    reason: REASONS[d('reason', 'client')] ? d('reason', 'client') : 'other',
    initiated_by: INITIATORS[d('initiated_by', 'client')] ? d('initiated_by', 'client') : 'client',
    instruction_ref: b.instruction_ref === undefined ? cur.instruction_ref ?? null : line1(b.instruction_ref, 80),
    instruction_by: b.instruction_by === undefined ? cur.instruction_by ?? null : line1(b.instruction_by, 120),
    instruction_date: instructionDate || null,
    change_type: d('change_type', 'addition') === 'omission' ? 'omission' : 'addition',
  };
}

// Anyone on the team can record a variation from site (members don't price it).
variationsRouter.post(
  '/projects/:id/variations',
  upload.array('files', 10),
  wrap(async (req, res) => {
    try {
      const p = costProject(req, req.params.id);
      const d = readDetails(req.body || {});
      const id = tx(() => {
        const n = (db.prepare('SELECT MAX(number) m FROM variations WHERE project_id = ?').get(p.id).m || 0) + 1;
        const vid = db
          .prepare('INSERT INTO variations (project_id, number, title, description, reason, initiated_by, instruction_ref, instruction_by, instruction_date, change_type, created_by, user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(p.id, n, d.title, d.description, d.reason, d.initiated_by, d.instruction_ref, d.instruction_by, d.instruction_date, d.change_type, req.user.name, req.user.id).lastInsertRowid;
        for (const f of req.files || []) db.prepare('INSERT INTO variation_files (variation_id, filename, original_name, mime, uploaded_by) VALUES (?,?,?,?,?)').run(vid, f.filename, line1(f.originalname, 160), f.mimetype, req.user.name);
        return vid;
      });
      res.status(201).json(loadVariation(id, { admin: isCostAdmin(req) }));
    } catch (e) {
      for (const f of req.files || []) removeUpload(f.filename);
      throw e;
    }
  })
);

// AI: draft a variation from site notes and photos (nothing is saved; the form is filled for review).
const aiUpload = multer({ dest: UPLOAD_DIR, limits: { fileSize: 8 * 1024 * 1024, files: 4 }, fileFilter: (_r, f, cb) => cb(null, /^image\/(jpeg|png|webp)$/.test(f.mimetype)) });
variationsRouter.post(
  '/projects/:id/variations/ai-draft',
  aiUpload.array('photos', 4),
  wrap(async (req, res) => {
    try {
      const p = costProject(req, req.params.id);
      if (!aiEnabled()) throw new HttpError(400, 'AI is not switched on for this server.');
      if (!planOf(p.company_id).features.notes) throw new HttpError(402, 'Drafting with AI is included in the Professional plan and above.');
      const notes = text(req.body?.notes, 4000);
      if (!notes && !req.files?.length) throw new HttpError(400, 'Describe what happened on site, or add photos.');
      let draft;
      try {
        draft = await draftVariationWithAI({ notes, images: (req.files || []).map((f) => ({ path: f.path, mime: f.mimetype })), date: today() });
      } catch (e) {
        throw new HttpError(502, `The AI couldn't draft this variation: ${describeAIError(e)}`);
      }
      if (!isCostAdmin(req)) delete draft.items; // members don't price variations
      res.json(draft);
    } finally {
      for (const f of req.files || []) fs.rm(f.path, { force: true }, () => {});
    }
  })
);

variationsRouter.get('/variations/:vid', (req, res) => res.json(variationFor(req, req.params.vid).v));

// Edit a draft: details (anyone who may open it), quote lines and days (admins).
variationsRouter.put('/variations/:vid', (req, res) => {
  const { v, admin } = variationFor(req, req.params.vid);
  if (v.status !== 'draft') throw new HttpError(400, 'Only draft variations can be changed. Withdraw it first.');
  const b = req.body || {};
  const d = readDetails(b, v);
  tx(() => {
    db.prepare('UPDATE variations SET title=?, description=?, reason=?, initiated_by=?, instruction_ref=?, instruction_by=?, instruction_date=?, change_type=? WHERE id=?').run(
      d.title, d.description, d.reason, d.initiated_by, d.instruction_ref, d.instruction_by, d.instruction_date, d.change_type, v.id
    );
    if (admin) {
      if (b.days_claimed !== undefined) {
        const days = Number(b.days_claimed || 0);
        if (!(Number.isInteger(days) && days >= 0 && days <= 3650)) throw new HttpError(400, 'Days claimed must be a whole number of days.');
        db.prepare('UPDATE variations SET days_claimed = ? WHERE id = ?').run(days, v.id);
      }
      if (b.quote_notes !== undefined) db.prepare('UPDATE variations SET quote_notes = ? WHERE id = ?').run(text(b.quote_notes, 2000), v.id);
      if (Array.isArray(b.items)) {
        if (b.items.length > 200) throw new HttpError(400, 'A quotation can have up to 200 lines.');
        db.prepare('DELETE FROM variation_items WHERE variation_id = ?').run(v.id);
        b.items.forEach((it, i) => {
          const description = line1(it.description, 300);
          if (!description) return;
          const qty = num(it.qty), rate = num(it.rate);
          let amount = num(it.amount);
          if (qty != null && rate != null) amount = r2(qty * rate);
          if (amount == null || amount < 0) throw new HttpError(400, `Enter an amount for “${description}”.`);
          db.prepare('INSERT INTO variation_items (variation_id, description, qty, unit, rate, amount, sort_order) VALUES (?,?,?,?,?,?,?)').run(v.id, description, qty, line1(it.unit, 20), rate, amount, i);
        });
      }
    }
  });
  res.json(loadVariation(v.id, { admin }));
});

variationsRouter.post(
  '/variations/:vid/files',
  upload.array('files', 10),
  wrap(async (req, res) => {
    try {
      const { v, admin } = variationFor(req, req.params.vid);
      if (!['draft', 'submitted'].includes(v.status) && !admin) throw new HttpError(400, 'This variation is closed.');
      if (!req.files?.length) throw new HttpError(400, 'Choose photos (JPEG/PNG) or PDFs.');
      for (const f of req.files) db.prepare('INSERT INTO variation_files (variation_id, filename, original_name, mime, uploaded_by) VALUES (?,?,?,?,?)').run(v.id, f.filename, line1(f.originalname, 160), f.mimetype, req.user.name);
      res.json(loadVariation(v.id, { admin }));
    } catch (e) {
      for (const f of req.files || []) removeUpload(f.filename);
      throw e;
    }
  })
);

variationsRouter.delete('/variations/:vid/files/:fid', (req, res) => {
  const { v, admin } = variationFor(req, req.params.vid);
  if (v.status !== 'draft') throw new HttpError(400, 'Files can only be removed while the variation is a draft.');
  const f = db.prepare('SELECT * FROM variation_files WHERE id = ? AND variation_id = ?').get(req.params.fid, v.id);
  if (!f) throw new HttpError(404, 'File not found');
  db.prepare('DELETE FROM variation_files WHERE id = ?').run(f.id);
  removeUpload(f.filename);
  res.json(loadVariation(v.id, { admin }));
});

export function sendVariationFile(variationId, fid, res) {
  const f = db.prepare('SELECT * FROM variation_files WHERE id = ? AND variation_id = ?').get(fid, variationId);
  if (!f) throw new HttpError(404, 'File not found');
  res.set('Cache-Control', 'private, max-age=86400');
  res.set('Content-Disposition', `inline; filename="${String(f.original_name || f.filename).replace(/"/g, '')}"`);
  res.sendFile(path.join(UPLOAD_DIR, f.filename));
}
variationsRouter.get('/variations/:vid/files/:fid', (req, res) => {
  const { v } = variationFor(req, req.params.vid);
  sendVariationFile(v.id, req.params.fid, res);
});

variationsRouter.delete('/variations/:vid', (req, res) => {
  const { v } = variationFor(req, req.params.vid);
  if (v.status !== 'draft') throw new HttpError(400, 'Only drafts can be deleted. Withdraw a submitted variation instead.');
  const files = db.prepare('SELECT filename FROM variation_files WHERE variation_id = ?').all(v.id);
  db.prepare('DELETE FROM variations WHERE id = ?').run(v.id);
  for (const f of files) removeUpload(f.filename);
  res.json({ ok: true });
});

function adminVariation(req, vid) {
  const out = variationFor(req, vid);
  requireCostAdmin(req);
  return out;
}

variationsRouter.post(
  '/variations/:vid/submit',
  wrap(async (req, res) => {
    const { v, p } = adminVariation(req, req.params.vid);
    if (v.status !== 'draft') throw new HttpError(400, 'Already submitted.');
    if (!v.items.length || !v.quote) throw new HttpError(400, 'Price the variation before submitting it: add at least one quotation line.');
    db.prepare("UPDATE variations SET status = 'submitted', quote_amount = ?, submitted_at = datetime('now'), submitted_by = ? WHERE id = ?").run(v.quote, req.user.name, v.id);
    let emailed = 0;
    if (!p.cost_self_certify) {
      const base = appUrl(req) || `${req.protocol}://${req.get('host')}`;
      const company = db.prepare('SELECT name FROM companies WHERE id = ?').get(p.company_id)?.name || '';
      const cur = p.cost_currency === 'USD' ? '$' : '₦';
      for (const c of certifiersOf(p.id)) {
        try {
          if (await sendMail({ to: c.email, ...variationSubmittedEmail({ name: c.name, company, project: p.name, code: code(v), title: v.title, amount: `${v.quote < 0 ? '−' : ''}${cur}${Math.abs(Math.round(v.quote)).toLocaleString('en-GB')}`, days: v.days_claimed, link: `${base}/portal/projects/${p.id}` }) })) emailed++;
        } catch (e) {
          console.error('Variation email failed:', e.message);
        }
      }
    }
    res.json({ ...loadVariation(v.id), emailed });
  })
);

variationsRouter.post('/variations/:vid/withdraw', (req, res) => {
  const { v } = adminVariation(req, req.params.vid);
  if (!['submitted', 'rejected', 'withdrawn'].includes(v.status)) throw new HttpError(400, 'Only submitted or rejected variations can go back to draft.');
  db.prepare("UPDATE variations SET status = 'draft', quote_amount = NULL, submitted_at = NULL, submitted_by = NULL, decided_by = NULL, decided_org = NULL, decided_date = NULL, decision_method = NULL, decision_notes = NULL, decided_at = NULL WHERE id = ?").run(v.id);
  res.json(loadVariation(v.id));
});

/**
 * Approve or reject a submitted variation. method: 'portal' (the certifier), 'recorded' (the contractor enters the
 * signed variation order) or 'self' (the company certifies on this project). Approval creates the budget line.
 */
export function decideVariation(v, b, { method, by, org }) {
  if (v.status !== 'submitted') throw new HttpError(400, v.status === 'draft' ? 'Submit the variation first.' : 'This variation has already been decided.');
  if (!by) throw new HttpError(400, "Enter the approver's name.");
  const approve = b.decision !== 'reject';
  const date = isISODate(b.decided_date) ? b.decided_date : today();
  const notes = text(b.notes, 2000);
  if (!approve) {
    if (!notes) throw new HttpError(400, 'Give a reason for rejecting the variation.');
    db.prepare("UPDATE variations SET status = 'rejected', decided_by = ?, decided_org = ?, decided_date = ?, decision_method = ?, decision_notes = ?, decided_at = datetime('now') WHERE id = ?").run(
      line1(by, 120), line1(org, 160), date, method, notes, v.id
    );
    return loadVariation(v.id);
  }
  // Amounts are entered as positive numbers; omissions are stored negative.
  const amt = b.agreed_amount === undefined || b.agreed_amount === '' ? Math.abs(v.quote) : num(b.agreed_amount);
  if (amt == null || amt < 0) throw new HttpError(400, 'Enter the agreed amount.');
  const agreed = v.change_type === 'omission' ? -amt : amt;
  const days = b.agreed_days === undefined || b.agreed_days === '' ? v.days_claimed : Number(b.agreed_days);
  if (!(Number.isInteger(days) && days >= 0 && days <= 3650)) throw new HttpError(400, 'Agreed days must be a whole number.');
  tx(() => {
    const lineId = db
      .prepare("INSERT INTO cost_lines (project_id, name, kind, budget, sort_order, variation_id) VALUES (?, ?, 'variation', ?, ?, ?)")
      .run(v.project_id, `${code(v)} ${v.title}`.slice(0, 120), agreed, 1000 + v.number, v.id).lastInsertRowid;
    db.prepare(
      "UPDATE variations SET status = 'approved', agreed_amount = ?, agreed_days = ?, decided_by = ?, decided_org = ?, decided_date = ?, decision_method = ?, decision_notes = ?, decided_at = datetime('now'), line_id = ? WHERE id = ?"
    ).run(agreed, days, line1(by, 120), line1(org, 160), date, method, notes, lineId, v.id);
  });
  return loadVariation(v.id);
}

const decisionUpload = multer({
  storage: multer.diskStorage({ destination: UPLOAD_DIR, filename: (_r, f, cb) => cb(null, `vo-${Date.now()}-${crypto.randomBytes(5).toString('hex')}${path.extname(f.originalname).toLowerCase()}`) }),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (_r, f, cb) => cb(null, /^(image\/(jpeg|png)|application\/pdf)$/.test(f.mimetype)),
});

// Contractor: record the certifier's decision (with the signed variation order), or decide as certifier.
variationsRouter.post(
  '/variations/:vid/decide',
  decisionUpload.single('order'),
  wrap(async (req, res) => {
    try {
      const { v, p } = adminVariation(req, req.params.vid);
      const b = req.body || {};
      const self = b.method === 'self';
      if (self && !p.cost_self_certify) throw new HttpError(403, 'Turn on “We certify on this project” on the Payments tab first, or record the certifier’s decision.');
      const company = db.prepare('SELECT name FROM companies WHERE id = ?').get(p.company_id)?.name;
      const out = decideVariation(v, b, self ? { method: 'self', by: line1(b.decided_by, 120) || req.user.name, org: line1(b.decided_org, 160) || company } : { method: 'recorded', by: line1(b.decided_by, 120), org: line1(b.decided_org, 160) });
      if (req.file) db.prepare('UPDATE variations SET decision_file = ?, decision_file_name = ? WHERE id = ?').run(req.file.filename, line1(req.file.originalname, 160), v.id);
      res.json(loadVariation(out.id));
    } catch (e) {
      if (req.file) removeUpload(req.file.filename);
      throw e;
    }
  })
);

// Undo an approval or rejection that was recorded here (not one made by the certifier in the portal).
variationsRouter.post('/variations/:vid/undo', (req, res) => {
  const { v } = adminVariation(req, req.params.vid);
  if (!['approved', 'rejected'].includes(v.status)) throw new HttpError(400, 'Nothing to undo.');
  if (v.decision_method === 'portal') throw new HttpError(403, 'The certifier decided this in the client portal. Ask them if it needs to change.');
  if (v.line_id && db.prepare("SELECT 1 FROM payment_application_items i JOIN payment_applications a ON a.id = i.application_id WHERE i.line_id = ? AND a.status != 'draft' LIMIT 1").get(v.line_id)) {
    throw new HttpError(400, 'This variation is already in a submitted payment application, so its approval can’t be undone.');
  }
  tx(() => {
    if (v.line_id) {
      db.prepare('UPDATE costs SET line_id = NULL WHERE line_id = ?').run(v.line_id);
      db.prepare('DELETE FROM payment_application_items WHERE line_id = ?').run(v.line_id);
      db.prepare('DELETE FROM cost_lines WHERE id = ?').run(v.line_id);
    }
    removeUpload(v.decision_file);
    db.prepare(
      "UPDATE variations SET status = 'submitted', agreed_amount = NULL, agreed_days = NULL, decided_by = NULL, decided_org = NULL, decided_date = NULL, decision_method = NULL, decision_notes = NULL, decision_file = NULL, decision_file_name = NULL, decided_at = NULL, line_id = NULL WHERE id = ?"
    ).run(v.id);
  });
  res.json(loadVariation(v.id));
});

// Link programme tasks (existing ones, and/or new tasks added for the variation). Its value follows their progress.
variationsRouter.put('/variations/:vid/tasks', (req, res) => {
  const { v, p } = adminVariation(req, req.params.vid);
  if (v.status !== 'approved') throw new HttpError(400, 'Link programme tasks once the variation is approved.');
  if (v.change_type === 'omission') throw new HttpError(400, 'Omissions have no work to track.');
  const b = req.body || {};
  const ids = new Set((Array.isArray(b.activity_ids) ? b.activity_ids : []).map(Number));
  tx(() => {
    db.prepare('UPDATE activities SET variation_id = NULL WHERE variation_id = ?').run(v.id);
    for (const id of ids) {
      const a = db.prepare('SELECT id, variation_id FROM activities WHERE id = ? AND project_id = ?').get(id, p.id);
      if (!a) continue;
      if (a.variation_id && a.variation_id !== v.id) throw new HttpError(400, 'One of those tasks is already linked to another variation.');
      db.prepare('UPDATE activities SET variation_id = ? WHERE id = ?').run(v.id, a.id);
    }
    let order = db.prepare('SELECT COALESCE(MAX(sort_order), 0) m FROM activities WHERE project_id = ?').get(p.id).m;
    for (const t of Array.isArray(b.new_tasks) ? b.new_tasks.slice(0, 50) : []) {
      const name = line1(t.name, 200);
      if (!name) continue;
      const start = isISODate(t.start_date) ? t.start_date : null;
      const end = isISODate(t.end_date) ? t.end_date : null;
      if (start && end && end < start) throw new HttpError(400, `“${name}” finishes before it starts.`);
      const weight = start && end ? Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1 : 1;
      db.prepare("INSERT INTO activities (project_id, name, section, start_date, end_date, weight, source, sort_order, variation_id) VALUES (?,?,?,?,?,?,'variation',?,?)").run(
        p.id, name, `${code(v)} ${v.title}`.slice(0, 160), start, end, weight, ++order, v.id
      );
    }
  });
  refreshProject(p.id);
  res.json(loadVariation(v.id));
});

// Programme tasks that can be linked (not linked to another variation).
variationsRouter.get('/variations/:vid/linkable-tasks', (req, res) => {
  const { v, p } = adminVariation(req, req.params.vid);
  res.json(
    db
      .prepare('SELECT id, name, section, start_date, end_date, progress, variation_id FROM activities WHERE project_id = ? AND (variation_id IS NULL OR variation_id = ?) ORDER BY sort_order, id')
      .all(p.id, v.id)
      .map((a) => ({ ...a, linked: a.variation_id === v.id }))
  );
});

// ------------------------------------------------------------------ PDFs

export function sendVariationPdf(v, project, branding, res, inline) {
  const name = `${String(project.name).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 50)}_${code(v)}.pdf`;
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${name}"`);
  renderVariationPdf({ project, v, currency: project.cost_currency || 'NGN', branding, reasons: REASONS, initiators: INITIATORS }, res);
}
variationsRouter.get('/variations/:vid/pdf', (req, res) => {
  const { v, p } = adminVariation(req, req.params.vid);
  sendVariationPdf(v, p, brandingForProject(p), res, Boolean(req.query.inline));
});
variationsRouter.get('/variations/:vid/order', (req, res) => {
  const { v } = adminVariation(req, req.params.vid);
  if (!v.decision_file) throw new HttpError(404, 'No signed variation order attached');
  res.set('Content-Disposition', `inline; filename="${String(v.decision_file_name || 'variation-order').replace(/"/g, '')}"`);
  res.sendFile(path.join(UPLOAD_DIR, v.decision_file));
});
variationsRouter.get('/projects/:id/variations/register.pdf', (req, res) => {
  const p = costProject(req, req.params.id);
  requireCostAdmin(req);
  const list = db.prepare('SELECT id FROM variations WHERE project_id = ? ORDER BY number').all(p.id).map((r) => loadVariation(r.id));
  const budget = db.prepare("SELECT COALESCE(SUM(budget), 0) b FROM cost_lines WHERE project_id = ? AND kind NOT IN ('contingency','variation')").get(p.id).b;
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="${String(p.name).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 50)}_Variation_register.pdf"`);
  renderRegisterPdf({ project: p, list, totals: variationTotals(p.id), original: budget, currency: p.cost_currency || 'NGN', branding: brandingForProject(p), statusNames: STATUS }, res);
});

/** Notify the contractor's admins of the certifier's decision. */
export function notifyDecision(p, v) {
  const cur = p.cost_currency === 'USD' ? '$' : '₦';
  const amt = (n) => `${n < 0 ? '−' : ''}${cur}${Math.abs(Math.round(n)).toLocaleString('en-GB')}`;
  notifyCostAlert({
    project: p,
    key: `variation:${v.id}:${v.status}`,
    title: `${code(v)} ${v.status === 'approved' ? 'approved' : 'rejected'}`,
    body: v.status === 'approved'
      ? `${v.decided_by} approved ${v.title}: ${amt(v.agreed_amount)}${v.agreed_days ? `, ${v.agreed_days} days` : ''} (quoted ${amt(v.quote_amount)}).`
      : `${v.decided_by} rejected ${v.title}${v.decision_notes ? `: ${v.decision_notes}` : '.'}`,
  });
}

// ------------------------------------------------------------------ extensions of time
const addDaysISO = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

/**
 * Contract completion: the original date (the project's end date, or the programme's last finish) extended by the
 * days agreed on approved variations (calendar days). `upTo` limits it to variations decided by that date.
 */
export function completionDates(project, fallbackFinish = null, upTo = null) {
  const original = project.end_date || fallbackFinish || null;
  const extensions = db
    .prepare(`SELECT id, number, title, agreed_days, decided_date FROM variations WHERE project_id = ? AND status = 'approved' AND agreed_days > 0 ${upTo ? 'AND decided_date <= ?' : ''} ORDER BY decided_date, number`)
    .all(...(upTo ? [project.id, upTo] : [project.id]))
    .map((v) => ({ code: code(v), title: v.title, days: v.agreed_days, date: v.decided_date }));
  const days = extensions.reduce((s, e) => s + e.days, 0);
  return { original, days, revised: original && days ? addDaysISO(original, days) : original, extensions };
}

/** Variations for a progress report (client-facing): submitted and decided ones up to the report date. No drafts. */
export function reportVariations(projectId, asOf) {
  const list = db
    .prepare("SELECT id FROM variations WHERE project_id = ? AND status IN ('submitted','approved','rejected') AND substr(COALESCE(submitted_at, created_at), 1, 10) <= ? ORDER BY number")
    .all(projectId, asOf)
    .map((r) => loadVariation(r.id));
  if (!list.length) return null;
  const approved = list.filter((v) => v.status === 'approved');
  const pending = list.filter((v) => v.status === 'submitted');
  return {
    approved_total: r2(approved.reduce((s, v) => s + v.agreed_amount, 0)),
    approved_count: approved.length,
    pending_total: r2(pending.reduce((s, v) => s + v.quote, 0)),
    pending_count: pending.length,
    days_agreed: approved.reduce((s, v) => s + (v.agreed_days || 0), 0),
    list: list.map((v) => ({
      code: v.code, title: v.title, change_type: v.change_type, status: v.status, instruction_ref: v.instruction_ref,
      quote: v.quote, agreed: v.status === 'approved' ? v.agreed_amount : null, days: v.status === 'approved' ? v.agreed_days : v.days_claimed,
      progress: v.status === 'approved' ? v.progress : null,
    })),
  };
}
