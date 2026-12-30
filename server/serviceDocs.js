// Deliverables of the done-for-you services: the reports and valuations Proj4D prepares, reviews and signs for a
// customer's project. Kept apart from serviceQueue.js so PDFs can ask "did Proj4D prepare this?" without loading it.
import { db } from './db.js';

db.exec(`
CREATE TABLE IF NOT EXISTS service_deliverables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id INTEGER NOT NULL REFERENCES pm_services(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                 -- weekly | monthly | valuation
  period_from TEXT,
  period_to TEXT NOT NULL,
  due_date TEXT NOT NULL,
  doc_type TEXT,                      -- progress_report | application
  doc_id INTEGER,
  draft_error TEXT,                   -- why the draft couldn't be made (e.g. no budget yet)
  status TEXT NOT NULL DEFAULT 'due', -- due | done
  minutes INTEGER NOT NULL DEFAULT 0, -- reviewer time recorded on it
  done_at TEXT,
  done_by TEXT,
  reminded_at TEXT,                   -- missing site data reminder sent
  overdue_alerted_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(service_id, kind, period_to)
);
CREATE INDEX IF NOT EXISTS idx_sd_due ON service_deliverables(status, due_date);
CREATE INDEX IF NOT EXISTS idx_sd_doc ON service_deliverables(doc_type, doc_id);
`);

/** True when a document is a done-for-you deliverable (its PDF then says "Prepared by Proj4D, reviewed and signed by"). */
export function preparedByService(docType, docId) {
  return Boolean(db.prepare('SELECT 1 FROM service_deliverables WHERE doc_type = ? AND doc_id = ?').get(docType, docId));
}

// ------------------------------------------------------------------ the schedule of each service (editable per project)
// Weekly report on a weekday, monthly report and valuation on a day of the month, all at one local time in the
// project's time zone. Defaults: Monday, the 5th and the 25th, at 08:00.
{
  const cols = db.prepare('PRAGMA table_info(pm_services)').all().map((c) => c.name);
  if (!cols.includes('weekly_day')) db.exec('ALTER TABLE pm_services ADD COLUMN weekly_day INTEGER NOT NULL DEFAULT 1');
  if (!cols.includes('monthly_day')) db.exec('ALTER TABLE pm_services ADD COLUMN monthly_day INTEGER NOT NULL DEFAULT 5');
  if (!cols.includes('valuation_day')) db.exec('ALTER TABLE pm_services ADD COLUMN valuation_day INTEGER NOT NULL DEFAULT 25');
  if (!cols.includes('due_time')) db.exec("ALTER TABLE pm_services ADD COLUMN due_time TEXT NOT NULL DEFAULT '08:00'");
  if (!cols.includes('due_tz')) db.exec('ALTER TABLE pm_services ADD COLUMN due_tz TEXT');
  if (!cols.includes('schedule_set_at')) db.exec('ALTER TABLE pm_services ADD COLUMN schedule_set_at TEXT'); // nothing before this is due on the new schedule
  if (!db.prepare('PRAGMA table_info(service_deliverables)').all().some((c) => c.name === 'due_at')) db.exec('ALTER TABLE service_deliverables ADD COLUMN due_at TEXT');
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const COUNTRY_TZ = { NG: 'Africa/Lagos', GB: 'Europe/London', IE: 'Europe/Dublin', GH: 'Africa/Accra', KE: 'Africa/Nairobi', ZA: 'Africa/Johannesburg', AE: 'Asia/Dubai', US: 'America/New_York', CA: 'America/Toronto', AU: 'Australia/Sydney' };
export const validTz = (tz) => {
  if (!tz || typeof tz !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** The service's time zone: the one set on it, else the requester's (from their notification settings), else the company's country. */
export function serviceTz(s) {
  if (validTz(s.due_tz)) return s.due_tz;
  try {
    const u = db.prepare("SELECT n.prefs FROM users u JOIN notification_prefs n ON n.user_id = u.id WHERE u.email = ?").get(s.requested_by_email);
    const tz = u && JSON.parse(u.prefs).timezone;
    if (validTz(tz) && tz !== 'UTC') return tz;
  } catch {}
  const c = db.prepare('SELECT country FROM companies WHERE id = ?').get(s.company_id);
  return COUNTRY_TZ[c?.country] || 'UTC';
}

export const scheduleOf = (s) => ({ weekly_day: s.weekly_day ?? 1, monthly_day: s.monthly_day ?? 5, valuation_day: s.valuation_day ?? 25, due_time: s.due_time || '08:00', timezone: serviceTz(s) });

/** Check a schedule sent by a form; throws a message for the person to fix. */
export function readSchedule(b, current) {
  const out = { ...current };
  const day = (v, lo, hi, what) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < lo || n > hi) throw Object.assign(new Error(what), { status: 400 });
    return n;
  };
  if (b.weekly_day !== undefined) out.weekly_day = day(b.weekly_day, 0, 6, 'Choose the day of the week for the weekly report.');
  if (b.monthly_day !== undefined) out.monthly_day = day(b.monthly_day, 1, 28, 'Choose a day from 1 to 28 for the monthly report.');
  if (b.valuation_day !== undefined) out.valuation_day = day(b.valuation_day, 1, 28, 'Choose a day from 1 to 28 for the valuation.');
  if (b.due_time !== undefined) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.due_time))) throw Object.assign(new Error('Enter the time as HH:MM, for example 08:00.'), { status: 400 });
    out.due_time = String(b.due_time);
  }
  if (b.timezone !== undefined) {
    if (!validTz(b.timezone)) throw Object.assign(new Error('Choose a time zone.'), { status: 400 });
    out.timezone = b.timezone;
  }
  return out;
}

/** Save a service's schedule. Deliverables not drafted yet and not yet due are dropped, so the queue remakes them on the new days. */
export function saveSchedule(serviceId, sc) {
  db.prepare('UPDATE pm_services SET weekly_day = ?, monthly_day = ?, valuation_day = ?, due_time = ?, due_tz = ?, schedule_set_at = ? WHERE id = ?').run(sc.weekly_day, sc.monthly_day, sc.valuation_day, sc.due_time, sc.timezone, new Date().toISOString(), serviceId);
  db.prepare("DELETE FROM service_deliverables WHERE service_id = ? AND status = 'due' AND doc_id IS NULL AND COALESCE(due_at, due_date) > ?").run(serviceId, new Date().toISOString());
}

// Dates are local calendar days (YYYY-MM-DD) in the service's time zone.
const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
export const addDays = (d, n) => isoDay(Date.parse(d + 'T00:00:00Z') + n * 86400000);
const dow = (d) => new Date(d + 'T00:00:00Z').getUTCDay();

/** Today's date in a time zone. */
export const localToday = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/** The UTC instant of a local date and time in a time zone. */
export function zonedInstant(date, time, tz) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const want = Date.UTC(y, m - 1, d, hh, mm);
  let t = want;
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
    t += want - shown;
  }
  return new Date(t).toISOString();
}

/** The period a deliverable due on local date `due` covers, or null if nothing of that kind is due that day. */
export function periodFor(kind, due, sc) {
  const [y, m, day] = due.split('-').map(Number);
  if (kind === 'weekly' || kind === 'monitoring') return dow(due) === sc.weekly_day ? { from: addDays(due, -7), to: addDays(due, -1) } : null; // the seven days before
  if (kind === 'monthly') return day === sc.monthly_day ? { from: isoDay(Date.UTC(y, m - 2, 1)), to: isoDay(Date.UTC(y, m - 1, 0)) } : null; // the month before
  if (kind === 'valuation') return day === sc.valuation_day ? { from: isoDay(Date.UTC(y, m - 2, sc.valuation_day + 1)), to: due } : null; // since the last valuation
  return null;
}

/** When each kind is next due, for the service pages ("Weekly report: Mon 4 Jan, 08:00"). */
export function nextDue(kinds, sc) {
  const today = localToday(sc.timezone);
  const now = Date.now();
  const out = {};
  for (const kind of kinds) {
    for (let i = 0; i <= 62 && !out[kind]; i++) {
      const d = addDays(today, i);
      if (!periodFor(kind, d, sc)) continue;
      const at = zonedInstant(d, sc.due_time, sc.timezone);
      if (Date.parse(at) > now) out[kind] = { date: d, at };
    }
  }
  return out;
}

/** "Mon 4 Jan 2027, 08:00" in the service's time zone. */
export const dueLabel = (at, tz) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at));
