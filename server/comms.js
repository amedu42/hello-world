// Communication (Professional and Business): RFIs answered by the client's consultants, and a document register with
// revisions and transmittals. Transmittals reach anyone by email with a secure link (no login needed for that item).
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { db, tx, UPLOAD_DIR } from './db.js';
import { brandingForProject, companyProject, isPlatformAdmin, memberOnProject, projectScope } from './auth.js';
import { planOf, planWith } from './plans.js';
import { notifyComms } from './notifications.js';
import { appUrl, sendMail, rfiSentEmail, transmittalEmail } from './mail.js';
import { renderRfiRegisterPdf } from './commsPdf.js';

db.exec(`
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  doc_number TEXT NOT NULL,                -- e.g. A-101
  title TEXT NOT NULL,
  discipline TEXT NOT NULL DEFAULT 'architectural',
  type TEXT NOT NULL DEFAULT 'drawing',    -- drawing | specification | report | permit | contract | other
  shared_portal INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS document_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  rev TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'construction', -- information | approval | construction
  issue_date TEXT,
  notes TEXT,
  filename TEXT NOT NULL, original_name TEXT, mime TEXT, size INTEGER,
  superseded_at TEXT,
  uploaded_by TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS transmittals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  subject TEXT NOT NULL,
  note TEXT,
  sent_by TEXT, user_id INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(project_id, number)
);
CREATE TABLE IF NOT EXISTS transmittal_items (
  transmittal_id INTEGER NOT NULL REFERENCES transmittals(id) ON DELETE CASCADE,
  revision_id INTEGER NOT NULL REFERENCES document_revisions(id) ON DELETE CASCADE,
  PRIMARY KEY (transmittal_id, revision_id)
);
CREATE TABLE IF NOT EXISTS transmittal_recipients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transmittal_id INTEGER NOT NULL REFERENCES transmittals(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                      -- team | client | external
  user_id INTEGER, client_user_id INTEGER,
  name TEXT, email TEXT NOT NULL, company TEXT,
  token_hash TEXT UNIQUE,
  emailed INTEGER NOT NULL DEFAULT 0,
  opened_at TEXT,
  expires_at TEXT
);
CREATE TABLE IF NOT EXISTS rfis (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  subject TEXT NOT NULL,
  question TEXT NOT NULL,
  discipline TEXT NOT NULL DEFAULT 'architectural',
  location TEXT,
  activity_id INTEGER REFERENCES activities(id) ON DELETE SET NULL,
  needed_by TEXT,
  cost_impact TEXT NOT NULL DEFAULT 'unknown',   -- yes | no | unknown
  time_impact TEXT NOT NULL DEFAULT 'unknown',
  status TEXT NOT NULL DEFAULT 'draft',          -- draft | sent | answered | closed
  raised_by TEXT, user_id INTEGER,
  sent_at TEXT, sent_by TEXT,
  answer TEXT, answered_by TEXT, answered_org TEXT, answered_at TEXT, answer_method TEXT,   -- portal | recorded
  closed_at TEXT, variation_id INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(project_id, number)
);
CREATE TABLE IF NOT EXISTS rfi_documents (
  rfi_id INTEGER NOT NULL REFERENCES rfis(id) ON DELETE CASCADE,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  PRIMARY KEY (rfi_id, document_id)
);
CREATE TABLE IF NOT EXISTS rfi_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rfi_id INTEGER NOT NULL REFERENCES rfis(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'question',         -- question | answer
  filename TEXT NOT NULL, original_name TEXT, mime TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_documents_project ON documents(project_id);
CREATE INDEX IF NOT EXISTS idx_revisions_doc ON document_revisions(document_id);
CREATE INDEX IF NOT EXISTS idx_rfis_project ON rfis(project_id, status);
CREATE INDEX IF NOT EXISTS idx_tr_token ON transmittal_recipients(token_hash);
`);

export const DISCIPLINES = { architectural: 'Architectural', structural: 'Structural', mep: 'Mechanical, electrical and plumbing', civil: 'Civil', landscape: 'Landscape', other: 'Other' };
export const DOC_TYPES = { drawing: 'Drawing', specification: 'Specification', report: 'Report', permit: 'Permit / approval', contract: 'Contract document', other: 'Other' };
export const DOC_STATUS = { information: 'For information', approval: 'For approval', construction: 'For construction' };
export const RFI_STATUS = { draft: 'Draft', sent: 'Awaiting answer', answered: 'Answered', closed: 'Closed' };
export const rcode = (r) => `RFI-${String(r.number).padStart(3, '0')}`;
export const tcode = (t) => `TR-${String(t.number).padStart(3, '0')}`;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const today = () => new Date().toISOString().slice(0, 10);
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !isNaN(Date.parse(d));
const text = (v, max = 4000) => (v == null ? null : String(v).replace(/\r/g, '').trim().slice(0, max) || null);
const line1 = (v, max = 160) => (v == null ? null : String(v).trim().replace(/\s+/g, ' ').slice(0, max) || null);
const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e || '');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const isAdmin = (req) => req.user.role === 'admin' || isPlatformAdmin(req.user);
const LINK_DAYS = 90;
const nice = (d) => (d ? new Date(d.slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');

/** The project, if its owner's plan includes the communication tools (Professional and Business; also the trial). */
function commsProject(req, id) {
  const p = companyProject(req, id);
  if (!isPlatformAdmin(req.user) && !planOf(p.company_id).features.comms) {
    const e = new HttpError(402, `RFIs and the document register are included in the ${planWith('comms')?.name || 'Professional'} plan and above.`);
    e.code = 'upgrade';
    throw e;
  }
  return p;
}
const nextNumber = (table, projectId) => (db.prepare(`SELECT MAX(number) m FROM ${table} WHERE project_id = ?`).get(projectId).m || 0) + 1;

const fileStore = (prefix, re) =>
  multer({
    storage: multer.diskStorage({ destination: UPLOAD_DIR, filename: (_r, f, cb) => cb(null, `${prefix}-${Date.now()}-${crypto.randomBytes(5).toString('hex')}${path.extname(f.originalname).toLowerCase()}`) }),
    limits: { fileSize: 40 * 1024 * 1024, files: 10 },
    fileFilter: (_r, f, cb) => cb(null, re.test(f.mimetype)),
  });
// Drawings and documents: PDF, images, DWG/DXF and Office files.
const docUpload = fileStore('doc', /^(application\/(pdf|acad|x-acad|dxf|x-dwg|vnd\.openxmlformats-officedocument\..*|msword|vnd\.ms-excel|octet-stream)|image\/(jpeg|png|webp|vnd\.dwg)|text\/plain)$/);
const rfiUpload = fileStore('rfi', /^(application\/pdf|image\/(jpeg|png|webp))$/);
const drop = (files) => (files || []).forEach((f) => fs.rm(f.path, { force: true }, () => {}));
export function sendFile(res, row, inline = true) {
  res.set('Cache-Control', 'private, max-age=86400');
  res.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${String(row.original_name || row.filename).replace(/[^\w.\- ]+/g, '_')}"`);
  if (row.mime) res.type(row.mime);
  res.sendFile(path.join(UPLOAD_DIR, row.filename));
}

// ------------------------------------------------------------------ documents
export function loadDocument(id) {
  const d = db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
  if (!d) return null;
  const revisions = db.prepare('SELECT id, rev, status, issue_date, notes, original_name, mime, size, superseded_at, uploaded_by, created_at FROM document_revisions WHERE document_id = ? ORDER BY id DESC').all(d.id).map((r) => ({ ...r }));
  return { ...d, shared_portal: Boolean(d.shared_portal), current: revisions.find((r) => !r.superseded_at) || null, revisions };
}
function documentFor(req, did) {
  const row = db.prepare(`SELECT d.id, d.project_id FROM documents d JOIN projects p ON p.id = d.project_id WHERE d.id = ? AND ${projectScope(req).sql}`).get(did, ...projectScope(req).params);
  if (!row) throw new HttpError(404, 'Document not found');
  return { d: loadDocument(row.id), p: commsProject(req, row.project_id) };
}
function readRevision(b) {
  const rev = line1(b.rev, 12);
  if (!rev) throw new HttpError(400, 'Enter the revision (e.g. P1, C1 or A).');
  const issue = b.issue_date && isDate(b.issue_date) ? b.issue_date : today();
  return { rev, status: DOC_STATUS[b.status] ? b.status : 'construction', issue_date: issue, notes: text(b.notes, 1000) };
}
function addRevision(documentId, f, r, req) {
  const run = db.isTransaction ? (fn) => fn() : tx;
  return run(() => {
    db.prepare("UPDATE document_revisions SET superseded_at = datetime('now') WHERE document_id = ? AND superseded_at IS NULL").run(documentId);
    return Number(
      db.prepare('INSERT INTO document_revisions (document_id, rev, status, issue_date, notes, filename, original_name, mime, size, uploaded_by) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(documentId, r.rev, r.status, r.issue_date, r.notes, f.filename, line1(f.originalname, 200), f.mimetype, f.size, req.user.name).lastInsertRowid
    );
  });
}

// ------------------------------------------------------------------ RFIs
export function loadRfi(id) {
  const r = db.prepare('SELECT * FROM rfis WHERE id = ?').get(id);
  if (!r) return null;
  const files = db.prepare('SELECT id, kind, original_name, mime FROM rfi_files WHERE rfi_id = ? ORDER BY id').all(r.id).map((f) => ({ ...f }));
  const docs = db
    .prepare('SELECT d.id, d.doc_number, d.title FROM rfi_documents x JOIN documents d ON d.id = x.document_id WHERE x.rfi_id = ? ORDER BY d.doc_number')
    .all(r.id)
    .map((d) => ({ ...d, current: db.prepare('SELECT id, rev FROM document_revisions WHERE document_id = ? AND superseded_at IS NULL').get(d.id) || null }));
  const act = r.activity_id ? db.prepare('SELECT id, name FROM activities WHERE id = ?').get(r.activity_id) : null;
  const t = today();
  const days = r.sent_at ? Math.max(0, Math.round((Date.parse((r.answered_at || new Date().toISOString()).slice(0, 10)) - Date.parse(r.sent_at.slice(0, 10))) / 86400000)) : null;
  let variation = null;
  if (r.variation_id) {
    try {
      const v = db.prepare('SELECT id, number, title, status FROM variations WHERE id = ?').get(r.variation_id);
      if (v) variation = { id: v.id, code: `V-${String(v.number).padStart(3, '0')}`, status: v.status };
    } catch {}
  }
  return {
    ...r, code: rcode(r), files, documents: docs, activity: act ? { ...act } : null, variation,
    overdue: r.status === 'sent' && Boolean(r.needed_by) && r.needed_by < t,
    days_open: r.status === 'sent' ? days : null, response_days: r.answered_at ? days : null,
  };
}
function rfiFor(req, rid) {
  const row = db.prepare(`SELECT r.id, r.project_id FROM rfis r JOIN projects p ON p.id = r.project_id WHERE r.id = ? AND ${projectScope(req).sql}`).get(rid, ...projectScope(req).params);
  if (!row) throw new HttpError(404, 'RFI not found');
  return { r: loadRfi(row.id), p: commsProject(req, row.project_id) };
}

/** Who answers RFIs in the client portal: consultants and certifiers. */
export function consultantsOf(projectId) {
  try {
    return db.prepare("SELECT cu.*, pc.role FROM project_clients pc JOIN client_users cu ON cu.id = pc.client_user_id WHERE pc.project_id = ? AND pc.role IN ('consultant','certifier')").all(projectId).map((c) => ({ ...c }));
  } catch {
    return [];
  }
}

export function commsSummary(projectId) {
  const rfis = db.prepare('SELECT status, needed_by, sent_at, answered_at FROM rfis WHERE project_id = ?').all(projectId);
  const answered = rfis.filter((r) => r.answered_at && r.sent_at);
  const avg = answered.length ? Math.round((answered.reduce((s, r) => s + (Date.parse(r.answered_at.slice(0, 10)) - Date.parse(r.sent_at.slice(0, 10))) / 86400000, 0) / answered.length) * 10) / 10 : null;
  return {
    rfis_open: rfis.filter((r) => r.status === 'sent').length,
    rfis_overdue: rfis.filter((r) => r.status === 'sent' && r.needed_by && r.needed_by < today()).length,
    rfis_answered: rfis.filter((r) => r.status === 'answered').length,
    rfis_draft: rfis.filter((r) => r.status === 'draft').length,
    avg_response_days: avg,
    documents: db.prepare('SELECT COUNT(*) n FROM documents WHERE project_id = ?').get(projectId).n,
    transmittals: db.prepare('SELECT COUNT(*) n FROM transmittals WHERE project_id = ?').get(projectId).n,
  };
}

// ------------------------------------------------------------------ routes (app)
export const commsRouter = express.Router();

commsRouter.get('/projects/:id/comms', (req, res) => {
  const p = commsProject(req, req.params.id);
  const admin = isAdmin(req);
  res.json({
    project: { id: p.id, name: p.name },
    role: admin ? 'admin' : 'member',
    me: req.user.id,
    labels: { disciplines: DISCIPLINES, doc_types: DOC_TYPES, doc_status: DOC_STATUS, rfi_status: RFI_STATUS },
    summary: commsSummary(p.id),
    instructions_open: (() => { try { return db.prepare("SELECT COUNT(*) n FROM site_instructions WHERE project_id = ? AND status IN ('issued','unconfirmed','disputed','acknowledged')").get(p.id).n; } catch { return 0; } })(),
    rfis: db.prepare("SELECT id FROM rfis WHERE project_id = ? ORDER BY CASE status WHEN 'sent' THEN 0 WHEN 'draft' THEN 1 WHEN 'answered' THEN 2 ELSE 3 END, number DESC").all(p.id).map((r) => loadRfi(r.id)),
    documents: db.prepare('SELECT id FROM documents WHERE project_id = ? ORDER BY discipline, doc_number').all(p.id).map((d) => loadDocument(d.id)),
    transmittals: db.prepare('SELECT * FROM transmittals WHERE project_id = ? ORDER BY number DESC LIMIT 100').all(p.id).map((t) => ({
      ...t, code: tcode(t),
      items: db.prepare('SELECT r.id, r.rev, d.doc_number, d.title FROM transmittal_items i JOIN document_revisions r ON r.id = i.revision_id JOIN documents d ON d.id = r.document_id WHERE i.transmittal_id = ?').all(t.id).map((x) => ({ ...x })),
      recipients: db.prepare('SELECT id, kind, name, email, company, emailed, opened_at FROM transmittal_recipients WHERE transmittal_id = ?').all(t.id).map((x) => ({ ...x })),
    })),
    activities: db.prepare('SELECT id, name FROM activities WHERE project_id = ? ORDER BY sort_order, id').all(p.id).map((a) => ({ ...a })),
    team: db.prepare(`SELECT u.id, u.name, u.email FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? AND m.status = 'active' AND ${memberOnProject('m')} ORDER BY lower(u.name)`).all(p.company_id, p.id).map((u) => ({ ...u })),
    portal_people: (() => {
      try {
        return db.prepare('SELECT cu.id, cu.name, cu.email, pc.role FROM project_clients pc JOIN client_users cu ON cu.id = pc.client_user_id WHERE pc.project_id = ? ORDER BY lower(cu.name)').all(p.id).map((c) => ({ ...c }));
      } catch {
        return [];
      }
    })(),
    consultants: consultantsOf(p.id).map((c) => ({ name: c.name, email: c.email, role: c.role })),
    costs: Boolean(planOf(p.company_id).features.costs),
  });
});

commsRouter.get('/projects/:id/comms/summary', (req, res) => {
  const p = companyProject(req, req.params.id);
  if (!isPlatformAdmin(req.user) && !planOf(p.company_id).features.comms) return res.json({ available: false });
  let si = null;
  try {
    si = db.prepare("SELECT SUM(status = 'issued') to_ack, SUM(status IN ('unconfirmed','disputed')) unconfirmed, SUM(status IN ('issued','unconfirmed','disputed','acknowledged')) open, SUM(status IN ('issued','unconfirmed','disputed','acknowledged') AND required_by < date('now')) overdue FROM site_instructions WHERE project_id = ?").get(p.id);
  } catch {}
  res.json({ available: true, ...commsSummary(p.id), si_to_ack: si?.to_ack || 0, si_unconfirmed: si?.unconfirmed || 0, si_open: si?.open || 0, si_overdue: si?.overdue || 0 });
});

// ---------- documents
function readDocument(b, cur = {}) {
  const d = (k) => (b[k] === undefined ? cur[k] : b[k]);
  const num = line1(d('doc_number'), 40);
  const title = line1(d('title'), 200);
  if (!num) throw new HttpError(400, 'Enter the document number (e.g. A-101).');
  if (!title) throw new HttpError(400, 'Enter the document title.');
  return { doc_number: num, title, discipline: DISCIPLINES[d('discipline')] ? d('discipline') : 'other', type: DOC_TYPES[d('type')] ? d('type') : 'drawing' };
}
commsRouter.post('/projects/:id/documents', docUpload.single('file'), wrap(async (req, res) => {
  try {
    const p = commsProject(req, req.params.id);
    if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can add documents.');
    if (!req.file) throw new HttpError(400, 'Choose the file (PDF, image, DWG or Office document).');
    const f = readDocument(req.body || {});
    if (db.prepare('SELECT 1 FROM documents WHERE project_id = ? AND lower(doc_number) = lower(?)').get(p.id, f.doc_number)) throw new HttpError(409, `${f.doc_number} is already in the register. Upload a new revision to it instead.`);
    const r = readRevision(req.body || {});
    const id = tx(() => {
      const did = Number(db.prepare('INSERT INTO documents (project_id, doc_number, title, discipline, type, created_by) VALUES (?,?,?,?,?,?)').run(p.id, f.doc_number, f.title, f.discipline, f.type, req.user.name).lastInsertRowid);
      addRevision(did, req.file, r, req);
      return did;
    });
    res.status(201).json(loadDocument(id));
  } catch (e) {
    if (req.file) drop([req.file]);
    throw e;
  }
}));
commsRouter.post('/documents/:did/revisions', docUpload.single('file'), wrap(async (req, res) => {
  try {
    const { d } = documentFor(req, req.params.did);
    if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can add revisions.');
    if (!req.file) throw new HttpError(400, 'Choose the file for the new revision.');
    const r = readRevision(req.body || {});
    if (d.revisions.some((x) => x.rev.toLowerCase() === r.rev.toLowerCase())) throw new HttpError(409, `Revision ${r.rev} already exists for ${d.doc_number}.`);
    addRevision(d.id, req.file, r, req);
    res.status(201).json(loadDocument(d.id));
  } catch (e) {
    if (req.file) drop([req.file]);
    throw e;
  }
}));
commsRouter.put('/documents/:did', (req, res) => {
  const { d, p } = documentFor(req, req.params.did);
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can change documents.');
  const f = readDocument(req.body || {}, d);
  if (db.prepare('SELECT 1 FROM documents WHERE project_id = ? AND lower(doc_number) = lower(?) AND id != ?').get(p.id, f.doc_number, d.id)) throw new HttpError(409, `${f.doc_number} is already in the register.`);
  const shared = req.body?.shared_portal === undefined ? d.shared_portal : Boolean(req.body.shared_portal);
  db.prepare('UPDATE documents SET doc_number = ?, title = ?, discipline = ?, type = ?, shared_portal = ? WHERE id = ?').run(f.doc_number, f.title, f.discipline, f.type, shared ? 1 : 0, d.id);
  res.json(loadDocument(d.id));
});
commsRouter.delete('/documents/:did', (req, res) => {
  const { d } = documentFor(req, req.params.did);
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can delete documents.');
  const files = db.prepare('SELECT filename FROM document_revisions WHERE document_id = ?').all(d.id);
  db.prepare('DELETE FROM documents WHERE id = ?').run(d.id);
  for (const f of files) fs.rm(path.join(UPLOAD_DIR, f.filename), { force: true }, () => {});
  res.json({ ok: true });
});
commsRouter.get('/revisions/:rid/file', (req, res) => {
  const r = db.prepare('SELECT * FROM document_revisions WHERE id = ?').get(req.params.rid);
  if (!r) throw new HttpError(404, 'File not found');
  documentFor(req, r.document_id);
  sendFile(res, r, !req.query.download);
});

// ---------- transmittals: issue document revisions to people, each with a secure link
commsRouter.post('/projects/:id/transmittals', wrap(async (req, res) => {
  const p = commsProject(req, req.params.id);
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can issue transmittals.');
  const b = req.body || {};
  const subject = line1(b.subject, 200);
  if (!subject) throw new HttpError(400, 'Give the transmittal a subject.');
  const revs = [...new Set((Array.isArray(b.revision_ids) ? b.revision_ids : []).map(Number))]
    .map((rid) => db.prepare('SELECT r.id FROM document_revisions r JOIN documents d ON d.id = r.document_id WHERE r.id = ? AND d.project_id = ?').get(rid, p.id))
    .filter(Boolean);
  if (!revs.length) throw new HttpError(400, 'Choose the documents to issue.');
  const people = [];
  for (const r of Array.isArray(b.recipients) ? b.recipients.slice(0, 60) : []) {
    if (r.type === 'team') {
      const u = db.prepare(`SELECT u.id, u.name, u.email FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? AND m.status = 'active' AND u.id = ? AND ${memberOnProject('m')}`).get(p.company_id, r.id, p.id);
      if (u) people.push({ kind: 'team', user_id: u.id, name: u.name, email: u.email });
    } else if (r.type === 'client') {
      const c = db.prepare('SELECT cu.id, cu.name, cu.email FROM project_clients pc JOIN client_users cu ON cu.id = pc.client_user_id WHERE pc.project_id = ? AND cu.id = ?').get(p.id, r.id);
      if (c) people.push({ kind: 'client', client_user_id: c.id, name: c.name, email: c.email });
    } else {
      const email = String(r.email || '').trim().toLowerCase();
      if (!isEmail(email)) throw new HttpError(400, `“${r.email || ''}” is not a valid email address.`);
      people.push({ kind: 'external', name: line1(r.name, 120) || email, email, company: line1(r.company, 120) });
    }
  }
  const unique = people.filter((x, i) => people.findIndex((y) => y.email === x.email) === i);
  if (!unique.length) throw new HttpError(400, 'Choose who to send it to.');
  const expires = new Date(Date.now() + LINK_DAYS * 86400000).toISOString();
  const links = [];
  const tid = tx(() => {
    const id = Number(db.prepare('INSERT INTO transmittals (project_id, number, subject, note, sent_by, user_id) VALUES (?,?,?,?,?,?)').run(p.id, nextNumber('transmittals', p.id), subject, text(b.note, 2000), req.user.name, req.user.id).lastInsertRowid);
    for (const r of revs) db.prepare('INSERT INTO transmittal_items (transmittal_id, revision_id) VALUES (?,?)').run(id, r.id);
    for (const x of unique) {
      const token = crypto.randomBytes(24).toString('base64url');
      const rid = db.prepare('INSERT INTO transmittal_recipients (transmittal_id, kind, user_id, client_user_id, name, email, company, token_hash, expires_at) VALUES (?,?,?,?,?,?,?,?,?)').run(
        id, x.kind, x.user_id || null, x.client_user_id || null, x.name, x.email, x.company || null, sha256(token), expires
      ).lastInsertRowid;
      links.push({ rid: Number(rid), token, ...x });
    }
    return id;
  });
  const t = db.prepare('SELECT * FROM transmittals WHERE id = ?').get(tid);
  const base = appUrl(req) || `${req.protocol}://${req.get('host')}`;
  const company = db.prepare('SELECT name FROM companies WHERE id = ?').get(p.company_id)?.name || '';
  const items = db.prepare('SELECT r.rev, d.doc_number, d.title FROM transmittal_items i JOIN document_revisions r ON r.id = i.revision_id JOIN documents d ON d.id = r.document_id WHERE i.transmittal_id = ?').all(tid);
  let emailed = 0;
  for (const l of links) {
    try {
      const ok = await sendMail({ to: l.email, ...transmittalEmail({ name: l.name, company, project: p.name, code: tcode(t), subject, note: t.note, items, link: `${base}/shared/t/${l.token}`, days: LINK_DAYS, sender: req.user.name }) });
      if (ok) {
        emailed++;
        db.prepare('UPDATE transmittal_recipients SET emailed = 1 WHERE id = ?').run(l.rid);
      }
    } catch (e) {
      console.error('Transmittal email failed:', e.message);
    }
  }
  // When email isn't available, return the links so they can be shared by hand.
  res.status(201).json({ id: tid, code: tcode(t), emailed, links: emailed ? [] : links.map((l) => ({ name: l.name, email: l.email, url: `${base}/shared/t/${l.token}` })) });
}));

// ---------- RFIs
function readRfi(b, cur = {}) {
  const d = (k) => (b[k] === undefined ? cur[k] : b[k]);
  const subject = line1(d('subject'), 200);
  if (!subject) throw new HttpError(400, 'Give the RFI a subject.');
  const question = text(d('question'), 6000);
  if (!question) throw new HttpError(400, 'Write the question.');
  const needed = d('needed_by') || null;
  if (needed && !isDate(needed)) throw new HttpError(400, 'Enter a valid “response needed by” date.');
  const yn = (v) => (['yes', 'no'].includes(v) ? v : 'unknown');
  return { subject, question, discipline: DISCIPLINES[d('discipline')] ? d('discipline') : 'other', location: line1(d('location'), 160), needed_by: needed, cost_impact: yn(d('cost_impact')), time_impact: yn(d('time_impact')) };
}
function linkDocs(p, rfiId, ids) {
  if (!Array.isArray(ids)) return;
  db.prepare('DELETE FROM rfi_documents WHERE rfi_id = ?').run(rfiId);
  for (const did of ids.slice(0, 30)) {
    if (db.prepare('SELECT 1 FROM documents WHERE id = ? AND project_id = ?').get(did, p.id)) db.prepare('INSERT OR IGNORE INTO rfi_documents (rfi_id, document_id) VALUES (?,?)').run(rfiId, did);
  }
}
const parseIds = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',') : []).map(Number).filter(Boolean);

commsRouter.post('/projects/:id/rfis', rfiUpload.array('files', 10), wrap(async (req, res) => {
  try {
    const p = commsProject(req, req.params.id);
    const f = readRfi(req.body || {});
    const act = req.body?.activity_id ? db.prepare('SELECT id FROM activities WHERE id = ? AND project_id = ?').get(req.body.activity_id, p.id) : null;
    const id = tx(() => {
      const rid = Number(
        db.prepare('INSERT INTO rfis (project_id, number, subject, question, discipline, location, activity_id, needed_by, cost_impact, time_impact, raised_by, user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(p.id, nextNumber('rfis', p.id), f.subject, f.question, f.discipline, f.location, act?.id || null, f.needed_by, f.cost_impact, f.time_impact, req.user.name, req.user.id).lastInsertRowid
      );
      linkDocs(p, rid, parseIds(req.body?.document_ids));
      for (const file of req.files || []) db.prepare("INSERT INTO rfi_files (rfi_id, kind, filename, original_name, mime) VALUES (?, 'question', ?, ?, ?)").run(rid, file.filename, line1(file.originalname, 200), file.mimetype);
      return rid;
    });
    res.status(201).json(loadRfi(id));
  } catch (e) {
    drop(req.files);
    throw e;
  }
}));
commsRouter.get('/rfis/:rid', (req, res) => res.json(rfiFor(req, req.params.rid).r));
commsRouter.put('/rfis/:rid', (req, res) => {
  const { r, p } = rfiFor(req, req.params.rid);
  if (r.status !== 'draft') throw new HttpError(400, 'Sent RFIs can’t be changed.');
  if (!isAdmin(req) && r.user_id !== req.user.id) throw new HttpError(403, 'Only whoever raised it or an admin can change this RFI.');
  const b = req.body || {};
  const f = readRfi(b, r);
  const act = b.activity_id === undefined ? r.activity_id : b.activity_id ? db.prepare('SELECT id FROM activities WHERE id = ? AND project_id = ?').get(b.activity_id, p.id)?.id || null : null;
  tx(() => {
    db.prepare('UPDATE rfis SET subject=?, question=?, discipline=?, location=?, activity_id=?, needed_by=?, cost_impact=?, time_impact=? WHERE id=?').run(f.subject, f.question, f.discipline, f.location, act, f.needed_by, f.cost_impact, f.time_impact, r.id);
    if (b.document_ids !== undefined) linkDocs(p, r.id, parseIds(b.document_ids));
  });
  res.json(loadRfi(r.id));
});
commsRouter.post('/rfis/:rid/files', rfiUpload.array('files', 10), wrap(async (req, res) => {
  try {
    const { r } = rfiFor(req, req.params.rid);
    if (r.status === 'closed') throw new HttpError(400, 'This RFI is closed.');
    if (!req.files?.length) throw new HttpError(400, 'Choose PDFs or photos.');
    for (const file of req.files) db.prepare("INSERT INTO rfi_files (rfi_id, kind, filename, original_name, mime) VALUES (?, 'question', ?, ?, ?)").run(r.id, file.filename, line1(file.originalname, 200), file.mimetype);
    res.json(loadRfi(r.id));
  } catch (e) {
    drop(req.files);
    throw e;
  }
}));
export function sendRfiFile(rfiId, fid, res) {
  const f = db.prepare('SELECT * FROM rfi_files WHERE id = ? AND rfi_id = ?').get(fid, rfiId);
  if (!f) throw new HttpError(404, 'File not found');
  sendFile(res, f);
}
commsRouter.get('/rfis/:rid/files/:fid', (req, res) => {
  const { r } = rfiFor(req, req.params.rid);
  sendRfiFile(r.id, req.params.fid, res);
});

// Send to the client's consultants (admins). They're emailed and answer in the client portal.
commsRouter.post('/rfis/:rid/send', wrap(async (req, res) => {
  const { r, p } = rfiFor(req, req.params.rid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can send RFIs.');
  if (r.status !== 'draft') throw new HttpError(400, 'Already sent.');
  db.prepare("UPDATE rfis SET status = 'sent', sent_at = datetime('now'), sent_by = ? WHERE id = ?").run(req.user.name, r.id);
  const base = appUrl(req) || `${req.protocol}://${req.get('host')}`;
  const company = db.prepare('SELECT name FROM companies WHERE id = ?').get(p.company_id)?.name || '';
  let emailed = 0;
  for (const c of consultantsOf(p.id)) {
    try {
      if (await sendMail({ to: c.email, ...rfiSentEmail({ name: c.name, company, project: p.name, code: r.code, subject: r.subject, needed: r.needed_by, link: `${base}/portal/projects/${p.id}` }) })) emailed++;
    } catch (e) {
      console.error('RFI email failed:', e.message);
    }
  }
  res.json({ ...loadRfi(r.id), emailed });
}));

/** Record an answer: the consultant in the portal, or the contractor from an email / site meeting. */
export function answerRfi(r, b, { by, org, method }, files = []) {
  if (r.status !== 'sent') throw new HttpError(400, r.status === 'draft' ? 'Send the RFI first.' : 'This RFI has already been answered.');
  const answer = text(b.answer, 6000);
  if (!answer) throw new HttpError(400, 'Write the answer.');
  if (!by) throw new HttpError(400, 'Enter who answered.');
  tx(() => {
    db.prepare("UPDATE rfis SET status = 'answered', answer = ?, answered_by = ?, answered_org = ?, answered_at = datetime('now'), answer_method = ? WHERE id = ?").run(answer, line1(by, 120), line1(org, 160), method, r.id);
    for (const file of files) db.prepare("INSERT INTO rfi_files (rfi_id, kind, filename, original_name, mime) VALUES (?, 'answer', ?, ?, ?)").run(r.id, file.filename, line1(file.originalname, 200), file.mimetype);
  });
  return loadRfi(r.id);
}
commsRouter.post('/rfis/:rid/answer', rfiUpload.array('files', 10), wrap(async (req, res) => {
  try {
    const { r } = rfiFor(req, req.params.rid);
    if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can record an answer.');
    res.json(answerRfi(r, req.body || {}, { by: line1(req.body?.by, 120), org: line1(req.body?.org, 160), method: 'recorded' }, req.files || []));
  } catch (e) {
    drop(req.files);
    throw e;
  }
}));
commsRouter.post('/rfis/:rid/close', (req, res) => {
  const { r } = rfiFor(req, req.params.rid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can close RFIs.');
  if (r.status !== 'answered') throw new HttpError(400, 'Only answered RFIs can be closed.');
  db.prepare("UPDATE rfis SET status = 'closed', closed_at = datetime('now') WHERE id = ?").run(r.id);
  res.json(loadRfi(r.id));
});
// Not good enough: back to the consultant (the earlier answer stays in the question for reference).
commsRouter.post('/rfis/:rid/reopen', (req, res) => {
  const { r } = rfiFor(req, req.params.rid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can reopen RFIs.');
  if (!['answered', 'closed'].includes(r.status)) throw new HttpError(400, 'Nothing to reopen.');
  const note = text(req.body?.note, 2000);
  const q = `${r.question}\n\n— Earlier answer from ${r.answered_by} (${(r.answered_at || '').slice(0, 10)}): ${r.answer}${note ? `\n— Follow-up: ${note}` : ''}`;
  db.prepare("UPDATE rfis SET status = 'sent', question = ?, answer = NULL, answered_by = NULL, answered_org = NULL, answered_at = NULL, answer_method = NULL, closed_at = NULL, sent_at = datetime('now') WHERE id = ?").run(q.slice(0, 12000), r.id);
  res.json(loadRfi(r.id));
});
commsRouter.delete('/rfis/:rid', (req, res) => {
  const { r } = rfiFor(req, req.params.rid);
  if (r.status !== 'draft') throw new HttpError(400, 'Only draft RFIs can be deleted.');
  if (!isAdmin(req) && r.user_id !== req.user.id) throw new HttpError(403, 'Only whoever raised it or an admin can delete this RFI.');
  const files = db.prepare('SELECT filename FROM rfi_files WHERE rfi_id = ?').all(r.id);
  db.prepare('DELETE FROM rfis WHERE id = ?').run(r.id);
  for (const f of files) fs.rm(path.join(UPLOAD_DIR, f.filename), { force: true }, () => {});
  res.json({ ok: true });
});

// The answer changes the work: start a draft variation from the RFI (Cost control).
commsRouter.post('/rfis/:rid/variation', (req, res) => {
  const { r, p } = rfiFor(req, req.params.rid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only company admins can raise variations.');
  if (!planOf(p.company_id).features.costs) throw new HttpError(402, 'Variations are part of Cost control, which is not on your plan.');
  if (r.status === 'draft' || r.status === 'sent') throw new HttpError(400, 'Raise a variation once the RFI has been answered.');
  if (r.variation_id && db.prepare('SELECT 1 FROM variations WHERE id = ?').get(r.variation_id)) throw new HttpError(409, 'A variation has already been raised from this RFI.');
  const vid = tx(() => {
    const n = (db.prepare('SELECT MAX(number) m FROM variations WHERE project_id = ?').get(p.id).m || 0) + 1;
    const id = Number(
      db.prepare("INSERT INTO variations (project_id, number, title, description, reason, initiated_by, instruction_ref, instruction_by, instruction_date, change_type, created_by, user_id) VALUES (?,?,?,?, 'design', 'consultant', ?, ?, ?, 'addition', ?, ?)")
        .run(p.id, n, r.subject.slice(0, 160), `From ${r.code}.\n\nQuestion: ${r.question}\n\nAnswer (${r.answered_by}${r.answered_org ? `, ${r.answered_org}` : ''}): ${r.answer}`.slice(0, 4000), r.code, r.answered_by, (r.answered_at || '').slice(0, 10) || null, req.user.name, req.user.id).lastInsertRowid
    );
    db.prepare('UPDATE rfis SET variation_id = ? WHERE id = ?').run(id, r.id);
    return id;
  });
  res.status(201).json({ ...loadRfi(r.id), variation_id: vid });
});

commsRouter.get('/projects/:id/rfis/register.pdf', (req, res) => {
  const p = commsProject(req, req.params.id);
  const list = db.prepare("SELECT id FROM rfis WHERE project_id = ? AND status != 'draft' ORDER BY number").all(p.id).map((r) => loadRfi(r.id));
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="${String(p.name).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 50)}_RFI_register.pdf"`);
  renderRfiRegisterPdf({ project: p, list, summary: commsSummary(p.id), branding: brandingForProject(p), labels: { DISCIPLINES, RFI_STATUS } }, res);
});

// ------------------------------------------------------------------ secure links (no login): /shared/t/:token
export const sharedRouter = express.Router();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function recipientFor(token) {
  // Links to a deleted project's documents stop working at once.
  const r = db
    .prepare('SELECT tr.* FROM transmittal_recipients tr JOIN transmittals t ON t.id = tr.transmittal_id JOIN projects p ON p.id = t.project_id WHERE tr.token_hash = ? AND p.deleted_at IS NULL')
    .get(sha256(String(token || '')));
  if (!r || (r.expires_at && r.expires_at < new Date().toISOString())) return null;
  return r;
}
sharedRouter.get('/t/:token', (req, res) => {
  const r = recipientFor(req.params.token);
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex');
  if (!r) return res.status(404).type('html').send('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:system-ui;padding:40px;color:#1c2430"><h1>This link has expired</h1><p>Ask the sender to issue the documents again.</p></body>');
  if (!r.opened_at) db.prepare("UPDATE transmittal_recipients SET opened_at = datetime('now') WHERE id = ?").run(r.id);
  const t = db.prepare('SELECT * FROM transmittals WHERE id = ?').get(r.transmittal_id);
  const p = db.prepare('SELECT p.name, c.name AS company FROM projects p JOIN companies c ON c.id = p.company_id WHERE p.id = ?').get(t.project_id);
  const items = db
    .prepare('SELECT rv.id, rv.rev, rv.status, rv.issue_date, rv.superseded_at, rv.original_name, d.doc_number, d.title FROM transmittal_items i JOIN document_revisions rv ON rv.id = i.revision_id JOIN documents d ON d.id = rv.document_id WHERE i.transmittal_id = ? ORDER BY d.doc_number')
    .all(t.id);
  const rows = items
    .map((i) => `<tr><td><b>${esc(i.doc_number)}</b><br><span class="m">${esc(i.title)}</span></td><td>${esc(i.rev)}${i.superseded_at ? '<br><span class="w">superseded since</span>' : ''}</td><td>${esc(DOC_STATUS[i.status] || i.status)}</td><td><a class="b" href="/shared/t/${esc(req.params.token)}/file/${i.id}">Open</a></td></tr>`)
    .join('');
  res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(tcode(t))} – ${esc(p.name)}</title>
<style>body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f6f9;color:#1c2430}header{background:#16324f;color:#fff;padding:20px 16px;border-bottom:4px solid #f2a900}main{max-width:820px;margin:0 auto;padding:20px 16px}h1{font-size:20px;margin:0}.m{color:#687384;font-size:14px}.w{color:#b54708;font-size:12px}.card{background:#fff;border:1px solid #e1e5eb;border-radius:12px;padding:16px;margin-top:14px}table{width:100%;border-collapse:collapse;font-size:15px}td,th{padding:10px 8px;border-top:1px solid #e1e5eb;text-align:left;vertical-align:top}th{font-size:11px;text-transform:uppercase;color:#687384;border-top:0}.b{display:inline-block;background:#f2a900;color:#1c2430;font-weight:700;text-decoration:none;padding:8px 14px;border-radius:8px}footer{color:#687384;font-size:12px;padding:20px 16px;text-align:center}</style></head>
<body><header><div style="max-width:820px;margin:0 auto"><div class="m" style="color:#cfd9e6">${esc(p.company)}</div><h1>${esc(tcode(t))}: ${esc(t.subject)}</h1><div style="color:#cfd9e6;font-size:14px;margin-top:4px">${esc(p.name)} · issued ${esc(nice(t.created_at))} by ${esc(t.sent_by)}</div></div></header>
<main>${t.note ? `<div class="card">${esc(t.note).replace(/\n/g, '<br>')}</div>` : ''}<div class="card"><table><thead><tr><th>Document</th><th>Rev</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="m">Issued to ${esc(r.name)}. This link is for you only and expires on ${esc(nice(r.expires_at))}.</p></main><footer>Sent with Proj4D on behalf of ${esc(p.company)}</footer></body></html>`);
});
sharedRouter.get('/t/:token/file/:rid', (req, res) => {
  const r = recipientFor(req.params.token);
  if (!r) return res.status(404).send('This link has expired.');
  const rv = db.prepare('SELECT rv.* FROM transmittal_items i JOIN document_revisions rv ON rv.id = i.revision_id WHERE i.transmittal_id = ? AND rv.id = ?').get(r.transmittal_id, req.params.rid);
  if (!rv) return res.status(404).send('Not found');
  res.set('X-Robots-Tag', 'noindex');
  sendFile(res, rv);
});

// ------------------------------------------------------------------ reminders: overdue RFIs (daily, to admins)
setInterval(() => {
  try {
    const t = today();
    for (const p of db.prepare("SELECT DISTINCT p.* FROM projects p JOIN rfis r ON r.project_id = p.id WHERE p.deleted_at IS NULL AND r.status = 'sent' AND r.needed_by < ?").all(t)) {
      if (!p.company_id || !planOf(p.company_id).features.comms) continue;
      const n = db.prepare("SELECT COUNT(*) n FROM rfis WHERE project_id = ? AND status = 'sent' AND needed_by < ?").get(p.id, t).n;
      notifyComms({ project: p, key: `rfi-overdue:${p.id}:${t}`, title: `${n} overdue RFI${n === 1 ? '' : 's'} – ${p.name}`, body: 'Chase the consultants for answers.', url: `/projects/${p.id}/communication` });
    }
  } catch (e) {
    console.warn('RFI reminders failed:', e.message);
  }
}, 6 * 3600000).unref();

// ------------------------------------------------------------------ client portal
/** What a portal user sees: RFIs to answer (consultants and certifiers) and the documents issued or shared with them. */
export function portalCommsView(project, { clientUserId = null, consultant = false, mode = 'client' } = {}) {
  if (!planOf(project.company_id).features.comms) return {};
  const pre = mode === 'client' ? '/api/portal' : '/api';
  const out = {};
  const docRow = (d) => ({ id: d.id, doc_number: d.doc_number, title: d.title });
  if (consultant) {
    const shape = (r) => ({
      id: r.id, code: r.code, subject: r.subject, question: r.question, discipline: DISCIPLINES[r.discipline] || r.discipline, location: r.location,
      task: r.activity?.name || null, needed_by: r.needed_by, overdue: r.overdue, sent_at: r.sent_at, raised_by: r.raised_by, status: r.status,
      cost_impact: r.cost_impact, time_impact: r.time_impact,
      answer: r.answer, answered_by: r.answered_by, answered_org: r.answered_org, answered_at: r.answered_at,
      files: r.files.map((f) => ({ kind: f.kind, name: f.original_name, url: `${pre}/rfis/${r.id}/files/${f.id}` })),
      documents: r.documents.map((d) => ({ ...docRow(d), rev: d.current?.rev || null, url: d.current ? `${pre}/revisions/${d.current.id}/file` : null })),
    });
    out.rfis = {
      to_answer: db.prepare("SELECT id FROM rfis WHERE project_id = ? AND status = 'sent' ORDER BY COALESCE(needed_by, '9999'), number").all(project.id).map((r) => shape(loadRfi(r.id))),
      answered: db.prepare("SELECT id FROM rfis WHERE project_id = ? AND status IN ('answered','closed') ORDER BY answered_at DESC LIMIT 20").all(project.id).map((r) => shape(loadRfi(r.id))),
    };
  }
  const docs = new Map();
  for (const d of db.prepare('SELECT id FROM documents WHERE project_id = ? AND shared_portal = 1 ORDER BY doc_number').all(project.id).map((x) => loadDocument(x.id))) {
    if (d.current) docs.set(d.current.id, { ...docRow(d), discipline: DISCIPLINES[d.discipline], rev: d.current.rev, status: DOC_STATUS[d.current.status], issue_date: d.current.issue_date, url: `${pre}/revisions/${d.current.id}/file`, via: 'Shared' });
  }
  if (clientUserId) {
    const issued = db
      .prepare(
        `SELECT rv.id, rv.rev, rv.status, rv.issue_date, rv.superseded_at, d.id AS did, d.doc_number, d.title, d.discipline, t.number AS tnum
         FROM transmittal_recipients x JOIN transmittals t ON t.id = x.transmittal_id JOIN transmittal_items i ON i.transmittal_id = t.id
         JOIN document_revisions rv ON rv.id = i.revision_id JOIN documents d ON d.id = rv.document_id
         WHERE t.project_id = ? AND x.client_user_id = ? ORDER BY t.number DESC`
      )
      .all(project.id, clientUserId);
    for (const r of issued) {
      if (!docs.has(r.id)) docs.set(r.id, { id: r.did, doc_number: r.doc_number, title: r.title, discipline: DISCIPLINES[r.discipline], rev: r.rev, status: DOC_STATUS[r.status], issue_date: r.issue_date, superseded: Boolean(r.superseded_at), url: `${pre}/revisions/${r.id}/file`, via: tcode({ number: r.tnum }) });
    }
  }
  out.documents = [...docs.values()].sort((a, b) => a.doc_number.localeCompare(b.doc_number, undefined, { numeric: true }) || String(b.rev).localeCompare(String(a.rev)));
  return out;
}

/** May this portal user open this revision? Shared (current) documents, revisions issued to them, and (consultants) documents on sent RFIs. */
export function portalRevision(projectId, revId, clientUserId, consultant) {
  const rv = db.prepare('SELECT rv.*, d.shared_portal, d.project_id FROM document_revisions rv JOIN documents d ON d.id = rv.document_id WHERE rv.id = ?').get(revId);
  if (!rv || rv.project_id !== projectId) return null;
  if (rv.shared_portal && !rv.superseded_at) return rv;
  if (db.prepare('SELECT 1 FROM transmittal_recipients x JOIN transmittal_items i ON i.transmittal_id = x.transmittal_id WHERE x.client_user_id = ? AND i.revision_id = ?').get(clientUserId, revId)) return rv;
  if (consultant && !rv.superseded_at && db.prepare("SELECT 1 FROM rfi_documents x JOIN rfis r ON r.id = x.rfi_id WHERE x.document_id = ? AND r.status != 'draft'").get(rv.document_id)) return rv;
  return null;
}
export { rfiUpload, drop as dropFiles, HttpError as CommsError, commsProject, wrap, today, isDate, text, line1, isEmail, sha256, isAdmin, nice, esc, nextNumber, LINK_DAYS };
