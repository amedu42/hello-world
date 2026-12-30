// Weekly, monthly, project status (WIP) and milestone tracking reports (weekly on Starter; all four on Professional and up).
// Numbers come from the project's own data (programme, daily reports, registers); AI writes the narrative.
// Reports are drafts the user edits in the browser, then publishes and downloads as PDF.
import express from 'express';
import { preparedByService } from './serviceDocs.js';
import { stampText, verifyPeriod } from './monitoring.js';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, decodeReport, PROGRESS_ORDER, UPLOAD_DIR } from './db.js';
import { brandingForProject, companyProject, isPlatformAdmin, isProjectAdmin, photoForCompany, projectScope } from './auth.js';
import { aiEnabled, describeAIError, generateProgressNarrative } from './ai.js';
import { planOf, planWith } from './plans.js';
import { periodRegisterData } from './attendancePdf.js';
import { materialsPeriodData } from './materialsPdf.js';
import { renderProgressReportPdf } from './progressReportPdf.js';
import { appEvents } from './events.js';
import { paymentPosition } from './costs.js';
import { completionDates, reportVariations } from './variations.js';
import { riskReport } from './risks.js';
import { qualityReport } from './quality.js';
import { requireSaved, signDoc, signaturesPublic, userSigner, voidSignatures, wantsSign } from './signatures.js';
import { costCurrency } from './costCurrency.js';

db.exec(`
CREATE TABLE IF NOT EXISTS progress_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  type TEXT NOT NULL,                 -- weekly | monthly | status | milestone
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  period_from TEXT,
  period_to TEXT NOT NULL,            -- end of period / "as of" date
  status TEXT NOT NULL DEFAULT 'draft', -- generating | draft | published
  data TEXT,                          -- JSON: figures and tables computed from project data
  content TEXT,                       -- JSON: editable narrative, settings, milestones, photos
  error TEXT,
  created_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  published_at TEXT,
  published_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_prog_reports ON progress_reports(project_id, type, period_to);
`);
db.prepare("UPDATE progress_reports SET status = 'draft', error = 'The narrative was interrupted (the server restarted). Use \"Rewrite with AI\" to try again.' WHERE status = 'generating'").run();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const TYPES = {
  weekly: { name: 'Weekly Progress Report', short: 'WPR', period: true },
  monthly: { name: 'Monthly Progress Report', short: 'MPR', period: true },
  status: { name: 'Project Status Report', short: 'PSR', period: false },
  milestone: { name: 'Milestone Tracking Report', short: 'MTR', period: false },
};

export const SECTIONS = {
  weekly: [
    ['summary', 'Executive summary'],
    ['work_done', 'Work completed'],
    ['schedule', 'Progress against programme'],
    ['look_ahead', 'Look-ahead'],
    ['challenges', 'Challenges and actions'],
  ],
  status: [
    ['summary', 'Executive summary'],
    ['schedule', 'Schedule analysis'],
    ['remaining', 'Remaining work'],
    ['risks', 'Risks and recovery actions'],
  ],
  milestone: [
    ['summary', 'Summary'],
    ['commentary', 'Milestone commentary'],
    ['outlook', 'Outlook'],
  ],
};
SECTIONS.monthly = SECTIONS.weekly;

// ------------------------------------------------------------------ dates

const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !isNaN(Date.parse(d));
const ms = (iso) => Date.parse(iso + 'T00:00:00Z');
const addDays = (iso, n) => new Date(ms(iso) + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((ms(b) - ms(a)) / 86400000);
const r1 = (n) => Math.round(n * 10) / 10;
const todayISO = () => new Date().toISOString().slice(0, 10);

function plannedPct(a, on) {
  if (!a.start_date || !a.end_date) return null;
  const s = ms(a.start_date), e = ms(a.end_date), t = ms(on);
  if (t < s) return 0;
  if (t >= e) return 100;
  return r1((((t - s) / 86400000 + 1) / ((e - s) / 86400000 + 1)) * 100);
}
function plannedOverall(acts, on) {
  const tw = acts.reduce((s, a) => s + a.weight, 0);
  if (!tw || !acts.some((a) => a.start_date && a.end_date)) return null;
  return r1(acts.reduce((s, a) => s + a.weight * (plannedPct(a, on) ?? 0), 0) / tw);
}
const weighted = (acts, prog) => {
  const tw = acts.reduce((s, a) => s + a.weight, 0);
  return tw ? r1(acts.reduce((s, a) => s + a.weight * (prog.get(a.id) || 0), 0) / tw) : 0;
};

// ------------------------------------------------------------------ figures from project data

/**
 * Progress history: per date, the cumulative % of each activity (from daily reports), plus when each
 * activity and each section first started and reached 100%.
 */
function history(projectId, acts) {
  const items = db
    .prepare(
      `SELECT date, activity_id, progress FROM progress_events WHERE project_id = ? ORDER BY ${PROGRESS_ORDER}` // daily reports and direct updates
    )
    .all(projectId);
  const dates = [...new Set(items.map((i) => i.date))];
  const prog = new Map();
  const snaps = []; // [{date, map}]
  const actStart = new Map(), actDone = new Map();
  let k = 0;
  for (const d of dates) {
    while (k < items.length && items[k].date === d) {
      const it = items[k++];
      prog.set(it.activity_id, it.progress);
      if (it.progress > 0 && !actStart.has(it.activity_id)) actStart.set(it.activity_id, d);
      if (it.progress >= 100 && !actDone.has(it.activity_id)) actDone.set(it.activity_id, d);
      if (it.progress < 100) actDone.delete(it.activity_id); // reopened
    }
    snaps.push({ date: d, map: new Map(prog) });
  }
  const at = (date) => {
    let m = new Map();
    for (const s of snaps) {
      if (s.date > date) break;
      m = s.map;
    }
    return m;
  };
  return { at, snaps, actStart, actDone, ids: new Set(acts.map((a) => a.id)) };
}

const statusOf = (actual, planned) => {
  if (actual >= 100) return 'Complete';
  if (planned == null) return actual > 0 ? 'In progress' : 'Not started';
  const gap = planned - actual;
  if (gap > 15) return 'Behind';
  if (gap > 5) return 'Slipping';
  if (actual > 0) return 'On track';
  return planned > 0 ? 'Late start' : 'Not started';
};

function sectionStats(acts, H, asOf) {
  const prog = H.at(asOf);
  const groups = new Map();
  for (const a of acts) {
    const k = a.section || 'General';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(a);
  }
  const total = acts.reduce((s, a) => s + a.weight, 0) || 1;
  return [...groups.entries()].map(([name, list]) => {
    const starts = list.map((a) => a.start_date).filter(Boolean).sort();
    const ends = list.map((a) => a.end_date).filter(Boolean).sort();
    const actualStarts = list.map((a) => H.actStart.get(a.id)).filter((d) => d && d <= asOf).sort();
    const allDone = list.every((a) => (prog.get(a.id) || 0) >= 100);
    const doneDates = list.map((a) => H.actDone.get(a.id)).filter(Boolean).sort();
    return {
      name,
      activities: list.length,
      completed: list.filter((a) => (prog.get(a.id) || 0) >= 100).length,
      share: r1((list.reduce((s, a) => s + a.weight, 0) / total) * 100),
      actual: weighted(list, prog),
      planned: plannedOverall(list, asOf),
      planned_start: starts[0] || null,
      planned_finish: ends[ends.length - 1] || null,
      actual_start: actualStarts[0] || null,
      actual_finish: allDone && doneDates.length ? doneDates[doneDates.length - 1] : null,
    };
  });
}

function projectFrame(project, acts) {
  const starts = acts.map((a) => a.start_date).filter(Boolean).sort();
  const ends = acts.map((a) => a.end_date).filter(Boolean).sort();
  return { start: project.start_date || starts[0] || null, finish: project.end_date || ends[ends.length - 1] || null };
}

/** Days behind (+) or ahead (−) of the programme: how long ago the plan expected today's actual progress. */
function scheduleVarianceDays(acts, actual, asOf, frame) {
  if (!frame.start || !frame.finish || plannedOverall(acts, asOf) == null) return null;
  const last = frame.finish > asOf ? frame.finish : asOf;
  for (let d = frame.start; d <= last; d = addDays(d, 1)) {
    if ((plannedOverall(acts, d) ?? 0) >= actual) return daysBetween(d, asOf);
  }
  return null;
}

/**
 * Forecast completion, measured against the programme rather than raw % per day (progress follows an S-curve,
 * so a straight-line rate badly overstates delays early on and understates them later).
 * - Early on (under 10% done or the first 4 weeks): the contract completion date moved by the days currently
 *   behind (+) or ahead (−) of the programme, i.e. the remaining work is assumed to keep to the programme.
 * - After that: earned schedule. The pace so far against the programme (time the plan needed to reach today's
 *   progress ÷ time actually taken) is applied to the whole programme duration.
 * `finish` is the contract completion including extensions of time. `rate` is progress per week over the last 4 weeks.
 */
function forecastFinish(acts, H, asOf, frame, finish, svDays) {
  const now = weighted(acts, H.at(asOf));
  const before = weighted(acts, H.at(addDays(asOf, -28)));
  const rate = r1(((now - before) / 28) * 7);
  if (now >= 100) {
    const done = [...H.actDone.values()].sort();
    return { date: done[done.length - 1] || asOf, rate: null, method: 'complete' };
  }
  if (!frame.start || !finish || svDays == null) {
    // No dated programme: fall back to the recent rate.
    const perDay = (now - before) / 28;
    if (perDay <= 0.01) return { date: null, rate: 0, method: null };
    return { date: addDays(asOf, Math.ceil((100 - now) / perDay)), rate, method: 'rate' };
  }
  const elapsed = daysBetween(frame.start, asOf);
  if (elapsed <= 0) return { date: finish, rate: null, method: 'programme' };
  let date;
  let method;
  if (now < 10 || elapsed < 28) {
    date = addDays(finish, svDays);
    method = 'delay';
  } else {
    const spi = Math.min(2, Math.max(0.25, (elapsed - svDays) / elapsed));
    date = addDays(frame.start, Math.ceil(daysBetween(frame.start, finish) / spi));
    method = 'pace';
  }
  if (date < asOf) date = asOf;
  return { date, rate, method };
}

function curve(projectId, acts, frame, asOf) {
  const actual = db
    .prepare('SELECT report_date AS date, overall_progress AS pct FROM reports WHERE project_id = ? AND report_date <= ? ORDER BY report_date')
    .all(projectId, asOf)
    .map((r) => ({ date: r.date, pct: r.pct ?? 0 }));
  const planned = [];
  if (frame.start && frame.finish && plannedOverall(acts, frame.start) != null) {
    const span = Math.max(1, daysBetween(frame.start, frame.finish));
    const step = Math.max(1, Math.round(span / 40));
    for (let d = addDays(frame.start, -1); d <= addDays(frame.finish, step); d = addDays(d, step)) planned.push({ date: d, pct: plannedOverall(acts, d) });
  }
  return { actual, planned, as_of: asOf };
}

function milestonesFrom(sections, frame, forecast, asOf, eot = null) {
  const rows = sections
    .filter((s) => s.planned_finish || s.actual_finish)
    .map((s) => {
      const late = s.actual_finish && s.planned_finish ? daysBetween(s.planned_finish, s.actual_finish) : null;
      let status;
      if (s.actual_finish) status = late > 0 ? `Completed ${late} day${late === 1 ? '' : 's'} late` : 'Completed on time';
      else if (s.planned_finish && s.planned_finish < asOf) status = `Overdue by ${daysBetween(s.planned_finish, asOf)} days`;
      else if (s.planned != null && s.planned - s.actual > 10) status = 'At risk';
      else status = s.actual > 0 ? 'On track' : 'Not started';
      return { key: `sec:${s.name}`, auto: true, name: `${s.name} complete`, planned: s.planned_finish, actual: s.actual_finish, progress: s.actual, status, remarks: '' };
    })
    .sort((a, b) => String(a.planned).localeCompare(String(b.planned)));
  if (frame.finish) {
    const done = sections.every((s) => s.actual_finish);
    const actual = done ? sections.map((s) => s.actual_finish).sort().pop() : null;
    const late = forecast.date && !actual ? daysBetween(frame.finish, forecast.date) : null;
    rows.push({
      key: 'project',
      auto: true,
      name: eot?.days ? `Practical completion (extended ${eot.days} days)` : 'Practical completion',
      planned: frame.finish,
      actual,
      forecast: actual ? null : forecast.date,
      progress: null,
      status: actual
        ? daysBetween(frame.finish, actual) > 0 ? `Completed ${daysBetween(frame.finish, actual)} days late` : 'Completed on time'
        : late == null ? 'No forecast yet' : late > 0 ? `Forecast ${late} days late` : 'Forecast on time',
      remarks: eot?.days ? `Originally ${fmt(eot.original)}; extended by ${eot.extensions.map((e) => `${e.code} (${e.days} days)`).join(', ')}` : '',
    });
  }
  return rows;
}

/** Everything a report shows, computed from the project's data. */
export function computeReportData(project, type, from, to) {
  const acts = db.prepare('SELECT * FROM activities WHERE project_id = ? ORDER BY sort_order, id').all(project.id).map((a) => ({ ...a }));
  const H = history(project.id, acts);
  const asOf = to;
  const frame = projectFrame(project, acts);
  // Extensions of time from approved variations move the contract completion date.
  const eot = completionDates(project, frame.finish, asOf);
  const target = { ...frame, finish: eot.revised || frame.finish };
  const progNow = H.at(asOf);
  const actual = weighted(acts, progNow);
  const planned = plannedOverall(acts, asOf);
  const sections = sectionStats(acts, H, asOf);
  const svDays = scheduleVarianceDays(acts, actual, asOf, frame);
  const fc = forecastFinish(acts, H, asOf, frame, target.finish, svDays);
  const counts = {
    total: acts.length,
    complete: acts.filter((a) => (progNow.get(a.id) || 0) >= 100).length,
    in_progress: acts.filter((a) => (progNow.get(a.id) || 0) > 0 && (progNow.get(a.id) || 0) < 100).length,
  };
  counts.not_started = counts.total - counts.complete - counts.in_progress;

  const actRow = (a, prevMap) => {
    const now = progNow.get(a.id) || 0;
    const pl = plannedPct(a, asOf);
    return {
      id: a.id,
      code: a.code,
      name: a.name,
      section: a.section,
      start: a.start_date,
      finish: a.end_date,
      before: prevMap ? prevMap.get(a.id) || 0 : null,
      actual: now,
      planned: pl,
      variance: pl == null ? null : r1(now - pl),
      status: statusOf(now, pl),
    };
  };

  const behind = acts
    .map((a) => actRow(a))
    .filter((r) => r.planned != null && r.actual < 100 && r.planned - r.actual > 10)
    .sort((a, b) => a.variance - b.variance)
    .slice(0, 15);

  const data = {
    type,
    as_of: asOf,
    from: from || null,
    to,
    project: { name: project.name, code: project.code, client: project.client, location: project.location, contractor: project.contractor, start: frame.start, finish: target.finish, original_finish: eot.days ? eot.original : null, eot_days: eot.days, extensions: eot.extensions },
    overall: { actual, planned, variance: planned == null ? null : r1(actual - planned), schedule_variance_days: svDays, forecast_finish: fc.date, forecast_method: fc.method, progress_per_week: fc.rate, remaining: r1(100 - actual) },
    counts,
    sections,
    behind,
    curve: curve(project.id, acts, frame, asOf),
    has_programme: acts.length > 0,
  };

  if (TYPES[type].period) {
    const prev = H.at(addDays(from, -1));
    const startOverall = weighted(acts, prev);
    data.overall.start = startOverall;
    data.overall.change = r1(actual - startOverall);
    data.overall.planned_start = plannedOverall(acts, addDays(from, -1));
    data.completed = acts.filter((a) => {
      const d = H.actDone.get(a.id);
      return d && d >= from && d <= to;
    }).map((a) => ({ ...actRow(a, prev), completed_on: H.actDone.get(a.id) }));
    data.progressed = acts
      .map((a) => actRow(a, prev))
      .filter((r) => r.actual > r.before && r.actual < 100)
      .sort((a, b) => b.actual - b.before - (a.actual - a.before));
    // Look-ahead: work planned in the next two weeks (weekly) or month (monthly).
    const laFrom = addDays(to, 1);
    const laTo = addDays(to, type === 'weekly' ? 14 : 31);
    data.look_ahead = { from: laFrom, to: laTo };
    data.upcoming = acts
      .filter((a) => a.start_date && a.end_date && a.start_date <= laTo && a.end_date >= laFrom && (progNow.get(a.id) || 0) < 100)
      .map((a) => actRow(a))
      .slice(0, 25);

    // Site records for the period
    const reps = db.prepare('SELECT * FROM reports WHERE project_id = ? AND report_date BETWEEN ? AND ? ORDER BY report_date').all(project.id, from, to).map(decodeReport);
    const labourDays = reps.map((r) => (r.labour || []).reduce((s, l) => s + (Number(l.count) || 0), 0));
    const trades = new Map();
    for (const r of reps) for (const l of r.labour || []) if (l.trade) trades.set(l.trade, (trades.get(l.trade) || 0) + (Number(l.count) || 0));
    const weather = new Map();
    for (const r of reps) if (r.weather?.condition) weather.set(r.weather.condition, (weather.get(r.weather.condition) || 0) + 1);
    const att = periodRegisterData(project.id, from, to);
    const attPresent = att.entries.filter((e) => e.status !== 'absent').length;
    const mat = materialsPeriodData(project.id, from, to);
    data.site = {
      daily_reports: reps.length,
      labour: {
        average: reps.length ? r1(labourDays.reduce((s, n) => s + n, 0) / reps.length) : 0,
        peak: labourDays.length ? Math.max(...labourDays) : 0,
        man_days: labourDays.reduce((s, n) => s + n, 0),
        by_trade: [...trades.entries()].map(([trade, total]) => ({ trade, average: r1(total / reps.length) })).sort((a, b) => b.average - a.average).slice(0, 10),
      },
      equipment: [...new Set(reps.flatMap((r) => (r.equipment || []).map((e) => e.name).filter(Boolean)))].slice(0, 15),
      weather: {
        conditions: [...weather.entries()].map(([condition, days]) => ({ condition, days })),
        hours_lost: r1(reps.reduce((s, r) => s + (Number(r.weather?.hours_lost) || 0), 0)),
        impacts: reps.filter((r) => r.weather?.impact).map((r) => ({ date: r.report_date, impact: r.weather.impact })).slice(0, 8),
      },
      attendance: att.days.length ? { days: att.days.length, average_present: r1(attPresent / att.days.length), absences: att.entries.filter((e) => e.status === 'absent').length } : null,
      materials: mat.rows.filter((m) => m.delivered || m.used || m.wasted).map((m) => ({ name: m.name, unit: m.unit, delivered: m.delivered, used: m.used, wasted: m.wasted, closing: m.closing, low: m.low })).slice(0, 25),
      visitors: reps.flatMap((r) => (r.visitors || []).map((v) => ({ date: r.report_date, name: v.name, organisation: v.organisation, purpose: v.purpose }))).slice(0, 20),
      issues: reps.flatMap((r) => (r.issues || []).map((i) => ({ date: r.report_date, category: i.category, severity: i.severity, description: i.description, action: i.action }))),
      notes: reps.filter((r) => r.notes).map((r) => ({ date: r.report_date, notes: r.notes })).slice(0, 10),
    };
  } else {
    data.milestones = milestonesFrom(sections, target, fc, asOf, eot);
    const open = db
      .prepare('SELECT r.report_date, r.issues FROM reports r WHERE r.project_id = ? AND r.report_date BETWEEN ? AND ? ORDER BY r.report_date DESC')
      .all(project.id, addDays(asOf, -30), asOf)
      .flatMap((r) => {
        let list = [];
        try {
          list = JSON.parse(r.issues || '[]');
        } catch {}
        return list.map((i) => ({ date: r.report_date, ...i }));
      });
    data.recent_issues = open.slice(0, 15);
  }
  // Quality (Business): inspections, snags, NCRs and tests in the period (or to date). No costs.
  if (project.company_id && planOf(project.company_id).features.quality) {
    const q = qualityReport(project, asOf, from);
    if (q) data.quality = q;
  }
  // Risk register and safety (Business): open risks (no cost exposure) and incident numbers (no names).
  if (project.company_id && planOf(project.company_id).features.risks) {
    const rr = riskReport(project, asOf);
    if (rr) {
      data.risk_register = rr;
      if (from) data.risk_register.period_incidents = db.prepare('SELECT COUNT(*) n FROM incidents WHERE project_id = ? AND date BETWEEN ? AND ?').get(project.id, from, to).n;
    }
  }
  // Variations (cost control): submitted and decided variations. Client-facing: no drafts, no costs.
  if (project.company_id && planOf(project.company_id).features.costs) {
    const vr = reportVariations(project.id, asOf);
    if (vr) data.variations = { currency: costCurrency(project), ...vr };
  }
  // Payments (cost control): certified payment certificates up to the report date. Client-safe: no costs, budget or margins.
  if (project.company_id && planOf(project.company_id).features.costs) {
    const pos = paymentPosition(project.id, asOf);
    if (pos.certificates) {
      data.payments = {
        currency: costCurrency(project),
        works_value: pos.works_value,
        gross_certified: pos.gross_certified,
        retention_held: pos.retention_held,
        certified_due: pos.certified_due,
        paid: pos.paid,
        outstanding: pos.outstanding,
        list: pos.list.slice(0, 12).map((v) => ({ number: v.number, date: v.date, gross: v.cert_gross, amount_due: v.cert_due, status: v.status, paid_amount: v.paid_amount, paid_date: v.paid_date })),
      };
    }
  }
  return data;
}

/** Up to `max` site photos from the period's daily reports, spread across the period. */
function periodPhotos(projectId, from, to, max = 6) {
  const all = db
    .prepare(
      `SELECT ph.filename, ph.caption, r.report_date FROM photos ph JOIN reports r ON r.id = ph.report_id
       WHERE r.project_id = ? AND r.report_date BETWEEN ? AND ? ORDER BY r.report_date, ph.id`
    )
    .all(projectId, from, to);
  if (all.length <= max) return all;
  return Array.from({ length: max }, (_, i) => all[Math.floor((i * all.length) / max)]);
}

// ------------------------------------------------------------------ narrative

const pct = (n) => (n == null ? '–' : `${n}%`);
const fmt = (iso) => (iso ? new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '–');

/** Plain-language narrative written from the figures, used when AI is not available. */
export function templateNarrative(type, d, notes) {
  const o = d.overall;
  const vs = o.planned == null ? '' : ` against ${o.planned}% planned (${o.variance >= 0 ? '+' : ''}${o.variance} points)`;
  const sv = o.schedule_variance_days == null ? '' : o.schedule_variance_days > 0 ? ` The project is about ${o.schedule_variance_days} days behind the programme.` : o.schedule_variance_days < 0 ? ` The project is about ${-o.schedule_variance_days} days ahead of the programme.` : ' The project is on programme.';
  const basis = { delay: 'If the remaining work keeps to the programme, completion', pace: 'At the pace achieved so far against the programme, completion', rate: 'At the current rate, completion' }[o.forecast_method] || 'Completion';
  const fc = o.forecast_finish ? ` ${basis} is forecast for ${fmt(o.forecast_finish)} (planned ${fmt(d.project.finish)}).` : '';
  const list = (rows, f) => rows.map((r) => `- ${f(r)}`).join('\n');
  const out = {};
  if (TYPES[type].period) {
    out.summary = `Overall progress moved from ${o.start}% to ${o.actual}% this ${type === 'weekly' ? 'week' : 'month'}${vs}.${sv}${fc}${notes ? `\n\n${notes}` : ''}`;
    out.work_done = d.completed.length || d.progressed.length
      ? [d.completed.length ? `Completed:\n${list(d.completed, (r) => `${r.name} (${fmt(r.completed_on)})`)}` : '', d.progressed.length ? `Progressed:\n${list(d.progressed.slice(0, 10), (r) => `${r.name}: ${r.before}% to ${r.actual}%`)}` : ''].filter(Boolean).join('\n\n')
      : 'No progress was recorded against programme activities in this period.';
    out.schedule = `Actual progress is ${o.actual}%${vs}.${sv}${d.behind.length ? `\n\nActivities behind programme:\n${list(d.behind.slice(0, 6), (r) => `${r.name}: ${r.actual}% vs ${r.planned}% planned`)}` : ''}`;
    out.look_ahead = d.upcoming.length ? `Planned for ${fmt(d.look_ahead.from)} to ${fmt(d.look_ahead.to)}:\n${list(d.upcoming.slice(0, 10), (r) => `${r.name} (${fmt(r.start)} – ${fmt(r.finish)})`)}` : 'No programme activities are planned for the coming period.';
    const s = d.site;
    out.challenges = [
      s.issues.length ? `Site issues recorded:\n${list(s.issues.slice(0, 8), (i) => `${i.description}${i.action ? ` – action: ${i.action}` : ''}`)}` : 'No site issues were recorded in this period.',
      s.weather.hours_lost ? `${s.weather.hours_lost} working hours were lost to weather.` : '',
    ].filter(Boolean).join('\n\n');
  } else if (type === 'status') {
    out.summary = `As of ${fmt(d.as_of)} the project is ${o.actual}% complete${vs}.${sv}${fc}${notes ? `\n\n${notes}` : ''}`;
    out.schedule = d.sections.map((s) => `- ${s.name}: ${s.actual}%${s.planned != null ? ` vs ${s.planned}% planned` : ''}`).join('\n') || 'No programme has been uploaded yet.';
    out.remaining = `${o.remaining}% of the work remains: ${d.counts.in_progress} activities in progress and ${d.counts.not_started} not started, out of ${d.counts.total}.`;
    out.risks = d.behind.length ? `Activities furthest behind:\n${list(d.behind.slice(0, 6), (r) => `${r.name}: ${r.actual}% vs ${r.planned}% planned`)}` : 'No activities are significantly behind programme.';
  } else {
    const ms = d.milestones || [];
    out.summary = `${ms.filter((m) => m.actual).length} of ${ms.length} milestones are complete as of ${fmt(d.as_of)}.${sv}${notes ? `\n\n${notes}` : ''}`;
    out.commentary = ms.map((m) => `- ${m.name}: ${m.status}`).join('\n') || 'No milestones yet.';
    out.outlook = fc || 'There is not enough recent progress to forecast completion.';
  }
  return out;
}

function narrativeInput(type, d) {
  // A compact copy of the figures for the AI (it doesn't need curves or IDs).
  const { curve: _c, ...rest } = d;
  return rest;
}

// ------------------------------------------------------------------ storage

function load(req, rid) {
  const ok = db
    .prepare(`SELECT pr.id FROM progress_reports pr JOIN projects p ON p.id = pr.project_id WHERE pr.id = ? AND ${projectScope(req).sql}`)
    .get(rid, ...projectScope(req).params);
  if (!ok) throw new HttpError(404, 'Report not found');
  return loadById(ok.id);
}

export function loadById(id) {
  const r = db.prepare('SELECT * FROM progress_reports WHERE id = ?').get(id);
  if (!r) return null;
  const parse = (s, d) => {
    try {
      return s ? JSON.parse(s) : d;
    } catch {
      return d;
    }
  };
  return { ...r, data: parse(r.data, null), content: parse(r.content, {}) };
}

function save(id, fields) {
  const sets = [];
  const vals = [];
  for (const [k, v] of Object.entries(fields)) {
    sets.push(`${k} = ?`);
    vals.push(v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
  }
  sets.push("updated_at = datetime('now')");
  db.prepare(`UPDATE progress_reports SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
}

export function progressReportFiles(projectId) {
  return db
    .prepare('SELECT content FROM progress_reports WHERE project_id = ?')
    .all(projectId)
    .flatMap((r) => {
      try {
        return (JSON.parse(r.content || '{}').photos || []).filter((p) => p.source === 'upload').map((p) => p.filename);
      } catch {
        return [];
      }
    });
}

const reportCode = (r) => `${TYPES[r.type].short}-${String(r.number).padStart(3, '0')}`;

export function view(r) {
  return {
    id: r.id,
    project_id: r.project_id,
    type: r.type,
    type_name: TYPES[r.type].name,
    code: reportCode(r),
    title: r.title,
    period_from: r.period_from,
    period_to: r.period_to,
    status: r.status,
    error: r.error,
    created_by: r.created_by,
    created_at: r.created_at,
    updated_at: r.updated_at,
    published_at: r.published_at,
    published_by: r.published_by,
    data: r.data,
    content: r.content,
    sections: SECTIONS[r.type].map(([key, title]) => ({ key, title })),
    signatures: signaturesPublic('progress_report', r.id),
  };
}

/** Writes (or rewrites) the narrative in the background; the editor polls until it's ready. */
function writeNarrative(r, project, { keepEdits = false } = {}) {
  const notes = r.content.notes || '';
  const fallback = templateNarrative(r.type, r.data, notes);
  const apply = (texts, source) => {
    const cur = loadById(r.id);
    if (!cur) return; // deleted meanwhile
    const sections = SECTIONS[r.type].map(([key, title]) => {
      const old = (cur.content.sections || []).find((s) => s.key === key);
      return { key, title: keepEdits && old?.title ? old.title : title, text: texts[key] ?? old?.text ?? '' };
    });
    save(r.id, { status: 'draft', content: { ...cur.content, sections, narrative_source: source } });
  };
  if (!aiEnabled()) {
    apply(fallback, 'template');
    return;
  }
  save(r.id, { status: 'generating', error: null });
  (async () => {
    try {
      const images = (r.content.photos || [])
        .filter((p) => p.source === 'upload' && fs.existsSync(path.join(UPLOAD_DIR, p.filename)))
        .slice(0, 6)
        .map((p) => ({ data: fs.readFileSync(path.join(UPLOAD_DIR, p.filename)).toString('base64'), media_type: /\.png$/i.test(p.filename) ? 'image/png' : 'image/jpeg', caption: p.caption }));
      const texts = await generateProgressNarrative({
        type: r.type,
        typeName: TYPES[r.type].name,
        sections: SECTIONS[r.type],
        data: narrativeInput(r.type, r.data),
        notes,
        audience: r.content.prepared_for,
        images,
      });
      apply(texts, 'ai');
    } catch (e) {
      console.error('Progress report narrative failed:', e);
      apply(fallback, 'template');
      save(r.id, { error: `AI could not write the narrative (${describeAIError(e)}), so a plain summary from the figures was used. You can edit it or try "Rewrite with AI".` });
    }
  })();
}

/**
 * A draft report made without a request (the done-for-you services queue): figures from the period, photos from the
 * daily reports, and the narrative written by AI (or from the figures). Returns the new report's id.
 */
export function createDraftReport(p, type, from, to, { preparedBy, createdBy, monitoring = false }) {
  const number = db.prepare('SELECT COALESCE(MAX(number), 0) + 1 n FROM progress_reports WHERE project_id = ? AND type = ?').get(p.id, type).n;
  const data = computeReportData(p, type, from, to);
  const content = {
    sections: SECTIONS[type].map(([key, title]) => ({ key, title, text: '' })),
    notes: '',
    prepared_for: String(p.client || '').slice(0, 200),
    prepared_by: String(preparedBy).slice(0, 200),
    hidden: ['payments', 'variations', 'risk_register', 'quality'],
    milestones: data.milestones || null,
    photos: (from ? periodPhotos(p.id, from, to) : []).map((ph) => ({ filename: ph.filename, caption: ph.caption || `Site, ${fmt(ph.report_date)}`, source: 'report' })),
  };
  if (monitoring) {
    // Owner monitoring: for the owner, with the photos checked for time and place (checked photos first).
    const v = verifyPeriod(p, from, to);
    // Prepared for the owner: the portal client who pays for it, or the company that owns the project.
    const svc = db.prepare("SELECT requested_by, payer_client_id FROM pm_services WHERE project_id = ? AND service_type = 'owner_monitoring' ORDER BY id DESC LIMIT 1").get(p.id);
    const owner = svc?.payer_client_id ? svc.requested_by : db.prepare('SELECT name FROM companies WHERE id = ?').get(p.company_id)?.name;
    content.prepared_for = String(owner || p.client || '').slice(0, 200);
    content.notes = `Independent progress report for the building owner (owner monitoring). Daily reports were filed on ${v.report_days} of ${v.work_days} working days. Of ${v.photos} site photos, ${v.verified} were verified as taken on site on the day reported, ${v.check} could not be fully checked and ${v.mismatch} did not match the date or the site.${v.site_set ? '' : ' The site location has not been set yet.'} Mention gaps in reporting plainly.`;
    content.monitoring = { ...v, list: v.list.map(({ id, report_date, status, reasons, distance_m, taken_at, supervisor }) => ({ id, report_date, status, reasons, distance_m, taken_at, supervisor })) };
    const order = { verified: 0, check: 1, mismatch: 2 };
    content.photos = [...v.list]
      .sort((a, b) => order[a.status] - order[b.status] || a.report_date.localeCompare(b.report_date))
      .slice(0, 12)
      .map((ph) => ({ filename: ph.filename, caption: `${ph.caption ? `${ph.caption}. ` : ''}${fmt(ph.report_date)}. ${stampText(ph)}`.slice(0, 200), source: 'report' }));
  }
  const id = Number(
    db
      .prepare('INSERT INTO progress_reports (project_id, type, number, title, period_from, period_to, status, data, content, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(p.id, type, number, monitoring ? `Verified progress report ${number}` : `${TYPES[type].name} ${number}`, from, to, 'generating', JSON.stringify(data), JSON.stringify(content), createdBy).lastInsertRowid
  );
  writeNarrative(loadById(id), p);
  return id;
}

// ------------------------------------------------------------------ routes

/** A report as the editor needs it. */
function full(req, r) {
  const p = companyProject(req, r.project_id);
  return { ...view(r), project: { id: p.id, name: p.name, my_role: isProjectAdmin(req, p.id) ? 'admin' : 'member' }, access: hasReportsAccess(req, r.type), ai: aiEnabled(), by_service: preparedByService('progress_report', r.id) };
}

export const progressReportsRouter = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Report types the company's plan includes: Starter has weekly reports only, Professional and Business have all four. */
export function reportTypesFor(req) {
  const f = planOf(req.company.id).features;
  if (isPlatformAdmin(req.user) || f.progress_reports) return Object.keys(TYPES);
  // Owner monitoring brings weekly reports with it, on any plan (an owner may be on Free).
  const monitored = db
    .prepare("SELECT 1 FROM pm_services WHERE company_id = ? AND service_type = 'owner_monitoring' AND status IN ('active', 'cancelled') AND current_period_end > ?")
    .get(req.company.id, new Date().toISOString());
  return f.weekly_reports || monitored ? ['weekly'] : [];
}
export const hasReportsAccess = (req, type = null) => (type ? reportTypesFor(req).includes(type) : reportTypesFor(req).length > 0);
const requireAccess = (req, type) => {
  if (hasReportsAccess(req, type)) return;
  if (type && type !== 'weekly') {
    throw new HttpError(402, `${TYPES[type].name}s are included in the ${planWith('progress_reports').name} plan and above. Upgrade on the Plan & billing page.`);
  }
  throw new HttpError(402, `Weekly progress reports are included in the ${planWith('weekly_reports').name} plan and above. Upgrade on the Plan & billing page.`);
};

const photoUpload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_req, file, cb) => cb(null, `prr-${Date.now()}-${crypto.randomBytes(5).toString('hex')}${path.extname(file.originalname).toLowerCase() === '.png' ? '.png' : '.jpg'}`),
  }),
  limits: { fileSize: 12 * 1024 * 1024, files: 12 },
  fileFilter: (_req, file, cb) => cb(null, /^image\/(jpeg|png)$/.test(file.mimetype)),
});

progressReportsRouter.get('/projects/:id/progress-reports', (req, res) => {
  const p = companyProject(req, req.params.id);
  const rows = db.prepare('SELECT * FROM progress_reports WHERE project_id = ? ORDER BY period_to DESC, id DESC').all(p.id);
  res.json({
    access: hasReportsAccess(req),
    allowed_types: reportTypesFor(req),
    upgrade_plan: planWith('progress_reports').name,
    ai: aiEnabled(),
    project: { id: p.id, name: p.name, client: p.client, start_date: p.start_date },
    types: Object.entries(TYPES).map(([key, t]) => ({ key, ...t })),
    reports: rows.map((r) => ({ id: r.id, type: r.type, type_name: TYPES[r.type].name, code: reportCode(r), title: r.title, period_from: r.period_from, period_to: r.period_to, status: r.status, updated_at: r.updated_at, published_at: r.published_at })),
  });
});

progressReportsRouter.post(
  '/projects/:id/progress-reports',
  photoUpload.array('photos', 12),
  wrap(async (req, res) => {
    const uploaded = req.files || [];
    try {
      const p = companyProject(req, req.params.id);
      const b = req.body || {};
      const type = TYPES[b.type] ? b.type : null;
      if (!type) throw new HttpError(400, 'Choose a report type.');
      requireAccess(req, type);
      const to = isDate(b.to) ? b.to : todayISO();
      let from = TYPES[type].period ? (isDate(b.from) ? b.from : null) : null;
      if (TYPES[type].period && !from) throw new HttpError(400, 'Choose the reporting period.');
      if (from && from > to) throw new HttpError(400, 'The period starts after it ends.');
      if (from && daysBetween(from, to) > 92) throw new HttpError(400, 'A reporting period can be up to 3 months long.');

      const number = db.prepare('SELECT COALESCE(MAX(number), 0) + 1 n FROM progress_reports WHERE project_id = ? AND type = ?').get(p.id, type).n;
      const data = computeReportData(p, type, from, to);
      const captions = (() => {
        try {
          return JSON.parse(b.captions || '[]');
        } catch {
          return [];
        }
      })();
      const photos = [
        ...uploaded.map((f, i) => ({ filename: f.filename, caption: String(captions[i] || '').slice(0, 200), source: 'upload' })),
        ...(from ? periodPhotos(p.id, from, to) : []).map((ph) => ({ filename: ph.filename, caption: ph.caption || `Site, ${fmt(ph.report_date)}`, source: 'report' })),
      ];
      const content = {
        sections: SECTIONS[type].map(([key, title]) => ({ key, title, text: '' })),
        notes: String(b.notes || '').slice(0, 6000),
        prepared_for: String(b.prepared_for || p.client || '').slice(0, 200),
        prepared_by: String(b.prepared_by || req.user.name).slice(0, 200),
        hidden: ['payments', 'variations', 'risk_register', 'quality'], // payment, variation and risk figures are opt-in for each report
        milestones: data.milestones || null,
        photos,
      };
      const title = String(b.title || '').trim().slice(0, 200) || `${TYPES[type].name} ${number}`;
      const id = db
        .prepare('INSERT INTO progress_reports (project_id, type, number, title, period_from, period_to, status, data, content, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(p.id, type, number, title, from, to, 'generating', JSON.stringify(data), JSON.stringify(content), req.user.name).lastInsertRowid;
      const r = load(req, id);
      writeNarrative(r, p);
      res.status(201).json(full(req, load(req, id)));
    } catch (e) {
      uploaded.forEach((f) => fs.rm(f.path, { force: true }, () => {}));
      throw e;
    }
  })
);

progressReportsRouter.get('/progress-reports/:rid', (req, res) => {
  res.json(full(req, load(req, req.params.rid)));
});

const editable = (req, r) => {
  requireAccess(req, r.type);
  if (r.status === 'published') throw new HttpError(409, 'This report is published. Unpublish it to make changes.');
  if (r.status === 'generating') throw new HttpError(409, 'The narrative is still being written. Please wait a moment.');
};

progressReportsRouter.put('/progress-reports/:rid', (req, res) => {
  const r = load(req, req.params.rid);
  editable(req, r);
  const b = req.body || {};
  const c = { ...r.content };
  if (Array.isArray(b.sections)) {
    c.sections = SECTIONS[r.type].map(([key, title]) => {
      const s = b.sections.find((x) => x?.key === key) || {};
      return { key, title: String(s.title ?? title).slice(0, 120) || title, text: String(s.text ?? '').slice(0, 20000) };
    });
  }
  for (const k of ['prepared_for', 'prepared_by', 'notes']) if (typeof b[k] === 'string') c[k] = b[k].slice(0, k === 'notes' ? 6000 : 200);
  if (Array.isArray(b.hidden)) c.hidden = b.hidden.map(String).slice(0, 30);
  if (Array.isArray(b.milestones) && c.milestones) {
    c.milestones = b.milestones.slice(0, 60).map((m) => ({
      key: String(m.key || crypto.randomBytes(4).toString('hex')).slice(0, 80),
      auto: Boolean(m.auto),
      name: String(m.name || '').slice(0, 200),
      planned: isDate(m.planned) ? m.planned : null,
      actual: isDate(m.actual) ? m.actual : null,
      forecast: isDate(m.forecast) ? m.forecast : null,
      progress: m.progress == null || m.progress === '' ? null : Math.max(0, Math.min(100, Number(m.progress) || 0)),
      status: String(m.status || '').slice(0, 80),
      remarks: String(m.remarks || '').slice(0, 1000),
    }));
  }
  if (Array.isArray(b.photos)) {
    const known = new Map((c.photos || []).map((p) => [p.filename, p]));
    const keep = b.photos.filter((p) => known.has(p?.filename)).map((p) => ({ ...known.get(p.filename), caption: String(p.caption || '').slice(0, 200) }));
    const dropped = (c.photos || []).filter((p) => !keep.some((k) => k.filename === p.filename) && p.source === 'upload');
    dropped.forEach((p) => fs.rm(path.join(UPLOAD_DIR, p.filename), { force: true }, () => {}));
    c.photos = keep;
  }
  const title = typeof b.title === 'string' && b.title.trim() ? b.title.trim().slice(0, 200) : r.title;
  save(r.id, { content: c, title });
  res.json(full(req, load(req, r.id)));
});

progressReportsRouter.post('/progress-reports/:rid/photos', photoUpload.array('photos', 12), (req, res) => {
  const files = req.files || [];
  try {
    const r = load(req, req.params.rid);
    editable(req, r);
    if (!files.length) throw new HttpError(400, 'Choose JPEG or PNG photos.');
    const photos = [...(r.content.photos || []), ...files.map((f) => ({ filename: f.filename, caption: '', source: 'upload' }))];
    if (photos.length > 24) throw new HttpError(400, 'A report can have up to 24 photos.');
    save(r.id, { content: { ...r.content, photos } });
    res.json(full(req, load(req, r.id)));
  } catch (e) {
    files.forEach((f) => fs.rm(f.path, { force: true }, () => {}));
    throw e;
  }
});

/** Recalculate the figures (e.g. after more daily reports were filed). Text edits are kept. */
progressReportsRouter.post('/progress-reports/:rid/refresh', (req, res) => {
  const r = load(req, req.params.rid);
  editable(req, r);
  const p = companyProject(req, r.project_id);
  const data = computeReportData(p, r.type, r.period_from, r.period_to);
  const c = { ...r.content };
  if (data.milestones && c.milestones) {
    // Update automatic milestones' dates and status; keep remarks and any rows the user added or edited.
    const fresh = new Map(data.milestones.map((m) => [m.key, m]));
    c.milestones = [
      ...c.milestones.map((m) => (m.auto && fresh.has(m.key) ? { ...fresh.get(m.key), remarks: m.remarks } : m)),
      ...data.milestones.filter((m) => !c.milestones.some((x) => x.key === m.key)),
    ];
  }
  save(r.id, { data, content: c });
  res.json(full(req, load(req, r.id)));
});

progressReportsRouter.post('/progress-reports/:rid/rewrite', (req, res) => {
  const r = load(req, req.params.rid);
  editable(req, r);
  if (typeof req.body?.notes === 'string') {
    r.content.notes = req.body.notes.slice(0, 6000);
    save(r.id, { content: r.content });
  }
  writeNarrative(load(req, r.id), companyProject(req, r.project_id), { keepEdits: true });
  res.json(full(req, load(req, r.id)));
});

progressReportsRouter.post('/progress-reports/:rid/publish', (req, res) => {
  const r = load(req, req.params.rid);
  editable(req, r);
  const signer = userSigner(req, null);
  if (wantsSign(req)) requireSaved(signer);
  save(r.id, { status: 'published', published_at: new Date().toISOString(), published_by: req.user.name, error: null });
  if (wantsSign(req)) signDoc(req, { type: 'progress_report', id: r.id, slot: 'prepared', signer });
  appEvents.emit('progress-report:published', { reportId: r.id, projectId: r.project_id, byUser: req.user.name });
  res.json(full(req, load(req, r.id)));
});

progressReportsRouter.post('/progress-reports/:rid/unpublish', (req, res) => {
  const r = load(req, req.params.rid);
  requireAccess(req, r.type);
  if (r.status !== 'published') throw new HttpError(400, 'This report is not published.');
  save(r.id, { status: 'draft', published_at: null, published_by: null });
  voidSignatures('progress_report', r.id, 'Report unpublished for changes');
  res.json(full(req, load(req, r.id)));
});

// Sign a published report: whoever prepared it, or a company admin as reviewed / approved.
progressReportsRouter.post('/progress-reports/:rid/sign', (req, res) => {
  const r = load(req, req.params.rid);
  requireAccess(req, r.type);
  if (r.status !== 'published') throw new HttpError(400, 'Publish the report before signing it.');
  const slot = req.body?.slot === 'approved' ? 'approved' : 'prepared';
  if (slot === 'approved' && !isProjectAdmin(req, r.project_id)) throw new HttpError(403, 'Only admins can approve a report.');
  const signer = userSigner(req, slot === 'approved' ? 'Project manager' : null);
  requireSaved(signer);
  signDoc(req, { type: 'progress_report', id: r.id, slot, signer });
  res.json(full(req, load(req, r.id)));
});

progressReportsRouter.delete('/progress-reports/:rid', (req, res) => {
  const r = load(req, req.params.rid);
  if (r.status === 'published' && !isProjectAdmin(req, r.project_id)) throw new HttpError(403, 'Only admins can delete a published report.');
  db.prepare('DELETE FROM progress_reports WHERE id = ?').run(r.id);
  try {
    db.prepare("DELETE FROM report_comments WHERE doc_type = 'progress_report' AND doc_id = ?").run(r.id);
  } catch {}
  for (const p of r.content.photos || []) if (p.source === 'upload') fs.rm(path.join(UPLOAD_DIR, p.filename), { force: true }, () => {});
  res.json({ ok: true });
});

progressReportsRouter.get('/progress-reports/:rid/photo/:file', (req, res) => {
  const r = load(req, req.params.rid);
  const ph = (r.content.photos || []).find((p) => p.filename === req.params.file);
  if (!ph || (ph.source === 'report' && !photoForCompany(req, ph.filename))) throw new HttpError(404, 'Not found');
  res.set('Cache-Control', 'private, max-age=604800');
  res.sendFile(path.join(UPLOAD_DIR, ph.filename));
});

progressReportsRouter.get('/progress-reports/:rid/pdf', (req, res) => {
  const r = load(req, req.params.rid);
  if (r.status === 'generating') throw new HttpError(409, 'The narrative is still being written. Please wait a moment.');
  const p = companyProject(req, r.project_id);
  const name = `${(p.name || 'Project').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 50)}_${reportCode(r)}${r.status === 'published' ? '' : '_DRAFT'}.pdf`;
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="${name}"`);
  renderProgressReportPdf(
    { project: p, report: view(r), branding: brandingForProject(p) },
    res
  );
});
