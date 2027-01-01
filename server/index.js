import express from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { db, tx, decodeReport, computeOverall, refreshProject, progressByDate, PROGRESS_ORDER, UPLOAD_DIR } from './db.js';
import { parseProgramme } from './programme.js';
import { renderReportPdf } from './pdf.js';
import { aiEnabled, describeAIError, parseSiteNotes, generateReportSummary, templateSummary, generateInsights } from './ai.js';
import { attendanceRouter, daySummary } from './attendance.js';
import { materialsDay, materialsRouter } from './materials.js';
import { costsRouter } from './costs.js';
import { completionDates, variationsRouter } from './variations.js';
import { risksRouter } from './risks.js';
import { inspectionBlock, qualityRouter } from './quality.js';
import { commsRouter, sharedRouter } from './comms.js';
import { meetingsRouter, meetingsSharedRouter } from './meetings.js';
import { instructionsRouter } from './instructions.js';
import { commentsRouter } from './comments.js';
import { requireSaved, signDoc, signatureRoutes, signaturesFor, signaturesPublic, signaturesRouter, userSigner, voidSignatures } from './signatures.js';
import { notifyReportSaved, pushRouter, startReminderScheduler } from './notifications.js';
import { demoAdminRouter, publicRouter } from './demo.js';
import { pageRegion, renderLanding, renderPricing } from './landing.js';
import { programmeGenRouter } from './programmeGen.js';
import { billingRouter, paystackEnabled } from './billing.js';
import { partnersRouter } from './partners.js';
import { aiContext, aiUsageRouter } from './aiUsage.js';
import { pilotRouter } from './pilot.js';
import { policyNoticeRouter } from './policyNotice.js';
import { diskRouter, guardUploads, startDiskWatch } from './diskWatch.js';
import { progressReportsRouter } from './progressReports.js';
import { notifyPortalProjectStatus, portalAdminRouter, portalRouter, portalSettings, setDailyReportRenderer } from './portal.js';
import { currentService, logManagedAccess, pmAdminRouter, pmRouter, repriceServices } from './pmService.js';
import { serviceQueueRouter, startServiceChecks } from './serviceQueue.js';
import { cleanPhotoMeta } from './monitoring.js';
import { addonsAdminRouter, addonsRouter } from './addons.js';
import { RETENTION_DAYS, emailAdmins, purgeDate } from './retention.js';
import { AI_FEATURE_NAMES, FOUNDING_MONTHS, PLANS, TRIAL_DAYS, foundingPlaces, foundingPriceList, planOf, planWith, priceList, setCompanyCountry } from './plans.js';
import { defaultCostCurrency } from './costCurrency.js';
import { idempotency, requestKeysRouter } from './requestKeys.js';
import { slowRequests, startServerWatch } from './slowLog.js';
import './signupAlerts.js'; // emails and push notifications to the platform admin about new signups
import { authRouter, loadSession, sameOrigin, requireUser, requireVerified, requireCompany, companyProject, assertActivityAccess, assertReportAccess, photoForCompany, brandingForProject, projectScope, isProjectAdmin } from './auth.js';

const app = express();
app.disable('x-powered-by');
app.use(slowRequests); // logs slow requests to the server log (see server/slowLog.js)
startServerWatch();

// Health check for the host (no password, reveals nothing).
app.get('/healthz', (_req, res) => res.send('ok'));

app.set('trust proxy', 1); // behind Render's proxy: lets secure cookies and req.ip work

// Send visitors on the default Render address (…onrender.com) to the custom domain, so old links and
// bookmarks land on proj4d.com and search engines index only one address. Only *.onrender.com hosts are
// redirected, so the custom domain itself can never loop. Set CANONICAL_REDIRECT=off to disable.
const canonicalOrigin = (() => {
  try {
    const u = new URL(process.env.APP_URL || process.env.HOMEPAGE_URL || '');
    return u.hostname.endsWith('.onrender.com') ? null : u.origin;
  } catch {
    return null;
  }
})();
if (canonicalOrigin && process.env.CANONICAL_REDIRECT !== 'off') {
  app.use((req, res, next) => {
    if (!req.hostname.endsWith('.onrender.com')) return next();
    // 301 for pages and files; 308 keeps the method and body for anything else (e.g. form posts).
    res.redirect(['GET', 'HEAD'].includes(req.method) ? 301 : 308, canonicalOrigin + req.originalUrl);
  });
}
app.use(
  express.json({
    limit: '5mb',
    // Paystack webhooks are verified against the exact bytes received.
    verify: (req, _res, buf) => {
      if (req.originalUrl.startsWith('/api/billing/paystack/')) req.rawBody = buf;
    },
  })
);
app.use(loadSession);
app.use(logManagedAccess); // the platform team's visits and changes in customers' projects, for the customer to see
app.use(sameOrigin);
app.use(idempotency); // a save sent again after a dead connection runs only once
app.use(guardUploads); // near a full disk, refuse uploads so the database keeps room to write
app.use('/api', requestKeysRouter);
app.use(aiContext); // lets AI calls record which company they were for
app.use('/api/auth', authRouter);
// Everything else under /api and /uploads needs a logged-in user; data is scoped to their company.
app.use('/api/public', publicRouter); // homepage forms (no login)
app.use('/api/portal', portalRouter); // client portal: its own login, separate from company users
app.use('/shared', sharedRouter);
app.use('/shared', meetingsSharedRouter); // meeting agendas and minutes: secure link, no login // documents issued by transmittal: secure link, no login
app.use('/api/billing', billingRouter); // plans & Paystack (webhook needs no login; the rest checks it)
app.use('/api', partnersRouter); // partner signup links (the lookup needs no login; the admin routes check it)
app.use('/api', aiUsageRouter); // platform admin: AI cost per company
app.use('/api', pilotRouter); // platform admin: the pilot groups compared
app.use('/api', diskRouter); // platform admin: data disk use
app.use('/api', policyNoticeRouter); // platform admin: email company admins when the Privacy Policy changes
app.use(['/api', '/uploads'], requireUser);
// New accounts must confirm their email before using the app (the status check stays open for the app shell).
app.use(['/api', '/uploads'], (req, res, next) => (req.path === '/status' ? next() : requireVerified(req, res, next)));
// Someone whose only companies are pending invitations can't open any company data until they accept one.
app.use(['/api', '/uploads'], (req, res, next) => (req.path === '/status' ? next() : requireCompany(req, res, next)));

const storage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename: (_req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(5).toString('hex')}${path.extname(file.originalname).toLowerCase()}`),
});
const photoUpload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024, files: 30 },
  fileFilter: (_req, file, cb) => cb(null, /^image\/(jpeg|png)$/.test(file.mimetype)),
});
const programmeUpload = multer({ storage, limits: { fileSize: 25 * 1024 * 1024 } });
const logoUpload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, /^image\/(jpeg|png)$/.test(file.mimetype)),
});
const HEX = /^#[0-9a-f]{6}$/i;

const today = () => new Date().toISOString().slice(0, 10);
const round1 = (n) => Math.round(n * 10) / 10;
const clampPct = (n) => Math.min(100, Math.max(0, round1(Number(n) || 0)));

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const getProject = (req, id) => companyProject(req, id);
const requireCompanyAdmin = (req) => {
  if (req.user.role !== 'admin') throw new HttpError(403, 'Only company admins can do this.');
};

/** Planned % complete for an activity on a given date, from its programme dates (linear). */
function plannedPct(a, on = today()) {
  if (!a.start_date || !a.end_date) return null;
  const s = Date.parse(a.start_date), e = Date.parse(a.end_date), t = Date.parse(on);
  if (t < s) return 0;
  if (t >= e) return 100;
  return round1(((t - s) / 86400000 + 1) / ((e - s) / 86400000 + 1) * 100);
}

function plannedOverall(acts, on) {
  const dated = acts.filter((a) => a.start_date && a.end_date);
  if (!dated.length) return null;
  const tw = acts.reduce((s, a) => s + a.weight, 0);
  return round1(dated.reduce((s, a) => s + a.weight * plannedPct(a, on), 0) / tw);
}

function listActivities(projectId) {
  return db
    .prepare('SELECT * FROM activities WHERE project_id = ? ORDER BY sort_order, id')
    .all(projectId)
    .map((a) => ({ ...a, planned: plannedPct(a) }));
}

function defaultWeight(projectId) {
  const ws = db.prepare('SELECT weight FROM activities WHERE project_id = ? ORDER BY weight').all(projectId).map((r) => r.weight);
  return ws.length ? ws[Math.floor(ws.length / 2)] : 1;
}

// ------------------------------------------------------------------ Status

/** An AI feature is available when the server has a key and the company's plan includes that feature. */
const aiFor = (req, feature) => aiEnabled() && Boolean(planOf(req.company.id).features[feature]);
const requireAI = (req, feature) => {
  if (!aiEnabled()) throw new HttpError(400, 'AI is not configured on the server (set ANTHROPIC_API_KEY).');
  if (!planOf(req.company.id).features[feature]) {
    throw new HttpError(402, `${AI_FEATURE_NAMES[feature]} is included in the ${planWith(feature).name} plan and above. Upgrade on the Plan & billing page.`);
  }
};

app.get('/api/status', (req, res) => {
  const features = Object.fromEntries(Object.keys(AI_FEATURE_NAMES).map((f) => [f, aiFor(req, f)]));
  res.json({ ai: Object.values(features).some(Boolean), features, ai_server: aiEnabled(), payments: paystackEnabled() });
});

// ------------------------------------------------------------------ Projects

app.get('/api/projects', (req, res) => {
  const sc = projectScope(req, 'p');
  const rows = db
    .prepare(
      `SELECT p.*,
        (SELECT COUNT(*) FROM activities a WHERE a.project_id = p.id) AS activity_count,
        (SELECT COUNT(*) FROM reports r WHERE r.project_id = p.id) AS report_count,
        (SELECT MAX(report_date) FROM reports r WHERE r.project_id = p.id) AS last_report,
        (SELECT r.created_at FROM reports r WHERE r.project_id = p.id ORDER BY r.report_date DESC, r.id DESC LIMIT 1) AS last_report_at,
        c.name AS owner_company
       FROM projects p JOIN companies c ON c.id = p.company_id
       WHERE ${sc.sql}
       ORDER BY (p.company_id = ?) ASC, p.created_at DESC, p.id DESC`
    )
    .all(...sc.params, req.company.id);
  // Projects the platform team manages for customers are marked with the customer's name.
  res.json(
    rows.map((p) => {
      // Planned % and the finish date (with agreed extensions of time), worked out as on the project overview.
      const activities = listActivities(p.id);
      const eot = completionDates(p, activities.map((a) => a.end_date).filter(Boolean).sort().pop() || null);
      return {
        ...p,
        managed_for: p.company_id === req.company.id ? null : p.owner_company,
        owner_company: undefined,
        overall_progress: computeOverall(p.id),
        planned_progress: plannedOverall(activities),
        finish_date: eot.revised || null,
        my_role: isProjectAdmin(req, p.id) ? 'admin' : 'member',
      };
    })
  );
});

const PROJECT_FIELDS = ['name', 'code', 'client', 'location', 'contractor', 'supervisor', 'start_date', 'end_date', 'description'];

app.post('/api/projects', (req, res) => {
  if (req.user.role !== 'admin') throw new HttpError(403, 'Only global admins can create projects. Ask one of your admins to create it and add you.');
  const b = req.body || {};
  if (!b.name?.trim()) throw new HttpError(400, 'Project name is required');
  const plan = planOf(req.company.id);
  const count = db.prepare('SELECT COUNT(*) n FROM projects WHERE company_id = ? AND deleted_at IS NULL').get(req.company.id).n;
  if (plan.projects != null && count >= plan.projects) {
    throw new HttpError(402, `Your ${plan.name} plan allows ${plan.projects === 1 ? '1 project' : `up to ${plan.projects} projects`}. Upgrade your plan to add more, or delete a finished project.`);
  }
  const vals = PROJECT_FIELDS.map((f) => (b[f] ?? '').toString().trim() || null);
  const r = db
    .prepare(`INSERT INTO projects (company_id, ${PROJECT_FIELDS.join(',')}) VALUES (?, ${PROJECT_FIELDS.map(() => '?').join(',')})`)
    .run(req.company.id, ...vals);
  // Costs start in the company's own currency (from its country); it can be changed in the budget.
  db.prepare('UPDATE projects SET cost_currency = ? WHERE id = ?').run(defaultCostCurrency(req.company.id), r.lastInsertRowid);
  res.status(201).json(getProject(req, r.lastInsertRowid));
});

app.get('/api/projects/:id', (req, res) => {
  const p = getProject(req, req.params.id);
  const activities = listActivities(p.id);
  const reports = db
    .prepare(
      `SELECT r.id, r.report_date, r.supervisor, r.overall_progress, r.issues, r.weather, r.created_at,
        (SELECT COUNT(*) FROM report_items i WHERE i.report_id = r.id) AS item_count,
        (SELECT COUNT(*) FROM photos ph WHERE ph.report_id = r.id) AS photo_count
       FROM reports r WHERE r.project_id = ? ORDER BY r.report_date DESC`
    )
    .all(p.id)
    .map((r) => {
      const d = decodeReport(r);
      return { ...d, issue_count: d.issues.length, weather: d.weather?.condition || null, issues: undefined };
    });
  const overall = computeOverall(p.id);
  const curve = progressByDate(p.id).map((d) => ({ ...d, planned: plannedOverall(activities, d.date) })); // daily reports and direct updates
  // Extensions of time agreed on approved variations move the completion date.
  const eot = completionDates(p, activities.map((a) => a.end_date).filter(Boolean).sort().pop() || null);
  const svc = currentService(p.id);
  // While owner monitoring runs, the daily report form records where each photo was taken.
  const monitored = Boolean(svc && svc.service_type === 'owner_monitoring' && ['active', 'cancelled'].includes(svc.status));
  res.json({ ...p, overall_progress: overall, planned_progress: plannedOverall(activities), activities, reports, curve, completion: eot.days ? eot : null, my_role: isProjectAdmin(req, p.id) ? 'admin' : 'member', monitored });
});

app.put('/api/projects/:id', (req, res) => {
  getProject(req, req.params.id);
  if (!isProjectAdmin(req)) throw new HttpError(403, 'Only admins can change the project details.');
  const b = req.body || {};
  if (b.name !== undefined && !String(b.name).trim()) throw new HttpError(400, 'Project name is required');
  const sets = PROJECT_FIELDS.filter((f) => b[f] !== undefined);
  if (sets.length) {
    db.prepare(`UPDATE projects SET ${sets.map((f) => `${f} = ?`).join(', ')} WHERE id = ?`).run(
      ...sets.map((f) => (b[f] ?? '').toString().trim() || null),
      req.params.id
    );
  }
  res.json(getProject(req, req.params.id));
});

app.delete('/api/projects/:id', async (req, res) => {
  const owned = getProject(req, req.params.id);
  requireCompanyAdmin(req);
  if (owned.company_id !== req.company.id) throw new HttpError(403, "Only the company that owns this project can delete it.");
  if (currentService(owned.id)) throw new HttpError(409, 'Our remote PM team is working on this project. Stop the service on the project’s PM team page before deleting it.');
  // Hidden at once and restorable for RETENTION_DAYS; then retention.js removes everything about it for good.
  db.prepare("UPDATE projects SET deleted_at = datetime('now'), deleted_by = ?, removal_warned_at = NULL WHERE id = ?").run(req.user.name, owned.id);
  const emailed = await notifyPortalProjectStatus(req, owned.id, { restored: false });
  const row = db.prepare('SELECT id, name, code, company_id, deleted_at, deleted_by, removal_warned_at FROM projects WHERE id = ?').get(owned.id);
  const admins_emailed = await emailAdmins(row, 'deleted', { portalEmailed: emailed });
  res.json({ ok: true, emailed, admins_emailed, purge_on: purgeDate(row), retention_days: RETENTION_DAYS });
});

// Recently deleted projects (admins): restorable until they are removed for good.
app.get('/api/deleted-projects', (req, res) => {
  requireCompanyAdmin(req);
  const rows = db
    .prepare('SELECT id, name, code, client, deleted_at, deleted_by, removal_warned_at FROM projects WHERE company_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC')
    .all(req.company.id);
  res.json({ retention_days: RETENTION_DAYS, projects: rows.map((p) => ({ ...p, purge_on: purgeDate(p), removal_warned_at: undefined })) });
});

app.post('/api/deleted-projects/:id/restore', async (req, res) => {
  requireCompanyAdmin(req);
  const p = db.prepare('SELECT * FROM projects WHERE id = ? AND company_id = ? AND deleted_at IS NOT NULL').get(req.params.id, req.company.id);
  if (!p) throw new HttpError(404, 'That project is no longer in Recently deleted.');
  const plan = planOf(req.company.id);
  const count = db.prepare('SELECT COUNT(*) n FROM projects WHERE company_id = ? AND deleted_at IS NULL').get(req.company.id).n;
  if (plan.projects != null && count >= plan.projects) {
    throw new HttpError(402, `Your ${plan.name} plan allows ${plan.projects === 1 ? '1 project' : `up to ${plan.projects} projects`}. Upgrade your plan, or delete another project, to restore this one.`);
  }
  db.prepare('UPDATE projects SET deleted_at = NULL, deleted_by = NULL, removal_warned_at = NULL WHERE id = ?').run(p.id);
  const emailed = await notifyPortalProjectStatus(req, p.id, { restored: true });
  const admins_emailed = await emailAdmins(p, 'restored', { portalEmailed: emailed, restoredBy: req.user.name });
  res.json({ ...getProject(req, p.id), emailed, admins_emailed });
});

// ------------------------------------------------------------------ Programme & activities

app.post(
  '/api/projects/:id/programme/preview',
  programmeUpload.single('file'),
  wrap(async (req, res) => {
    getProject(req, req.params.id);
    if (!req.file) throw new HttpError(400, 'No file uploaded');
    try {
      const result = await parseProgramme(req.file.path, req.file.originalname, req.file.mimetype, { ai: aiFor(req, 'programme_pdf') });
      db.prepare('UPDATE projects SET programme_file = ? WHERE id = ?').run(req.file.originalname, req.params.id);
      res.json(result);
    } catch (e) {
      throw new HttpError(422, describeAIError(e));
    } finally {
      fs.rm(req.file.path, { force: true }, () => {});
    }
  })
);

app.post('/api/projects/:id/activities/bulk', (req, res) => {
  const p = getProject(req, req.params.id);
  const { activities = [], mode = 'append' } = req.body || {};
  const clean = activities
    .filter((a) => a?.name?.trim())
    .map((a) => ({
      code: a.code?.toString().trim() || null,
      name: a.name.trim(),
      section: a.section?.trim() || null,
      start_date: a.start_date || null,
      end_date: a.end_date || null,
      weight: Number(a.weight) > 0 ? Number(a.weight) : 1,
    }));
  const stats = tx(() => {
    const existing = db.prepare('SELECT * FROM activities WHERE project_id = ?').all(p.id);
    const key = (a) => (a.code ? `c:${a.code.toLowerCase()}` : `n:${a.name.toLowerCase()}`);
    const byKey = new Map(existing.map((a) => [key(a), a]));
    const byName = new Map(existing.map((a) => [a.name.toLowerCase(), a]));
    let order = mode === 'replace' ? 0 : db.prepare('SELECT COALESCE(MAX(sort_order),0) m FROM activities WHERE project_id = ?').get(p.id).m;
    const touched = new Set();
    let added = 0, updated = 0, removed = 0;
    const ins = db.prepare('INSERT INTO activities (project_id, code, name, section, start_date, end_date, weight, source, sort_order) VALUES (?,?,?,?,?,?,?,?,?)');
    const upd = db.prepare('UPDATE activities SET code=?, name=?, section=?, start_date=?, end_date=?, weight=?, source=?, sort_order=? WHERE id=?');
    for (const a of clean) {
      const match = byKey.get(key(a)) || byName.get(a.name.toLowerCase());
      order++;
      if (match && !touched.has(match.id)) {
        upd.run(a.code, a.name, a.section, a.start_date, a.end_date, a.weight, 'programme', order, match.id);
        touched.add(match.id);
        updated++;
      } else {
        ins.run(p.id, a.code, a.name, a.section, a.start_date, a.end_date, a.weight, 'programme', order);
        added++;
      }
    }
    if (mode === 'replace') {
      // Remove programme activities no longer in the programme, unless progress was reported against them.
      for (const a of existing) {
        if (touched.has(a.id) || a.source === 'manual' || a.source === 'variation') continue; // variation tasks stay linked to their variation
        const used = db.prepare('SELECT 1 FROM progress_events WHERE activity_id = ? LIMIT 1').get(a.id);
        if (!used) {
          db.prepare('DELETE FROM activities WHERE id = ?').run(a.id);
          removed++;
        }
      }
    }
    refreshProject(p.id);
    return { added, updated, removed };
  });
  res.json({ ...stats, activities: listActivities(p.id), overall_progress: computeOverall(p.id) });
});

app.post('/api/projects/:id/activities', (req, res) => {
  const p = getProject(req, req.params.id);
  const b = req.body || {};
  if (!b.name?.trim()) throw new HttpError(400, 'Activity name is required');
  const order = db.prepare('SELECT COALESCE(MAX(sort_order),0)+1 m FROM activities WHERE project_id = ?').get(p.id).m;
  db.prepare('INSERT INTO activities (project_id, code, name, section, start_date, end_date, weight, source, sort_order) VALUES (?,?,?,?,?,?,?,?,?)').run(
    p.id, b.code || null, b.name.trim(), b.section || null, b.start_date || null, b.end_date || null,
    Number(b.weight) > 0 ? Number(b.weight) : defaultWeight(p.id), 'manual', order
  );
  refreshProject(p.id);
  res.status(201).json({ activities: listActivities(p.id), overall_progress: computeOverall(p.id) });
});

app.put('/api/activities/:aid', (req, res) => {
  const a = assertActivityAccess(req, req.params.aid);
  const b = req.body || {};
  const next = {
    code: b.code !== undefined ? b.code || null : a.code,
    name: b.name !== undefined ? String(b.name).trim() || a.name : a.name,
    section: b.section !== undefined ? b.section || null : a.section,
    start_date: b.start_date !== undefined ? b.start_date || null : a.start_date,
    end_date: b.end_date !== undefined ? b.end_date || null : a.end_date,
    weight: b.weight !== undefined && Number(b.weight) > 0 ? Number(b.weight) : a.weight,
  };
  db.prepare('UPDATE activities SET code=?, name=?, section=?, start_date=?, end_date=?, weight=? WHERE id=?').run(
    next.code, next.name, next.section, next.start_date, next.end_date, next.weight, a.id
  );
  refreshProject(a.project_id);
  res.json({ activities: listActivities(a.project_id), overall_progress: computeOverall(a.project_id) });
});

app.delete('/api/activities/:aid', (req, res) => {
  const a = assertActivityAccess(req, req.params.aid);
  db.prepare('DELETE FROM activities WHERE id = ?').run(a.id);
  refreshProject(a.project_id);
  res.json({ activities: listActivities(a.project_id), overall_progress: computeOverall(a.project_id) });
});

// ------------------------------------------------------------------ Progress straight from the task list
// Same rules as a daily report entry: the figure is the task's cumulative % complete on that date, and a task's
// progress is the last figure entered for it (daily report or direct update; on the same day, the latest change).
app.post('/api/activities/:aid/progress', (req, res) => {
  const a = assertActivityAccess(req, req.params.aid);
  const b = req.body || {};
  const date = b.date || today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new HttpError(400, 'Enter a valid date.');
  // A day's leeway for time zones ahead of the server's.
  if (date > new Date(Date.now() + 86400000).toISOString().slice(0, 10)) throw new HttpError(400, 'Progress can’t be recorded for a future date.');
  if (b.progress === undefined || b.progress === null || b.progress === '' || Number.isNaN(Number(b.progress))) throw new HttpError(400, 'Enter the progress %.');
  const progress = clampPct(b.progress);
  // Quality: on projects that require it, a task can't reach 100% until its inspection has passed.
  const blocked = progress >= 100 ? inspectionBlock(a.project_id, a.id) : null;
  if (blocked) throw new HttpError(400, `${a.name}: ${blocked}`);
  const note = String(b.note || '').trim().slice(0, 500) || null;
  db.prepare('INSERT INTO progress_updates (project_id, activity_id, date, progress, note, user_id, user_name) VALUES (?,?,?,?,?,?,?)').run(
    a.project_id, a.id, date, progress, note, req.user.id, req.user.name || req.user.email
  );
  refreshProject(a.project_id);
  const now = db.prepare('SELECT progress FROM activities WHERE id = ?').get(a.id).progress;
  res.json({
    activities: listActivities(a.project_id),
    overall_progress: computeOverall(a.project_id),
    // A later daily report for this task still decides its current progress.
    superseded: now !== progress,
  });
});

/** Every progress figure entered for a task, newest first, with where it came from. */
app.get('/api/activities/:aid/progress', (req, res) => {
  const a = assertActivityAccess(req, req.params.aid);
  const admin = isProjectAdmin(req, a.project_id);
  const events = db
    .prepare(
      `SELECT e.source, e.ref_id, e.date, e.progress, e.at,
              r.supervisor, pu.note, pu.user_id, pu.user_name
         FROM progress_events e
         LEFT JOIN reports r ON e.source = 'report' AND r.id = e.ref_id
         LEFT JOIN progress_updates pu ON e.source = 'update' AND pu.id = e.ref_id
        WHERE e.activity_id = ? AND e.project_id = ?
        ORDER BY e.date DESC, e.at DESC, e.kind DESC, e.seq DESC LIMIT 100`
    )
    .all(a.id, a.project_id)
    .map((e) =>
      e.source === 'report'
        ? { source: 'report', report_id: e.ref_id, date: e.date, progress: e.progress, by: e.supervisor || null }
        : { source: 'update', id: e.ref_id, date: e.date, progress: e.progress, at: e.at, by: e.user_name, note: e.note, can_delete: admin || e.user_id === req.user.id }
    );
  res.json({ activity: { id: a.id, name: a.name, progress: a.progress }, events });
});

/** Remove a direct update (its author or a project admin); the task falls back to the figure before it. */
app.delete('/api/progress-updates/:id', (req, res) => {
  const u = db.prepare('SELECT * FROM progress_updates WHERE id = ?').get(req.params.id);
  if (!u) throw new HttpError(404, 'Update not found');
  assertActivityAccess(req, u.activity_id);
  if (u.user_id !== req.user.id && !isProjectAdmin(req, u.project_id)) throw new HttpError(403, 'Only the person who recorded it or a project admin can remove it.');
  db.prepare('DELETE FROM progress_updates WHERE id = ?').run(u.id);
  refreshProject(u.project_id);
  res.json({ activities: listActivities(u.project_id), overall_progress: computeOverall(u.project_id) });
});

app.delete('/api/projects/:id/activities', (req, res) => {
  const p = getProject(req, req.params.id);
  db.prepare('DELETE FROM activities WHERE project_id = ?').run(p.id);
  refreshProject(p.id);
  res.json({ activities: [], overall_progress: 0 });
});

// ------------------------------------------------------------------ Daily reports

function loadReport(req, rid) {
  assertReportAccess(req, rid);
  return loadReportData(rid);
}

/** A daily report with its items, photos and registers (no access check: callers check first). */
function loadReportData(rid) {
  const row = db.prepare('SELECT * FROM reports WHERE id = ?').get(rid);
  if (!row) throw new HttpError(404, 'Report not found');
  const report = decodeReport(row);
  const items = db.prepare('SELECT * FROM report_items WHERE report_id = ? ORDER BY id').all(rid).map((i) => ({ ...i }));
  const photos = db.prepare('SELECT * FROM photos WHERE report_id = ? ORDER BY id').all(rid).map((p) => ({ ...p, url: `/uploads/${p.filename}` }));
  const reportNo = db.prepare('SELECT COUNT(*) n FROM reports WHERE project_id = ? AND report_date <= ?').get(report.project_id, report.report_date).n;
  return { report, items, photos, reportNo, registers: registersFor(report.project_id, report.report_date), signatures: signaturesPublic('daily_report', report.id) };
}

/**
 * The attendance and materials registers for a report's date. `attendance` is null when the project
 * doesn't use the register (no workers); `{ taken: false }` when it does but nobody took it that day.
 * `materials` is null when the project has no materials list.
 */
function registersFor(projectId, date) {
  const usesAttendance = db.prepare('SELECT 1 FROM workers WHERE project_id = ? LIMIT 1').get(projectId);
  const att = usesAttendance ? daySummary(projectId, date) : null;
  return {
    attendance: usesAttendance ? (att ? { taken: true, ...att } : { taken: false, date }) : null,
    materials: materialsDay(projectId, date),
  };
}

const arr = (v) => (Array.isArray(v) ? v : []);
const keepRows = (rows, key) => arr(rows).filter((r) => r && String(r[key] ?? '').trim());

/** Progress of an activity as of the last report dated before `date` (excluding `excludeReportId`). */
function progressBefore(activityId, projectId, date, excludeReportId) {
  const r = db
    .prepare(
      `SELECT progress FROM progress_events
       WHERE activity_id = ? AND project_id = ? AND date < ? AND NOT (source = 'report' AND ref_id = ?)
       ORDER BY date DESC, at DESC, kind DESC, seq DESC LIMIT 1`
    )
    .get(activityId, projectId, date, excludeReportId ?? -1);
  return r ? r.progress : 0;
}

async function saveReport(req, res, existingId) {
  const project = existingId
    ? (assertReportAccess(req, existingId), getProject(req, db.prepare('SELECT project_id FROM reports WHERE id = ?').get(existingId).project_id))
    : getProject(req, req.params.id);
  let data;
  try {
    data = JSON.parse(req.body?.data || '{}');
  } catch {
    throw new HttpError(400, 'Invalid report data');
  }
  const date = data.report_date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new HttpError(400, 'Report date is required');
  const dup = db.prepare('SELECT id FROM reports WHERE project_id = ? AND report_date = ? AND id != ?').get(project.id, date, existingId ?? -1);
  // High-severity issues already on the report before this edit (so only new ones trigger an alert).
  const previousIssues = existingId ? decodeReport(db.prepare('SELECT issues FROM reports WHERE id = ?').get(existingId) || {}).issues || [] : [];
  if (dup) throw new HttpError(409, `A report for ${date} already exists for this project. Open it to edit instead.`);

  const rawItems = arr(data.items).filter((i) => i && (i.activity_id || String(i.activity_name || '').trim()));
  if (!rawItems.length) throw new HttpError(400, 'Add at least one activity with its progress');

  const fields = {
    supervisor: String(data.supervisor || '').trim() || null,
    weather: data.weather && typeof data.weather === 'object' ? data.weather : {},
    labour: keepRows(data.labour, 'trade').map((l) => ({ trade: String(l.trade).trim(), count: Number(l.count) || 0 })),
    equipment: keepRows(data.equipment, 'name'),
    materials: keepRows(data.materials, 'material'),
    visitors: keepRows(data.visitors, 'name'),
    issues: keepRows(data.issues, 'description'),
    notes: String(data.notes || '').trim() || null,
  };

  const captions = (() => {
    try { return JSON.parse(req.body?.captions || '[]'); } catch { return []; }
  })();
  // Where and when each new photo was taken, as the app read it (owner monitoring checks it against the site).
  const photoMeta = (() => {
    try { const m = JSON.parse(req.body?.photo_meta || '[]'); return Array.isArray(m) ? m : []; } catch { return []; }
  })();
  const removePhotos = arr(data.remove_photo_ids).map(Number);

  const signer = userSigner(req, 'Site team');
  if (data.sign) requireSaved(signer);
  const reportId = tx(() => {
    let rid = existingId;
    const enc = (v) => JSON.stringify(v);
    if (rid) {
      db.prepare("UPDATE reports SET report_date=?, supervisor=?, weather=?, labour=?, equipment=?, materials=?, visitors=?, issues=?, notes=?, updated_at=datetime('now') WHERE id=?").run(
        date, fields.supervisor, enc(fields.weather), enc(fields.labour), enc(fields.equipment), enc(fields.materials), enc(fields.visitors), enc(fields.issues), fields.notes, rid
      );
      db.prepare('DELETE FROM report_items WHERE report_id = ?').run(rid);
    } else {
      rid = db
        .prepare('INSERT INTO reports (project_id, report_date, supervisor, weather, labour, equipment, materials, visitors, issues, notes) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(project.id, date, fields.supervisor, enc(fields.weather), enc(fields.labour), enc(fields.equipment), enc(fields.materials), enc(fields.visitors), enc(fields.issues), fields.notes)
        .lastInsertRowid;
    }

    const insItem = db.prepare('INSERT INTO report_items (report_id, activity_id, activity_name, progress_before, progress, remarks) VALUES (?,?,?,?,?,?)');
    const seen = new Set();
    for (const it of rawItems) {
      let act = it.activity_id ? db.prepare('SELECT * FROM activities WHERE id = ? AND project_id = ?').get(it.activity_id, project.id) : null;
      if (!act) {
        const name = String(it.activity_name).trim();
        act = db.prepare('SELECT * FROM activities WHERE project_id = ? AND lower(name) = lower(?)').get(project.id, name);
        if (!act) {
          // Manually entered task not on the programme: add it to the project's activity list.
          const order = db.prepare('SELECT COALESCE(MAX(sort_order),0)+1 m FROM activities WHERE project_id = ?').get(project.id).m;
          const id = db
            .prepare('INSERT INTO activities (project_id, name, section, weight, source, sort_order) VALUES (?,?,?,?,?,?)')
            .run(project.id, name, 'Additional works', defaultWeight(project.id), 'manual', order).lastInsertRowid;
          act = db.prepare('SELECT * FROM activities WHERE id = ?').get(id);
        }
      }
      if (seen.has(act.id)) continue;
      seen.add(act.id);
      // Quality: on projects that require it, a task can't reach 100% until its inspection has passed.
      const blocked = clampPct(it.progress) >= 100 ? inspectionBlock(project.id, act.id) : null;
      if (blocked) throw new HttpError(400, `${act.name}: ${blocked}`);
      insItem.run(rid, act.id, act.name, progressBefore(act.id, project.id, date, rid), clampPct(it.progress), String(it.remarks || '').trim() || null);
    }

    if (removePhotos.length) {
      for (const pid of removePhotos) {
        const ph = db.prepare('SELECT * FROM photos WHERE id = ? AND report_id = ?').get(pid, rid);
        if (ph) {
          db.prepare('DELETE FROM photos WHERE id = ?').run(pid);
          fs.rm(path.join(UPLOAD_DIR, ph.filename), { force: true }, () => {});
        }
      }
    }
    for (const [idx, f] of (req.files || []).entries()) {
      const m = cleanPhotoMeta(photoMeta[idx] || {});
      db.prepare("INSERT INTO photos (report_id, filename, original_name, caption, taken_at, photo_lat, photo_lng, device_lat, device_lng, device_acc, added_at) VALUES (?,?,?,?,?,?,?,?,?,?,datetime('now'))").run(
        rid, f.filename, f.originalname, String(captions[idx] || '').trim() || null, m.taken_at, m.photo_lat, m.photo_lng, m.device_lat, m.device_lng, m.device_acc
      );
    }
    refreshProject(project.id);
    return rid;
  });

  // Any change to a signed report voids its signatures; the person saving can sign it again.
  if (existingId) voidSignatures('daily_report', reportId, 'Report changed after it was signed');
  if (data.sign) signDoc(req, { type: 'daily_report', id: reportId, slot: 'prepared', signer });
  // Narrative summary (AI when available, template otherwise).
  const { report, items, registers } = loadReport(req, reportId);
  const prev = db.prepare('SELECT overall_progress FROM reports WHERE project_id = ? AND report_date < ? ORDER BY report_date DESC LIMIT 1').get(project.id, date);
  const ctx = { project, report, items, registers, overall: report.overall_progress, previousOverall: prev?.overall_progress ?? null };
  let summary, source = 'template', aiError = null;
  if (aiFor(req, 'summaries') && data.ai_summary !== false) {
    try {
      summary = await generateReportSummary(ctx);
      source = 'ai';
    } catch (e) {
      aiError = describeAIError(e);
      console.warn('AI summary failed:', aiError);
    }
  }
  if (!summary) summary = templateSummary(ctx);
  db.prepare('UPDATE reports SET summary = ?, summary_source = ? WHERE id = ?').run(summary, source, reportId);
  notifyReportSaved({
    project,
    report: { ...report, id: reportId },
    byUser: req.user,
    isNew: !existingId,
    previousIssues,
    overall: computeOverall(project.id),
    previousOverall: prev?.overall_progress ?? null,
    planned: plannedOverall(listActivities(project.id)),
  });
  res.status(existingId ? 200 : 201).json({ ...loadReport(req, reportId), ai_error: aiError });
}

app.post('/api/projects/:id/reports', photoUpload.array('photos', 30), wrap((req, res) => saveReport(req, res, null)));
app.put('/api/reports/:rid', photoUpload.array('photos', 30), wrap((req, res) => saveReport(req, res, Number(req.params.rid))));

app.get('/api/reports/:rid', (req, res) => {
  const data = loadReport(req, req.params.rid);
  const project = getProject(req, data.report.project_id);
  res.json({ ...data, project: { ...project, my_role: isProjectAdmin(req, project.id) ? 'admin' : 'member' }, portal_shared: Boolean(portalSettings(project).daily_reports) });
});

app.delete('/api/reports/:rid', (req, res) => {
  const { report, photos } = loadReport(req, req.params.rid);
  db.prepare('DELETE FROM reports WHERE id = ?').run(report.id);
  db.prepare("DELETE FROM report_comments WHERE doc_type = 'daily_report' AND doc_id = ?").run(report.id);
  for (const p of photos) fs.rm(path.join(UPLOAD_DIR, p.filename), { force: true }, () => {});
  refreshProject(report.project_id);
  res.json({ ok: true });
});

// The client portal renders shared daily reports with the same PDF.
setDailyReportRenderer((rid, project, branding, res, inline) => {
  const data = loadReportData(rid);
  const safe = (project.code || project.name).replace(/[^\w-]+/g, '_').slice(0, 40);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${safe}_Daily_Report_${data.report.report_date}.pdf"`);
  renderReportPdf({ project, ...data, branding }, res);
});

app.get('/api/reports/:rid/pdf', (req, res) => {
  const data = loadReport(req, req.params.rid);
  const project = getProject(req, data.report.project_id);
  const safe = (project.code || project.name).replace(/[^\w-]+/g, '_').slice(0, 40);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="${safe}_Daily_Report_${data.report.report_date}.pdf"`);
  const branding = brandingForProject(project);
  renderReportPdf({ project, ...data, branding }, res);
});

app.post(
  '/api/reports/:rid/summary',
  wrap(async (req, res) => {
    const { report, items, registers } = loadReport(req, req.params.rid);
    const project = getProject(req, report.project_id);
    requireAI(req, 'summaries');
    const prev = db.prepare('SELECT overall_progress FROM reports WHERE project_id = ? AND report_date < ? ORDER BY report_date DESC LIMIT 1').get(project.id, report.report_date);
    try {
      const summary = await generateReportSummary({ project, report, items, registers, overall: report.overall_progress, previousOverall: prev?.overall_progress ?? null });
      db.prepare("UPDATE reports SET summary = ?, summary_source = 'ai' WHERE id = ?").run(summary, report.id);
      const voided = voidSignatures('daily_report', report.id, 'Summary rewritten after the report was signed');
      res.json({ summary, signatures_voided: voided });
    } catch (e) {
      throw new HttpError(502, describeAIError(e));
    }
  })
);

// Sign a saved daily report: whoever prepared it ("prepared"), or a company admin as having checked it ("checked").
app.post('/api/reports/:rid/sign', (req, res) => {
  const { report } = loadReport(req, req.params.rid);
  const slot = req.body?.slot === 'checked' ? 'checked' : 'prepared';
  if (slot === 'checked' && !isProjectAdmin(req, report.project_id)) throw new HttpError(403, 'Only admins can sign a report as checked.');
  const signer = userSigner(req, slot === 'checked' ? null : 'Site team');
  requireSaved(signer);
  signDoc(req, { type: 'daily_report', id: report.id, slot, signer });
  res.json({ signatures: signaturesPublic('daily_report', report.id) });
});
app.delete('/api/reports/:rid/sign/:slot', (req, res) => {
  const { report } = loadReport(req, req.params.rid);
  const sig = signaturesFor('daily_report', report.id)[req.params.slot];
  if (!sig) throw new HttpError(404, 'Not signed.');
  if (!isProjectAdmin(req, report.project_id) && !(sig.kind === 'user' && db.prepare("SELECT 1 FROM doc_signatures WHERE doc_type = 'daily_report' AND doc_id = ? AND slot = ? AND signer_id = ? AND voided_at IS NULL").get(report.id, req.params.slot, req.user.id))) throw new HttpError(403, 'Only the signer or an admin can remove this signature.');
  voidSignatures('daily_report', report.id, `Signature removed by ${req.user.name}`, [req.params.slot]);
  res.json({ signatures: signaturesPublic('daily_report', report.id) });
});

// ------------------------------------------------------------------ Company branding (logo + colour on PDFs)

const requireAdminRole = (req) => {
  if (req.user.role !== 'admin') throw new HttpError(403, 'Only company admins can change company settings.');
};

app.get('/api/company/logo', (req, res) => {
  if (!req.company.logo_filename) throw new HttpError(404, 'No logo');
  res.set('Cache-Control', 'private, max-age=86400');
  res.sendFile(path.join(UPLOAD_DIR, req.company.logo_filename));
});

app.put('/api/company', (req, res) => {
  requireAdminRole(req);
  const b = req.body || {};
  if (b.name !== undefined) {
    const name = String(b.name).trim();
    if (!name) throw new HttpError(400, 'Company name is required');
    db.prepare('UPDATE companies SET name = ? WHERE id = ?').run(name.slice(0, 120), req.company.id);
  }
  if (b.primary_color !== undefined) {
    const c = b.primary_color ? String(b.primary_color).trim() : null;
    if (c && !HEX.test(c)) throw new HttpError(400, 'Colour must be a hex value like #1F5FA8');
    db.prepare('UPDATE companies SET primary_color = ? WHERE id = ?').run(c ? c.toLowerCase() : null, req.company.id);
  }
  if (b.country !== undefined) setCompanyCountry(req.company.id, String(b.country || '').toUpperCase());
  res.json({ ok: true });
});

app.post('/api/company/logo', logoUpload.single('logo'), (req, res) => {
  try {
    requireAdminRole(req);
    if (!req.file) throw new HttpError(400, 'Upload a PNG or JPEG image up to 2 MB.');
  } catch (e) {
    if (req.file) fs.rm(req.file.path, { force: true }, () => {});
    throw e;
  }
  const old = req.company.logo_filename;
  db.prepare('UPDATE companies SET logo_filename = ? WHERE id = ?').run(req.file.filename, req.company.id);
  if (old) fs.rm(path.join(UPLOAD_DIR, old), { force: true }, () => {});
  res.json({ ok: true, logo_version: req.file.filename });
});

app.delete('/api/company/logo', (req, res) => {
  requireAdminRole(req);
  const old = req.company.logo_filename;
  db.prepare('UPDATE companies SET logo_filename = NULL WHERE id = ?').run(req.company.id);
  if (old) fs.rm(path.join(UPLOAD_DIR, old), { force: true }, () => {});
  res.json({ ok: true });
});

// ------------------------------------------------------------------ AI assistants

app.post(
  '/api/projects/:id/ai/parse-notes',
  wrap(async (req, res) => {
    const p = getProject(req, req.params.id);
    requireAI(req, 'notes');
    const notes = String(req.body?.notes || '').trim();
    if (!notes) throw new HttpError(400, 'Type or paste your site notes first');
    const date = req.body?.date || today();
    const activities = db.prepare('SELECT id, code, name, section, progress FROM activities WHERE project_id = ? ORDER BY sort_order, id').all(p.id);
    try {
      const out = await parseSiteNotes({ notes, activities, date });
      const ids = new Set(activities.map((a) => a.id));
      out.activities = out.activities.map((a) => ({ ...a, activity_id: ids.has(a.activity_id) ? a.activity_id : null }));
      res.json(out);
    } catch (e) {
      throw new HttpError(502, describeAIError(e));
    }
  })
);

app.post(
  '/api/projects/:id/ai/insights',
  wrap(async (req, res) => {
    const p = getProject(req, req.params.id);
    requireAI(req, 'insights');
    const activities = listActivities(p.id);
    const reports = db.prepare('SELECT * FROM reports WHERE project_id = ? ORDER BY report_date DESC LIMIT 14').all(p.id).map(decodeReport).reverse();
    if (!reports.length) throw new HttpError(400, 'Submit at least one daily report first.');
    try {
      res.json(await generateInsights({ project: p, activities, reports, overall: computeOverall(p.id), planned: plannedOverall(activities) }));
    } catch (e) {
      throw new HttpError(502, describeAIError(e));
    }
  })
);

// ------------------------------------------------------------------ Attendance register

app.use('/api', programmeGenRouter);
app.use('/api', progressReportsRouter);
app.use('/api', portalAdminRouter);
app.use('/api', pmRouter);
app.use('/api/admin/pm-services', pmAdminRouter);
app.use('/api/service-queue', serviceQueueRouter);
app.use('/api', addonsRouter);
app.use('/api/admin/addons', addonsAdminRouter);
app.use('/api', attendanceRouter);
app.use('/api', materialsRouter);
app.use('/api', costsRouter);
app.use('/api', variationsRouter);
app.use('/api', risksRouter);
app.use('/api', qualityRouter);
app.use('/api', commsRouter);
app.use('/api', meetingsRouter);
app.use('/api', instructionsRouter);
app.use('/api', commentsRouter);
signatureRoutes(signaturesRouter, (req) => (req.user ? { kind: 'user', id: req.user.id } : null));
app.use('/api', signaturesRouter);
app.use('/api/push', pushRouter);
app.use('/api/admin/demo-requests', demoAdminRouter);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// ------------------------------------------------------------------ Static

app.get('/uploads/:file', (req, res) => {
  const photo = photoForCompany(req, req.params.file);
  if (!photo) throw new HttpError(404, 'Not found');
  res.set('Cache-Control', 'private, max-age=604800');
  res.sendFile(path.join(UPLOAD_DIR, photo.filename));
});
// ------------------------------------------------------------------ Public homepage
// Visitors who aren't logged in see the homepage at "/"; logged-in users get the app.
// "/home" always shows the homepage. APP_ORIGIN prefixes its links when the app lives on another domain.
const siteUrl = (process.env.HOMEPAGE_URL || process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
const landingHtml = {}; // one per region (see pageRegion)
const landing = (region) =>
  (landingHtml[region] ??= renderLanding({
    region,
    appOrigin: (process.env.APP_ORIGIN || '').replace(/\/+$/, ''),
    whatsapp: process.env.CONTACT_WHATSAPP || '',
    businessName: process.env.LEGAL_BUSINESS_NAME || 'Proj4D',
    contactEmail: process.env.CONTACT_EMAIL || process.env.LEGAL_CONTACT_EMAIL || '',
    canonical: siteUrl,
  }));
const sendLanding = (req, res) => {
  res.set('Cache-Control', 'no-cache').set('Vary', 'Cookie').type('html').send(landing(pageRegion(req)));
};
app.get('/home', sendLanding);
// Plans and pricing: rendered per request so price changes in Platform admin show straight away.
app.get('/pricing', (req, res) => {
  res.set('Cache-Control', 'no-cache').set('Vary', 'Cookie').type('html').send(
    renderPricing({
      region: pageRegion(req),
      appOrigin: (process.env.APP_ORIGIN || '').replace(/\/+$/, ''),
      businessName: process.env.LEGAL_BUSINESS_NAME || 'Proj4D',
      canonical: siteUrl,
      plans: Object.values(PLANS).sort((a, b) => a.rank - b.rank),
      prices: priceList(),
      trialDays: TRIAL_DAYS,
      founding: { prices: foundingPriceList(), places: foundingPlaces(), months: FOUNDING_MONTHS },
    })
  );
});
app.get('/robots.txt', (_req, res) => {
  res.type('text/plain').send(`User-agent: *\nAllow: /$\nAllow: /home\nAllow: /pricing\nAllow: /terms\nAllow: /privacy\nDisallow: /api/\nDisallow: /uploads/\nDisallow: /projects/\nDisallow: /reports/\n${siteUrl ? `Sitemap: ${siteUrl}/sitemap.xml\n` : ''}`);
});
app.get('/sitemap.xml', (_req, res) => {
  const base = siteUrl || '';
  const urls = ['/', '/pricing', '/signup', '/terms', '/privacy'].map((u) => `<url><loc>${base}${u}</loc></url>`).join('');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`);
});

const dist = path.resolve('dist');
if (fs.existsSync(dist)) {
  app.get('/', (req, res, next) => (req.user ? next() : sendLanding(req, res)));
  app.use(
    express.static(dist, {
      index: false, // "/" is handled above (homepage or app)
      setHeaders: (res, file) => {
        const name = path.basename(file);
        if (name === 'sw.js' || name === 'index.html' || name.endsWith('.webmanifest')) {
          // Always check for a newer version so installed apps update straight away.
          res.setHeader('Cache-Control', 'no-cache');
        } else if (file.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); // file names change every release
        }
        if (name === 'sw.js') res.setHeader('Service-Worker-Allowed', '/');
      },
    })
  );
  app.get(/^\/(?!api|uploads).*/, (req, res) => {
    // A missing file (e.g. an old /assets/… name during a deploy) must be a real 404, never the app page:
    // otherwise the browser and the offline cache would treat HTML as the stylesheet or script.
    if (/\.[a-z0-9]{2,5}$/i.test(req.path)) return res.status(404).type('text/plain').send('Not found');
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(dist, 'index.html'));
  });
}

app.use((err, _req, res, _next) => {
  const status = err.status || (err instanceof multer.MulterError ? 400 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 && !err.status ? 'Something went wrong on the server.' : err.message, ...(err.code ? { code: err.code } : {}) });
});

const PORT = Number(process.env.PORT) || 3001;
startReminderScheduler();
startServiceChecks();
setTimeout(() => repriceServices().catch((e) => console.error('Repricing failed:', e.message)), 8000).unref();
startDiskWatch();
app.listen(PORT, () => console.log(`Proj4D API on http://localhost:${PORT}  (AI ${aiEnabled() ? 'enabled' : 'disabled – set ANTHROPIC_API_KEY to enable'})`));
