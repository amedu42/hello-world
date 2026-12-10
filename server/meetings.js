// Meetings, minutes and the action log (Communication, Professional and Business).
// Agendas fill themselves from the project's live data; minutes are issued by email with a secure link (no login),
// and actions are tracked to completion by their owners (team members in the app, client users in the portal).
import express from 'express';
import crypto from 'node:crypto';
import { db, tx } from './db.js';
import { brandingForProject, isPlatformAdmin, isProjectAdmin, memberOnProject, projectScope } from './auth.js';
import { planOf } from './plans.js';
import { notifyComms, notifyMember } from './notifications.js';
import { appUrl, mailFrom, meetingInviteEmail, minutesEmail, sendMail } from './mail.js';
import { CommsError as HttpError, commsProject, esc, isDate, isEmail, line1, nextNumber, nice, rcode, sha256, text, today, wrap } from './comms.js';
import { computeReportData } from './progressReports.js';
import { qualitySummary } from './quality.js';
import { riskSummary, safetyStats, INCIDENT_TYPES } from './risks.js';
import { completionDates } from './variations.js';
import { aiEnabled, describeAIError, draftMinutesWithAI } from './ai.js';
import { renderMeetingPdf } from './meetingPdf.js';
import { openInstructionLines } from './instructions.js';
import { requireSaved, signDoc, signaturesFor, signaturesPublic, userSigner, voidSignatures, wantsSign } from './signatures.js';

db.exec(`
CREATE TABLE IF NOT EXISTS meetings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  type TEXT NOT NULL DEFAULT 'progress',
  title TEXT NOT NULL,
  date TEXT NOT NULL, start_time TEXT, end_time TEXT,
  location TEXT, join_link TEXT,
  chair TEXT, minute_taker TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled',   -- scheduled | issued | cancelled
  uid TEXT NOT NULL,                          -- calendar UID
  invite_seq INTEGER NOT NULL DEFAULT 0,      -- calendar SEQUENCE (bumped on every update)
  invited_at TEXT, invited_when TEXT,         -- invited_when: date/time/place the last invitation carried
  issued_at TEXT, issued_by TEXT,
  shared_portal INTEGER NOT NULL DEFAULT 0,
  previous_id INTEGER,
  created_by TEXT, user_id INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(project_id, number)
);
CREATE TABLE IF NOT EXISTS meeting_attendees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                          -- team | client | external
  user_id INTEGER, client_user_id INTEGER,
  name TEXT NOT NULL, email TEXT, company TEXT,
  attendance TEXT NOT NULL DEFAULT 'expected', -- expected | present | apologies | absent | copy (distribution only)
  invited INTEGER NOT NULL DEFAULT 0,
  minutes_sent INTEGER NOT NULL DEFAULT 0,
  opened_at TEXT
);
CREATE TABLE IF NOT EXISTS meeting_links (
  token_hash TEXT PRIMARY KEY,
  attendee_id INTEGER NOT NULL REFERENCES meeting_attendees(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meeting_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'custom',        -- custom, or a standing item key
  title TEXT NOT NULL,
  notes TEXT, decisions TEXT,
  snapshot TEXT                                -- standing item figures, frozen when the minutes are issued
);
CREATE TABLE IF NOT EXISTS meeting_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES meeting_items(id) ON DELETE SET NULL,
  number INTEGER NOT NULL,
  description TEXT NOT NULL,
  owner_kind TEXT NOT NULL DEFAULT 'none',     -- team | client | external | none
  owner_user_id INTEGER, owner_client_user_id INTEGER,
  owner_name TEXT, owner_email TEXT,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'open',         -- open | done
  done_at TEXT, done_by TEXT, done_note TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(project_id, number)
);
CREATE INDEX IF NOT EXISTS idx_meetings_project ON meetings(project_id, date);
CREATE INDEX IF NOT EXISTS idx_mactions_project ON meeting_actions(project_id, status);
CREATE INDEX IF NOT EXISTS idx_mactions_owner ON meeting_actions(owner_user_id, status);
`);

export const STANDING = {
  last_minutes: 'Minutes of the last meeting',
  actions: 'Actions from previous meetings',
  progress: 'Progress against the programme',
  rfis: 'RFIs, site instructions and design information',
  quality: 'Quality',
  safety: 'Health and safety',
  risks: 'Risks',
  variations: 'Variations and extensions of time',
  aob: 'Any other business',
};
export const MEETING_TYPES = {
  progress: { label: 'Site progress meeting', items: ['last_minutes', 'actions', 'progress', 'rfis', 'quality', 'safety', 'risks', 'variations', 'aob'] },
  client: { label: 'Client progress review', items: ['last_minutes', 'actions', 'progress', 'variations', 'quality', 'safety', 'risks', 'aob'] },
  design: { label: 'Design coordination', items: ['last_minutes', 'actions', 'rfis', 'aob'], custom: ['Drawings and information required'] },
  prestart: { label: 'Pre-start meeting', items: ['progress', 'safety', 'risks', 'aob'], custom: ['Contract, programme and key dates', 'Site set-up, access and logistics', 'Roles, contacts and communication'] },
  safety: { label: 'Safety / toolbox talk', items: ['actions', 'safety', 'aob'], custom: ['Topic of the talk'] },
  other: { label: 'Other meeting', items: ['last_minutes', 'actions', 'aob'] },
};
export const ATTENDANCE = { expected: 'Invited', present: 'Present', apologies: 'Apologies', absent: 'Absent', copy: 'Copy only' };
export const mcode = (m) => `MTG-${String(m.number).padStart(3, '0')}`;
export const acode = (a) => `A-${String(a.number).padStart(3, '0')}`;
const LINK_DAYS = 120;
const isTime = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t || '');
const isAdmin = (req) => isProjectAdmin(req); // global admins, and project admins on this request's project

/** Which standing items the project's plan supports (quality and risks are Business; variations need Cost control). */
function availableStanding(project) {
  const f = planOf(project.company_id).features;
  return Object.keys(STANDING).filter((k) => (k === 'quality' ? f.quality : ['safety', 'risks'].includes(k) ? f.risks : k === 'variations' ? f.costs : true));
}

// ------------------------------------------------------------------ the self-filling agenda
function previousMeeting(m) {
  return db
    .prepare("SELECT * FROM meetings WHERE project_id = ? AND status = 'issued' AND id != ? AND (date < ? OR (date = ? AND id < ?)) ORDER BY date DESC, id DESC LIMIT 1")
    .get(m.project_id, m.id, m.date, m.date, m.id);
}
const ownerLabel = (a) => a.owner_name || 'Unassigned';
function actionLine(a, asOf) {
  const overdue = a.status === 'open' && a.due_date && a.due_date < asOf;
  return {
    text: `${acode(a)} ${a.description} – ${ownerLabel(a)}${a.due_date ? `, due ${nice(a.due_date)}` : ''}`,
    tag: a.status === 'done' ? `Done ${nice(a.done_at)}` : overdue ? 'Overdue' : 'Open',
    tone: a.status === 'done' ? 'good' : overdue ? 'bad' : 'warn',
  };
}

/** Lines of live figures for a standing agenda item. Each line: { text, tag?, tone? }. */
export function standingLines(project, m, key) {
  const asOf = m.date < today() ? m.date : today();
  const prev = previousMeeting(m);
  const since = prev?.date || null;
  const L = [];
  try {
    if (key === 'last_minutes') {
      if (prev) L.push({ text: `Minutes of ${mcode(prev)} ${prev.title} (${nice(prev.date)}), issued ${nice(prev.issued_at)}: confirm them as a true record or note corrections.` });
      else L.push({ text: 'No earlier minutes on record.' });
    } else if (key === 'actions') {
      const rows = db
        .prepare("SELECT * FROM meeting_actions WHERE project_id = ? AND meeting_id != ? AND (status = 'open' OR (? IS NOT NULL AND done_at >= ?)) ORDER BY status DESC, COALESCE(due_date, '9999'), number LIMIT 40")
        .all(project.id, m.id, since, since || '');
      if (!rows.length) L.push({ text: 'No actions outstanding from earlier meetings.' });
      for (const a of rows) L.push(actionLine(a, asOf));
    } else if (key === 'progress') {
      const d = computeReportData(project, 'milestone', null, asOf);
      if (!d.has_programme) L.push({ text: 'No work programme uploaded yet.' });
      else {
        const o = d.overall;
        L.push({ text: `Overall ${o.actual}% complete${o.planned != null ? ` against ${o.planned}% planned` : ''}`, tag: o.variance == null ? null : o.variance >= 0 ? 'On or ahead of plan' : `${Math.abs(o.variance)} points behind`, tone: o.variance == null ? null : o.variance >= 0 ? 'good' : o.variance > -5 ? 'warn' : 'bad' });
        if (o.forecast_finish) L.push({ text: `Forecast completion ${nice(o.forecast_finish)}${d.project.finish ? ` (contract ${nice(d.project.finish)}${d.project.eot_days ? `, extended ${d.project.eot_days} days` : ''})` : ''}` });
        for (const b of d.behind.slice(0, 6)) L.push({ text: `${b.name}: ${b.actual}% done, ${b.planned}% planned`, tag: 'Behind', tone: 'bad' });
      }
      const last = db.prepare('SELECT report_date FROM reports WHERE project_id = ? ORDER BY report_date DESC LIMIT 1').get(project.id);
      L.push({ text: last ? `Latest daily report: ${nice(last.report_date)}` : 'No daily reports yet.' });
    } else if (key === 'rfis') {
      const open = db.prepare("SELECT * FROM rfis WHERE project_id = ? AND status = 'sent' ORDER BY number").all(project.id);
      for (const r of open) {
        const overdue = r.needed_by && r.needed_by < asOf;
        L.push({ text: `${rcode(r)} ${r.subject}${r.needed_by ? `, needed by ${nice(r.needed_by)}` : ''}`, tag: overdue ? 'Overdue' : 'Awaiting answer', tone: overdue ? 'bad' : 'warn' });
      }
      const answered = since ? db.prepare("SELECT * FROM rfis WHERE project_id = ? AND answered_at >= ? ORDER BY number").all(project.id, since) : [];
      for (const r of answered) L.push({ text: `${rcode(r)} ${r.subject}: answered by ${r.answered_by} on ${nice(r.answered_at)}`, tag: 'Answered', tone: 'good' });
      if (!L.length) L.push({ text: 'No RFIs awaiting an answer.' });
      L.push(...openInstructionLines(project.id, asOf));
    } else if (key === 'quality') {
      const q = qualitySummary(project.id);
      L.push({ text: `First-time inspection pass rate: ${q.first_time_pass == null ? 'no inspections signed off yet' : `${q.first_time_pass}%`}` });
      if (q.awaiting_approval) L.push({ text: `${q.awaiting_approval} hold point${q.awaiting_approval === 1 ? '' : 's'} awaiting the consultant's approval`, tone: 'warn', tag: 'Waiting' });
      L.push({ text: `${q.snags_open} open snag${q.snags_open === 1 ? '' : 's'}${q.by_trade.length ? ` (${q.by_trade.slice(0, 4).map((t) => `${t.trade} ${t.n}`).join(', ')})` : ''}, ${q.snags_fixed} fixed and waiting to be verified`, tone: q.snags_overdue ? 'bad' : null, tag: q.snags_overdue ? `${q.snags_overdue} overdue` : null });
      const ncrs = db.prepare("SELECT number, title, severity FROM ncrs WHERE project_id = ? AND status != 'closed' ORDER BY number").all(project.id);
      for (const n of ncrs.slice(0, 6)) L.push({ text: `NCR-${String(n.number).padStart(3, '0')} ${n.title}`, tag: `Open (${n.severity})`, tone: 'bad' });
      if (q.tests_pending) L.push({ text: `${q.tests_pending} test result${q.tests_pending === 1 ? '' : 's'} awaited` });
    } else if (key === 'safety') {
      const s = safetyStats(project, asOf);
      L.push({ text: s.days_since_lti == null ? 'Days since a lost-time injury: set a project start date' : `${s.days_since_lti} days since a lost-time injury`, tone: 'good' });
      const inc = db.prepare('SELECT type, COUNT(*) n FROM incidents WHERE project_id = ? AND date > ? AND date <= ? GROUP BY type').all(project.id, since || '0000', asOf);
      if (!inc.length) L.push({ text: since ? `No incidents reported since ${nice(since)}.` : 'No incidents reported.' });
      for (const i of inc) L.push({ text: `${i.n} × ${INCIDENT_TYPES[i.type] || i.type}${since ? ` since ${nice(since)}` : ''}`, tone: ['lost_time', 'dangerous', 'medical'].includes(i.type) ? 'bad' : 'warn' });
      const open = db.prepare("SELECT COUNT(*) n FROM incidents WHERE project_id = ? AND status = 'open'").get(project.id).n;
      if (open) L.push({ text: `${open} incident investigation${open === 1 ? '' : 's'} open`, tone: 'warn' });
    } else if (key === 'risks') {
      const r = riskSummary(project.id);
      L.push({ text: `${r.open} open risk${r.open === 1 ? '' : 's'}: ${r.critical} critical, ${r.high} high` });
      for (const t of r.top) L.push({ text: `${t.code} ${t.title}`, tag: `${t.rating[0].toUpperCase()}${t.rating.slice(1)} (${t.score})`, tone: ['critical', 'high'].includes(t.rating) ? 'bad' : 'warn' });
      if (r.overdue_actions) L.push({ text: `${r.overdue_actions} risk action${r.overdue_actions === 1 ? '' : 's'} overdue`, tone: 'bad' });
    } else if (key === 'variations') {
      const pending = db.prepare("SELECT number, title, days_claimed FROM variations WHERE project_id = ? AND status = 'submitted' ORDER BY number").all(project.id);
      for (const v of pending) L.push({ text: `V-${String(v.number).padStart(3, '0')} ${v.title}${v.days_claimed ? `, ${v.days_claimed} extra days claimed` : ''}`, tag: 'Awaiting approval', tone: 'warn' });
      const decided = since ? db.prepare("SELECT number, title, status FROM variations WHERE project_id = ? AND decided_at >= ? AND status IN ('approved','rejected') ORDER BY number").all(project.id, since) : [];
      for (const v of decided) L.push({ text: `V-${String(v.number).padStart(3, '0')} ${v.title}`, tag: v.status === 'approved' ? 'Approved' : 'Rejected', tone: v.status === 'approved' ? 'good' : 'bad' });
      const eot = completionDates(project, null, asOf);
      if (eot.days) L.push({ text: `Extensions of time granted: ${eot.days} days; completion now ${nice(eot.revised)}` });
      if (!L.length) L.push({ text: 'No variations awaiting a decision.' });
    }
  } catch (e) {
    console.warn('Agenda figures failed:', key, e.message);
    L.push({ text: 'Figures not available.' });
  }
  return L;
}

// ------------------------------------------------------------------ loading
export function loadMeeting(id, { withLinks = false } = {}) {
  const m0 = db.prepare('SELECT * FROM meetings WHERE id = ?').get(id);
  if (!m0) return null;
  const m = { ...m0, code: mcode(m0), shared_portal: Boolean(m0.shared_portal), type_label: MEETING_TYPES[m0.type]?.label || 'Meeting' };
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(m.project_id);
  m.items = db.prepare('SELECT * FROM meeting_items WHERE meeting_id = ? ORDER BY sort_order, id').all(m.id).map((it) => {
    let lines = null;
    if (STANDING[it.kind] && it.kind !== 'aob') {
      if (it.snapshot) {
        try {
          lines = JSON.parse(it.snapshot);
        } catch {
          lines = [];
        }
      } else if (m.status !== 'cancelled') lines = standingLines(project, m, it.kind);
    }
    const { snapshot, ...rest } = it;
    return { ...rest, lines };
  });
  m.attendees = db.prepare('SELECT id, kind, user_id, client_user_id, name, email, company, attendance, invited, minutes_sent, opened_at FROM meeting_attendees WHERE meeting_id = ? ORDER BY id').all(m.id).map((a) => ({ ...a }));
  m.actions = db.prepare('SELECT * FROM meeting_actions WHERE meeting_id = ? ORDER BY number').all(m.id).map((a) => ({ ...a, code: acode(a) }));
  const prev = m.previous_id ? db.prepare('SELECT id, number, title, date FROM meetings WHERE id = ?').get(m.previous_id) : null;
  m.previous = prev ? { id: prev.id, code: mcode(prev), date: prev.date } : null;
  const next = db.prepare('SELECT id, number, date FROM meetings WHERE previous_id = ?').get(m.id);
  m.next = next ? { id: next.id, code: mcode(next), date: next.date } : null;
  m.invite_outdated = Boolean(m.invited_at && m.invited_when !== whenKey(m));
  m.signatures = signaturesPublic('minutes', m.id);
  return m;
}
const whenKey = (m) => [m.date, m.start_time, m.end_time, m.location, m.join_link].join('|');
export const whenText = (m) => `${new Date(m.date + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}${m.start_time ? `, ${m.start_time}${m.end_time ? `–${m.end_time}` : ''}` : ''}`;

function meetingFor(req, mid) {
  const row = db.prepare(`SELECT m.id, m.project_id FROM meetings m JOIN projects p ON p.id = m.project_id WHERE m.id = ? AND ${projectScope(req).sql}`).get(mid, ...projectScope(req).params);
  if (!row) throw new HttpError(404, 'Meeting not found');
  return { m: loadMeeting(row.id), p: commsProject(req, row.project_id) };
}
function actionFor(req, aid) {
  const row = db.prepare(`SELECT a.id, a.project_id FROM meeting_actions a JOIN projects p ON p.id = a.project_id WHERE a.id = ? AND ${projectScope(req).sql}`).get(aid, ...projectScope(req).params);
  if (!row) throw new HttpError(404, 'Action not found');
  const a = db.prepare('SELECT * FROM meeting_actions WHERE id = ?').get(row.id);
  return { a: { ...a, code: acode(a) }, p: commsProject(req, row.project_id) };
}

export function actionLog(projectId) {
  return db
    .prepare('SELECT a.*, m.number AS m_number, m.title AS m_title, m.date AS m_date FROM meeting_actions a JOIN meetings m ON m.id = a.meeting_id WHERE a.project_id = ? ORDER BY a.status DESC, COALESCE(a.due_date, \'9999\'), a.number')
    .all(projectId)
    .map((a) => ({ ...a, code: acode(a), meeting: { id: a.meeting_id, code: mcode({ number: a.m_number }), title: a.m_title, date: a.m_date }, overdue: a.status === 'open' && Boolean(a.due_date) && a.due_date < today() }));
}

export function meetingsSummary(projectId) {
  const t = today();
  const next = db.prepare("SELECT id, number, title, date, start_time FROM meetings WHERE project_id = ? AND status = 'scheduled' AND date >= ? ORDER BY date, start_time LIMIT 1").get(projectId, t);
  const acts = db.prepare("SELECT due_date FROM meeting_actions WHERE project_id = ? AND status = 'open'").all(projectId);
  return {
    next: next ? { id: next.id, code: mcode(next), title: next.title, date: next.date, time: next.start_time } : null,
    actions_open: acts.length,
    actions_overdue: acts.filter((a) => a.due_date && a.due_date < t).length,
    meetings: db.prepare("SELECT COUNT(*) n FROM meetings WHERE project_id = ? AND status != 'cancelled'").get(projectId).n,
  };
}

// ------------------------------------------------------------------ saving
function readMeeting(b, cur = {}) {
  const d = (k) => (b[k] === undefined ? cur[k] : b[k]);
  const title = line1(d('title'), 160);
  if (!title) throw new HttpError(400, 'Give the meeting a title.');
  if (!isDate(d('date'))) throw new HttpError(400, 'Choose the meeting date.');
  const st = d('start_time') || null, et = d('end_time') || null;
  if (st && !isTime(st)) throw new HttpError(400, 'Enter the start time as HH:MM.');
  if (et && !isTime(et)) throw new HttpError(400, 'Enter the end time as HH:MM.');
  if (st && et && et <= st) throw new HttpError(400, 'The meeting must end after it starts.');
  let link = line1(d('join_link'), 300);
  if (link && !/^https?:\/\//i.test(link)) link = `https://${link}`;
  return {
    type: MEETING_TYPES[d('type')] ? d('type') : 'other', title, date: d('date'), start_time: st, end_time: et,
    location: line1(d('location'), 200), join_link: link, chair: line1(d('chair'), 120), minute_taker: line1(d('minute_taker'), 120),
  };
}
function resolvePerson(p, x) {
  if (x.kind === 'team' || x.type === 'team') {
    const u = db.prepare(`SELECT u.id, u.name, u.email FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? AND m.status = 'active' AND u.id = ? AND ${memberOnProject('m')}`).get(p.company_id, x.user_id ?? x.id, p.id);
    return u ? { kind: 'team', user_id: u.id, name: u.name, email: u.email, company: null } : null;
  }
  if (x.kind === 'client' || x.type === 'client') {
    const c = db.prepare('SELECT cu.id, cu.name, cu.email FROM project_clients pc JOIN client_users cu ON cu.id = pc.client_user_id WHERE pc.project_id = ? AND cu.id = ?').get(p.id, x.client_user_id ?? x.id);
    return c ? { kind: 'client', client_user_id: c.id, name: c.name, email: c.email, company: null } : null;
  }
  const name = line1(x.name, 120);
  const email = String(x.email || '').trim().toLowerCase() || null;
  if (!name && !email) return null;
  if (email && !isEmail(email)) throw new HttpError(400, `“${x.email}” is not a valid email address.`);
  return { kind: 'external', name: name || email, email, company: line1(x.company, 120) };
}
function saveAttendees(p, mid, list) {
  const keep = new Set();
  const seen = new Set();
  for (const x of list.slice(0, 80)) {
    const att = ATTENDANCE[x.attendance] ? x.attendance : 'expected';
    if (x.id) {
      const row = db.prepare('SELECT id, kind, name, email FROM meeting_attendees WHERE id = ? AND meeting_id = ?').get(x.id, mid);
      if (row) {
        if (row.kind === 'external') {
          const r = resolvePerson(p, { ...x, kind: 'external' });
          if (r) db.prepare('UPDATE meeting_attendees SET name = ?, email = ?, company = ?, attendance = ? WHERE id = ?').run(r.name, r.email, r.company, att, row.id);
        } else db.prepare('UPDATE meeting_attendees SET attendance = ? WHERE id = ?').run(att, row.id);
        keep.add(row.id);
        seen.add(row.email || `#${row.id}`);
        continue;
      }
    }
    const r = resolvePerson(p, x);
    if (!r) continue;
    const key = r.email || `${r.kind}:${r.user_id || r.client_user_id || r.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    keep.add(Number(db.prepare('INSERT INTO meeting_attendees (meeting_id, kind, user_id, client_user_id, name, email, company, attendance) VALUES (?,?,?,?,?,?,?,?)').run(mid, r.kind, r.user_id || null, r.client_user_id || null, r.name, r.email, r.company, att).lastInsertRowid));
  }
  for (const row of db.prepare('SELECT id FROM meeting_attendees WHERE meeting_id = ?').all(mid)) if (!keep.has(row.id)) db.prepare('DELETE FROM meeting_attendees WHERE id = ?').run(row.id);
}
function saveItems(p, mid, list) {
  const avail = availableStanding(p);
  const keep = new Set();
  list.slice(0, 40).forEach((x, i) => {
    const kind = STANDING[x.kind] && avail.includes(x.kind) ? x.kind : 'custom';
    const title = line1(x.title, 200) || STANDING[kind] || null;
    if (!title) return;
    const row = x.id ? db.prepare('SELECT id FROM meeting_items WHERE id = ? AND meeting_id = ?').get(x.id, mid) : null;
    if (row) {
      db.prepare('UPDATE meeting_items SET sort_order = ?, title = ?, notes = ?, decisions = ? WHERE id = ?').run(i, title, text(x.notes, 8000), text(x.decisions, 4000), row.id);
      keep.add(row.id);
    } else keep.add(Number(db.prepare('INSERT INTO meeting_items (meeting_id, sort_order, kind, title, notes, decisions) VALUES (?,?,?,?,?,?)').run(mid, i, kind, title, text(x.notes, 8000), text(x.decisions, 4000)).lastInsertRowid));
  });
  for (const row of db.prepare('SELECT id FROM meeting_items WHERE meeting_id = ?').all(mid)) if (!keep.has(row.id)) db.prepare('DELETE FROM meeting_items WHERE id = ?').run(row.id);
}
function defaultItems(p, type) {
  const avail = availableStanding(p);
  const t = MEETING_TYPES[type] || MEETING_TYPES.other;
  const standing = t.items.filter((k) => avail.includes(k));
  const aob = standing.includes('aob') ? ['aob'] : [];
  return [...standing.filter((k) => k !== 'aob').map((k) => ({ kind: k })), ...(t.custom || []).map((title) => ({ kind: 'custom', title })), ...aob.map((k) => ({ kind: k }))];
}
function readOwner(p, m, b) {
  const t = b.owner_type || 'none';
  if (t === 'none') return { owner_kind: 'none', owner_user_id: null, owner_client_user_id: null, owner_name: null, owner_email: null };
  if (t === 'attendee') {
    const at = db.prepare('SELECT * FROM meeting_attendees WHERE id = ? AND meeting_id = ?').get(b.owner_id, m.id);
    if (!at) throw new HttpError(400, 'Choose who owns the action.');
    return { owner_kind: at.kind, owner_user_id: at.user_id, owner_client_user_id: at.client_user_id, owner_name: at.name + (at.company ? ` (${at.company})` : ''), owner_email: at.email };
  }
  const r = resolvePerson(p, { kind: t, id: b.owner_id, name: b.owner_name, email: b.owner_email });
  if (!r) throw new HttpError(400, 'Choose who owns the action.');
  return { owner_kind: r.kind, owner_user_id: r.user_id || null, owner_client_user_id: r.client_user_id || null, owner_name: r.name, owner_email: r.email || null };
}

// ------------------------------------------------------------------ calendar invitations (.ics)
const icsEsc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function fold(line) {
  const out = [];
  let s = line;
  while (s.length > 74) {
    out.push(s.slice(0, 74));
    s = ' ' + s.slice(74);
  }
  out.push(s);
  return out.join('\r\n');
}
export function buildIcs(m, { project, company, method = 'REQUEST', link }) {
  const dt = (t) => `${m.date.replace(/-/g, '')}T${(t || '09:00').replace(':', '')}00`;
  const end = m.end_time || (m.start_time ? `${String(Math.min(23, Number(m.start_time.slice(0, 2)) + 1)).padStart(2, '0')}:${m.start_time.slice(3)}` : '10:00');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const agenda = m.items.map((it, i) => `${i + 1}. ${it.title}`).join('\n');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Proj4D//Meetings//EN', 'CALSCALE:GREGORIAN', `METHOD:${method}`,
    'BEGIN:VEVENT', `UID:${m.uid}`, `SEQUENCE:${m.invite_seq}`, `DTSTAMP:${stamp}`, `DTSTART:${dt(m.start_time)}`, `DTEND:${dt(end)}`,
    `SUMMARY:${icsEsc(`${m.code} ${m.title} – ${project.name}`)}`,
    m.location || m.join_link ? `LOCATION:${icsEsc(m.location || m.join_link)}` : null,
    `DESCRIPTION:${icsEsc(`${m.type_label} on ${project.name}.${m.join_link ? `\nJoin online: ${m.join_link}` : ''}\n\nAgenda:\n${agenda}${link ? `\n\nAgenda with the latest figures: ${link}` : ''}`)}`,
    m.join_link ? `URL:${m.join_link}` : null,
    `ORGANIZER;CN=${icsEsc(company)}:mailto:${mailFrom() || 'noreply@proj4d.app'}`,
    ...m.attendees.filter((a) => a.email && a.attendance !== 'copy').map((a) => `ATTENDEE;CN=${icsEsc(a.name)};ROLE=REQ-PARTICIPANT;RSVP=FALSE:mailto:${a.email}`),
    `STATUS:${method === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED'}`,
    'END:VEVENT', 'END:VCALENDAR',
  ].filter(Boolean);
  return lines.map(fold).join('\r\n') + '\r\n';
}

function newLink(attendeeId) {
  const token = crypto.randomBytes(24).toString('base64url');
  db.prepare('INSERT INTO meeting_links (token_hash, attendee_id, expires_at) VALUES (?,?,?)').run(sha256(token), attendeeId, new Date(Date.now() + LINK_DAYS * 86400000).toISOString());
  return token;
}
const baseUrl = (req) => appUrl(req) || `${req.protocol}://${req.get('host')}`;
const companyName = (p) => db.prepare('SELECT name FROM companies WHERE id = ?').get(p.company_id)?.name || '';
// Team members and portal users open the meeting in the app / portal; outside people get a secure link.
function personalLink(req, p, a) {
  if (a.kind === 'team') return `${baseUrl(req)}/projects/${p.id}/meetings/${a.meeting_id}`;
  return `${baseUrl(req)}/shared/m/${newLink(a.id)}`;
}

async function sendInvites(req, p, m, { method = 'REQUEST', update = false } = {}) {
  const company = companyName(p);
  let emailed = 0;
  const people = db.prepare("SELECT * FROM meeting_attendees WHERE meeting_id = ? AND email IS NOT NULL AND attendance != 'copy'" + (method === 'CANCEL' ? ' AND invited = 1' : '')).all(m.id);
  for (const a of people) {
    try {
      const link = method === 'CANCEL' ? null : personalLink(req, p, a);
      const mail = meetingInviteEmail({
        name: a.name, company, project: p.name, code: m.code, title: m.title, when: whenText(m), where: m.location, joinLink: m.join_link,
        link, agenda: m.items.map((it) => it.title), update, cancelled: method === 'CANCEL', sender: req.user.name,
      });
      const ok = await sendMail({ to: a.email, ...mail, icalEvent: { method, filename: method === 'CANCEL' ? 'cancelled.ics' : 'invite.ics', content: buildIcs(m, { project: p, company, method, link }) } });
      if (ok) {
        emailed++;
        db.prepare('UPDATE meeting_attendees SET invited = 1 WHERE id = ?').run(a.id);
      }
    } catch (e) {
      console.error('Meeting invitation failed:', e.message);
    }
  }
  return { emailed, people: people.length };
}

// ------------------------------------------------------------------ routes (app)
export const meetingsRouter = express.Router();

meetingsRouter.get('/projects/:id/meetings', (req, res) => {
  const p = commsProject(req, req.params.id);
  const avail = availableStanding(p);
  res.json({
    project: { id: p.id, name: p.name },
    role: isAdmin(req) ? 'admin' : 'member',
    me: req.user.id,
    types: Object.fromEntries(Object.entries(MEETING_TYPES).map(([k, t]) => [k, { label: t.label, items: t.items.filter((x) => avail.includes(x)), custom: t.custom || [] }])),
    standing: Object.fromEntries(avail.map((k) => [k, STANDING[k]])),
    attendance: ATTENDANCE,
    summary: meetingsSummary(p.id),
    meetings: db.prepare('SELECT * FROM meetings WHERE project_id = ? ORDER BY date DESC, id DESC LIMIT 200').all(p.id).map((m) => ({
      id: m.id, code: mcode(m), title: m.title, type: m.type, date: m.date, start_time: m.start_time, status: m.status, location: m.location,
      attendees: db.prepare("SELECT COUNT(*) n FROM meeting_attendees WHERE meeting_id = ? AND attendance != 'copy'").get(m.id).n,
      actions: db.prepare('SELECT COUNT(*) n FROM meeting_actions WHERE meeting_id = ?').get(m.id).n,
      invited: Boolean(m.invited_at), shared_portal: Boolean(m.shared_portal),
    })),
    actions: actionLog(p.id),
  });
});
meetingsRouter.get('/projects/:id/meetings/summary', (req, res) => {
  const p = commsProject(req, req.params.id);
  res.json(meetingsSummary(p.id));
});

meetingsRouter.post('/projects/:id/meetings', (req, res) => {
  const p = commsProject(req, req.params.id);
  const b = req.body || {};
  const f = readMeeting({ type: 'progress', ...b });
  const id = tx(() => {
    const mid = Number(
      db.prepare('INSERT INTO meetings (project_id, number, type, title, date, start_time, end_time, location, join_link, chair, minute_taker, uid, created_by, user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(p.id, nextNumber('meetings', p.id), f.type, f.title, f.date, f.start_time, f.end_time, f.location, f.join_link, f.chair, f.minute_taker, `${crypto.randomUUID()}@proj4d`, req.user.name, req.user.id).lastInsertRowid
    );
    saveItems(p, mid, Array.isArray(b.items) ? b.items : defaultItems(p, f.type));
    saveAttendees(p, mid, Array.isArray(b.attendees) ? b.attendees : [{ kind: 'team', user_id: req.user.id }]);
    return mid;
  });
  res.status(201).json(loadMeeting(id));
});
meetingsRouter.get('/meetings/:mid', (req, res) => {
  const { m, p } = meetingFor(req, req.params.mid);
  const avail = availableStanding(p);
  res.json({
    ...m,
    meta: {
      project: { id: p.id, name: p.name },
      role: isAdmin(req) ? 'admin' : 'member',
      me: req.user.id,
      types: Object.fromEntries(Object.entries(MEETING_TYPES).map(([k, t]) => [k, t.label])),
      standing: Object.fromEntries(avail.map((k) => [k, STANDING[k]])),
      attendance: ATTENDANCE,
      ai: aiEnabled() && (isPlatformAdmin(req.user) || Boolean(planOf(p.company_id).features.notes)),
      team: db.prepare(`SELECT u.id, u.name, u.email FROM company_members cm JOIN users u ON u.id = cm.user_id WHERE cm.company_id = ? AND cm.status = 'active' AND ${memberOnProject('cm')} ORDER BY lower(u.name)`).all(p.company_id, p.id).map((u) => ({ ...u })),
      portal_people: db.prepare('SELECT cu.id, cu.name, cu.email, pc.role FROM project_clients pc JOIN client_users cu ON cu.id = pc.client_user_id WHERE pc.project_id = ? ORDER BY lower(cu.name)').all(p.id).map((c) => ({ ...c })),
    },
  });
});
meetingsRouter.put('/meetings/:mid', (req, res) => {
  const { m, p } = meetingFor(req, req.params.mid);
  const b = req.body || {};
  if (m.status === 'cancelled') throw new HttpError(400, 'This meeting was cancelled.');
  const admin = isAdmin(req);
  if (m.status === 'issued' && !admin) throw new HttpError(403, 'The minutes have been issued. Only an admin can change them.');
  tx(() => {
    if (m.status !== 'issued') {
      const f = readMeeting(b, m);
      db.prepare('UPDATE meetings SET type=?, title=?, date=?, start_time=?, end_time=?, location=?, join_link=?, chair=?, minute_taker=? WHERE id=?').run(f.type, f.title, f.date, f.start_time, f.end_time, f.location, f.join_link, f.chair, f.minute_taker, m.id);
    }
    if (Array.isArray(b.items)) saveItems(p, m.id, b.items);
    if (Array.isArray(b.attendees)) saveAttendees(p, m.id, b.attendees);
    if (b.shared_portal !== undefined && admin) db.prepare('UPDATE meetings SET shared_portal = ? WHERE id = ?').run(b.shared_portal ? 1 : 0, m.id);
  });
  // Changing issued minutes voids the signature; the admin signs them again.
  if (m.status === 'issued' && (Array.isArray(b.items) || Array.isArray(b.attendees))) {
    voidSignatures('minutes', m.id, 'Minutes changed after they were signed');
    if (wantsSign(req)) {
      const signer = userSigner(req, null);
      requireSaved(signer);
      signDoc(req, { type: 'minutes', id: m.id, slot: 'issued', signer });
    }
  }
  res.json(loadMeeting(m.id));
});
meetingsRouter.delete('/meetings/:mid', (req, res) => {
  const { m } = meetingFor(req, req.params.mid);
  if (!isAdmin(req) && m.user_id !== req.user.id) throw new HttpError(403, 'Only whoever set it up or an admin can delete this meeting.');
  if (m.status === 'issued') throw new HttpError(400, 'Issued minutes can’t be deleted.');
  if (m.invited_at && m.status === 'scheduled') throw new HttpError(400, 'Invitations have gone out: cancel the meeting instead, so everyone is told.');
  db.prepare('DELETE FROM meetings WHERE id = ?').run(m.id);
  res.json({ ok: true });
});

meetingsRouter.post('/meetings/:mid/invite', wrap(async (req, res) => {
  const { m, p } = meetingFor(req, req.params.mid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only admins can send invitations.');
  if (m.status !== 'scheduled') throw new HttpError(400, 'Only scheduled meetings can be sent out.');
  const update = Boolean(m.invited_at);
  db.prepare("UPDATE meetings SET invite_seq = invite_seq + ?, invited_at = datetime('now'), invited_when = ? WHERE id = ?").run(update ? 1 : 0, whenKey(m), m.id);
  const out = await sendInvites(req, p, loadMeeting(m.id), { update });
  res.json({ ...loadMeeting(m.id), ...out });
}));
meetingsRouter.post('/meetings/:mid/cancel', wrap(async (req, res) => {
  const { m, p } = meetingFor(req, req.params.mid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only admins can cancel meetings.');
  if (m.status !== 'scheduled') throw new HttpError(400, 'Only scheduled meetings can be cancelled.');
  db.prepare("UPDATE meetings SET status = 'cancelled', invite_seq = invite_seq + 1 WHERE id = ?").run(m.id);
  const out = m.invited_at ? await sendInvites(req, p, loadMeeting(m.id), { method: 'CANCEL' }) : { emailed: 0 };
  res.json({ ...loadMeeting(m.id), ...out });
}));

// Issue the minutes: freeze the figures, email everyone a link, tell action owners on the team.
meetingsRouter.post('/meetings/:mid/issue', wrap(async (req, res) => {
  const { m, p } = meetingFor(req, req.params.mid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only admins can issue minutes.');
  if (m.status !== 'scheduled') throw new HttpError(400, m.status === 'issued' ? 'The minutes have already been issued.' : 'This meeting was cancelled.');
  if (m.date > today()) throw new HttpError(400, 'Issue the minutes after the meeting has taken place.');
  if (!m.attendees.some((a) => a.attendance === 'present')) throw new HttpError(400, 'Mark who was present before issuing the minutes.');
  const signer = userSigner(req, null);
  if (wantsSign(req)) requireSaved(signer);
  tx(() => {
    for (const it of m.items) if (it.lines) db.prepare('UPDATE meeting_items SET snapshot = ? WHERE id = ?').run(JSON.stringify(it.lines), it.id);
    db.prepare("UPDATE meetings SET status = 'issued', issued_at = datetime('now'), issued_by = ?, shared_portal = ? WHERE id = ?").run(req.user.name, req.body?.shared_portal === undefined ? (m.shared_portal ? 1 : 0) : req.body.shared_portal ? 1 : 0, m.id);
  });
  if (wantsSign(req)) signDoc(req, { type: 'minutes', id: m.id, slot: 'issued', signer });
  const mm = loadMeeting(m.id);
  const company = companyName(p);
  let emailed = 0;
  for (const a of db.prepare('SELECT * FROM meeting_attendees WHERE meeting_id = ? AND email IS NOT NULL').all(m.id)) {
    const mine = mm.actions.filter((x) => (a.user_id && x.owner_user_id === a.user_id) || (a.client_user_id && x.owner_client_user_id === a.client_user_id) || (x.owner_kind === 'external' && x.owner_email && x.owner_email === a.email));
    try {
      const link = a.kind === 'client' ? `${baseUrl(req)}/shared/m/${newLink(a.id)}` : personalLink(req, p, a);
      const ok = await sendMail({ to: a.email, ...minutesEmail({ name: a.name, company, project: p.name, code: mm.code, title: mm.title, date: nice(mm.date), link, actions: mine.map((x) => ({ code: x.code, description: x.description, due: x.due_date ? nice(x.due_date) : null })) }) });
      if (ok) {
        emailed++;
        db.prepare('UPDATE meeting_attendees SET minutes_sent = 1 WHERE id = ?').run(a.id);
      }
    } catch (e) {
      console.error('Minutes email failed:', e.message);
    }
  }
  for (const x of mm.actions) {
    if (x.owner_user_id && x.owner_user_id !== req.user.id) notifyMember({ project: p, userId: x.owner_user_id, key: `action-new:${x.id}`, title: `New action ${x.code} – ${p.name}`, body: `${x.description}${x.due_date ? ` (by ${nice(x.due_date)})` : ''}` });
  }
  res.json({ ...loadMeeting(m.id), emailed });
}));

// Next meeting: same type, place, time and people; one week on unless a date is given. Open actions carry forward automatically.
meetingsRouter.post('/meetings/:mid/next', (req, res) => {
  const { m, p } = meetingFor(req, req.params.mid);
  if (m.next) throw new HttpError(409, `The next meeting (${m.next.code}) is already scheduled.`);
  const date = isDate(req.body?.date) ? req.body.date : new Date(Date.parse(m.date) + 7 * 86400000).toISOString().slice(0, 10);
  const id = tx(() => {
    const mid = Number(
      db.prepare('INSERT INTO meetings (project_id, number, type, title, date, start_time, end_time, location, join_link, chair, minute_taker, uid, previous_id, created_by, user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(p.id, nextNumber('meetings', p.id), m.type, m.title, date, m.start_time, m.end_time, m.location, m.join_link, m.chair, m.minute_taker, `${crypto.randomUUID()}@proj4d`, m.id, req.user.name, req.user.id).lastInsertRowid
    );
    saveItems(p, mid, m.items.map((it) => ({ kind: it.kind, title: it.title })));
    saveAttendees(p, mid, m.attendees.filter((a) => a.attendance !== 'copy').map((a) => ({ kind: a.kind, user_id: a.user_id, client_user_id: a.client_user_id, name: a.name, email: a.email, company: a.company })));
    return mid;
  });
  res.status(201).json(loadMeeting(id));
});

// Sign issued minutes after the fact (e.g. issued without signing, or changed since).
meetingsRouter.post('/meetings/:mid/sign', (req, res) => {
  const { m } = meetingFor(req, req.params.mid);
  if (!isAdmin(req)) throw new HttpError(403, 'Only admins can sign the minutes.');
  if (m.status !== 'issued') throw new HttpError(400, 'Issue the minutes before signing them.');
  const signer = userSigner(req, null);
  requireSaved(signer);
  signDoc(req, { type: 'minutes', id: m.id, slot: 'issued', signer });
  res.json(loadMeeting(m.id));
});
meetingsRouter.get('/meetings/:mid/pdf', (req, res) => {
  const { m, p } = meetingFor(req, req.params.mid);
  sendMeetingPdf(m, p, res, Boolean(req.query.inline));
});
export function sendMeetingPdf(m, p, res, inline) {
  const kind = m.status === 'issued' ? 'Minutes' : 'Agenda';
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${m.code}_${kind}_${String(m.title).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 40)}.pdf"`);
  renderMeetingPdf({ project: p, m, branding: brandingForProject(p), attendance: ATTENDANCE, signatures: signaturesFor('minutes', m.id) }, res);
}

// ---------- actions
meetingsRouter.post('/meetings/:mid/actions', (req, res) => {
  const { m, p } = meetingFor(req, req.params.mid);
  if (m.status === 'cancelled') throw new HttpError(400, 'This meeting was cancelled.');
  if (m.status === 'issued' && !isAdmin(req)) throw new HttpError(403, 'The minutes have been issued. Only an admin can add actions.');
  const b = req.body || {};
  const description = text(b.description, 1000);
  if (!description) throw new HttpError(400, 'Describe the action.');
  if (b.due_date && !isDate(b.due_date)) throw new HttpError(400, 'Enter a valid due date.');
  const item = b.item_id ? db.prepare('SELECT id FROM meeting_items WHERE id = ? AND meeting_id = ?').get(b.item_id, m.id) : null;
  const o = readOwner(p, m, b);
  const id = db.prepare('INSERT INTO meeting_actions (project_id, meeting_id, item_id, number, description, owner_kind, owner_user_id, owner_client_user_id, owner_name, owner_email, due_date) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(p.id, m.id, item?.id || null, nextNumber('meeting_actions', p.id), description, o.owner_kind, o.owner_user_id, o.owner_client_user_id, o.owner_name, o.owner_email, b.due_date || null).lastInsertRowid;
  if (m.status === 'issued' && o.owner_user_id && o.owner_user_id !== req.user.id) notifyMember({ project: p, userId: o.owner_user_id, key: `action-new:${id}`, title: `New action – ${p.name}`, body: description.slice(0, 160) });
  res.status(201).json(loadMeeting(m.id));
});
meetingsRouter.put('/actions/:aid', (req, res) => {
  const { a, p } = actionFor(req, req.params.aid);
  const m = loadMeeting(a.meeting_id);
  const b = req.body || {};
  const admin = isAdmin(req);
  const mine = a.owner_user_id === req.user.id;
  if (b.status !== undefined) {
    if (!admin && !mine) throw new HttpError(403, 'Only the action’s owner or an admin can update it.');
    if (b.status === 'done') db.prepare("UPDATE meeting_actions SET status = 'done', done_at = datetime('now'), done_by = ?, done_note = ? WHERE id = ?").run(req.user.name, text(b.note, 1000), a.id);
    else db.prepare("UPDATE meeting_actions SET status = 'open', done_at = NULL, done_by = NULL, done_note = NULL WHERE id = ?").run(a.id);
  }
  if (b.description !== undefined || b.owner_type !== undefined || b.due_date !== undefined) {
    if (m.status === 'issued' ? !admin : m.status === 'cancelled') throw new HttpError(403, 'Only an admin can change actions after the minutes are issued.');
    const description = b.description === undefined ? a.description : text(b.description, 1000);
    if (!description) throw new HttpError(400, 'Describe the action.');
    const due = b.due_date === undefined ? a.due_date : b.due_date || null;
    if (due && !isDate(due)) throw new HttpError(400, 'Enter a valid due date.');
    const o = b.owner_type === undefined ? a : readOwner(p, m, b);
    db.prepare('UPDATE meeting_actions SET description=?, owner_kind=?, owner_user_id=?, owner_client_user_id=?, owner_name=?, owner_email=?, due_date=? WHERE id=?').run(description, o.owner_kind, o.owner_user_id, o.owner_client_user_id, o.owner_name, o.owner_email, due, a.id);
  }
  const out = db.prepare('SELECT * FROM meeting_actions WHERE id = ?').get(a.id);
  res.json({ ...out, code: acode(out) });
});
meetingsRouter.delete('/actions/:aid', (req, res) => {
  const { a } = actionFor(req, req.params.aid);
  const m = db.prepare('SELECT status FROM meetings WHERE id = ?').get(a.meeting_id);
  if (m.status === 'issued' && !isAdmin(req)) throw new HttpError(403, 'Only an admin can remove actions after the minutes are issued.');
  db.prepare('DELETE FROM meeting_actions WHERE id = ?').run(a.id);
  res.json({ ok: true });
});

// ---------- AI: rough notes -> minutes per agenda item and actions (suggestions only; nothing is saved here)
meetingsRouter.post('/meetings/:mid/ai-minutes', wrap(async (req, res) => {
  const { m, p } = meetingFor(req, req.params.mid);
  if (!isPlatformAdmin(req.user) && !planOf(p.company_id).features.notes) {
    const e = new HttpError(402, 'Tidying minutes with AI is included in the Professional plan and above.');
    e.code = 'upgrade';
    throw e;
  }
  if (!aiEnabled()) throw new HttpError(400, 'AI is not switched on for this server.');
  const notes = text(req.body?.notes, 20000);
  if (!notes || notes.length < 20) throw new HttpError(400, 'Paste or type your notes from the meeting first.');
  let out;
  try {
    out = await draftMinutesWithAI({
      meeting: { title: m.title, type: m.type_label, date: m.date },
      items: m.items.map((it, i) => ({ index: i, title: it.title })),
      people: m.attendees.map((a, i) => ({ index: i, name: a.name, company: a.company })),
      notes,
      today: today(),
    });
  } catch (e) {
    throw new HttpError(502, describeAIError(e));
  }
  const items = (out.items || []).filter((x) => m.items[x.item_index]).map((x) => ({ item_id: m.items[x.item_index].id, title: m.items[x.item_index].title, notes: String(x.notes || '').trim(), decisions: String(x.decisions || '').trim() }));
  const actions = (out.actions || []).filter((x) => String(x.description || '').trim()).map((x) => {
    const at = Number.isInteger(x.owner_index) ? m.attendees[x.owner_index] : null;
    return { item_id: m.items[x.item_index]?.id || null, description: String(x.description).trim().slice(0, 1000), owner_id: at?.id || null, owner_name: at ? at.name : String(x.owner || '').trim() || null, due_date: isDate(x.due_date) ? x.due_date : null };
  });
  res.json({ items, actions });
}));

// ------------------------------------------------------------------ secure links (no login): /shared/m/:token
export const meetingsSharedRouter = express.Router();
function linkFor(token) {
  const l = db.prepare('SELECT * FROM meeting_links WHERE token_hash = ?').get(sha256(String(token || '')));
  if (!l || l.expires_at < new Date().toISOString()) return null;
  // Links to a deleted project's meetings stop working at once.
  return db.prepare('SELECT a.* FROM meeting_attendees a JOIN meetings m ON m.id = a.meeting_id JOIN projects p ON p.id = m.project_id WHERE a.id = ? AND p.deleted_at IS NULL').get(l.attendee_id) || null;
}
const TONE = { good: '#1f8a4c', warn: '#b54708', bad: '#b42318' };
meetingsSharedRouter.get('/m/:token', (req, res) => {
  const a = linkFor(req.params.token);
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex');
  if (!a) return res.status(404).type('html').send('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:system-ui;padding:40px;color:#1c2430"><h1>This link has expired</h1><p>Use the link in the latest email about this meeting, or ask the sender for a new one.</p></body>');
  const m = loadMeeting(a.meeting_id);
  if (m.status === 'issued' && !a.opened_at) db.prepare("UPDATE meeting_attendees SET opened_at = datetime('now') WHERE id = ?").run(a.id);
  const p = db.prepare('SELECT p.name, c.name AS company FROM projects p JOIN companies c ON c.id = p.company_id WHERE p.id = ?').get(m.project_id);
  const minutes = m.status === 'issued';
  const lines = (L) => (L?.length ? `<ul class="fig">${L.map((l) => `<li>${esc(l.text)}${l.tag ? ` <span class="tag" style="color:${TONE[l.tone] || '#687384'}">${esc(l.tag)}</span>` : ''}</li>`).join('')}</ul>` : '');
  const acts = (itemId) => {
    const list = m.actions.filter((x) => x.item_id === itemId);
    return list.length ? `<table class="acts"><tr><th>Action</th><th>Owner</th><th>Due</th></tr>${list.map((x) => `<tr><td><b>${esc(x.code)}</b> ${esc(x.description)}</td><td>${esc(x.owner_name || '–')}</td><td>${esc(x.due_date ? nice(x.due_date) : '–')}</td></tr>`).join('')}</table>` : '';
  };
  const items = m.items
    .map((it, i) => `<div class="card"><h2>${i + 1}. ${esc(it.title)}</h2>${lines(it.lines)}${minutes && it.notes ? `<p class="pre">${esc(it.notes)}</p>` : ''}${minutes && it.decisions ? `<p class="dec"><b>Decided:</b> ${esc(it.decisions)}</p>` : ''}${minutes ? acts(it.id) : ''}</div>`)
    .join('');
  const loose = minutes ? acts(null) : '';
  const att = (k) => m.attendees.filter((x) => x.attendance === k).map((x) => esc(x.name + (x.company ? ` (${x.company})` : ''))).join(', ');
  res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(m.code)} ${minutes ? 'minutes' : 'agenda'} – ${esc(p.name)}</title>
<style>body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f6f9;color:#1c2430;line-height:1.45}header{background:#16324f;color:#fff;padding:20px 16px;border-bottom:4px solid #f2a900}main{max-width:820px;margin:0 auto;padding:12px 16px 20px}h1{font-size:21px;margin:2px 0}h2{font-size:16px;margin:0 0 6px}.m{color:#cfd9e6;font-size:14px}.card{background:#fff;border:1px solid #e1e5eb;border-radius:12px;padding:14px 16px;margin-top:12px}.fig{margin:4px 0;padding-left:18px;font-size:14px}.tag{font-weight:700;font-size:12px;margin-left:4px}.pre{white-space:pre-line}.dec{background:#e7f5ec;border-radius:8px;padding:8px 10px}table.acts{width:100%;border-collapse:collapse;font-size:14px;margin-top:8px}.acts td,.acts th{border-top:1px solid #e1e5eb;padding:6px 4px;text-align:left;vertical-align:top}.acts th{font-size:11px;text-transform:uppercase;color:#687384;border:0}.b{display:inline-block;background:#f2a900;color:#1c2430;font-weight:700;text-decoration:none;padding:9px 16px;border-radius:8px}.muted{color:#687384;font-size:13px}footer{color:#687384;font-size:12px;padding:20px 16px;text-align:center}</style></head>
<body><header><div style="max-width:820px;margin:0 auto"><div class="m">${esc(p.company)} · ${esc(p.name)}</div><h1>${esc(m.code)} ${esc(m.title)}${m.status === 'cancelled' ? ' (cancelled)' : ''}</h1><div class="m">${minutes ? 'Minutes' : 'Agenda'} · ${esc(whenText(m))}${m.location ? ` · ${esc(m.location)}` : ''}</div></div></header>
<main><div class="card">${m.join_link && !minutes ? `<p><a href="${esc(m.join_link)}">Join online</a></p>` : ''}${minutes ? `<p><b>Present:</b> ${att('present') || '–'}</p>${att('apologies') ? `<p><b>Apologies:</b> ${att('apologies')}</p>` : ''}` : `<p><b>Invited:</b> ${m.attendees.filter((x) => x.attendance !== 'copy').map((x) => esc(x.name)).join(', ')}</p>`}${m.chair ? `<p class="muted">Chair: ${esc(m.chair)}${m.minute_taker ? ` · Minutes: ${esc(m.minute_taker)}` : ''}</p>` : ''}
<p><a class="b" href="/shared/m/${esc(req.params.token)}/pdf">Download the ${minutes ? 'minutes' : 'agenda'} (PDF)</a></p></div>${items}${loose ? `<div class="card"><h2>Other actions</h2>${loose}</div>` : ''}
<p class="muted">Sent to ${esc(a.name)}. This link is for you only.</p></main><footer>Sent with Proj4D on behalf of ${esc(p.company)}</footer></body></html>`);
});
meetingsSharedRouter.get('/m/:token/pdf', (req, res) => {
  const a = linkFor(req.params.token);
  if (!a) return res.status(404).send('This link has expired.');
  const m = loadMeeting(a.meeting_id);
  res.set('X-Robots-Tag', 'noindex');
  sendMeetingPdf(m, db.prepare('SELECT * FROM projects WHERE id = ?').get(m.project_id), res, true);
});

// ------------------------------------------------------------------ client portal
/** Actions owned by this portal user, and issued minutes shared in the portal or sent to them. */
export function portalMeetingsView(project, clientUserId) {
  if (!planOf(project.company_id).features.comms) return {};
  const t = today();
  const my_actions = db
    .prepare("SELECT a.*, m.number AS m_number, m.title AS m_title FROM meeting_actions a JOIN meetings m ON m.id = a.meeting_id WHERE a.project_id = ? AND a.owner_client_user_id = ? AND m.status = 'issued' ORDER BY a.status DESC, COALESCE(a.due_date, '9999'), a.number")
    .all(project.id, clientUserId)
    .map((a) => ({ id: a.id, code: acode(a), description: a.description, due_date: a.due_date, status: a.status, done_at: a.done_at, done_note: a.done_note, overdue: a.status === 'open' && Boolean(a.due_date) && a.due_date < t, meeting: `${mcode({ number: a.m_number })} ${a.m_title}` }));
  const minutes = db
    .prepare("SELECT DISTINCT m.id, m.number, m.title, m.date FROM meetings m LEFT JOIN meeting_attendees x ON x.meeting_id = m.id AND x.client_user_id = ? WHERE m.project_id = ? AND m.status = 'issued' AND (m.shared_portal = 1 OR x.id IS NOT NULL) ORDER BY m.date DESC LIMIT 30")
    .all(clientUserId, project.id)
    .map((m) => ({ id: m.id, code: mcode(m), title: m.title, date: m.date, pdf: `/api/portal/meetings/${m.id}/pdf` }));
  return { my_actions, minutes };
}
export function portalMeeting(projectId, mid, clientUserId) {
  const m = db.prepare("SELECT m.id FROM meetings m LEFT JOIN meeting_attendees x ON x.meeting_id = m.id AND x.client_user_id = ? WHERE m.id = ? AND m.project_id = ? AND m.status = 'issued' AND (m.shared_portal = 1 OR x.id IS NOT NULL)").get(clientUserId, mid, projectId);
  return m ? loadMeeting(m.id) : null;
}
export function portalCompleteAction(project, aid, client, b) {
  const a = db.prepare("SELECT a.* FROM meeting_actions a JOIN meetings m ON m.id = a.meeting_id WHERE a.id = ? AND a.project_id = ? AND a.owner_client_user_id = ? AND m.status = 'issued'").get(aid, project.id, client.id);
  if (!a) throw new HttpError(404, 'Not found');
  if (a.status === 'done') throw new HttpError(400, 'Already marked done.');
  db.prepare("UPDATE meeting_actions SET status = 'done', done_at = datetime('now'), done_by = ?, done_note = ? WHERE id = ?").run(client.name, text(b?.note, 1000), a.id);
  notifyComms({ project, key: `action-done:${a.id}`, title: `${acode(a)} done – ${project.name}`, body: `${client.name}: ${a.description}${b?.note ? ` – ${b.note}` : ''}`.slice(0, 200), url: `/projects/${project.id}/communication?tab=actions` });
  return { ok: true, code: acode(a) };
}

// ------------------------------------------------------------------ reminders: actions due / overdue (owners), weekly summary (admins)
export function runActionReminders(now = new Date()) {
  const t = now.toISOString().slice(0, 10);
  const tomorrow = new Date(now.getTime() + 86400000).toISOString().slice(0, 10);
  const rows = db.prepare("SELECT a.*, p.id AS pid FROM meeting_actions a JOIN meetings m ON m.id = a.meeting_id JOIN projects p ON p.id = a.project_id WHERE p.deleted_at IS NULL AND a.status = 'open' AND m.status = 'issued' AND a.due_date IS NOT NULL AND a.due_date <= ?").all(tomorrow);
  const projects = new Map();
  for (const a of rows) {
    const p = projects.get(a.pid) || db.prepare('SELECT * FROM projects WHERE id = ?').get(a.pid);
    projects.set(a.pid, p);
    if (!p.company_id || !planOf(p.company_id).features.comms || !a.owner_user_id) continue;
    const over = a.due_date < t;
    notifyMember({ project: p, userId: a.owner_user_id, key: `action-${over ? 'overdue' : 'due'}:${a.id}`, title: `${over ? 'Overdue' : 'Due tomorrow'}: ${acode(a)} – ${p.name}`, body: a.description.slice(0, 160) });
  }
  if (now.getUTCDay() === 1) {
    const week = t;
    for (const p of db.prepare("SELECT DISTINCT p.* FROM projects p JOIN meeting_actions a ON a.project_id = p.id WHERE p.deleted_at IS NULL AND a.status = 'open' AND a.due_date < ?").all(t)) {
      if (!p.company_id || !planOf(p.company_id).features.comms) continue;
      const n = db.prepare("SELECT COUNT(*) n FROM meeting_actions WHERE project_id = ? AND status = 'open' AND due_date < ?").get(p.id, t).n;
      notifyComms({ project: p, key: `actions-week:${p.id}:${week}`, title: `${n} overdue meeting action${n === 1 ? '' : 's'} – ${p.name}`, body: 'See the action log and chase the owners.', url: `/projects/${p.id}/communication?tab=actions` });
    }
  }
}
setInterval(() => {
  try {
    runActionReminders();
  } catch (e) {
    console.warn('Action reminders failed:', e.message);
  }
}, 6 * 3600000).unref();
