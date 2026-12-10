// Push notifications: device subscriptions, per-user preferences, event alerts and timed reminders.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import * as webpush from 'web-push';
import { db, DATA_DIR, memberOnProject } from './db.js';

db.exec(`
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device TEXT,
  failures INTEGER NOT NULL DEFAULT 0,
  last_success TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS notification_prefs (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  prefs TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notification_log (
  key TEXT PRIMARY KEY,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id);
`);

// ------------------------------------------------------------------ keys (VAPID)
// From VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY if set; otherwise generated once and kept on the data disk,
// so subscriptions stay valid across deploys without anyone handling the secret.
function loadKeys() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  }
  const file = path.join(DATA_DIR, 'vapid.json');
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    const keys = webpush.generateVAPIDKeys();
    fs.writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
    return keys;
  }
}
const KEYS = loadKeys();
const SUBJECT =
  process.env.VAPID_SUBJECT ||
  (process.env.PLATFORM_ADMIN_EMAIL ? `mailto:${process.env.PLATFORM_ADMIN_EMAIL}` : null) ||
  [process.env.APP_URL, process.env.RENDER_EXTERNAL_URL].find((u) => /^https:\/\//.test(u || '')) || // web-push accepts only https: or mailto:
  'mailto:admin@example.com';
webpush.setVapidDetails(SUBJECT, KEYS.publicKey, KEYS.privateKey);

// ------------------------------------------------------------------ preferences

export const TYPES = {
  register_reminder: 'Attendance register reminder',
  report_reminder: 'Daily report reminder',
  register_submitted: 'Attendance register submitted',
  report_submitted: 'Daily report submitted',
  high_issue: 'High-severity site issue',
  low_stock: 'Low stock',
  behind: 'Behind schedule',
  cost_alert: 'Cost alerts (over budget, cost ahead of work)',
  risk_alert: 'Risk reminders (reviews due, overdue actions, weekly summary)',
  quality_alert: 'Quality (hold point decisions, snags to verify, overdue snags)',
  rfi_alert: 'RFIs and meetings (answers received, overdue RFIs, your meeting actions)',
  portal_change: 'Client portal sharing changes (admins only)',
};

function defaultPrefs(role) {
  const admin = role === 'admin';
  return {
    types: {
      register_reminder: true,
      report_reminder: true,
      register_submitted: admin,
      report_submitted: admin,
      high_issue: true,
      low_stock: true,
      behind: admin,
      cost_alert: admin,
      risk_alert: true,
      quality_alert: true,
      rfi_alert: true,
      portal_change: admin,
    },
    register_time: '08:00',
    report_time: '17:00',
    behind_points: 10,
    workdays: [1, 2, 3, 4, 5, 6], // Mon–Sat (0 = Sunday)
    timezone: 'UTC',
  };
}

export function getPrefs(user) {
  const row = db.prepare('SELECT prefs FROM notification_prefs WHERE user_id = ?').get(user.id);
  const base = defaultPrefs(user.role);
  if (!row) return base;
  try {
    const p = JSON.parse(row.prefs);
    return { ...base, ...p, types: { ...base.types, ...(p.types || {}) } };
  } catch {
    return base;
  }
}

function savePrefs(userId, prefs) {
  db.prepare('INSERT INTO notification_prefs (user_id, prefs) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET prefs = excluded.prefs').run(userId, JSON.stringify(prefs));
}

const validTz = (tz) => {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

// ------------------------------------------------------------------ sending

function once(key) {
  try {
    db.prepare('INSERT INTO notification_log (key) VALUES (?)').run(key);
    return true; // first time
  } catch {
    return false; // already sent
  }
}

/** Sends a notification to every device of a user. Resolves to the number of devices reached. */
export async function sendToUser(userId, payload, { ttl = 6 * 3600, companyId } = {}) {
  // People can belong to several companies: the link switches them to the right one before opening the page.
  if (companyId && payload.url) payload = { ...payload, url: `/go?c=${companyId}&to=${encodeURIComponent(payload.url)}` };
  const subs = db.prepare('SELECT * FROM push_subscriptions WHERE user_id = ?').all(userId);
  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: ttl, urgency: payload.urgency || 'normal' });
        db.prepare("UPDATE push_subscriptions SET failures = 0, last_success = datetime('now') WHERE id = ?").run(s.id);
        sent++;
      } catch (e) {
        // 404/410: the device unsubscribed or the app was removed. Other errors: retry next time, give up after 10.
        if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(s.id);
        else {
          db.prepare('UPDATE push_subscriptions SET failures = failures + 1 WHERE id = ?').run(s.id);
          db.prepare('DELETE FROM push_subscriptions WHERE id = ? AND failures >= 10').run(s.id);
          console.warn(`Push to subscription ${s.id} failed: ${e.statusCode || ''} ${e.message}`);
        }
      }
    })
  );
  return sent;
}

/**
 * Users of the project's company who may open the project, have notifications on for `type` and at least one device
 * (optionally excluding one user).
 */
function recipients(project, type, excludeUserId) {
  return db
    .prepare(
      `SELECT u.* FROM company_members m JOIN users u ON u.id = m.user_id JOIN companies c ON c.id = m.company_id
       WHERE m.company_id = ? AND m.status = 'active' AND c.status = 'active' AND u.id != ? AND ${memberOnProject('m')}
         AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = u.id)`
    )
    .all(project.company_id, excludeUserId ?? -1, project.id)
    .map((u) => ({ ...u, prefs: getPrefs(u) }))
    .filter((u) => u.prefs.types[type]);
}

const fire = (promise) => promise.catch((e) => console.warn('Notification failed:', e.message));
const projectLabel = (p) => p.name;
const shortDate = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

// ------------------------------------------------------------------ event alerts (called from the API)

export function notifyRegisterSubmitted({ project, date, summary, byUser }) {
  fire(
    (async () => {
      if (!once(`regsub:${project.id}:${date}`)) return;
      const names = summary.absentees.slice(0, 3).map((a) => a.name.split(' ')[0] + (a.name.includes(' ') ? ` ${a.name.split(' ').slice(-1)[0][0]}.` : ''));
      const body = `${summary.present} present · ${summary.late} late · ${summary.absent} absent${names.length ? ` (${names.join(', ')}${summary.absentees.length > 3 ? '…' : ''})` : ''} · ${shortDate(date)}, by ${byUser.name}`;
      for (const u of recipients(project, 'register_submitted', byUser.id)) {
        await sendToUser(u.id, { title: `Attendance taken – ${projectLabel(project)}`, body, url: `/projects/${project.id}/attendance?date=${date}`, tag: `regsub-${project.id}-${date}` }, { companyId: project.company_id });
      }
    })()
  );
}

export function notifyReportSaved({ project, report, byUser, isNew, previousIssues = [], overall, previousOverall, planned }) {
  fire(
    (async () => {
      const url = `/reports/${report.id}`;
      if (isNew) {
        const delta = previousOverall != null ? Math.round((overall - previousOverall) * 10) / 10 : null;
        const body = `${shortDate(report.report_date)} · by ${byUser.name} · overall progress ${overall}%${delta != null ? ` (${delta >= 0 ? '+' : ''}${delta}%)` : ''}`;
        for (const u of recipients(project, 'report_submitted', byUser.id)) {
          await sendToUser(u.id, { title: `Daily report filed – ${projectLabel(project)}`, body, url, tag: `report-${report.id}` }, { companyId: project.company_id });
        }
      }
      // New high-severity issues (on edits, only ones that weren't there before)
      const key = (i) => `${i.category}|${i.description}`.toLowerCase();
      const before = new Set(previousIssues.filter((i) => i.severity === 'High').map(key));
      const fresh = (report.issues || []).filter((i) => i.severity === 'High' && !before.has(key(i)));
      if (fresh.length) {
        const body = fresh.map((i) => `${i.category}: ${i.description}${i.action ? ` – ${i.action}` : ''}`).join('\n');
        for (const u of recipients(project, 'high_issue', byUser.id)) {
          await sendToUser(u.id, { title: `⚠ High-severity issue – ${projectLabel(project)}`, body, url, tag: `issue-${report.id}-${fresh.length}`, urgency: 'high' }, { ttl: 24 * 3600, companyId: project.company_id });
        }
      }
      // Behind schedule (each person's own threshold; at most once a week per project)
      if (planned != null && overall != null) {
        const gap = Math.round((planned - overall) * 10) / 10;
        if (gap > 0) {
          const week = Math.floor(Date.now() / (7 * 86400000));
          for (const u of recipients(project, 'behind', null)) {
            if (gap < (Number(u.prefs.behind_points) || 10)) continue;
            if (!once(`behind:${u.id}:${project.id}:${week}`)) continue;
            await sendToUser(u.id, {
              title: `Behind schedule – ${projectLabel(project)}`,
              body: `${overall}% complete vs ${planned}% planned for today (${gap} points behind).`,
              url: `/projects/${project.id}`,
              tag: `behind-${project.id}`,
            });
          }
        }
      }
    })()
  );
}

/** Quality notices: to one person (userId), or to the company's admins when omitted. Each key once per person. */
export function notifyQuality({ project, userId = null, key, title, body, url }) {
  fire(
    (async () => {
      const admins = new Set(
        db.prepare("SELECT user_id FROM company_members WHERE company_id = ? AND role = 'admin' AND status = 'active'").all(project.company_id).map((r) => r.user_id)
      );
      for (const u of recipients(project, 'quality_alert', null)) {
        if (userId ? u.id !== userId : !admins.has(u.id)) continue;
        if (!once(`${key}:${u.id}`)) continue;
        await sendToUser(u.id, { title, body, url: url || `/projects/${project.id}/quality`, tag: key }, { companyId: project.company_id });
      }
    })()
  );
}

/** RFI notices (answers received, overdue RFIs): to whoever raised the RFI (userId) plus the company's admins. Each key once per person. */
export function notifyComms({ project, userId = null, key, title, body, url }) {
  fire(
    (async () => {
      const admins = new Set(
        db.prepare("SELECT user_id FROM company_members WHERE company_id = ? AND role = 'admin' AND status = 'active'").all(project.company_id).map((r) => r.user_id)
      );
      for (const u of recipients(project, 'rfi_alert', null)) {
        if (!admins.has(u.id) && u.id !== userId) continue;
        if (!once(`${key}:${u.id}`)) continue;
        await sendToUser(u.id, { title, body, url: url || `/projects/${project.id}/communication`, tag: key }, { companyId: project.company_id });
      }
    })()
  );
}

/** A notice to one team member (e.g. a meeting action they own). Each key once. */
export function notifyMember({ project, userId, key, title, body, url }) {
  fire(
    (async () => {
      for (const u of recipients(project, 'rfi_alert', null)) {
        if (u.id !== userId || !once(`${key}:${u.id}`)) continue;
        await sendToUser(u.id, { title, body, url: url || `/projects/${project.id}/communication?tab=actions`, tag: key }, { companyId: project.company_id });
      }
    })()
  );
}

/** Risk reminders: to one person (an owner), or to the company's admins when `userId` is omitted. Each key once per person. */
export function notifyRisk({ project, userId = null, key, title, body, url }) {
  fire(
    (async () => {
      const admins = new Set(
        db.prepare("SELECT user_id FROM company_members WHERE company_id = ? AND role = 'admin' AND status = 'active'").all(project.company_id).map((r) => r.user_id)
      );
      for (const u of recipients(project, 'risk_alert', null)) {
        if (userId ? u.id !== userId : !admins.has(u.id)) continue;
        if (!once(`${key}:${u.id}`)) continue;
        await sendToUser(u.id, { title, body, url: url || `/projects/${project.id}/risks`, tag: key }, { companyId: project.company_id });
      }
    })()
  );
}

/**
 * What a project shares in the client portal changed. Admins only (not the person who changed it). Each checkbox saves
 * on its own, so one person's changes to a project are gathered and sent as one notification a minute after their last
 * change, listing the net result (switching something off and on again cancels out).
 */
export const PORTAL_PUSH_DELAY_MS = 60000;
const portalPending = new Map();
export function notifyPortalSettingsChanged({ project, byUser, before, after, labels }) {
  const key = `${project.id}:${byUser.id}`;
  const cur = portalPending.get(key);
  if (cur) clearTimeout(cur.timer);
  const entry = { before: cur ? cur.before : before, after, project, byUser, labels };
  entry.timer = setTimeout(() => {
    portalPending.delete(key);
    const on = Object.keys(entry.after).filter((k) => entry.after[k] && !entry.before[k]).map((k) => entry.labels[k] || k);
    const off = Object.keys(entry.after).filter((k) => !entry.after[k] && entry.before[k]).map((k) => entry.labels[k] || k);
    if (!on.length && !off.length) return;
    const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a.at(-1)}` : a[0]).toLowerCase();
    const parts = [on.length ? `now shares ${list(on)}` : '', off.length ? `stopped sharing ${list(off)}` : ''].filter(Boolean);
    const body = `${byUser.name} ${parts.join('; ')}.`;
    fire(
      (async () => {
        const admins = new Set(
          db.prepare("SELECT user_id FROM company_members WHERE company_id = ? AND role = 'admin' AND status = 'active'").all(project.company_id).map((r) => r.user_id)
        );
        for (const u of recipients(project, 'portal_change', byUser.id)) {
          if (!admins.has(u.id)) continue;
          await sendToUser(u.id, { title: `Client portal: ${projectLabel(project)}`, body, url: `/projects/${project.id}/clients`, tag: `portal-settings:${project.id}:${byUser.id}` }, { companyId: project.company_id });
        }
      })()
    );
  }, PORTAL_PUSH_DELAY_MS);
  entry.timer.unref?.();
  portalPending.set(key, entry);
}

/** Cost alerts go to the company's admins only (members don't see costs). Each `key` is sent once per person. */
export function notifyCostAlert({ project, key, byUser, title, body }) {
  fire(
    (async () => {
      const admins = new Set(
        db.prepare("SELECT user_id FROM company_members WHERE company_id = ? AND role = 'admin' AND status = 'active'").all(project.company_id).map((r) => r.user_id)
      );
      for (const u of recipients(project, 'cost_alert', null)) {
        if (!admins.has(u.id) || !once(`${key}:${u.id}`)) continue;
        await sendToUser(u.id, { title, body, url: `/projects/${project.id}/costs`, tag: key }, { companyId: project.company_id });
      }
    })()
  );
}

export function notifyLowStock({ project, material, stock, byUser }) {
  fire(
    (async () => {
      const today = new Date().toISOString().slice(0, 10);
      const body =
        stock < 0
          ? `${project.name}: recorded stock is ${stock} ${material.unit}. Check that all deliveries are recorded.`
          : `${project.name}: ${stock} ${material.unit} left${material.reorder_level != null ? ` (reorder at ${material.reorder_level})` : ''}.`;
      for (const u of recipients(project, 'low_stock', byUser?.id)) {
        if (!once(`low:${u.id}:${material.id}:${today}`)) continue;
        await sendToUser(u.id, { title: `Low stock – ${material.name}`, body, url: `/projects/${project.id}/materials`, tag: `low-${material.id}` }, { companyId: project.company_id });
      }
    })()
  );
}

// ------------------------------------------------------------------ timed reminders

/** Local date/time parts for a time zone. */
function localNow(tz, now) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' })
      .formatToParts(now)
      .map((p) => [p.type, p.value])
  );
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute), weekday };
}
const toMinutes = (hhmm) => {
  const [h, m] = String(hhmm || '').split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
};
const REMINDER_WINDOW = 4 * 60; // still send up to 4 hours late (e.g. after a server restart)

/** The company's running projects that this member may open (`u` from runReminders). */
function activeProjects(u, date) {
  const selected = u.member_role !== 'admin' && u.project_access === 'selected';
  return db
    .prepare(
      `SELECT * FROM projects WHERE company_id = ? AND deleted_at IS NULL
         AND (start_date IS NULL OR start_date <= ?)
         AND (end_date IS NULL OR end_date >= date(?, '-14 days'))
         AND (? = 0 OR id IN (SELECT project_id FROM member_projects WHERE company_id = ? AND user_id = ?))
       ORDER BY name`
    )
    .all(u.member_company, date, date, selected ? 1 : 0, u.member_company, u.id);
}

/** Checks every user's reminder times; safe to call every minute. Returns the number of notifications sent. */
export async function runReminders(now = new Date()) {
  let sent = 0;
  const users = db
    .prepare(
      `SELECT u.*, m.company_id AS member_company, m.role AS member_role, m.project_access FROM company_members m JOIN users u ON u.id = m.user_id JOIN companies c ON c.id = m.company_id
       WHERE m.status = 'active' AND c.status = 'active' AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = u.id)`
    )
    .all();
  for (const u of users) {
    const prefs = getPrefs(u);
    const tz = validTz(prefs.timezone) ? prefs.timezone : 'UTC';
    const t = localNow(tz, now);
    if (!(prefs.workdays || []).includes(t.weekday)) continue;
    const due = (time) => {
      const m = toMinutes(time);
      return m != null && t.minutes >= m && t.minutes < m + REMINDER_WINDOW;
    };

    if (prefs.types.register_reminder && due(prefs.register_time)) {
      const pending = activeProjects(u, t.date).filter(
        (p) =>
          db.prepare('SELECT 1 FROM workers WHERE project_id = ? AND active = 1 LIMIT 1').get(p.id) &&
          !db.prepare('SELECT 1 FROM attendance_days WHERE project_id = ? AND date = ?').get(p.id, t.date)
      );
      if (pending.length && once(`reg-rem:${u.id}:${u.member_company}:${t.date}`)) {
        const one = pending.length === 1;
        sent += await sendToUser(
          u.id,
          {
            title: one ? `Take today's register – ${pending[0].name}` : `Today's attendance registers`,
            body: one ? "Today's attendance register hasn't been taken yet." : `${pending.length} projects still need today's register: ${pending.map((p) => p.name).join(', ')}.`,
            url: one ? `/projects/${pending[0].id}/attendance` : '/',
            tag: `reg-rem-${u.member_company}-${t.date}`,
          },
          { ttl: 3 * 3600, companyId: u.member_company }
        );
      }
    }

    if (prefs.types.report_reminder && due(prefs.report_time)) {
      const pending = activeProjects(u, t.date).filter(
        (p) =>
          (db.prepare('SELECT 1 FROM activities WHERE project_id = ? LIMIT 1').get(p.id) || db.prepare('SELECT 1 FROM reports WHERE project_id = ? LIMIT 1').get(p.id)) &&
          !db.prepare('SELECT 1 FROM reports WHERE project_id = ? AND report_date = ?').get(p.id, t.date)
      );
      if (pending.length && once(`rep-rem:${u.id}:${u.member_company}:${t.date}`)) {
        const one = pending.length === 1;
        sent += await sendToUser(
          u.id,
          {
            title: one ? `Daily report due – ${pending[0].name}` : 'Daily reports due',
            body: one ? "Today's daily report hasn't been filed yet." : `${pending.length} projects have no report for today: ${pending.map((p) => p.name).join(', ')}.`,
            url: one ? `/projects/${pending[0].id}/reports/new` : '/',
            tag: `rep-rem-${u.member_company}-${t.date}`,
          },
          { ttl: 5 * 3600, companyId: u.member_company }
        );
      }
    }
  }
  db.prepare("DELETE FROM notification_log WHERE created_at < datetime('now', '-60 days')").run();
  return sent;
}

let timer = null;
export function startReminderScheduler() {
  if (timer || (process.env.PROJ4D_REMINDERS || process.env.SITEPULSE_REMINDERS) === 'off') return;
  const tick = () => runReminders().catch((e) => console.warn('Reminder run failed:', e.message));
  setTimeout(tick, 15000).unref();
  timer = setInterval(tick, 60000);
  timer.unref();
}

// ------------------------------------------------------------------ API (mounted under /api/push, login required)

export const pushRouter = express.Router();

pushRouter.get('/config', (req, res) => {
  const devices = db.prepare('SELECT COUNT(*) n FROM push_subscriptions WHERE user_id = ?').get(req.user.id).n;
  res.json({ publicKey: KEYS.publicKey, devices, types: TYPES, prefs: getPrefs(req.user) });
});

pushRouter.post('/subscribe', (req, res) => {
  const { subscription, timezone, device } = req.body || {};
  const endpoint = subscription?.endpoint;
  const keys = subscription?.keys || {};
  if (!/^https:\/\//.test(endpoint || '') || !keys.p256dh || !keys.auth) return res.status(400).json({ error: 'Invalid subscription.' });
  db.prepare(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, device) VALUES (?,?,?,?,?)
     ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device, failures = 0`
  ).run(req.user.id, endpoint, keys.p256dh, keys.auth, String(device || '').slice(0, 120) || null);
  // Remember the person's time zone for reminders (first device sets it; they can change it later).
  const prefs = getPrefs(req.user);
  if (timezone && validTz(timezone) && (!db.prepare('SELECT 1 FROM notification_prefs WHERE user_id = ?').get(req.user.id) || prefs.timezone === 'UTC')) {
    savePrefs(req.user.id, { ...prefs, timezone });
  }
  res.status(201).json({ ok: true });
});

pushRouter.post('/unsubscribe', (req, res) => {
  const endpoint = req.body?.endpoint;
  if (endpoint) db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').run(endpoint, req.user.id);
  res.json({ ok: true });
});

pushRouter.put('/prefs', (req, res) => {
  const cur = getPrefs(req.user);
  const b = req.body || {};
  const next = { ...cur };
  if (b.types && typeof b.types === 'object') {
    next.types = { ...cur.types };
    for (const k of Object.keys(TYPES)) if (k in b.types) next.types[k] = Boolean(b.types[k]);
  }
  for (const k of ['register_time', 'report_time']) {
    if (b[k] !== undefined) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(b[k])) return res.status(400).json({ error: 'Times must be HH:MM.' });
      next[k] = b[k];
    }
  }
  if (b.behind_points !== undefined) {
    const n = Number(b.behind_points);
    if (!(n >= 1 && n <= 100)) return res.status(400).json({ error: 'The behind-schedule threshold must be between 1 and 100.' });
    next.behind_points = n;
  }
  if (b.workdays !== undefined) {
    if (!Array.isArray(b.workdays) || b.workdays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return res.status(400).json({ error: 'Invalid working days.' });
    next.workdays = [...new Set(b.workdays)].sort();
  }
  if (b.timezone !== undefined) {
    if (!validTz(b.timezone)) return res.status(400).json({ error: 'Unknown time zone.' });
    next.timezone = b.timezone;
  }
  savePrefs(req.user.id, next);
  res.json({ prefs: next });
});

pushRouter.post('/test', async (req, res) => {
  const n = await sendToUser(req.user.id, { title: 'Proj4D notifications are on', body: `This is a test for ${req.user.name}. You'll get your selected alerts on this device.`, url: '/notifications', tag: 'test' }, { ttl: 600 });
  res.json({ sent: n });
});
