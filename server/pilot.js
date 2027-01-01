// The January 2027 pilot: pilot contractors are split into two groups, the app with training ('app') and the app plus
// the reports service ('service'). For six weeks from the start date, this compares the groups week by week: daily
// reports filed, client reports published on time, reviewer time per report, and whether they went on to pay.
import express from 'express';
import { db } from './db.js';
import { isPlatformAdmin, requireUser } from './auth.js';

if (!db.prepare('PRAGMA table_info(companies)').all().some((c) => c.name === 'pilot_group')) db.exec('ALTER TABLE companies ADD COLUMN pilot_group TEXT'); // app | service
db.exec('CREATE TABLE IF NOT EXISTS platform_settings (key TEXT PRIMARY KEY, value TEXT)');

export const PILOT_GROUPS = { app: 'App + training', service: 'App + reports service' };
const WEEKS = 6;
const ON_TIME_DAYS = 3; // a client report is on time when published within 3 days of the end of its period
const DEFAULT_START = '2027-01-04'; // the first Monday of January 2027

const iso = (t) => new Date(t).toISOString().slice(0, 10);
const addDays = (d, n) => iso(Date.parse(d + 'T00:00:00Z') + n * 86400000);
export const pilotStart = () => db.prepare("SELECT value FROM platform_settings WHERE key = 'pilot_start'").get()?.value || DEFAULT_START;

/** One company's numbers for one week (from..to, inclusive). */
function weekFor(companyId, from, to) {
  const r = db
    .prepare(
      `SELECT COUNT(*) n, COUNT(DISTINCT r.project_id || ':' || r.report_date) days FROM reports r JOIN projects p ON p.id = r.project_id
       WHERE p.company_id = ? AND r.report_date BETWEEN ? AND ?`
    )
    .get(companyId, from, to);
  const pub = db
    .prepare(
      `SELECT COUNT(*) n, SUM(CASE WHEN substr(pr.published_at, 1, 10) <= date(pr.period_to, '+${ON_TIME_DAYS} days') THEN 1 ELSE 0 END) on_time
       FROM progress_reports pr JOIN projects p ON p.id = pr.project_id
       WHERE p.company_id = ? AND pr.status = 'published' AND substr(pr.published_at, 1, 10) BETWEEN ? AND ?`
    )
    .get(companyId, from, to);
  const rev = db
    .prepare(
      `SELECT COUNT(*) n, COALESCE(SUM(d.minutes), 0) m FROM service_deliverables d JOIN pm_services s ON s.id = d.service_id
       WHERE s.company_id = ? AND d.status = 'done' AND substr(d.done_at, 1, 10) BETWEEN ? AND ?`
    )
    .get(companyId, from, to);
  return { daily_reports: r.n, report_days: r.days, published: pub.n, on_time: pub.on_time || 0, reviewed: rev.n, review_minutes: rev.m };
}

/** Whether the company has paid anything since the pilot started: a plan, credits or a service. */
function paidSince(companyId, start) {
  return Boolean(
    db.prepare("SELECT 1 FROM payments WHERE company_id = ? AND status = 'success' AND client_user_id IS NULL AND COALESCE(paid_at, created_at) >= ?").get(companyId, start)
  );
}

export function pilotReport() {
  const start = pilotStart();
  const today = iso(Date.now());
  const weeks = Array.from({ length: WEEKS }, (_, i) => ({ n: i + 1, from: addDays(start, i * 7), to: addDays(start, i * 7 + 6) })).map((w) => ({ ...w, started: w.from <= today, complete: w.to < today }));
  const companies = db.prepare('SELECT id, name, pilot_group FROM companies WHERE pilot_group IS NOT NULL ORDER BY lower(name)').all();
  const rows = companies.map((c) => {
    const per = weeks.map((w) => (w.started ? weekFor(c.id, w.from, w.to < today ? w.to : today) : null));
    const sum = (k) => per.reduce((s, x) => s + (x ? x[k] : 0), 0);
    const service = db.prepare("SELECT service_type, status FROM pm_services WHERE company_id = ? AND status IN ('active', 'cancelled') ORDER BY id DESC LIMIT 1").get(c.id);
    return {
      id: c.id,
      name: c.name,
      group: c.pilot_group,
      weeks: per,
      totals: { daily_reports: sum('daily_reports'), report_days: sum('report_days'), published: sum('published'), on_time: sum('on_time'), reviewed: sum('reviewed'), review_minutes: sum('review_minutes') },
      paid: paidSince(c.id, start),
      service: service ? service.service_type : null,
    };
  });
  // Per group and week: the average per company, so groups of different sizes compare fairly.
  const groups = Object.entries(PILOT_GROUPS).map(([key, name]) => {
    const g = rows.filter((r) => r.group === key);
    const n = g.length;
    const weekly = weeks.map((w, i) => {
      if (!w.started || !n) return null;
      const t = (k) => g.reduce((s, r) => s + r.weeks[i][k], 0);
      const published = t('published');
      const reviewed = t('reviewed');
      return {
        daily_reports: Math.round((t('daily_reports') / n) * 10) / 10,
        report_days: Math.round((t('report_days') / n) * 10) / 10,
        published,
        on_time_pct: published ? Math.round((t('on_time') / published) * 100) : null,
        review_minutes_per_report: reviewed ? Math.round(t('review_minutes') / reviewed) : null,
      };
    });
    const tot = (k) => g.reduce((s, r) => s + r.totals[k], 0);
    const published = tot('published');
    const reviewed = tot('reviewed');
    return {
      key,
      name,
      companies: n,
      weekly,
      overall: {
        daily_reports_per_company_week: n && weeks.some((w) => w.started) ? Math.round((tot('daily_reports') / n / weeks.filter((w) => w.started).length) * 10) / 10 : null,
        on_time_pct: published ? Math.round((tot('on_time') / published) * 100) : null,
        review_minutes_per_report: reviewed ? Math.round(tot('review_minutes') / reviewed) : null,
        paid: g.filter((r) => r.paid).length,
      },
    };
  });
  return { start, end: weeks[WEEKS - 1].to, decide_by: addDays(weeks[WEEKS - 1].to, 7), weeks, groups, companies: rows, on_time_days: ON_TIME_DAYS };
}

export const pilotRouter = express.Router();
const requirePlatformAdmin = (req, res, next) => (isPlatformAdmin(req.user) ? next() : res.status(403).json({ error: 'Not allowed.' }));
pilotRouter.get('/admin/pilot', requireUser, requirePlatformAdmin, (_req, res) => res.json(pilotReport()));
pilotRouter.put('/admin/pilot', requireUser, requirePlatformAdmin, (req, res) => {
  const start = String(req.body?.start || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || Number.isNaN(Date.parse(start))) return res.status(400).json({ error: 'Choose the date the pilot starts.' });
  db.prepare("INSERT INTO platform_settings (key, value) VALUES ('pilot_start', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(start);
  res.json(pilotReport());
});
