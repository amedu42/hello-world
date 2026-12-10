// Comments on reports (daily site reports and progress reports). Everyone on the project sees them: the contractor's
// team in the app and every client portal user who can see the report. Threads are a comment and its replies; the
// contractor marks a comment "Accepted" (agreed, will act on it) or "Noted".
import express from 'express';
import { db, adminOnProject } from './db.js';
import { isProjectAdmin, projectScope } from './auth.js';
import { notifyComms } from './notifications.js';
import { appUrl, commentEmail, sendMail } from './mail.js';
import { loadById, view as reportView } from './progressReports.js';

db.exec(`
CREATE TABLE IF NOT EXISTS report_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL,              -- daily_report | progress_report
  doc_id INTEGER NOT NULL,
  parent_id INTEGER REFERENCES report_comments(id) ON DELETE CASCADE,
  author_kind TEXT NOT NULL,           -- user | client
  author_id INTEGER NOT NULL,
  author_name TEXT NOT NULL,
  author_role TEXT,                    -- e.g. Contractor, Client, Consultant, Certifier
  author_org TEXT,
  body TEXT,
  status TEXT NOT NULL DEFAULT 'open', -- open | accepted | noted (thread starts only)
  status_by TEXT, status_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  edited_at TEXT, deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_comments_doc ON report_comments(doc_type, doc_id);
CREATE INDEX IF NOT EXISTS idx_comments_project ON report_comments(project_id);
`);
// Deleting a comment erases its text; the row stays so replies keep their place in the thread. Comments deleted before
// this rule were only hidden, so clear their text too.
db.prepare('UPDATE report_comments SET body = NULL WHERE deleted_at IS NOT NULL AND body IS NOT NULL').run();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const COMMENT_TYPES = ['daily_report', 'progress_report'];
export const STATUS = { open: 'Open', accepted: 'Accepted', noted: 'Noted' };
const ROLE_NAMES = { client: 'Client', consultant: 'Consultant', certifier: 'Certifier' };
const nice = (d) => new Date(String(d).slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** What a comment is about: { project_id, title, published } or null. */
export function commentTarget(type, id) {
  id = Number(id);
  if (type === 'daily_report') {
    const r = db.prepare('SELECT id, project_id, report_date FROM reports WHERE id = ?').get(id);
    return r ? { type, id: r.id, project_id: r.project_id, title: `Daily site report ${nice(r.report_date)}`, published: true } : null;
  }
  if (type === 'progress_report') {
    const r = loadById(id);
    if (!r) return null;
    const v = reportView(r);
    return { type, id: r.id, project_id: r.project_id, title: `${v.type_name} ${v.code}`, published: r.status === 'published' };
  }
  return null;
}

/** Signed-in person as a comment author. */
export const teamAuthor = (req) => ({ kind: 'user', id: req.user.id, name: req.user.name, role: 'Contractor', org: req.company?.name || null });
export const clientAuthor = (req, p) => ({ kind: 'client', id: req.portalClient.id, name: req.portalClient.name, role: ROLE_NAMES[p.pc_role] || 'Client', org: null });

function shape(c, me) {
  const deleted = Boolean(c.deleted_at);
  return {
    id: c.id, parent_id: c.parent_id, author_kind: c.author_kind, author_name: c.author_name, author_role: c.author_role, author_org: c.author_org,
    body: deleted ? null : c.body, deleted, created_at: c.created_at, edited_at: c.edited_at,
    status: c.status, status_label: STATUS[c.status], status_by: c.status_by, status_at: c.status_at,
    mine: c.author_kind === me.kind && c.author_id === me.id,
  };
}
/** Threads on a document, oldest first, each with its replies. */
export function threadsFor(t, me) {
  const all = db.prepare('SELECT * FROM report_comments WHERE doc_type = ? AND doc_id = ? ORDER BY id').all(t.type, t.id);
  const roots = all.filter((c) => !c.parent_id).map((c) => ({ ...shape(c, me), replies: all.filter((r) => r.parent_id === c.id).map((r) => shape(r, me)) }));
  // Hide threads whose every message was deleted.
  return roots.filter((r) => !r.deleted || r.replies.some((x) => !x.deleted));
}

/** Counts per document for lists: { 'progress_report:3': { total, open } } (open = client threads not yet accepted / noted). */
export function commentCounts(projectId) {
  const out = {};
  for (const c of db.prepare('SELECT doc_type, doc_id, parent_id, author_kind, status, deleted_at FROM report_comments WHERE project_id = ?').all(projectId)) {
    if (c.deleted_at) continue;
    const k = `${c.doc_type}:${c.doc_id}`;
    out[k] ||= { total: 0, open: 0 };
    out[k].total++;
    if (!c.parent_id && c.author_kind === 'client' && c.status === 'open') out[k].open++;
  }
  return out;
}

const base = (req) => appUrl(req) || `${req.protocol}://${req.get('host')}`;
const appLink = (req, t) => `${base(req)}${t.type === 'daily_report' ? `/reports/${t.id}` : `/progress-reports/${t.id}`}#comments`;
const portalLink = (req, t) => `${base(req)}/portal/projects/${t.project_id}?c=${t.type}:${t.id}`;
const projectOf = (id) => db.prepare('SELECT p.*, c.name AS company_name FROM projects p JOIN companies c ON c.id = p.company_id WHERE p.id = ?').get(id);
async function mail(to, body) {
  try {
    return await sendMail({ to, ...body });
  } catch (e) {
    console.error('Comment email failed:', e.message);
    return false;
  }
}
/** Clients taking part in a thread (who started it or replied), except `except`. */
function clientParticipants(rootId, except) {
  const ids = new Set(db.prepare("SELECT author_id FROM report_comments WHERE (id = ? OR parent_id = ?) AND author_kind = 'client' AND deleted_at IS NULL").all(rootId, rootId).map((r) => r.author_id));
  if (except?.kind === 'client') ids.delete(except.id);
  return [...ids].map((id) => db.prepare('SELECT id, name, email FROM client_users WHERE id = ?').get(id)).filter((c) => c?.email);
}

/** Add a comment or reply. `who` from teamAuthor / clientAuthor. */
export async function addComment(req, t, who, b) {
  const body = String(b?.body ?? '').replace(/\r/g, '').trim().slice(0, 4000);
  if (!body) throw new HttpError(400, 'Write a comment.');
  let parent = null;
  if (b?.parent_id) {
    parent = db.prepare('SELECT * FROM report_comments WHERE id = ? AND doc_type = ? AND doc_id = ?').get(b.parent_id, t.type, t.id);
    if (!parent) throw new HttpError(404, 'Comment not found');
    if (parent.parent_id) parent = db.prepare('SELECT * FROM report_comments WHERE id = ?').get(parent.parent_id);
  }
  const id = Number(
    db.prepare('INSERT INTO report_comments (project_id, doc_type, doc_id, parent_id, author_kind, author_id, author_name, author_role, author_org, body) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(t.project_id, t.type, t.id, parent?.id || null, who.kind, who.id, who.name, who.role, who.org, body).lastInsertRowid
  );
  // A client reply to a thread the contractor had closed re-opens it.
  if (parent && who.kind === 'client' && parent.status !== 'open') db.prepare("UPDATE report_comments SET status = 'open', status_by = NULL, status_at = NULL WHERE id = ?").run(parent.id);
  const p = projectOf(t.project_id);
  let emailed = 0;
  if (who.kind === 'client') {
    notifyComms({ project: p, key: `comment:${id}`, title: `${who.name} commented on ${t.title}`, body: body.slice(0, 200), url: appLink(req, t).replace(base(req), '') });
    const admins = db.prepare(`SELECT u.name, u.email FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? AND m.status = 'active' AND ${adminOnProject('m')}`).all(p.company_id, p.id);
    for (const a of admins) {
      if (await mail(a.email, commentEmail({ name: a.name, from: null, project: p.name, doc: t.title, intro: `${who.name} (${who.role}) ${parent ? 'replied to a comment' : 'commented'} on ${t.title} for ${p.name}.`, author: who.name, body, link: appLink(req, t), cta: 'Reply in Proj4D' }))) emailed++;
    }
  }
  if (parent) {
    for (const c of clientParticipants(parent.id, who)) {
      if (await mail(c.email, commentEmail({ name: c.name, from: p.company_name, project: p.name, doc: t.title, intro: `${who.name}${who.kind === 'user' ? ` at ${p.company_name}` : ''} replied on ${t.title} for ${p.name}.`, author: who.name, body, link: portalLink(req, t), cta: 'Read and reply' }))) emailed++;
    }
  }
  return { id, emailed };
}

export function editComment(cid, who, b) {
  const c = db.prepare('SELECT * FROM report_comments WHERE id = ?').get(cid);
  if (!c || c.deleted_at) throw new HttpError(404, 'Comment not found');
  if (c.author_kind !== who.kind || c.author_id !== who.id) throw new HttpError(403, 'You can only change your own comments.');
  const body = String(b?.body ?? '').replace(/\r/g, '').trim().slice(0, 4000);
  if (!body) throw new HttpError(400, 'Write a comment.');
  db.prepare("UPDATE report_comments SET body = ?, edited_at = datetime('now') WHERE id = ?").run(body, c.id);
  return c;
}
export function deleteComment(cid, who, { admin = false } = {}) {
  const c = db.prepare('SELECT * FROM report_comments WHERE id = ?').get(cid);
  if (!c || c.deleted_at) throw new HttpError(404, 'Comment not found');
  const own = c.author_kind === who.kind && c.author_id === who.id;
  if (!own && !(admin && c.author_kind === 'user')) throw new HttpError(403, 'You can only delete your own comments.');
  db.prepare("UPDATE report_comments SET body = NULL, deleted_at = datetime('now') WHERE id = ?").run(c.id);
  return c;
}
export const commentById = (cid) => db.prepare('SELECT * FROM report_comments WHERE id = ?').get(cid);

// ------------------------------------------------------------------ app routes (contractor's team)
export const commentsRouter = express.Router();

function appTarget(req, type, id) {
  if (!COMMENT_TYPES.includes(type)) throw new HttpError(400, 'Unknown document.');
  const t = commentTarget(type, id);
  if (!t) throw new HttpError(404, 'Report not found');
  const ok = db.prepare(`SELECT p.id FROM projects p WHERE p.id = ? AND ${projectScope(req).sql}`).get(t.project_id, ...projectScope(req).params);
  if (!ok) throw new HttpError(404, 'Report not found');
  return t;
}
const listOut = (t, who) => ({ doc: { type: t.type, id: t.id, title: t.title, published: t.published }, statuses: STATUS, threads: threadsFor(t, who) });

commentsRouter.get('/comments', (req, res) => {
  const t = appTarget(req, req.query.type, req.query.id);
  res.json(listOut(t, teamAuthor(req)));
});
commentsRouter.post('/comments', async (req, res) => {
  const t = appTarget(req, req.body?.type, req.body?.id);
  const out = await addComment(req, t, teamAuthor(req), req.body);
  res.status(201).json({ ...listOut(t, teamAuthor(req)), emailed: out.emailed });
});
function ownTarget(req, cid) {
  const c = commentById(cid);
  if (!c) throw new HttpError(404, 'Comment not found');
  return { c, t: appTarget(req, c.doc_type, c.doc_id) };
}
commentsRouter.put('/comments/:cid', (req, res) => {
  const { t } = ownTarget(req, req.params.cid);
  editComment(req.params.cid, teamAuthor(req), req.body);
  res.json(listOut(t, teamAuthor(req)));
});
commentsRouter.delete('/comments/:cid', (req, res) => {
  const { t } = ownTarget(req, req.params.cid);
  deleteComment(req.params.cid, teamAuthor(req), { admin: isProjectAdmin(req, t.project_id) });
  res.json(listOut(t, teamAuthor(req)));
});
// The contractor answers a thread as Accepted (agreed, will act on it) or Noted; or opens it again.
commentsRouter.post('/comments/:cid/status', async (req, res) => {
  const { c, t } = ownTarget(req, req.params.cid);
  if (c.parent_id) throw new HttpError(400, 'Mark the first comment in the thread.');
  const status = STATUS[req.body?.status] ? req.body.status : 'open';
  db.prepare("UPDATE report_comments SET status = ?, status_by = ?, status_at = CASE WHEN ? = 'open' THEN NULL ELSE datetime('now') END WHERE id = ?").run(status, status === 'open' ? null : req.user.name, status, c.id);
  let emailed = 0;
  if (status !== 'open' && c.author_kind === 'client') {
    const p = projectOf(t.project_id);
    const cu = db.prepare('SELECT name, email FROM client_users WHERE id = ?').get(c.author_id);
    if (cu?.email && (await mail(cu.email, commentEmail({ name: cu.name, from: p.company_name, project: p.name, doc: t.title, intro: `${req.user.name} at ${p.company_name} marked your comment on ${t.title} as ${STATUS[status].toLowerCase()}.`, author: 'Your comment', body: c.body, link: portalLink(req, t), cta: 'Open the client portal' })))) emailed++;
  }
  res.json({ ...listOut(t, teamAuthor(req)), emailed });
});

/** For the project dashboard: client comments waiting for the contractor. */
commentsRouter.get('/projects/:id/comments/summary', (req, res) => {
  const ok = db.prepare(`SELECT p.id FROM projects p WHERE p.id = ? AND ${projectScope(req).sql}`).get(req.params.id, ...projectScope(req).params);
  if (!ok) throw new HttpError(404, 'Project not found');
  const open = db.prepare("SELECT * FROM report_comments WHERE project_id = ? AND parent_id IS NULL AND author_kind = 'client' AND status = 'open' AND deleted_at IS NULL ORDER BY id DESC").all(ok.id);
  res.json({
    open: open.length,
    counts: commentCounts(ok.id),
    latest: open.slice(0, 5).map((c) => {
      const t = commentTarget(c.doc_type, c.doc_id);
      return { id: c.id, author_name: c.author_name, author_role: c.author_role, body: String(c.body || '').slice(0, 160), created_at: c.created_at, doc: t ? { type: t.type, id: t.id, title: t.title } : null };
    }),
  });
});
