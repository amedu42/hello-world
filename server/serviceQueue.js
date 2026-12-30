// The done-for-you services review queue (platform team).
// Each running service gets dated deliverables on its own schedule (set per project; by default a weekly report due
// Monday 08:00 for the week before, a monthly report due on the 5th for the month before, and for Reports + valuations
// a valuation due on the 25th, in the project's time zone). Two days before a due date the draft is
// made automatically; the reviewer checks, publishes and signs it in the usual editor, then marks it done here with
// the time spent. An hourly check reminds the site team when daily reports are missing before a due date, and alerts
// the reviewer and the platform admin once when something is overdue.
import express from 'express';
import { db } from './db.js';
import { isPlatformAdmin, platformCompanyId } from './auth.js';
import { createDraftReport } from './progressReports.js';
import { createApplicationDraft } from './costs.js';
import { signaturesFor } from './signatures.js';
import { sendToUser } from './notifications.js';
import { appUrl, sendMail, serviceAlertEmail } from './mail.js';
import { verifyPeriod } from './monitoring.js';
import { addDays, dueLabel, localToday, periodFor, scheduleOf, serviceTz, zonedInstant } from './serviceDocs.js';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const KINDS = {
  weekly: { name: 'Weekly progress report', doc: 'progress_report' },
  monthly: { name: 'Monthly progress report', doc: 'progress_report' },
  valuation: { name: 'Valuation and payment application', doc: 'application' },
  monitoring: { name: 'Verified progress report', doc: 'progress_report' }, // owner monitoring
};
const BY_SERVICE = { reports: ['weekly', 'monthly'], reports_valuations: ['weekly', 'monthly', 'valuation'], pm: ['weekly', 'monthly'], owner_monitoring: ['monitoring'] };
const SERVICE_NAMES = { reports: 'Reports service', reports_valuations: 'Reports + valuations', pm: 'Remote PM team', owner_monitoring: 'Owner monitoring' };
const DRAFT_DAYS = 2; // drafts are made this many days before the due date; reminders go out in the same window

// ------------------------------------------------------------------ dates
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const todayISO = () => iso(Date.now());
const dow = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
const fmt = (d) => (d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const HOUR = 3600000;
/** When a deliverable is due (rows made before due times existed are due at the end of their day). */
const dueAt = (d) => Date.parse(d.due_at || d.due_date + 'T23:59:59Z');
const hoursLeft = (d) => (dueAt(d) - Date.now()) / HOUR;
const daysLeft = (d) => Math.ceil(hoursLeft(d) / 24);
/** "Mon 4 Jan 2027, 08:00 (Europe/London)" for a deliverable row that carries its service's due_tz, requested_by_email and svc_company. */
const whenDue = (d) => {
  const tz = serviceTz({ due_tz: d.due_tz, requested_by_email: d.requested_by_email, company_id: d.svc_company });
  return d.due_at ? `${dueLabel(d.due_at, tz)} (${tz.replace(/_/g, ' ')} time)` : fmt(d.due_date); // rows from before due times: the date
};

const runningServices = () =>
  db
    .prepare(
      `SELECT s.*, p.name AS project_name, p.company_id AS project_company FROM pm_services s JOIN projects p ON p.id = s.project_id
       WHERE s.status IN ('active', 'cancelled') AND s.current_period_end > ? AND p.deleted_at IS NULL`
    )
    .all(new Date(Date.now() - 3 * 86400000).toISOString());

/** Make the deliverables due in the next week (and the last week, in case the server was down). */
export function ensureDeliverables() {
  const ins = db.prepare('INSERT OR IGNORE INTO service_deliverables (service_id, project_id, kind, period_from, period_to, due_date, due_at, doc_type) VALUES (?,?,?,?,?,?,?,?)');
  for (const s of runningServices()) {
    const sc = scheduleOf(s);
    const today = localToday(sc.timezone);
    const start = Date.parse((s.activated_at || '').replace(' ', 'T') + (s.activated_at?.includes('Z') ? '' : 'Z')) || Date.now();
    const until = Date.parse(s.current_period_end);
    const from = Math.max(start, Date.parse(s.schedule_set_at || 0) || 0); // a changed schedule only applies from then on
    for (let i = -7; i <= 7; i++) {
      const due = addDays(today, i);
      for (const kind of BY_SERVICE[s.service_type] || BY_SERVICE.pm) {
        const per = periodFor(kind, due, sc);
        if (!per) continue;
        const at = zonedInstant(due, sc.due_time, sc.timezone);
        if (Date.parse(at) < from || Date.parse(at) > until) continue; // only while the service runs, on the current schedule
        ins.run(s.id, s.project_id, kind, per.from, per.to, due, at, KINDS[kind].doc);
      }
    }
  }
}

/** Make the draft for a deliverable. Throws (with a reason the reviewer can act on) when it can't be made yet. */
export function makeDraft(d) {
  if (d.doc_id) return d.doc_id;
  const p = db.prepare('SELECT * FROM projects WHERE id = ?').get(d.project_id);
  if (!p) throw new HttpError(404, 'Project not found');
  let docId;
  try {
    docId =
      d.kind === 'valuation'
        ? createApplicationDraft({ ...p }, { date: d.due_date, preparedBy: 'Proj4D' })
        : d.kind === 'monitoring'
          ? createDraftReport({ ...p }, 'weekly', d.period_from, d.period_to, { preparedBy: 'Proj4D', createdBy: 'Proj4D', monitoring: true })
          : createDraftReport({ ...p }, d.kind, d.period_from, d.period_to, { preparedBy: 'Proj4D', createdBy: 'Proj4D' });
  } catch (e) {
    db.prepare('UPDATE service_deliverables SET draft_error = ? WHERE id = ?').run(String(e.message).slice(0, 300), d.id);
    throw new HttpError(e.status || 400, e.message);
  }
  db.prepare('UPDATE service_deliverables SET doc_id = ?, draft_error = NULL WHERE id = ?').run(docId, d.id);
  return docId;
}

/** Where the document stands: made, published or submitted, and signed. */
function docState(d) {
  if (!d.doc_id) return null;
  if (d.doc_type === 'progress_report') {
    const r = db.prepare('SELECT status FROM progress_reports WHERE id = ?').get(d.doc_id);
    if (!r) return { missing: true };
    return { status: r.status, finished: r.status === 'published', signed: Boolean(signaturesFor('progress_report', d.doc_id).prepared), link: `/progress-reports/${d.doc_id}` };
  }
  const a = db.prepare('SELECT status FROM payment_applications WHERE id = ?').get(d.doc_id);
  if (!a) return { missing: true };
  return { status: a.status, finished: ['submitted', 'certified', 'paid'].includes(a.status), signed: Boolean(signaturesFor('application', d.doc_id).submitted), link: `/projects/${d.project_id}/costs?tab=payments` };
}

function state(d, doc) {
  const ready = doc && doc.finished && doc.signed;
  if (d.status === 'done') return ready ? 'done' : 'reopened'; // unpublished or withdrawn since: its signature was voided
  if (hoursLeft(d) < 0) return 'overdue';
  return doc && !doc.missing ? 'ready' : 'waiting';
}

// ------------------------------------------------------------------ the hourly check

const ADMIN_EMAIL = () => (process.env.PLATFORM_ADMIN_EMAIL || '').trim().toLowerCase();
const adminUser = () => (ADMIN_EMAIL() ? db.prepare('SELECT id, name, email FROM users WHERE email = ?').get(ADMIN_EMAIL()) : null);
const base = () => appUrl(null) || '';

function tell(users, { title, body, url, email }) {
  const seen = new Set();
  for (const u of users.filter(Boolean)) {
    if (seen.has(u.id)) continue;
    seen.add(u.id);
    sendToUser(u.id, { title, body, url, urgency: 'high' }).catch(() => {});
    if (email && u.email) sendMail({ to: u.email, ...serviceAlertEmail({ name: u.name, ...email, link: `${base()}${url}` }) }).catch((e) => console.error('Service alert email failed:', e.message));
  }
}

/** Working days (Mon–Fri) from `from` to `to` with no daily report. */
function missingDays(projectId, from, to) {
  if (from > to) return [];
  const have = new Set(db.prepare('SELECT report_date FROM reports WHERE project_id = ? AND report_date BETWEEN ? AND ?').all(projectId, from, to).map((r) => r.report_date));
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) if (![0, 6].includes(dow(d)) && !have.has(d)) out.push(d);
  return out;
}

/** The customer's people who work on the project: the named supervisor if they have an account, else everyone with access. */
function siteTeam(p) {
  const members = db
    .prepare(
      `SELECT u.id, u.name, u.email FROM company_members m JOIN users u ON u.id = m.user_id
       WHERE m.company_id = ? AND m.status = 'active'
         AND (m.role = 'admin' OR m.project_access = 'all' OR EXISTS (SELECT 1 FROM member_projects mp WHERE mp.company_id = m.company_id AND mp.user_id = m.user_id AND mp.project_id = ?))`
    )
    .all(p.company_id, p.id);
  const names = new Set([p.supervisor, ...db.prepare('SELECT DISTINCT supervisor FROM reports WHERE project_id = ? ORDER BY report_date DESC LIMIT 5').all(p.id).map((r) => r.supervisor)].filter(Boolean).map((n) => n.toLowerCase()));
  const named = members.filter((u) => names.has(String(u.name).toLowerCase()));
  return (named.length ? named : members).slice(0, 10);
}

export function runServiceChecks() {
  ensureDeliverables();
  const today = todayISO();
  const open = db
    .prepare(
      `SELECT d.*, s.service_type, s.reviewer_user_id, s.due_tz, s.requested_by_email, s.company_id AS svc_company, p.name AS project_name FROM service_deliverables d JOIN pm_services s ON s.id = d.service_id JOIN projects p ON p.id = d.project_id
       WHERE d.status = 'due' AND s.status IN ('active', 'cancelled') AND p.deleted_at IS NULL`
    )
    .all();
  for (const d of open) {
    try {
      const left = hoursLeft(d);
      // Drafts two days ahead.
      if (!d.doc_id && left <= DRAFT_DAYS * 24 && !d.draft_error) {
        try {
          makeDraft(d);
        } catch {}
      }
      // Missing site data: remind the site team once, in the same window.
      if (!d.reminded_at && left >= 0 && left <= DRAFT_DAYS * 24) {
        const p = db.prepare('SELECT * FROM projects WHERE id = ?').get(d.project_id);
        const from = d.kind === 'valuation' ? addDays(today, -7) : d.period_from;
        const missing = missingDays(p.id, from, addDays(today, -1) < d.period_to ? addDays(today, -1) : d.period_to);
        if (missing.length >= 2) {
          tell(siteTeam(p), {
            title: `Daily reports missing: ${p.name}`,
            body: `${missing.length} working days have no daily report. Proj4D needs them for the ${KINDS[d.kind].name.toLowerCase()} due ${whenDue(d)}.`,
            url: `/projects/${p.id}`,
            email: {
              subject: `Daily reports needed for ${p.name}`,
              lead: `Proj4D is preparing the ${KINDS[d.kind].name.toLowerCase()} for ${p.name}, due ${whenDue(d)}. These working days have no daily report yet: ${missing.map(fmt).join(', ')}. Please file them so the report is complete and on time.`,
              button: 'Open the project',
            },
          });
        }
        db.prepare("UPDATE service_deliverables SET reminded_at = datetime('now') WHERE id = ?").run(d.id);
      }
      // Overdue: tell the reviewer (or the whole platform team's admin) once.
      if (left < 0 && !d.overdue_alerted_at) {
        const reviewer = d.reviewer_user_id ? db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(d.reviewer_user_id) : null;
        tell([reviewer, adminUser()], {
          title: `Overdue: ${KINDS[d.kind].name}`,
          body: `${d.project_name}: due ${whenDue(d)} (${SERVICE_NAMES[d.service_type] || 'service'}).`,
          url: '/review-queue',
          email: { subject: `Overdue: ${KINDS[d.kind].name} for ${d.project_name}`, lead: `The ${KINDS[d.kind].name.toLowerCase()} for ${d.project_name} was due ${whenDue(d)} and isn't done yet.`, button: 'Open the review queue' },
        });
        db.prepare("UPDATE service_deliverables SET overdue_alerted_at = datetime('now') WHERE id = ?").run(d.id);
      }
    } catch (e) {
      console.error('Service check failed for deliverable', d.id, e.message);
    }
  }
}

export function startServiceChecks() {
  const run = () => {
    try {
      runServiceChecks();
    } catch (e) {
      console.error('Service checks failed:', e.message);
    }
  };
  setTimeout(run, 5000).unref();
  setInterval(run, 3600000).unref();
}

// ------------------------------------------------------------------ queue API (/api/service-queue), platform team only

export const serviceQueueRouter = express.Router();
serviceQueueRouter.use((req, _res, next) => (req.company && req.company.id === platformCompanyId() ? next() : next(new HttpError(403, 'Not allowed.'))));

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function itemsFor(req) {
  const everyone = isPlatformAdmin(req.user);
  const rows = db
    .prepare(
      `SELECT d.*, s.service_type, s.reviewer_user_id, s.due_tz, s.requested_by_email, s.company_id AS svc_company, p.name AS project_name, c.name AS company_name, u.name AS reviewer_name
       FROM service_deliverables d JOIN pm_services s ON s.id = d.service_id JOIN projects p ON p.id = d.project_id JOIN companies c ON c.id = p.company_id
       LEFT JOIN users u ON u.id = s.reviewer_user_id
       WHERE p.deleted_at IS NULL AND (d.status = 'due' OR d.done_at > datetime('now', '-30 days'))
         AND (? = 1 OR s.reviewer_user_id IS NULL OR s.reviewer_user_id = ?)
       ORDER BY CASE d.status WHEN 'due' THEN 0 ELSE 1 END, COALESCE(d.due_at, d.due_date), d.id`
    )
    .all(everyone ? 1 : 0, req.user.id);
  return rows.map((d) => {
    const doc = docState(d);
    return {
      id: d.id,
      kind: d.kind,
      kind_name: KINDS[d.kind].name,
      service: SERVICE_NAMES[d.service_type] || 'Service',
      project: { id: d.project_id, name: d.project_name, company: d.company_name },
      reviewer: d.reviewer_name || null,
      mine: d.reviewer_user_id === req.user.id,
      period_from: d.period_from,
      period_to: d.period_to,
      due_date: d.due_date,
      days_left: daysLeft(d),
      due_at: d.due_at,
      due_label: whenDue(d),
      state: state(d, doc),
      doc,
      draft_error: d.draft_error,
      // Owner monitoring: how the period's photos checked out, for the reviewer.
      verification: d.kind === 'monitoring' ? (({ list, ...v }) => v)(verifyPeriod(db.prepare('SELECT * FROM projects WHERE id = ?').get(d.project_id), d.period_from, d.period_to)) : null,
      minutes: d.minutes,
      done_at: d.done_at,
      done_by: d.done_by,
    };
  });
}

const deliverable = (req, id) => {
  const d = db
    .prepare('SELECT d.*, s.reviewer_user_id FROM service_deliverables d JOIN pm_services s ON s.id = d.service_id WHERE d.id = ?')
    .get(id);
  if (!d) throw new HttpError(404, 'Not found');
  if (!isPlatformAdmin(req.user) && d.reviewer_user_id && d.reviewer_user_id !== req.user.id) throw new HttpError(403, 'This is assigned to another reviewer.');
  return d;
};
const readMinutes = (v) => {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 0 || n > 24 * 60) throw new HttpError(400, 'Enter the time spent in minutes (up to 24 hours).');
  return n;
};

serviceQueueRouter.get('/', (req, res) => {
  ensureDeliverables();
  res.json({ items: itemsFor(req), platform_admin: isPlatformAdmin(req.user) });
});

serviceQueueRouter.post(
  '/:id/draft',
  wrap(async (req, res) => {
    const d = deliverable(req, req.params.id);
    if (d.status === 'done') throw new HttpError(400, 'This is already done.');
    makeDraft({ ...d, doc_id: docState(d)?.missing ? null : d.doc_id });
    res.json({ items: itemsFor(req) });
  })
);

serviceQueueRouter.post('/:id/done', (req, res) => {
  const d = deliverable(req, req.params.id);
  const doc = docState(d);
  if (!doc || doc.missing) throw new HttpError(400, 'Make the draft first.');
  if (!doc.finished) throw new HttpError(400, d.doc_type === 'application' ? 'Submit the payment application first.' : 'Publish the report first.');
  if (!doc.signed) throw new HttpError(400, 'Sign it before marking it done.');
  const minutes = readMinutes(req.body?.minutes ?? 0);
  db.prepare("UPDATE service_deliverables SET status = 'done', minutes = minutes + ?, done_at = datetime('now'), done_by = ? WHERE id = ?").run(minutes, req.user.name, d.id);
  res.json({ items: itemsFor(req) });
});

serviceQueueRouter.post('/:id/time', (req, res) => {
  const d = deliverable(req, req.params.id);
  db.prepare('UPDATE service_deliverables SET minutes = minutes + ? WHERE id = ?').run(readMinutes(req.body?.minutes), d.id);
  res.json({ items: itemsFor(req) });
});
