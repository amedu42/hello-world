// Client portal: a contractor invites a project's clients/stakeholders, who see a curated, read-only view of
// that project only (progress against plan, milestones, published reports and photos, plus anything the
// contractor chooses to share). Client accounts are separate from company team members, have their own
// login cookie, and can follow projects from more than one contractor.
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, decodeReport, computeOverall, UPLOAD_DIR, adminOnProject } from './db.js';
import { companyProject, hashPassword, isProjectAdmin, verifyPassword } from './auth.js';
import { appUrl, clientInviteEmail, clientProjectStatusEmail, clientReportEmail, clientResetEmail, portalAccessChangedEmail, sendMail } from './mail.js';
import { PLANS, planOf, planWith } from './plans.js';
import { computeReportData, loadById, view as reportView } from './progressReports.js';
import { renderProgressReportPdf } from './progressReportPdf.js';
import { attendanceOverview } from './attendance.js';
import { materialsPeriodData } from './materialsPdf.js';
import { appEvents } from './events.js';
import { certifyApplication, loadApplication, paymentPosition, sendApplicationPdf, sendCertificate } from './costs.js';
import { notifyCostAlert, notifyPortalSettingsChanged } from './notifications.js';
import { riskReport } from './risks.js';
import multer from 'multer';
import { closeNcr, createNcr, decideHold, loadInspection, loadNcr, loadSnag, NCR_CATEGORIES, notifyHold, qualityReport, sendInspectionPdf, sendNcrPdf, sendQaPhoto, SEVERITY, verifySnag } from './quality.js';
import { notifyQuality } from './notifications.js';
import { answerRfi, dropFiles, loadRfi, portalCommsView, portalRevision, rfiUpload, sendFile, sendRfiFile } from './comms.js';
import { notifyComms } from './notifications.js';
import { clientSigner, maybeSign, requireSaved, signatureRoutes, signaturesPublic, voidSignatures, wantsSign } from './signatures.js';
import { portalCompleteAction, portalMeeting, portalMeetingsView, sendMeetingPdf } from './meetings.js';
import { addComment, clientAuthor, commentById, commentCounts, commentTarget, deleteComment, editComment, STATUS as COMMENT_STATUS, threadsFor } from './comments.js';
import { portalConfirm, portalInstruction, portalInstructionsView, portalIssue, portalWithdraw, sendInstructionFile, sendInstructionPdf, sendInstructionRegister } from './instructions.js';
import { completionDates, decideVariation, loadVariation, notifyDecision, REASONS, reportVariations, sendVariationFile, sendVariationPdf } from './variations.js';
import { costCurrency } from './costCurrency.js';
import { currencySymbol } from './currency.js';
import { ownerMonitoringPortalRoutes } from './pmService.js';

db.exec(`
CREATE TABLE IF NOT EXISTS client_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password_hash TEXT,                 -- null until they accept the invitation
  created_at TEXT DEFAULT (datetime('now')),
  last_login TEXT
);
CREATE TABLE IF NOT EXISTS client_sessions (
  token_hash TEXT PRIMARY KEY,
  client_user_id INTEGER NOT NULL REFERENCES client_users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS client_tokens (
  token_hash TEXT PRIMARY KEY,
  client_user_id INTEGER NOT NULL REFERENCES client_users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL,              -- invite | reset
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS project_clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  client_user_id INTEGER NOT NULL REFERENCES client_users(id) ON DELETE CASCADE,
  invited_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  last_viewed_at TEXT,
  UNIQUE(project_id, client_user_id)
);
CREATE INDEX IF NOT EXISTS idx_project_clients_client ON project_clients(client_user_id);
`);
const projectCols = db.prepare('PRAGMA table_info(projects)').all().map((c) => c.name);
if (!projectCols.includes('portal_settings')) db.exec('ALTER TABLE projects ADD COLUMN portal_settings TEXT');
// A client user can be the project's certifier (the client's QS / consultant), who certifies payment applications.
if (!db.prepare('PRAGMA table_info(project_clients)').all().some((c) => c.name === 'role')) db.exec("ALTER TABLE project_clients ADD COLUMN role TEXT NOT NULL DEFAULT 'client'");
// The inspector role was merged into consultant (RFIs plus quality approvals).
db.exec("UPDATE project_clients SET role = 'consultant' WHERE role = 'inspector'");

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e || '');
const today = () => new Date().toISOString().slice(0, 10);
const COOKIE = 'sp_client';
const SESSION_DAYS = 30;
const INVITE_DAYS = 7;
const RESET_MINUTES = 60;

const attempts = new Map();
function rateLimit(key, max = 10, windowMs = 15 * 60000) {
  const now = Date.now();
  const rec = attempts.get(key);
  if (!rec || rec.reset < now) return attempts.set(key, { n: 1, reset: now + windowMs });
  if (++rec.n > max) throw new HttpError(429, `Too many attempts. Please wait ${Math.ceil((rec.reset - now) / 60000)} minutes and try again.`);
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of attempts) if (v.reset < now) attempts.delete(k);
  db.prepare('DELETE FROM client_sessions WHERE expires_at < ?').run(new Date().toISOString());
  db.prepare('DELETE FROM client_tokens WHERE expires_at < ?').run(new Date().toISOString());
}, 30 * 60000).unref();

// ------------------------------------------------------------------ what clients can see

export const SHARE_OPTIONS = {
  schedule: { label: 'Progress against the programme', hint: 'Planned vs actual progress, the S-curve, progress by phase and milestones', default: true },
  daily_reports: { label: 'Daily site reports', hint: 'The list of daily reports, with their PDFs', default: false },
  issues: { label: 'Site issues', hint: 'Issues recorded in daily reports in the last 30 days', default: false },
  attendance: { label: 'Attendance', hint: 'Headcount on site over the last 14 days', default: false },
  materials: { label: 'Materials stock', hint: 'Materials on site and low-stock items', default: false },
  quality: { label: 'Quality', hint: 'Inspections and their results, snag numbers, non-conformance reports and test results. Never costs to fix', default: false },
  risks: { label: 'Risks and safety', hint: 'Open risks with their rating, owner and progress on actions, and safety numbers (days since the last lost-time injury, incidents). No cost exposure, names or injury details', default: false },
  variations: { label: 'Variations', hint: 'Approved and pending variations with amounts, extensions of time and progress. Drafts are never shared', default: false },
};

export function portalSettings(project) {
  let saved = {};
  try {
    saved = project.portal_settings ? JSON.parse(project.portal_settings) : {};
  } catch {}
  return Object.fromEntries(Object.entries(SHARE_OPTIONS).map(([k, o]) => [k, typeof saved[k] === 'boolean' ? saved[k] : o.default]));
}

/** Client seats a project's company may use (null = unlimited, 0 = no portal). */
const seatsFor = (companyId) => {
  const plan = planOf(companyId);
  return plan.features.client_portal ? plan.client_seats : 0;
};

// Set by index.js: renders a daily report PDF (the code lives with the rest of the daily report logic).
let renderDailyReport = null;
export function setDailyReportRenderer(fn) {
  renderDailyReport = fn;
}

/**
 * The curated project view, for clients (mode 'client') and for the contractor's preview ('staff').
 * Links point at the portal endpoints for clients and at the normal app endpoints for the preview.
 */
export function buildPortalView(project, company, settings, mode, { certifier = false, inspector = false } = {}) {
  const L =
    mode === 'client'
      ? {
          logo: `/api/portal/projects/${project.id}/logo`,
          report: (rid) => `/api/portal/progress-reports/${rid}/pdf`,
          photo: (rid, f) => `/api/portal/progress-reports/${rid}/photo/${encodeURIComponent(f)}`,
          daily: (rid) => `/api/portal/daily-reports/${rid}/pdf`,
          cert: (aid) => `/api/portal/applications/${aid}/certificate`,
          application: (aid) => `/api/portal/applications/${aid}/pdf`,
        }
      : {
          logo: `/api/projects/${project.id}/logo`,
          report: (rid) => `/api/progress-reports/${rid}/pdf`,
          photo: (rid, f) => `/api/progress-reports/${rid}/photo/${encodeURIComponent(f)}`,
          daily: (rid) => `/api/reports/${rid}/pdf`,
          cert: (aid) => `/api/applications/${aid}/certificate`,
          application: (aid) => `/api/applications/${aid}/pdf`,
        };
  const asOf = today();
  const data = computeReportData(project, 'milestone', null, asOf);
  const lastReport = db.prepare('SELECT report_date FROM reports WHERE project_id = ? ORDER BY report_date DESC LIMIT 1').get(project.id);

  const published = db
    .prepare("SELECT id FROM progress_reports WHERE project_id = ? AND status = 'published' ORDER BY published_at DESC, id DESC")
    .all(project.id)
    .map((r) => reportView(loadById(r.id)));
  const photos = [];
  for (const r of published) {
    for (const p of r.content.photos || []) {
      if (photos.length >= 24) break;
      if (fs.existsSync(path.join(UPLOAD_DIR, p.filename))) photos.push({ url: L.photo(r.id, p.filename), caption: p.caption || '', report: r.code, date: r.period_to });
    }
  }

  const out = {
    project: { id: project.id, name: project.name, code: project.code, client: project.client, location: project.location, contractor: project.contractor, start_date: project.start_date, end_date: project.end_date, description: project.description },
    company: { name: company.name, color: company.primary_color || null, logo: company.logo_filename ? L.logo : null },
    settings,
    as_of: asOf,
    last_site_update: lastReport?.report_date || null,
    overall: { actual: computeOverall(project.id) },
    reports: published.map((r) => ({ id: r.id, code: r.code, type: r.type, type_name: r.type_name, title: r.title, period_from: r.period_from, period_to: r.period_to, published_at: r.published_at, pdf: L.report(r.id) })),
    photos,
  };
  if (settings.schedule) {
    out.overall = { ...out.overall, planned: data.overall.planned, variance: data.overall.variance, forecast_finish: data.overall.forecast_finish };
    // The app's progress chart wants planned and actual at each report date.
    const planned = (data.curve.planned || []).filter((x) => x.pct != null);
    const plannedAt = (d) => {
      if (!planned.length) return null;
      if (d <= planned[0].date) return planned[0].pct;
      for (let i = 1; i < planned.length; i++) {
        if (d <= planned[i].date) {
          const a = planned[i - 1], b = planned[i];
          const t = (Date.parse(d) - Date.parse(a.date)) / Math.max(1, Date.parse(b.date) - Date.parse(a.date));
          return Math.round((a.pct + (b.pct - a.pct) * t) * 10) / 10;
        }
      }
      return planned[planned.length - 1].pct;
    };
    out.curve = (data.curve.actual || []).map((a) => ({ date: a.date, actual: a.pct, planned: plannedAt(a.date) }));
    out.phases = data.sections.map((s) => ({ name: s.name, actual: s.actual, planned: s.planned, planned_finish: s.planned_finish, actual_finish: s.actual_finish }));
    out.milestones = (data.milestones || []).map(({ name, planned, actual, forecast, status }) => ({ name, planned, actual, forecast, status }));
  }
  if (settings.daily_reports) {
    out.daily_reports = db
      .prepare('SELECT id, report_date, overall_progress, summary FROM reports WHERE project_id = ? ORDER BY report_date DESC LIMIT 60')
      .all(project.id)
      .map((r) => ({ id: r.id, date: r.report_date, overall: r.overall_progress, summary: r.summary ? String(r.summary).slice(0, 280) : null, pdf: L.daily(r.id) }));
  }
  if (settings.issues) {
    const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    out.issues = db
      .prepare('SELECT report_date, issues FROM reports WHERE project_id = ? AND report_date >= ? ORDER BY report_date DESC')
      .all(project.id, since)
      .flatMap((r) => (decodeReport(r).issues || []).map((i) => ({ date: r.report_date, category: i.category, severity: i.severity, description: i.description, action: i.action })))
      .slice(0, 40);
  }
  if (settings.attendance) {
    const a = attendanceOverview(project.id, asOf, 14);
    out.attendance = { history: a.history, active_workers: a.active_workers };
  }
  // Payment certificates: when the contractor shares them (Cost control page), and always for the certifier.
  // Never costs, budgets or margins.
  const costsOn = planOf(project.company_id).features.costs;
  if (costsOn && (project.cost_share_certificates || certifier)) {
    const pos = paymentPosition(project.id);
    out.certificates = {
      currency: costCurrency(project),
      works_value: pos.works_value,
      gross_certified: pos.gross_certified,
      retention_held: pos.retention_held,
      certified_due: pos.certified_due,
      paid: pos.paid,
      outstanding: pos.outstanding,
      list: pos.list.map((v) => ({ id: v.id, number: v.number, date: v.date, gross: v.cert_gross, amount_due: v.cert_due, applied: v.applied_due, status: v.status, paid_amount: v.paid_amount, paid_date: v.paid_date, cert_by: v.cert_by, pdf: L.cert(v.id) })),
    };
  }
  if (costsOn && certifier) {
    out.certifier = {
      currency: costCurrency(project),
      variations: db
        .prepare("SELECT id FROM variations WHERE project_id = ? AND status = 'submitted' ORDER BY number")
        .all(project.id)
        .map((r) => {
          const v = loadVariation(r.id);
          return { id: v.id, code: v.code, title: v.title, change_type: v.change_type, quote: v.quote, days_claimed: v.days_claimed, submitted_at: v.submitted_at, pdf: `/api/portal/variations/${v.id}/pdf` };
        }),
      decided_variations: db
        .prepare("SELECT id FROM variations WHERE project_id = ? AND status IN ('approved','rejected') ORDER BY number DESC LIMIT 30")
        .all(project.id)
        .map((r) => {
          const v = loadVariation(r.id);
          return { id: v.id, code: v.code, title: v.title, status: v.status, quote: v.quote, agreed_amount: v.agreed_amount, agreed_days: v.agreed_days, decided_by: v.decided_by, decided_date: v.decided_date, pdf: `/api/portal/variations/${v.id}/pdf` };
        }),
      awaiting: db
        .prepare("SELECT id FROM payment_applications WHERE project_id = ? AND status = 'submitted' ORDER BY number")
        .all(project.id)
        .map((r) => {
          const a = loadApplication(r.id);
          return { id: a.id, number: a.number, date: a.date, submitted_at: a.submitted_at, submitted_by: a.submitted_by, applied: a.applied.due, gross: a.applied.gross, pdf: L.application(a.id) };
        }),
    };
  }
  // The client's consultant: hold points to approve and fixed snags to verify.
  if (inspector && planOf(project.company_id).features.quality) {
    out.inspector = {
      hold_points: db.prepare("SELECT id FROM inspections WHERE project_id = ? AND status = 'awaiting_approval' ORDER BY inspected_at").all(project.id).map((r) => {
        const i = loadInspection(r.id);
        return { id: i.id, code: i.code, checklist: i.template_name, location: i.location, task: i.activity?.name || null, inspected_by: i.inspected_by, inspected_at: i.inspected_at, counts: i.counts };
      }),
      snags_to_verify: db.prepare("SELECT id FROM snags WHERE project_id = ? AND status = 'fixed' ORDER BY fixed_at").all(project.id).map((r) => {
        const sn = loadSnag(r.id);
        return { id: sn.id, code: sn.code, title: sn.title, location: sn.location, trade: sn.trade, fixed_by: sn.fixed_by, fixed_note: sn.fixed_note, photos: sn.photos.map((ph) => ({ kind: ph.kind, url: `/api/portal/snags/${sn.id}/photos/${ph.id}` })) };
      }),
      ncr_categories: NCR_CATEGORIES,
      ncr_severity: SEVERITY,
      ncrs: db.prepare('SELECT id FROM ncrs WHERE project_id = ? AND client_user_id IS NOT NULL ORDER BY number DESC LIMIT 30').all(project.id).map((r) => {
        const n = loadNcr(r.id, { admin: false });
        return { id: n.id, code: n.code, title: n.title, severity: n.severity, status: n.status, disposition: n.disposition, corrective_action: n.corrective_action, closeout_note: n.closeout_note, raised_by: n.raised_by, pdf: `/api/portal/ncrs/${n.id}/pdf` };
      }),
      recent: db.prepare("SELECT id FROM inspections WHERE project_id = ? AND hold_decision IS NOT NULL ORDER BY hold_at DESC LIMIT 10").all(project.id).map((r) => {
        const i = loadInspection(r.id);
        return { id: i.id, code: i.code, checklist: i.template_name, location: i.location, decision: i.hold_decision, by: i.hold_by, at: i.hold_at };
      }),
    };
  }
  if (settings.quality && planOf(project.company_id).features.quality) out.quality = qualityReport(project, asOf) || null;
  if (settings.risks && planOf(project.company_id).features.risks) out.risks = riskReport(project, asOf) || { counts: null, risks: [], safety: null };
  if (costsOn && settings.variations) {
    const vr = reportVariations(project.id, asOf);
    out.variations = vr ? { currency: costCurrency(project), ...vr } : { currency: costCurrency(project), list: [] };
  }
  const eot = completionDates(project);
  if (eot.days) out.completion = { original: eot.original, revised: eot.revised, days: eot.days };
  if (settings.materials) {
    const m = materialsPeriodData(project.id, '2000-01-01', asOf);
    out.materials = m.rows.filter((r) => r.active).map((r) => ({ name: r.name, unit: r.unit, in_stock: r.closing, low: r.low }));
  }
  return out;
}

// ------------------------------------------------------------------ client sessions

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function setCookie(req, res, token, maxAge) {
  res.append('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${req.secure ? '; Secure' : ''}`);
}
function startSession(req, res, clientId) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO client_sessions (token_hash, client_user_id, expires_at) VALUES (?,?,?)').run(sha256(token), clientId, new Date(Date.now() + SESSION_DAYS * 86400000).toISOString());
  db.prepare("UPDATE client_users SET last_login = datetime('now') WHERE id = ?").run(clientId);
  setCookie(req, res, token, SESSION_DAYS * 86400);
}
function loadClient(req, _res, next) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) {
    const row = db
      .prepare('SELECT cu.*, s.token_hash FROM client_sessions s JOIN client_users cu ON cu.id = s.client_user_id WHERE s.token_hash = ? AND s.expires_at > ?')
      .get(sha256(token), new Date().toISOString());
    if (row) {
      req.portalClient = { ...row };
      req.portalSession = row.token_hash;
    }
  }
  next();
}
const requireClient = (req, _res, next) => (req.portalClient ? next() : next(new HttpError(401, 'Please log in to the client portal.')));

/**
 * The project, if this client may see it right now: invited to it, the company is active, its plan includes
 * the portal, and the client is within the plan's seats (earliest invitations keep access after a downgrade).
 */
function clientProject(req, projectId) {
  const row = db
    .prepare(
      `SELECT p.*, pc.id AS pc_id, pc.created_at AS pc_created, pc.role AS pc_role, c.name AS company_name, c.status AS company_status, c.logo_filename, c.primary_color
       FROM project_clients pc JOIN projects p ON p.id = pc.project_id JOIN companies c ON c.id = p.company_id
       WHERE pc.client_user_id = ? AND p.id = ? AND p.deleted_at IS NULL`
    )
    .get(req.portalClient.id, projectId);
  if (!row) throw new HttpError(404, 'Project not found');
  const unavailable = availability(row);
  if (unavailable) throw new HttpError(403, unavailable);
  // A plan without portal roles (Starter): everyone is a client, so a consultant or certifier role kept from a higher plan
  // is ignored.
  if (!rolesAllowed(row.company_id)) return { ...row, pc_role: 'client' };
  return { ...row };
}
const rolesAllowed = (companyId) => planOf(companyId).portal_roles !== false;
const rolesPlan = () => Object.values(PLANS).sort((a, b) => a.rank - b.rank).find((x) => x.features.client_portal && x.portal_roles !== false);

function availability(row) {
  if (row.company_status !== 'active') return `${row.company_name}'s portal is not available at the moment.`;
  const seats = seatsFor(row.company_id);
  if (seats === 0) return `The client portal for this project is not available at the moment. Please contact ${row.company_name}.`;
  if (seats != null) {
    const rank = db.prepare('SELECT COUNT(*) n FROM project_clients WHERE project_id = ? AND (created_at < ? OR (created_at = ? AND id <= ?))').get(row.id, row.pc_created, row.pc_created, row.pc_id).n;
    if (rank > seats) return `Your access to this project is paused. Please contact ${row.company_name}.`;
  }
  return null;
}

// ------------------------------------------------------------------ links and emails

const baseUrl = (req) => appUrl(req) || (req ? `${req.protocol}://${req.get('host')}` : (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, ''));

function tokenLink(req, clientId, purpose, ms) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('DELETE FROM client_tokens WHERE client_user_id = ? AND purpose = ?').run(clientId, purpose);
  db.prepare('INSERT INTO client_tokens (token_hash, client_user_id, purpose, expires_at) VALUES (?,?,?,?)').run(sha256(token), clientId, purpose, new Date(Date.now() + ms).toISOString());
  return `${baseUrl(req)}/portal/set-password?token=${token}`;
}

async function sendInvite(req, client, project, company) {
  const existing = Boolean(client.password_hash);
  const link = existing ? `${baseUrl(req)}/portal/projects/${project.id}` : tokenLink(req, client.id, 'invite', INVITE_DAYS * 86400000);
  return sendMail({ to: client.email, ...clientInviteEmail({ clientName: client.name, company: company.name, project: project.name, link, days: INVITE_DAYS, existing }) });
}

// Tell a project's clients when a progress report is published.
appEvents.on('progress-report:published', ({ reportId, projectId }) => {
  const project = db.prepare('SELECT p.*, c.name AS company_name, c.status AS company_status FROM projects p JOIN companies c ON c.id = p.company_id WHERE p.id = ?').get(projectId);
  if (!project || project.deleted_at || project.company_status !== 'active' || seatsFor(project.company_id) === 0) return;
  const r = reportView(loadById(reportId));
  const fmt = (d) => (d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
  const period = r.period_from ? `${fmt(r.period_from)} – ${fmt(r.period_to)}` : `As of ${fmt(r.period_to)}`;
  const base = baseUrl(null);
  const clients = db
    .prepare('SELECT cu.*, pc.id AS pc_id, pc.created_at AS pc_created FROM project_clients pc JOIN client_users cu ON cu.id = pc.client_user_id WHERE pc.project_id = ? AND cu.password_hash IS NOT NULL')
    .all(projectId);
  for (const c of clients) {
    if (availability({ ...project, id: projectId, pc_id: c.pc_id, pc_created: c.pc_created })) continue;
    sendMail({
      to: c.email,
      ...clientReportEmail({ clientName: c.name, company: project.company_name, project: project.name, typeName: r.type_name, title: r.title, period, link: `${base}/portal/projects/${projectId}` }),
    }).catch((e) => console.error('Client report email failed:', e.message));
  }
});

/**
 * Tell a project's portal users that it was deleted (gone from their portal) or restored. Sent to everyone who could
 * see the project in the portal just before it was deleted, or can see it again after it was restored.
 * Returns how many emails were sent.
 */
export async function notifyPortalProjectStatus(req, projectId, { restored }) {
  const project = db.prepare('SELECT p.*, c.name AS company_name, c.status AS company_status FROM projects p JOIN companies c ON c.id = p.company_id WHERE p.id = ?').get(projectId);
  if (!project || project.company_status !== 'active' || seatsFor(project.company_id) === 0) return 0;
  const clients = db
    .prepare('SELECT cu.*, pc.id AS pc_id, pc.created_at AS pc_created FROM project_clients pc JOIN client_users cu ON cu.id = pc.client_user_id WHERE pc.project_id = ? AND cu.password_hash IS NOT NULL')
    .all(projectId);
  const base = baseUrl(req);
  let sent = 0;
  for (const c of clients) {
    if (availability({ ...project, pc_id: c.pc_id, pc_created: c.pc_created })) continue;
    try {
      await sendMail({
        to: c.email,
        ...clientProjectStatusEmail({ clientName: c.name, company: project.company_name, project: project.name, restored, link: restored ? `${base}/portal/projects/${projectId}` : `${base}/portal` }),
      });
      sent++;
    } catch (e) {
      console.error('Portal project email failed:', e.message);
    }
  }
  return sent;
}

// ================================================================== client-facing API (/api/portal)

export const portalRouter = express.Router();
portalRouter.use(loadClient);

portalRouter.post(
  '/login',
  wrap((req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    rateLimit(`plogin:${req.ip}`, 30);
    rateLimit(`plogin:${email}`, 10);
    const c = db.prepare('SELECT * FROM client_users WHERE email = ?').get(email);
    if (!c || !c.password_hash || !verifyPassword(String(req.body?.password || ''), c.password_hash)) throw new HttpError(401, 'Incorrect email or password.');
    startSession(req, res, c.id);
    res.json({ ok: true });
  })
);

portalRouter.post('/logout', (req, res) => {
  if (req.portalSession) db.prepare('DELETE FROM client_sessions WHERE token_hash = ?').run(req.portalSession);
  setCookie(req, res, '', 0);
  res.json({ ok: true });
});

// Accept an invitation or finish a password reset: set the password and log in.
portalRouter.post(
  '/set-password',
  wrap((req, res) => {
    rateLimit(`pset:${req.ip}`, 20);
    const { token, password, name } = req.body || {};
    if (typeof password !== 'string' || password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters.');
    if (password.length > 200) throw new HttpError(400, 'Password is too long.');
    const row = db.prepare('SELECT * FROM client_tokens WHERE token_hash = ? AND expires_at > ?').get(sha256(String(token || '')), new Date().toISOString());
    if (!row) throw new HttpError(400, 'This link is invalid or has expired. Ask the contractor to resend your invitation, or use "Forgot password".');
    db.prepare('UPDATE client_users SET password_hash = ? WHERE id = ?').run(hashPassword(password), row.client_user_id);
    if (typeof name === 'string' && name.trim()) db.prepare('UPDATE client_users SET name = ? WHERE id = ?').run(name.trim().slice(0, 120), row.client_user_id);
    db.prepare('DELETE FROM client_tokens WHERE client_user_id = ?').run(row.client_user_id);
    db.prepare('DELETE FROM client_sessions WHERE client_user_id = ?').run(row.client_user_id);
    startSession(req, res, row.client_user_id);
    res.json({ ok: true });
  })
);

portalRouter.get('/token-info', (req, res) => {
  const row = db
    .prepare('SELECT t.purpose, cu.name, cu.email FROM client_tokens t JOIN client_users cu ON cu.id = t.client_user_id WHERE t.token_hash = ? AND t.expires_at > ?')
    .get(sha256(String(req.query.token || '')), new Date().toISOString());
  if (!row) throw new HttpError(404, 'This link is invalid or has expired.');
  res.json({ ...row });
});

portalRouter.post(
  '/forgot',
  wrap(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    rateLimit(`pforgot:${req.ip}`, 10, 60 * 60000);
    rateLimit(`pforgot:${email}`, 3, 60 * 60000);
    if (!isEmail(email)) throw new HttpError(400, 'Enter a valid email address.');
    const c = db.prepare('SELECT * FROM client_users WHERE email = ?').get(email);
    if (c) {
      const link = tokenLink(req, c.id, c.password_hash ? 'reset' : 'invite', c.password_hash ? RESET_MINUTES * 60000 : INVITE_DAYS * 86400000);
      sendMail({ to: c.email, ...clientResetEmail({ clientName: c.name, link, minutes: c.password_hash ? RESET_MINUTES : INVITE_DAYS * 24 * 60 }) }).catch((e) => console.error('Client reset email failed:', e.message));
    }
    res.json({ ok: true }); // same answer either way
  })
);

portalRouter.get('/me', requireClient, (req, res) => {
  const rows = db
    .prepare(
      `SELECT p.*, pc.id AS pc_id, pc.created_at AS pc_created, pc.role AS pc_role, c.name AS company_name, c.status AS company_status, c.logo_filename, c.primary_color
       FROM project_clients pc JOIN projects p ON p.id = pc.project_id JOIN companies c ON c.id = p.company_id
       WHERE pc.client_user_id = ? AND p.deleted_at IS NULL ORDER BY lower(c.name), lower(p.name)`
    )
    .all(req.portalClient.id);
  res.json({
    client: { id: req.portalClient.id, name: req.portalClient.name, email: req.portalClient.email },
    projects: rows.map((r) => {
      const unavailable = availability(r);
      return {
        id: r.id,
        name: r.name,
        location: r.location,
        company: r.company_name,
        company_color: r.primary_color || null,
        logo: r.logo_filename && !unavailable ? `/api/portal/projects/${r.id}/logo` : null,
        overall: unavailable ? null : computeOverall(r.id),
        unavailable,
      };
    }),
  });
});

portalRouter.get('/projects/:id', requireClient, (req, res) => {
  const p = clientProject(req, req.params.id);
  db.prepare("UPDATE project_clients SET last_viewed_at = datetime('now') WHERE id = ?").run(p.pc_id);
  const company = { name: p.company_name, primary_color: p.primary_color, logo_filename: p.logo_filename };
  res.json({
    ...buildPortalView(p, company, portalSettings(p), 'client', { certifier: p.pc_role === 'certifier', inspector: p.pc_role === 'consultant' }),
    ...portalCommsView(p, { clientUserId: req.portalClient.id, consultant: ['consultant', 'certifier'].includes(p.pc_role) }),
    ...portalMeetingsView(p, req.portalClient.id),
    ...portalInstructionsView(p, req.portalClient.id),
    comment_counts: commentCounts(p.id),
    role: p.pc_role,
  });
});

// ---------- communication: consultants (and certifiers, inspectors) answer RFIs; documents issued or shared
const isConsultant = (p) => ['consultant', 'certifier'].includes(p.pc_role);
function consultantRfi(req, rid) {
  const r = loadRfi(Number(rid));
  if (!r || r.status === 'draft') throw new HttpError(404, 'Not found');
  const p = clientProject(req, r.project_id);
  if (!isConsultant(p) || !planOf(p.company_id).features.comms) throw new HttpError(404, 'Not found');
  return { r, p };
}
// ---------- comments on reports: everyone on the project who can see the report
function commentDoc(req, type, id) {
  const t = commentTarget(type, id);
  if (!t) throw new HttpError(404, 'Report not found');
  const p = clientProject(req, t.project_id);
  if ((t.type === 'daily_report' && !portalSettings(p).daily_reports) || (t.type === 'progress_report' && !t.published)) throw new HttpError(404, 'Report not found');
  return { t, p, who: clientAuthor(req, p) };
}
const commentsOut = (t, who) => ({ doc: { type: t.type, id: t.id, title: t.title }, statuses: COMMENT_STATUS, threads: threadsFor(t, who) });
portalRouter.get('/comments', requireClient, (req, res) => {
  const { t, p, who } = commentDoc(req, req.query.type, req.query.id);
  res.json(commentsOut(t, who));
});
portalRouter.post('/comments', requireClient, async (req, res) => {
  const { t, who } = commentDoc(req, req.body?.type, req.body?.id);
  const out = await addComment(req, t, who, req.body);
  res.status(201).json({ ...commentsOut(t, who), emailed: out.emailed });
});
const portalComment = (req, cid) => {
  const c = commentById(cid);
  if (!c) throw new HttpError(404, 'Comment not found');
  return commentDoc(req, c.doc_type, c.doc_id);
};
portalRouter.put('/comments/:cid', requireClient, (req, res) => {
  const { t, who } = portalComment(req, req.params.cid);
  editComment(req.params.cid, who, req.body);
  res.json(commentsOut(t, who));
});
portalRouter.delete('/comments/:cid', requireClient, (req, res) => {
  const { t, who } = portalComment(req, req.params.cid);
  deleteComment(req.params.cid, who);
  res.json(commentsOut(t, who));
});

// ---------- site instructions: anyone on the project issues them; verbal ones are confirmed here
function instructionProject(req, sid) {
  const row = db.prepare('SELECT project_id FROM site_instructions WHERE id = ?').get(sid);
  if (!row) throw new HttpError(404, 'Not found');
  const p = clientProject(req, row.project_id);
  return { p, s: portalInstruction(p, sid) };
}
portalRouter.post('/projects/:id/instructions', requireClient, rfiUpload.array('files', 10), async (req, res, next) => {
  try {
    const p = clientProject(req, req.params.id);
    res.status(201).json(await portalIssue(req, p));
  } catch (e) {
    dropFiles(req.files);
    next(e);
  }
});
portalRouter.get('/projects/:id/instructions/register.pdf', requireClient, (req, res) => {
  const p = clientProject(req, req.params.id);
  if (!planOf(p.company_id).features.comms) throw new HttpError(404, 'Not found');
  sendInstructionRegister(p, res, true);
});
portalRouter.get('/instructions/:sid/pdf', requireClient, (req, res) => {
  const { p, s } = instructionProject(req, req.params.sid);
  sendInstructionPdf(s, p, res, true);
});
portalRouter.get('/instructions/:sid/files/:fid', requireClient, (req, res) => {
  const { s } = instructionProject(req, req.params.sid);
  sendInstructionFile(s.id, req.params.fid, res);
});
portalRouter.post('/instructions/:sid/withdraw', requireClient, (req, res) => {
  const { p } = instructionProject(req, req.params.sid);
  res.json(portalWithdraw(req, p, req.params.sid));
});
portalRouter.post('/instructions/:sid/confirm', requireClient, (req, res) => {
  const { p } = instructionProject(req, req.params.sid);
  res.json(portalConfirm(req, p, req.params.sid));
});

// ---------- meetings: minutes shared with the client, and actions they own
portalRouter.get('/meetings/:mid/pdf', requireClient, (req, res) => {
  const row = db.prepare('SELECT project_id FROM meetings WHERE id = ?').get(req.params.mid);
  if (!row) throw new HttpError(404, 'Not found');
  const p = clientProject(req, row.project_id);
  const m = planOf(p.company_id).features.comms && portalMeeting(p.id, Number(req.params.mid), req.portalClient.id);
  if (!m) throw new HttpError(404, 'Not found');
  sendMeetingPdf(m, p, res, true);
});
portalRouter.post('/actions/:aid/done', requireClient, (req, res) => {
  const row = db.prepare('SELECT project_id FROM meeting_actions WHERE id = ?').get(req.params.aid);
  if (!row) throw new HttpError(404, 'Not found');
  const p = clientProject(req, row.project_id);
  if (!planOf(p.company_id).features.comms) throw new HttpError(404, 'Not found');
  res.json(portalCompleteAction(p, Number(req.params.aid), req.portalClient, req.body || {}));
});
portalRouter.get('/rfis/:rid/files/:fid', requireClient, (req, res) => {
  const { r } = consultantRfi(req, req.params.rid);
  sendRfiFile(r.id, req.params.fid, res);
});
portalRouter.post('/rfis/:rid/answer', requireClient, rfiUpload.array('files', 10), (req, res) => {
  try {
    const { r, p } = consultantRfi(req, req.params.rid);
    const b = req.body || {};
    const out = answerRfi(r, b, { by: String(b.by || req.portalClient.name).trim().slice(0, 120), org: b.org, method: 'portal' }, req.files || []);
    notifyComms({ project: p, userId: r.user_id, key: `rfi-answered:${r.id}:${out.answered_at}`, title: `${r.code} answered`, body: `${out.answered_by}: ${out.answer}`.slice(0, 200), url: `/projects/${p.id}/communication?rfi=${r.id}` });
    res.json({ ok: true, code: out.code });
  } catch (e) {
    dropFiles(req.files);
    throw e;
  }
});
portalRouter.get('/revisions/:rid/file', requireClient, (req, res) => {
  const rv0 = db.prepare('SELECT d.project_id FROM document_revisions rv JOIN documents d ON d.id = rv.document_id WHERE rv.id = ?').get(req.params.rid);
  if (!rv0) throw new HttpError(404, 'Not found');
  const p = clientProject(req, rv0.project_id);
  const rv = planOf(p.company_id).features.comms && portalRevision(p.id, Number(req.params.rid), req.portalClient.id, isConsultant(p));
  if (!rv) throw new HttpError(404, 'Not found');
  sendFile(res, rv);
});

portalRouter.get('/projects/:id/logo', requireClient, (req, res) => {
  const p = clientProject(req, req.params.id);
  if (!p.logo_filename) throw new HttpError(404, 'No logo');
  res.set('Cache-Control', 'private, max-age=86400');
  res.sendFile(path.join(UPLOAD_DIR, p.logo_filename));
});

/** A published progress report on a project this client may see. */
function publishedReport(req, rid) {
  const r = loadById(Number(rid));
  if (!r || r.status !== 'published') throw new HttpError(404, 'Report not found');
  const p = clientProject(req, r.project_id);
  return { r, p };
}

portalRouter.get('/progress-reports/:rid/pdf', requireClient, (req, res) => {
  const { r, p } = publishedReport(req, req.params.rid);
  const v = reportView(r);
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="${String(p.name).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 50)}_${v.code}.pdf"`);
  renderProgressReportPdf(
    {
      project: p,
      report: v,
      branding: { name: p.company_name, color: p.primary_color, logoPath: p.logo_filename ? path.join(UPLOAD_DIR, p.logo_filename) : null, white_label: planOf(p.company_id).features.white_label },
    },
    res
  );
});

portalRouter.get('/progress-reports/:rid/photo/:file', requireClient, (req, res) => {
  const { r } = publishedReport(req, req.params.rid);
  const ph = (r.content.photos || []).find((x) => x.filename === req.params.file);
  if (!ph) throw new HttpError(404, 'Not found');
  res.set('Cache-Control', 'private, max-age=604800');
  res.sendFile(path.join(UPLOAD_DIR, ph.filename));
});

portalRouter.get('/daily-reports/:rid/pdf', requireClient, (req, res) => {
  const row = db.prepare('SELECT project_id FROM reports WHERE id = ?').get(req.params.rid);
  if (!row) throw new HttpError(404, 'Report not found');
  const p = clientProject(req, row.project_id);
  if (!portalSettings(p).daily_reports) throw new HttpError(404, 'Report not found');
  const branding = { name: p.company_name, color: p.primary_color, logoPath: p.logo_filename ? path.join(UPLOAD_DIR, p.logo_filename) : null, white_label: planOf(p.company_id).features.white_label };
  renderDailyReport(Number(req.params.rid), p, branding, res, Boolean(req.query.inline));
});

// ---------- payment applications and certificates
/** An application on a project this client may see. Certifiers see submitted and certified ones; others only shared certificates. */
function clientApplication(req, aid, { certifierOnly = false, certified = false } = {}) {
  const a = loadApplication(Number(aid));
  if (!a || a.status === 'draft') throw new HttpError(404, 'Not found');
  const p = clientProject(req, a.project_id);
  if (!planOf(p.company_id).features.costs) throw new HttpError(404, 'Not found');
  const isCertifier = p.pc_role === 'certifier';
  if (certifierOnly && !isCertifier) throw new HttpError(404, 'Not found');
  if (!isCertifier && !(certified && p.cost_share_certificates)) throw new HttpError(404, 'Not found');
  if (certified && !a.certified) throw new HttpError(404, 'Not certified yet');
  return { a, p };
}
const ownerBranding = (p) => ({ name: p.company_name, color: p.primary_color, logoPath: p.logo_filename ? path.join(UPLOAD_DIR, p.logo_filename) : null, white_label: planOf(p.company_id).features.white_label });

portalRouter.get('/applications/:aid', requireClient, (req, res) => {
  const { a } = clientApplication(req, req.params.aid, { certifierOnly: true });
  res.json(a);
});
portalRouter.get('/applications/:aid/pdf', requireClient, (req, res) => {
  const { a, p } = clientApplication(req, req.params.aid, { certifierOnly: true });
  sendApplicationPdf(a, p, ownerBranding(p), res, Boolean(req.query.inline));
});
portalRouter.get('/applications/:aid/certificate', requireClient, (req, res) => {
  const { a, p } = clientApplication(req, req.params.aid, { certified: true });
  sendCertificate(a, p, a.cert_method === 'self' ? ownerBranding(p) : { name: a.cert_org || a.cert_by }, res, Boolean(req.query.inline));
});
// ---------- quality (the client's inspector)
function inspectorProject(req, projectId) {
  const p = clientProject(req, projectId);
  if (!planOf(p.company_id).features.quality || p.pc_role !== 'consultant') throw new HttpError(404, 'Not found');
  return p;
}
function inspectorInspection(req, iid) {
  const i = loadInspection(Number(iid));
  if (!i || i.status === 'open') throw new HttpError(404, 'Not found');
  return { i, p: inspectorProject(req, i.project_id) };
}
portalRouter.get('/inspections/:iid', requireClient, (req, res) => {
  const { i } = inspectorInspection(req, req.params.iid);
  res.json({ ...i, photos: i.photos.map((ph) => ({ ...ph, url: `/api/portal/inspections/${i.id}/photos/${ph.id}` })) });
});
portalRouter.get('/inspections/:iid/photos/:pid', requireClient, (req, res) => {
  const { i } = inspectorInspection(req, req.params.iid);
  sendQaPhoto(req.params.pid, res, { sql: 'inspection_id = ?', params: [i.id] });
});
portalRouter.get('/inspections/:iid/pdf', requireClient, (req, res) => {
  const { i, p } = inspectorInspection(req, req.params.iid);
  sendInspectionPdf(i, p, ownerBranding(p), res, Boolean(req.query.inline));
});
portalRouter.post('/inspections/:iid/decide', requireClient, (req, res) => {
  const { i, p } = inspectorInspection(req, req.params.iid);
  const b = req.body || {};
  const signer = clientSigner(req, 'Consultant', { name: String(b.by || '').trim(), org: b.org });
  if (wantsSign(req)) requireSaved(signer);
  const out = decideHold(i, b, { by: String(b.by || req.portalClient.name).trim(), org: b.org });
  maybeSign(req, { type: 'inspection', id: i.id, slot: 'hold', signer });
  notifyHold(p, out);
  res.json(out);
});
function inspectorSnag(req, sid) {
  const sn = loadSnag(Number(sid));
  if (!sn) throw new HttpError(404, 'Not found');
  return { sn, p: inspectorProject(req, sn.project_id) };
}
portalRouter.get('/snags/:sid/photos/:pid', requireClient, (req, res) => {
  const { sn } = inspectorSnag(req, req.params.sid);
  sendQaPhoto(req.params.pid, res, { sql: 'snag_id = ?', params: [sn.id] });
});
portalRouter.post('/snags/:sid/verify', requireClient, (req, res) => {
  const { sn, p } = inspectorSnag(req, req.params.sid);
  const b = req.body || {};
  const out = verifySnag(sn, b, { by: String(b.by || req.portalClient.name).trim(), org: b.org, method: 'portal' });
  if (out.status === 'open') notifyQuality({ project: p, key: `snag-reopened:${out.id}:${out.reopened}`, title: `${out.code} not accepted`, body: `${req.portalClient.name}: ${out.reopen_note || ''}`.slice(0, 200) });
  res.json(out);
});

// NCRs: the inspector raises them (with photos) and accepts the contractor's close-out.
const ncrPhotos = multer({
  storage: multer.diskStorage({ destination: UPLOAD_DIR, filename: (_r, f, cb) => cb(null, `qa-${Date.now()}-${crypto.randomBytes(5).toString('hex')}${path.extname(f.originalname).toLowerCase()}`) }),
  limits: { fileSize: 15 * 1024 * 1024, files: 10 },
  fileFilter: (_r, f, cb) => cb(null, /^image\/(jpeg|png|webp)$/.test(f.mimetype)),
});
portalRouter.post('/projects/:id/ncrs', requireClient, ncrPhotos.array('photos', 10), (req, res) => {
  try {
    const p = inspectorProject(req, req.params.id);
    const b = req.body || {};
    const title = String(b.title || '').trim().replace(/\s+/g, ' ').slice(0, 160);
    const found = String(b.found || '').trim().slice(0, 3000);
    if (!title || !found) throw new HttpError(400, 'Give the NCR a title and describe what was found.');
    const n = createNcr(
      p,
      { title, found, requirement: String(b.requirement || '').trim().slice(0, 3000) || null, location: String(b.location || '').trim().slice(0, 160) || null, category: NCR_CATEGORIES[b.category] ? b.category : 'workmanship', severity: SEVERITY[b.severity] ? b.severity : 'major' },
      { by: String(b.by || req.portalClient.name).trim().slice(0, 120), org: String(b.org || '').trim().slice(0, 160) || null, via: 'portal', clientUserId: req.portalClient.id, files: req.files || [] }
    );
    res.status(201).json({ id: n.id, code: n.code });
  } catch (e) {
    for (const f of req.files || []) fs.rm(f.path, { force: true }, () => {});
    throw e;
  }
});
function inspectorNcr(req, nid) {
  const n = loadNcr(Number(nid), { admin: false });
  if (!n) throw new HttpError(404, 'Not found');
  return { n, p: inspectorProject(req, n.project_id) };
}
portalRouter.get('/ncrs/:nid/pdf', requireClient, (req, res) => {
  const { n, p } = inspectorNcr(req, req.params.nid);
  sendNcrPdf(n, p, ownerBranding(p), res, Boolean(req.query.inline));
});
portalRouter.post('/ncrs/:nid/closeout', requireClient, (req, res) => {
  const { n, p } = inspectorNcr(req, req.params.nid);
  const b = req.body || {};
  if (b.decision === 'reject') {
    if (n.status !== 'awaiting_closeout') throw new HttpError(400, 'Nothing to reject.');
    voidSignatures('ncr', n.id, 'Close-out not accepted');
    db.prepare("UPDATE ncrs SET status = 'open', closeout_note = ? WHERE id = ?").run(`Not accepted by ${req.portalClient.name}: ${String(b.note || '').slice(0, 900)}`, n.id);
    notifyQuality({ project: p, key: `ncr-reject:${n.id}:${Date.now()}`, title: `${n.code} close-out not accepted`, body: String(b.note || '').slice(0, 200) });
    return res.json(loadNcr(n.id, { admin: false }));
  }
  const signer = clientSigner(req, 'Consultant', { name: String(b.by || '').trim(), org: b.org });
  if (wantsSign(req)) requireSaved(signer);
  const out = closeNcr(n, { by: String(b.by || req.portalClient.name).trim(), org: b.org, note: b.note, side: 'inspector' });
  maybeSign(req, { type: 'ncr', id: n.id, slot: 'accepted', signer });
  notifyQuality({ project: p, key: `ncr-closed:${n.id}`, title: `${n.code} closed out`, body: `${req.portalClient.name} accepted the close-out of ${n.title}.` });
  res.json(out);
});

// ---------- variations (certifiers approve or reject)
function certifierVariation(req, vid) {
  const v = loadVariation(Number(vid));
  if (!v || v.status === 'draft') throw new HttpError(404, 'Not found');
  const p = clientProject(req, v.project_id);
  if (!planOf(p.company_id).features.costs || p.pc_role !== 'certifier') throw new HttpError(404, 'Not found');
  return { v, p };
}
portalRouter.get('/variations/:vid', requireClient, (req, res) => {
  const { v } = certifierVariation(req, req.params.vid);
  res.json({ ...v, reason_name: REASONS[v.reason] });
});
portalRouter.get('/variations/:vid/pdf', requireClient, (req, res) => {
  const { v, p } = certifierVariation(req, req.params.vid);
  sendVariationPdf(v, p, ownerBranding(p), res, Boolean(req.query.inline));
});
portalRouter.get('/variations/:vid/files/:fid', requireClient, (req, res) => {
  const { v } = certifierVariation(req, req.params.vid);
  sendVariationFile(v.id, req.params.fid, res);
});
portalRouter.post('/variations/:vid/decide', requireClient, (req, res) => {
  const { v, p } = certifierVariation(req, req.params.vid);
  const b = req.body || {};
  const signer = clientSigner(req, 'Certifier', { name: String(b.decided_by || '').trim(), org: b.decided_org });
  if (wantsSign(req)) requireSaved(signer);
  const out = decideVariation(v, b, { method: 'portal', by: String(b.decided_by || req.portalClient.name).trim(), org: b.decided_org });
  maybeSign(req, { type: 'variation', id: v.id, slot: 'decided', signer });
  notifyDecision(p, out);
  res.json(out);
});

portalRouter.post('/applications/:aid/certify', requireClient, (req, res) => {
  const { a, p } = clientApplication(req, req.params.aid, { certifierOnly: true });
  const b = req.body || {};
  const signer = clientSigner(req, 'Certifier', { name: String(b.cert_by || '').trim(), org: b.cert_org });
  if (wantsSign(req)) requireSaved(signer);
  const out = certifyApplication(a, b, { method: 'portal', by: String(b.cert_by || req.portalClient.name).trim(), org: b.cert_org });
  maybeSign(req, { type: 'certificate', id: a.id, slot: 'certified', signer });
  const cur = currencySymbol(costCurrency(p));
  notifyCostAlert({
    project: p,
    key: `certified:${a.id}`,
    title: `Payment Application No. ${a.number} certified`,
    body: `${out.cert_by} certified ${cur}${Math.round(out.certified.due).toLocaleString('en-GB')} (applied ${cur}${Math.round(out.applied.due).toLocaleString('en-GB')}).`,
  });
  res.json(out);
});

// The client's own signature (used when certifying, approving and accepting in the portal).
signatureRoutes(portalRouter, (req) => (req.portalClient ? { kind: 'client', id: req.portalClient.id } : null));

// Owner monitoring, asked for and paid by the owner from the portal (see pmService.js).
ownerMonitoringPortalRoutes(portalRouter, requireClient, clientProject);
portalRouter.use((_req, res) => res.status(404).json({ error: 'Not found' }));

// ================================================================== contractor-facing API (inside the app)

export const portalAdminRouter = express.Router();

// What each portal role can do, for the emails to the company's admins.
const PORTAL_ROLES = {
  client: { label: 'a client', can: 'follow the project, comment on reports and issue site instructions' },
  consultant: { label: 'a consultant', can: 'follow the project, comment, issue site instructions, answer RFIs, release hold points, verify snags and raise NCRs' },
  certifier: { label: 'the certifier', can: 'follow the project, comment, issue site instructions, answer RFIs, certify payment applications and approve variations' },
};
const portalRole = (r) => (r === 'inspector' ? 'consultant' : ['certifier', 'consultant'].includes(r) ? r : 'client');

/**
 * Tell the company's admins that a project's portal users changed (someone added, removed, or given another role).
 * The person who made the change isn't emailed. Never throws; returns how many admins were emailed.
 */
async function emailAdminsPortalChange(req, p, { change, client, role, oldRole }) {
  try {
    const company = ownerOf(p);
    const admins = db
      .prepare(`SELECT u.id, u.name, u.email FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? AND m.status = 'active' AND u.id != ? AND ${adminOnProject('m')} ORDER BY m.id`)
      .all(p.company_id, req.user.id, p.id);
    const count = db.prepare('SELECT COUNT(*) n FROM project_clients WHERE project_id = ?').get(p.id).n;
    let sent = 0;
    for (const a of admins) {
      try {
        await sendMail({
          to: a.email,
          ...portalAccessChangedEmail({
            name: a.name, company: company.name, project: p.name, by: req.user.name, person: client.name, email: client.email,
            role: role && PORTAL_ROLES[role].label, oldRole: oldRole && PORTAL_ROLES[oldRole].label, can: role && PORTAL_ROLES[role].can,
            change, count, link: `${baseUrl(req)}/projects/${p.id}/clients`,
          }),
        });
        sent++;
      } catch (e) {
        console.error('Portal change email to admins failed:', e.message);
      }
    }
    return sent;
  } catch (e) {
    console.error('Portal change email to admins failed:', e.message);
    return 0;
  }
}

function staffProject(req) {
  const p = companyProject(req, req.params.id);
  return p;
}
/** The company that owns a project (its plan, seats and branding apply, also when the PM team works on it). */
const ownerOf = (p) => db.prepare('SELECT * FROM companies WHERE id = ?').get(p.company_id);
const requirePortal = (p) => {
  if (!planOf(p.company_id).features.client_portal) throw new HttpError(402, `The client portal is included in the ${planWith('client_portal').name} plan and above. Upgrade on the Plan & billing page.`);
};

function clientsOf(projectId) {
  return db
    .prepare(
      `SELECT cu.id, cu.name, cu.email, cu.password_hash IS NOT NULL AS active, cu.last_login, pc.created_at AS added_at, pc.last_viewed_at, pc.invited_by, pc.role
       FROM project_clients pc JOIN client_users cu ON cu.id = pc.client_user_id WHERE pc.project_id = ? ORDER BY pc.created_at, pc.id`
    )
    .all(projectId)
    .map((c) => ({ ...c, active: Boolean(c.active) }));
}

function adminView(req, p) {
  const seats = seatsFor(p.company_id);
  const clients = clientsOf(p.id);
  return {
    access: Boolean(planOf(p.company_id).features.client_portal),
    roles: rolesAllowed(p.company_id),
    roles_plan: rolesPlan()?.name,
    seats, // null = unlimited
    clients: clients.map((c, i) => ({ ...c, paused: seats != null && i >= seats })),
    settings: portalSettings(p),
    options: Object.entries(SHARE_OPTIONS).map(([key, o]) => ({ key, label: o.label, hint: o.hint })),
    project: { id: p.id, name: p.name },
    portal_url: `${baseUrl(req)}/portal`,
  };
}

portalAdminRouter.get('/projects/:id/clients', (req, res) => {
  const p = staffProject(req);
  res.json(adminView(req, p));
});

portalAdminRouter.post(
  '/projects/:id/clients',
  wrap(async (req, res) => {
    const p = staffProject(req);
    requirePortal(p);
    const name = String(req.body?.name || '').trim().slice(0, 120);
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!name) throw new HttpError(400, "Enter the client's name.");
    if (!isEmail(email)) throw new HttpError(400, 'Enter a valid email address.');
    const seats = seatsFor(p.company_id);
    const count = db.prepare('SELECT COUNT(*) n FROM project_clients WHERE project_id = ?').get(p.id).n;
    if (seats != null && count >= seats) {
      const more = Object.values(PLANS).filter((x) => x.features.client_portal && (x.client_seats == null || x.client_seats > seats)).sort((a, b) => a.rank - b.rank)[0];
      throw new HttpError(402, `Your plan allows ${seats} ${seats === 1 ? 'client' : 'clients'} per project. ${more ? `Upgrade to ${more.name} for ${more.client_seats == null ? 'unlimited clients' : `up to ${more.client_seats}`}, or remove someone first.` : 'Remove someone first.'}`);
    }
    let client = db.prepare('SELECT * FROM client_users WHERE email = ?').get(email);
    if (!client) {
      const id = db.prepare('INSERT INTO client_users (email, name) VALUES (?, ?)').run(email, name).lastInsertRowid;
      client = db.prepare('SELECT * FROM client_users WHERE id = ?').get(id);
    }
    if (db.prepare('SELECT 1 FROM project_clients WHERE project_id = ? AND client_user_id = ?').get(p.id, client.id)) throw new HttpError(409, `${email} already has access to this project.`);
    const role = rolesAllowed(p.company_id) ? portalRole(req.body?.role) : 'client'; // no portal roles on this plan: clients only
    db.prepare('INSERT INTO project_clients (project_id, client_user_id, invited_by, role) VALUES (?,?,?,?)').run(p.id, client.id, req.user.name, role);
    let emailed = false;
    try {
      emailed = await sendInvite(req, client, p, ownerOf(p));
    } catch (e) {
      console.error('Client invite email failed:', e.message);
    }
    await emailAdminsPortalChange(req, p, { change: 'added', client, role });
    res.status(201).json({ ...adminView(req, p), emailed, invite_link: emailed ? null : client.password_hash ? `${baseUrl(req)}/portal` : tokenLink(req, client.id, 'invite', INVITE_DAYS * 86400000) });
  })
);

portalAdminRouter.post(
  '/projects/:id/clients/:cid/resend',
  wrap(async (req, res) => {
    const p = staffProject(req);
    requirePortal(p);
    const client = db
      .prepare('SELECT cu.* FROM project_clients pc JOIN client_users cu ON cu.id = pc.client_user_id WHERE pc.project_id = ? AND cu.id = ?')
      .get(p.id, req.params.cid);
    if (!client) throw new HttpError(404, 'Client not found');
    rateLimit(`presend:${p.id}:${client.id}`, 5, 60 * 60000);
    const emailed = await sendInvite(req, client, p, ownerOf(p)).catch(() => false);
    res.json({ ...adminView(req, p), emailed, invite_link: emailed ? null : client.password_hash ? `${baseUrl(req)}/portal` : tokenLink(req, client.id, 'invite', INVITE_DAYS * 86400000) });
  })
);

// Make someone the project's certifier (the client's QS / consultant), or a regular client again.
const projectClient = (p, cid) =>
  db.prepare('SELECT cu.id, cu.name, cu.email, pc.role FROM project_clients pc JOIN client_users cu ON cu.id = pc.client_user_id WHERE pc.project_id = ? AND cu.id = ?').get(p.id, cid);

portalAdminRouter.put('/projects/:id/clients/:cid', async (req, res) => {
  const p = staffProject(req);
  if (!isProjectAdmin(req, p.id)) throw new HttpError(403, 'Only admins can change who certifies payments.');
  const before = projectClient(p, req.params.cid);
  const role = portalRole(req.body?.role);
  if (!rolesAllowed(p.company_id) && role !== 'client') {
    throw new HttpError(402, `Consultants and certifiers who approve, certify and answer in the portal are included in the ${rolesPlan().name} plan and above.`);
  }
  db.prepare('UPDATE project_clients SET role = ? WHERE project_id = ? AND client_user_id = ?').run(role, p.id, req.params.cid);
  if (before && portalRole(before.role) !== role) await emailAdminsPortalChange(req, p, { change: 'role', client: before, role, oldRole: portalRole(before.role) });
  res.json(adminView(req, p));
});

portalAdminRouter.delete('/projects/:id/clients/:cid', async (req, res) => {
  const p = staffProject(req);
  const before = projectClient(p, req.params.cid);
  db.prepare('DELETE FROM project_clients WHERE project_id = ? AND client_user_id = ?').run(p.id, req.params.cid);
  if (before) await emailAdminsPortalChange(req, p, { change: 'removed', client: before, oldRole: portalRole(before.role) });
  res.json(adminView(req, p));
});

portalAdminRouter.put('/projects/:id/portal-settings', (req, res) => {
  const p = staffProject(req);
  requirePortal(p);
  const cur = portalSettings(p);
  const before = { ...cur };
  for (const k of Object.keys(SHARE_OPTIONS)) if (typeof req.body?.[k] === 'boolean') cur[k] = req.body[k];
  db.prepare('UPDATE projects SET portal_settings = ? WHERE id = ?').run(JSON.stringify(cur), p.id);
  if (Object.keys(cur).some((k) => cur[k] !== before[k])) {
    notifyPortalSettingsChanged({ project: p, byUser: req.user, before, after: { ...cur }, labels: Object.fromEntries(Object.entries(SHARE_OPTIONS).map(([k, o]) => [k, o.label])) });
  }
  res.json(adminView(req, { ...p, portal_settings: JSON.stringify(cur) }));
});

// The project owner's logo (for the preview; the PM team's own company may differ).
portalAdminRouter.get('/projects/:id/logo', (req, res) => {
  const owner = ownerOf(staffProject(req));
  if (!owner?.logo_filename) throw new HttpError(404, 'No logo');
  res.set('Cache-Control', 'private, max-age=86400');
  res.sendFile(path.join(UPLOAD_DIR, owner.logo_filename));
});

// "View as client": exactly what invited clients see.
portalAdminRouter.get('/projects/:id/portal-preview', (req, res) => {
  const p = staffProject(req);
  requirePortal(p);
  res.json({ ...buildPortalView(p, ownerOf(p), portalSettings(p), 'staff'), ...portalCommsView(p, { mode: 'staff' }) });
});
