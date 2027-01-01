import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// The file keeps its original name so existing installations keep their data after the rename to Proj4D.
export const db = new DatabaseSync(path.join(DATA_DIR, 'sitepulse.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  code TEXT,
  client TEXT,
  location TEXT,
  contractor TEXT,
  supervisor TEXT,
  start_date TEXT,
  end_date TEXT,
  description TEXT,
  programme_file TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  code TEXT,
  name TEXT NOT NULL,
  section TEXT,
  start_date TEXT,
  end_date TEXT,
  weight REAL NOT NULL DEFAULT 1,
  progress REAL NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'programme',
  sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  report_date TEXT NOT NULL,
  supervisor TEXT,
  weather TEXT,        -- JSON {condition, temp_high, temp_low, rainfall, wind, impact, hours_lost}
  labour TEXT,         -- JSON [{trade, count}]
  equipment TEXT,      -- JSON [{name, count, status}]
  materials TEXT,      -- JSON [{material, quantity, supplier, notes}]
  visitors TEXT,       -- JSON [{name, organisation, purpose, time}]
  issues TEXT,         -- JSON [{category, description, severity, action}]
  notes TEXT,
  summary TEXT,
  summary_source TEXT,
  overall_progress REAL,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(project_id, report_date)
);

CREATE TABLE IF NOT EXISTS report_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  activity_id INTEGER REFERENCES activities(id) ON DELETE SET NULL,
  activity_name TEXT NOT NULL,
  progress_before REAL,
  progress REAL NOT NULL,
  remarks TEXT
);

CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  original_name TEXT,
  caption TEXT
);

-- Remote project management team (Business add-on): one row per request; 'active' grants the platform
-- company's team access to that project until current_period_end.
CREATE TABLE IF NOT EXISTS pm_services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested',  -- requested | approved | active | cancelled | ended | declined
  notes TEXT,
  contact_phone TEXT,
  requested_by TEXT,
  requested_by_email TEXT,
  requested_at TEXT DEFAULT (datetime('now')),
  decided_at TEXT,
  admin_message TEXT,
  currency TEXT,
  paystack_plan_code TEXT,
  paystack_subscription_code TEXT,
  paystack_email_token TEXT,
  paystack_customer_code TEXT,
  subscription_status TEXT,
  current_period_end TEXT,
  activated_at TEXT,
  cancelled_at TEXT,
  amount REAL                    -- monthly price of paystack_plan_code
);
CREATE INDEX IF NOT EXISTS idx_pm_services_project ON pm_services(project_id);

CREATE INDEX IF NOT EXISTS idx_act_project ON activities(project_id);
CREATE INDEX IF NOT EXISTS idx_rep_project ON reports(project_id, report_date);
CREATE INDEX IF NOT EXISTS idx_items_report ON report_items(report_id);
`);

// Deleted projects stay restorable for 90 days (see retention.js), then everything about them is removed.
{
  const cols = db.prepare('PRAGMA table_info(projects)').all().map((c) => c.name);
  if (!cols.includes('deleted_at')) db.exec('ALTER TABLE projects ADD COLUMN deleted_at TEXT');
  if (!cols.includes('deleted_by')) db.exec('ALTER TABLE projects ADD COLUMN deleted_by TEXT');
  if (!cols.includes('removal_warned_at')) db.exec('ALTER TABLE projects ADD COLUMN removal_warned_at TEXT'); // admins warned 7 days before removal
}
// The monthly price of each PM team service's Paystack plan (the price depends on the company's plan).
if (!db.prepare('PRAGMA table_info(pm_services)').all().some((c) => c.name === 'amount')) db.exec('ALTER TABLE pm_services ADD COLUMN amount REAL');
// Done-for-you services share pm_services: service_type pm | reports | reports_valuations; reviewer_user_id is the
// platform team member assigned to it (only they and the platform admin can open the project while one is set).
{
  const cols = db.prepare('PRAGMA table_info(pm_services)').all().map((c) => c.name);
  if (!cols.includes('service_type')) db.exec("ALTER TABLE pm_services ADD COLUMN service_type TEXT NOT NULL DEFAULT 'pm'");
  if (!cols.includes('reviewer_user_id')) db.exec('ALTER TABLE pm_services ADD COLUMN reviewer_user_id INTEGER');
  if (!cols.includes('quote_amount')) db.exec('ALTER TABLE pm_services ADD COLUMN quote_amount REAL'); // quoted services (owner monitoring)
  if (!cols.includes('quote_currency')) db.exec('ALTER TABLE pm_services ADD COLUMN quote_currency TEXT');
  if (!cols.includes('consent_by')) db.exec('ALTER TABLE pm_services ADD COLUMN consent_by TEXT'); // owner monitoring: the contractor admin who agreed
  if (!cols.includes('consent_at')) db.exec('ALTER TABLE pm_services ADD COLUMN consent_at TEXT'); // ...and when, confirming they will tell their site staff
  if (!cols.includes('payer_client_id')) db.exec('ALTER TABLE pm_services ADD COLUMN payer_client_id INTEGER'); // owner monitoring paid by a client-portal owner
}
// What the platform team viewed or changed in a customer's project (shown to the customer's admins).
db.exec(`
CREATE TABLE IF NOT EXISTS service_access_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  service_id INTEGER,
  user_id INTEGER,
  user_name TEXT,
  method TEXT NOT NULL,
  area TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sal_project ON service_access_log(project_id, at);
`);

// Progress updated straight from the task list (without a daily report).
db.exec(`
CREATE TABLE IF NOT EXISTS progress_updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  date TEXT NOT NULL,            -- the day the progress applies to
  progress REAL NOT NULL,        -- cumulative % complete, like a daily report entry
  note TEXT,
  user_id INTEGER,
  user_name TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pu_project ON progress_updates(project_id, date);
CREATE INDEX IF NOT EXISTS idx_pu_activity ON progress_updates(activity_id);
`);
// When a report was last saved, so that on the same day the most recent change (report or direct update) counts.
if (!db.prepare('PRAGMA table_info(reports)').all().some((c) => c.name === 'updated_at')) db.exec('ALTER TABLE reports ADD COLUMN updated_at TEXT');
// Every progress figure ever entered for a task, from daily reports and direct updates, in one list. Replay it in
// PROGRESS_ORDER: by date, then the time it was entered; the last figure for a task is its progress at that point.
db.exec(`
DROP VIEW IF EXISTS progress_events;
CREATE VIEW progress_events AS
  SELECT r.project_id, ri.activity_id, r.report_date AS date, COALESCE(r.updated_at, r.created_at) AS at, 0 AS kind, ri.id AS seq,
         ri.progress, 'report' AS source, r.id AS ref_id
    FROM report_items ri JOIN reports r ON r.id = ri.report_id WHERE ri.activity_id IS NOT NULL
  UNION ALL
  SELECT project_id, activity_id, date, created_at, 1, id, progress, 'update', id FROM progress_updates;
`);
export const PROGRESS_ORDER = 'date, at, kind, seq';

export const JSON_FIELDS = ['weather', 'labour', 'equipment', 'materials', 'visitors', 'issues'];

export function tx(fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

const plain = (row) => (row ? { ...row } : row);

export function decodeReport(row) {
  if (!row) return row;
  const r = plain(row);
  for (const f of JSON_FIELDS) {
    try {
      r[f] = r[f] ? JSON.parse(r[f]) : f === 'weather' ? {} : [];
    } catch {
      r[f] = f === 'weather' ? {} : [];
    }
  }
  return r;
}

/** Overall progress = duration/weight-weighted average of each activity's cumulative % complete. */
export function computeOverall(projectId) {
  const row = db
    .prepare('SELECT SUM(weight * progress) AS wp, SUM(weight) AS w FROM activities WHERE project_id = ?')
    .get(projectId);
  if (!row || !row.w) return 0;
  return Math.round((row.wp / row.w) * 10) / 10;
}

/** Re-derive every activity's progress: the last figure entered for it (daily report or direct update). */
export function recomputeActivityProgress(projectId) {
  db.prepare('UPDATE activities SET progress = 0 WHERE project_id = ?').run(projectId);
  const events = db.prepare(`SELECT activity_id, progress FROM progress_events WHERE project_id = ? ORDER BY ${PROGRESS_ORDER}`).all(projectId);
  const map = new Map();
  for (const e of events) map.set(e.activity_id, e.progress);
  const upd = db.prepare('UPDATE activities SET progress = ? WHERE id = ? AND project_id = ?');
  for (const [id, p] of map) upd.run(p, id, projectId);
}

/** Overall progress at the end of each date anything was entered: [{date, actual}] (for the progress curve). */
export function progressByDate(projectId) {
  const acts = db.prepare('SELECT id, weight FROM activities WHERE project_id = ?').all(projectId);
  const totalW = acts.reduce((s, a) => s + a.weight, 0);
  const weights = new Map(acts.map((a) => [a.id, a.weight]));
  const events = db.prepare(`SELECT date, activity_id, progress FROM progress_events WHERE project_id = ? ORDER BY ${PROGRESS_ORDER}`).all(projectId);
  const state = new Map();
  const out = [];
  for (let i = 0; i < events.length; i++) {
    state.set(events[i].activity_id, events[i].progress);
    if (i + 1 < events.length && events[i + 1].date === events[i].date) continue;
    let wp = 0;
    for (const [id, p] of state) wp += (weights.get(id) || 0) * p;
    out.push({ date: events[i].date, actual: totalW ? Math.round((wp / totalW) * 10) / 10 : 0 });
  }
  return out;
}

/** Each report keeps the overall progress as it stood at the end of its date. */
export function recomputeReportSnapshots(projectId) {
  const byDate = new Map(progressByDate(projectId).map((d) => [d.date, d.actual]));
  const upd = db.prepare('UPDATE reports SET overall_progress = ? WHERE id = ?');
  for (const r of db.prepare('SELECT id, report_date FROM reports WHERE project_id = ?').all(projectId)) upd.run(byDate.get(r.report_date) ?? 0, r.id);
}

export function refreshProject(projectId) {
  recomputeActivityProgress(projectId);
  recomputeReportSnapshots(projectId);
}

/**
 * SQL condition: the company member row `m` may work on the project given by the one `?` parameter
 * (admins and "all projects" members always; others only on projects they were added to).
 */
export const memberOnProject = (m = 'm') =>
  `(${m}.role = 'admin' OR ${m}.project_access = 'all' OR EXISTS (SELECT 1 FROM member_projects mp WHERE mp.company_id = ${m}.company_id AND mp.user_id = ${m}.user_id AND mp.project_id = ?))`;

/**
 * SQL condition: the company member row `m` administers the project given by the one `?` parameter
 * (global admins on every project; project admins on the projects they were made admin of).
 */
export const adminOnProject = (m = 'm') =>
  `(${m}.role = 'admin' OR EXISTS (SELECT 1 FROM member_projects mp WHERE mp.company_id = ${m}.company_id AND mp.user_id = ${m}.user_id AND mp.project_id = ? AND mp.role = 'admin'))`;
