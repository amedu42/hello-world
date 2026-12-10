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

/**
 * Re-derive every activity's progress from the reports: an activity's progress is the value
 * entered in the most recent (by report date) daily report that mentions it.
 */
export function recomputeActivityProgress(projectId) {
  db.prepare('UPDATE activities SET progress = 0 WHERE project_id = ?').run(projectId);
  const latest = db
    .prepare(
      `SELECT ri.activity_id, ri.progress FROM report_items ri
       JOIN reports r ON r.id = ri.report_id
       WHERE r.project_id = ? AND ri.activity_id IS NOT NULL
       ORDER BY r.report_date ASC, ri.id ASC`
    )
    .all(projectId);
  const map = new Map();
  for (const l of latest) map.set(l.activity_id, l.progress);
  const upd = db.prepare('UPDATE activities SET progress = ? WHERE id = ?');
  for (const [id, p] of map) upd.run(p, id);
}

/** Overall progress as it stood at the end of each report date (for the progress curve). */
export function recomputeReportSnapshots(projectId) {
  const acts = db.prepare('SELECT id, weight FROM activities WHERE project_id = ?').all(projectId);
  const totalW = acts.reduce((s, a) => s + a.weight, 0);
  const weights = new Map(acts.map((a) => [a.id, a.weight]));
  const reports = db
    .prepare('SELECT id FROM reports WHERE project_id = ? ORDER BY report_date ASC')
    .all(projectId);
  const items = db.prepare('SELECT activity_id, progress FROM report_items WHERE report_id = ? AND activity_id IS NOT NULL');
  const upd = db.prepare('UPDATE reports SET overall_progress = ? WHERE id = ?');
  const state = new Map();
  for (const r of reports) {
    for (const it of items.all(r.id)) state.set(it.activity_id, it.progress);
    let wp = 0;
    for (const [id, p] of state) wp += (weights.get(id) || 0) * p;
    upd.run(totalW ? Math.round((wp / totalW) * 10) / 10 : 0, r.id);
  }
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
