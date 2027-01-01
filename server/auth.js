// Companies, users, sessions and access control.
import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { db, tx, UPLOAD_DIR, memberOnProject, adminOnProject } from './db.js';
import { EventEmitter } from 'node:events';
import { ensureTrialColumns, flagSignup, repeatFlag } from './trialFlags.js';
import { appUrl, companyInviteEmail, mailEnabled, resetEmail, sendMail, teamInviteEmail, verifyEmail, welcomeEmail } from './mail.js';
import { PLANS, TRIAL_DAYS, activePartner, allowedUserIds, billingSummary, companyCurrency, migrateBilling, planOf } from './plans.js';
import { isCountry } from './countries.js';

// ------------------------------------------------------------------ schema

// A person (users) can belong to several companies (company_members), with a role in each. users.company_id and
// users.role remain as "last used company" and its role, for older code paths and as the default at login.
const hadMemberships = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'company_members'").get());
db.exec(`
CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',      -- active | suspended
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',        -- admin | member
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  last_login TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_users_company ON users(company_id);
CREATE TABLE IF NOT EXISTS company_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',        -- admin | member
  status TEXT NOT NULL DEFAULT 'active',      -- active | pending (invited, not yet accepted)
  invited_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  accepted_at TEXT,
  UNIQUE(company_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_members_user ON company_members(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
`);

// A contractor's site supervisor invited by a building owner for owner monitoring: one project only, free.
if (!db.prepare('PRAGMA table_info(company_members)').all().some((c) => c.name === 'contractor')) db.exec('ALTER TABLE company_members ADD COLUMN contractor INTEGER NOT NULL DEFAULT 0');
ensureTrialColumns(); // likely repeat free trials (see trialFlags.js)
const companyCols = db.prepare('PRAGMA table_info(companies)').all().map((c) => c.name);
if (!companyCols.includes('logo_filename')) db.exec('ALTER TABLE companies ADD COLUMN logo_filename TEXT');
if (!companyCols.includes('primary_color')) db.exec('ALTER TABLE companies ADD COLUMN primary_color TEXT');
migrateBilling(); // subscription plan columns and tables

if (!hadMemberships) {
  // One-off: every existing account becomes a member of its company with its current role.
  db.exec(`INSERT OR IGNORE INTO company_members (company_id, user_id, role, status, created_at, accepted_at)
           SELECT company_id, id, role, 'active', created_at, created_at FROM users`);
}
const sessionCols = db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
if (!sessionCols.includes('company_id')) db.exec('ALTER TABLE sessions ADD COLUMN company_id INTEGER');

// Project access: a member works on all the company's projects, or only the ones they're added to (admins: always all).
const memberCols = db.prepare('PRAGMA table_info(company_members)').all().map((c) => c.name);
if (!memberCols.includes('project_access')) db.exec("ALTER TABLE company_members ADD COLUMN project_access TEXT NOT NULL DEFAULT 'all'");
db.exec(`
CREATE TABLE IF NOT EXISTS member_projects (
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  added_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (company_id, user_id, project_id)
);
CREATE INDEX IF NOT EXISTS idx_member_projects_project ON member_projects(project_id);
`);
// A member's role on each of their projects: 'admin' (everything on that project) or 'member'.
if (!db.prepare('PRAGMA table_info(member_projects)').all().some((c) => c.name === 'role')) db.exec("ALTER TABLE member_projects ADD COLUMN role TEXT NOT NULL DEFAULT 'member'");

const userCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
if (!userCols.includes('terms_accepted_at')) db.exec('ALTER TABLE users ADD COLUMN terms_accepted_at TEXT');
if (!userCols.includes('email_verified_at')) {
  db.exec('ALTER TABLE users ADD COLUMN email_verified_at TEXT');
  // Everyone who signed up before verification existed counts as verified.
  db.exec("UPDATE users SET email_verified_at = COALESCE(created_at, datetime('now'))");
}
db.exec(`CREATE TABLE IF NOT EXISTS email_verifications (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
)`);

/** Account events (new signups, verified emails) for alerts elsewhere in the app. */
export const authEvents = new EventEmitter();

// Projects created before multi-company support have no company yet.
const projectCols = db.prepare('PRAGMA table_info(projects)').all().map((c) => c.name);
if (!projectCols.includes('company_id')) {
  db.exec('ALTER TABLE projects ADD COLUMN company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE');
  db.exec('CREATE INDEX IF NOT EXISTS idx_projects_company ON projects(company_id)');
}

// ------------------------------------------------------------------ helpers

const SESSION_DAYS = 30;
const COOKIE = 'sp_session';
const PLATFORM_ADMIN_EMAIL = (process.env.PLATFORM_ADMIN_EMAIL || '').trim().toLowerCase();

export class AuthError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export function verifyPassword(pw, stored) {
  const [alg, salt, key] = String(stored).split('$');
  if (alg !== 'scrypt' || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64');
  const got = crypto.scryptSync(pw, Buffer.from(salt, 'base64'), expected.length);
  return crypto.timingSafeEqual(got, expected);
}
// A real hash to compare against when the email doesn't exist, so timing doesn't reveal accounts.
const DUMMY_HASH = hashPassword(crypto.randomBytes(12).toString('hex'));

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e || '');

function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) throw new AuthError(400, 'Password must be at least 8 characters.');
  if (pw.length > 200) throw new AuthError(400, 'Password is too long.');
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function setSessionCookie(req, res, token, maxAgeSec) {
  const secure = req.secure ? '; Secure' : '';
  res.append('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`);
}

function startSession(req, res, userId, companyId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, company_id) VALUES (?,?,?,?)').run(sha256(token), userId, expires, companyId ?? null);
  db.prepare("UPDATE users SET last_login = datetime('now') WHERE id = ?").run(userId);
  if (companyId) db.prepare('UPDATE users SET company_id = ? WHERE id = ?').run(companyId, userId);
  setSessionCookie(req, res, token, SESSION_DAYS * 86400);
}

// ------------------------------------------------------------------ memberships

/** Companies a person can work in right now: active membership, active company, within the plan's member limit. */
export function usableCompanies(userId) {
  return db
    .prepare(
      `SELECT c.*, m.role AS member_role, m.project_access FROM company_members m JOIN companies c ON c.id = m.company_id
       WHERE m.user_id = ? AND m.status = 'active' AND c.status = 'active' ORDER BY lower(c.name)`
    )
    .all(userId)
    .filter((c) => allowedUserIds(c.id).has(userId))
    .map((c) => ({ ...c }));
}

/** The company to open for a person: the preferred one if they can use it, else the last used, else the first. */
function pickCompany(user, preferredId) {
  const usable = usableCompanies(user.id);
  return usable.find((c) => c.id === preferredId) || usable.find((c) => c.id === user.company_id) || usable[0] || null;
}

/** Why a person can't open any company (for the login message). */
function noCompanyReason(userId) {
  const rows = db
    .prepare("SELECT c.id, c.status FROM company_members m JOIN companies c ON c.id = m.company_id WHERE m.user_id = ? AND m.status = 'active'")
    .all(userId);
  if (!rows.length) return 'Your account is not part of any company yet. Ask your company admin to invite you again.';
  if (rows.every((r) => r.status !== 'active')) return 'This company account is suspended. Please contact support.';
  const plan = planOf(rows[0].id);
  return `Your company's ${plan.name} plan allows ${plan.members} members, so your account is paused. Ask your company admin to upgrade the plan.`;
}

export const isPlatformAdmin = (user) => Boolean(PLATFORM_ADMIN_EMAIL && user?.email?.toLowerCase() === PLATFORM_ADMIN_EMAIL);

function publicUser(u) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    must_change_password: Boolean(u.must_change_password),
    email_verified: Boolean(u.email_verified_at),
    created_at: u.created_at,
    last_login: u.last_login,
  };
}

// Simple in-memory limiter for login/sign-up attempts.
const attempts = new Map();
function rateLimit(key, max = 10, windowMs = 15 * 60000) {
  const now = Date.now();
  const rec = attempts.get(key);
  if (!rec || rec.reset < now) {
    attempts.set(key, { n: 1, reset: now + windowMs });
    return;
  }
  rec.n++;
  if (rec.n > max) throw new AuthError(429, `Too many attempts. Please wait ${Math.ceil((rec.reset - now) / 60000)} minutes and try again.`);
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of attempts) if (v.reset < now) attempts.delete(k);
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(new Date().toISOString());
  db.prepare("DELETE FROM password_resets WHERE expires_at < ?").run(new Date().toISOString());
}, 3600000).unref();

// If the platform owner already has an account, give them any projects left from before company accounts.
if (PLATFORM_ADMIN_EMAIL) {
  const owner = db.prepare('SELECT company_id FROM users WHERE email = ?').get(PLATFORM_ADMIN_EMAIL);
  if (owner) {
    const n = db.prepare('UPDATE projects SET company_id = ? WHERE company_id IS NULL').run(owner.company_id).changes;
    if (n) console.log(`Assigned ${n} existing project(s) to the platform owner's company.`);
  }
}

// ------------------------------------------------------------------ middleware

/** Attaches req.user / req.company when a valid session cookie is present. */
export function loadSession(req, _res, next) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) {
    const row = db
      .prepare('SELECT u.*, s.token_hash, s.company_id AS session_company FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?')
      .get(sha256(token), new Date().toISOString());
    const company = row ? pickCompany(row, row.session_company ?? row.company_id) : null;
    if (row && company) {
      if (company.id !== row.session_company) db.prepare('UPDATE sessions SET company_id = ? WHERE token_hash = ?').run(company.id, row.token_hash);
      // Everything downstream reads the active company and the person's role in it.
      req.user = { ...row, company_id: company.id, role: company.member_role };
      req.company = { id: company.id, name: company.name, logo_filename: company.logo_filename, primary_color: company.primary_color, country: company.country, in_nigeria: company.in_nigeria };
      req.sessionHash = row.token_hash;
      // The platform owner's team also works on customers' projects that have an active PM team service.
      req.managedProjectIds = company.id === platformCompanyId() ? activeManagedProjectIds(row.id, isPlatformAdmin(row)) : [];
      // null = every project of the company; otherwise only the projects this member was added to.
      req.projectIds = company.member_role !== 'admin' && company.project_access === 'selected' ? memberProjectIds(company.id, row.id) : null;
      // Projects this member administers (global admins administer every project).
      req.projectAdminIds = company.member_role === 'admin' ? null : new Set(memberProjectIds(company.id, row.id, 'admin'));
    } else if (row && pendingInvitations(row.id).length) {
      // Logged in, but only to accept an invitation: no company is open yet.
      req.user = { ...row, role: null };
      req.company = null;
      req.sessionHash = row.token_hash;
      req.managedProjectIds = [];
      req.projectIds = [];
    }
  }
  next();
}

/** Projects a member with "selected projects" access was added to. */
export const memberProjectIds = (companyId, userId, role = null) =>
  db
    .prepare(`SELECT mp.project_id FROM member_projects mp JOIN projects p ON p.id = mp.project_id WHERE mp.company_id = ? AND mp.user_id = ?${role ? ' AND mp.role = ?' : ''}`)
    .all(companyId, userId, ...(role ? [role] : []))
    .map((r) => r.project_id);

/**
 * Whether this request may do everything on a project: global admins and the platform owner on every project,
 * project admins on theirs. Without `projectId`, the project last opened by companyProject() in this request.
 */
export function isProjectAdmin(req, projectId = req.currentProjectId) {
  if (req.user?.role === 'admin' || isPlatformAdmin(req.user)) return true;
  return projectId != null && Boolean(req.projectAdminIds?.has(Number(projectId)));
}

export { memberOnProject, adminOnProject }; // defined in db.js so any module can use them

/** Blocks state-changing requests coming from other websites. */
export function sameOrigin(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin) {
    let host;
    try {
      host = new URL(origin).host;
    } catch {
      host = null;
    }
    if (host !== req.headers.host) return next(new AuthError(403, 'Cross-site request blocked.'));
  }
  next();
}

export function requireUser(req, _res, next) {
  if (!req.user) return next(new AuthError(401, 'Please log in.'));
  next();
}

/** Blocks the app's data when no company is open (someone who can only accept an invitation). */
export function requireCompany(req, _res, next) {
  if (req.user && !req.company) {
    const e = new AuthError(403, 'Accept an invitation to a company first.');
    e.code = 'no_company';
    return next(e);
  }
  next();
}

/** Blocks the app's data until the signed-in user has confirmed their email address. */
export function requireVerified(req, _res, next) {
  if (req.user && !req.user.email_verified_at) {
    const e = new AuthError(403, 'Please confirm your email address first. We sent you a link.');
    e.code = 'email_unverified';
    return next(e);
  }
  next();
}

const requireAdmin = (req, _res, next) => (req.company && req.user?.role === 'admin' ? next() : next(new AuthError(403, 'Only company admins can do this.')));
const requirePlatformAdmin = (req, _res, next) => (isPlatformAdmin(req.user) ? next() : next(new AuthError(403, 'Not allowed.')));

// ------------------------------------------------------------------ access checks used by the API

/** The platform owner's company (the one PLATFORM_ADMIN_EMAIL belongs to), or null. */
export function platformCompanyId() {
  if (!PLATFORM_ADMIN_EMAIL) return null;
  return (
    db
      .prepare(
        `SELECT m.company_id FROM company_members m JOIN users u ON u.id = m.user_id
         WHERE u.email = ? AND m.status = 'active' ORDER BY (m.role = 'admin') DESC, m.created_at, m.id LIMIT 1`
      )
      .get(PLATFORM_ADMIN_EMAIL)?.company_id ?? null
  );
}

/**
 * Projects the platform team works on: a running remote PM team service (paid period not over, with 3 days' grace), or a
 * paid set-up package that isn't finished yet (addons.js).
 */
export function activeManagedProjectIds(userId = null, everyone = true) {
  const cutoff = new Date(Date.now() - 3 * 86400000).toISOString();
  // A service with an assigned reviewer is open to that reviewer (and the platform admin) only.
  return db
    .prepare(
      `SELECT project_id FROM pm_services WHERE status IN ('active', 'cancelled') AND current_period_end IS NOT NULL AND current_period_end > ?
         AND (? = 1 OR reviewer_user_id IS NULL OR reviewer_user_id = ?)
       UNION SELECT project_id FROM setup_packages WHERE status IN ('paid', 'in_progress')`
    )
    .all(cutoff, everyone ? 1 : 0, userId)
    .map((r) => r.project_id);
}

/**
 * SQL condition (and its parameters) for "a project this request may work on": its company's own projects,
 * plus, for the platform team, projects it manages. `alias` is the projects table alias in the query.
 */
export function projectScope(req, alias = 'p') {
  const all = req.projectIds == null;
  return {
    sql: `((${alias}.company_id = ? AND (? = 1 OR ${alias}.id IN (SELECT value FROM json_each(?)))) OR ${alias}.id IN (SELECT value FROM json_each(?))) AND ${alias}.deleted_at IS NULL`,
    params: [req.company.id, all ? 1 : 0, JSON.stringify(req.projectIds || []), JSON.stringify(req.managedProjectIds || [])],
  };
}

export function companyProject(req, projectId) {
  const sc = projectScope(req, 'p');
  const p = db.prepare(`SELECT p.* FROM projects p WHERE p.id = ? AND ${sc.sql}`).get(projectId, ...sc.params);
  if (!p) throw new AuthError(404, 'Project not found');
  req.currentProjectId = p.id; // for isProjectAdmin() later in this request
  return { ...p };
}

/** Branding for a project's PDFs: always the company that owns the project (also when the PM team makes them). */
export function brandingForProject(project) {
  const c = db.prepare('SELECT * FROM companies WHERE id = ?').get(project.company_id) || {};
  return {
    name: c.name,
    color: c.primary_color,
    logoPath: c.logo_filename ? path.join(UPLOAD_DIR, c.logo_filename) : null,
    white_label: Boolean(c.id && planOf(c.id).features.white_label), // no "Made with Proj4D" footer
  };
}

export function assertActivityAccess(req, activityId) {
  const a = db
    .prepare(`SELECT a.* FROM activities a JOIN projects p ON p.id = a.project_id WHERE a.id = ? AND ${projectScope(req).sql}`)
    .get(activityId, ...projectScope(req).params);
  if (!a) throw new AuthError(404, 'Activity not found');
  return { ...a };
}

export function assertReportAccess(req, reportId) {
  const r = db
    .prepare(`SELECT r.id FROM reports r JOIN projects p ON p.id = r.project_id WHERE r.id = ? AND ${projectScope(req).sql}`)
    .get(reportId, ...projectScope(req).params);
  if (!r) throw new AuthError(404, 'Report not found');
}

export function photoForCompany(req, filename) {
  return db
    .prepare(
      `SELECT ph.* FROM photos ph JOIN reports r ON r.id = ph.report_id JOIN projects p ON p.id = r.project_id
       WHERE ph.filename = ? AND ${projectScope(req).sql}`
    )
    .get(filename, ...projectScope(req).params);
}

// ------------------------------------------------------------------ routes

export const authRouter = express.Router();
const wrap = (fn) => (req, res, next) => {
  try {
    const out = fn(req, res, next);
    if (out?.catch) out.catch(next);
  } catch (e) {
    next(e);
  }
};

authRouter.get('/me', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Not logged in' });
  if (!req.company) {
    return res.json({ user: publicUser(req.user), company: null, companies: [], invitations: pendingInvitations(req.user.id), platform_admin: false });
  }
  const { id, name, logo_filename, primary_color, country } = req.company;
  setRegionCookie(res, req.company);
  res.json({
    user: publicUser(req.user),
    company: {
      id,
      name,
      has_logo: Boolean(logo_filename),
      logo_version: logo_filename || null,
      primary_color: primary_color || null,
      country: country || null,
      currency: companyCurrency(id),
      billing: billingSummary(id),
    },
    platform_admin: isPlatformAdmin(req.user),
    platform_team: req.company.id === platformCompanyId(), // can open the done-for-you review queue
    project_access: req.projectIds == null ? 'all' : 'selected',
    companies: usableCompanies(req.user.id).map((c) => ({ id: c.id, name: c.name, role: c.member_role, current: c.id === req.company.id })),
    invitations: pendingInvitations(req.user.id),
  });
});

/** For a contractor invited for owner monitoring: the project they were invited to, so invitations can tell them what's recorded. */
function contractorInvite(companyId, userId) {
  return (
    db
      .prepare(
        `SELECT p.id, p.name FROM company_members m JOIN member_projects mp ON mp.company_id = m.company_id AND mp.user_id = m.user_id
         JOIN projects p ON p.id = mp.project_id WHERE m.company_id = ? AND m.user_id = ? AND m.contractor = 1 LIMIT 1`
      )
      .get(companyId, userId) || null
  );
}

function pendingInvitations(userId) {
  return db
    .prepare(
      `SELECT m.id, m.company_id, m.role, m.invited_by, m.created_at, m.contractor, c.name AS company_name FROM company_members m JOIN companies c ON c.id = m.company_id
       WHERE m.user_id = ? AND m.status = 'pending' AND c.status = 'active' ORDER BY m.created_at`
    )
    .all(userId)
    .map(({ company_id, contractor, ...r }) => ({ ...r, monitoring_project: contractor ? contractorInvite(company_id, userId)?.name || null : null }));
}

// Switch the active company for this login.
authRouter.post('/switch-company', requireUser, (req, res) => {
  const cid = Number(req.body?.company_id);
  const c = usableCompanies(req.user.id).find((x) => x.id === cid);
  if (!c) throw new AuthError(404, "You can't open that company.");
  db.prepare('UPDATE sessions SET company_id = ? WHERE token_hash = ?').run(c.id, req.sessionHash);
  db.prepare('UPDATE users SET company_id = ? WHERE id = ?').run(c.id, req.user.id);
  res.json({ ok: true, company: { id: c.id, name: c.name } });
});

// Invitations to join another company (for people who already have an account).
authRouter.get('/invitations', requireUser, (req, res) => res.json({ invitations: pendingInvitations(req.user.id) }));

authRouter.post(
  '/invitations/:id/accept',
  requireUser,
  wrap((req, res) => {
    const m = db.prepare("SELECT * FROM company_members WHERE id = ? AND user_id = ? AND status = 'pending'").get(req.params.id, req.user.id);
    if (!m) throw new AuthError(404, 'Invitation not found. It may have been cancelled.');
    const c = db.prepare('SELECT * FROM companies WHERE id = ?').get(m.company_id);
    if (!c || c.status !== 'active') throw new AuthError(403, 'This company is not available at the moment.');
    const plan = planOf(c.id);
    // Contractors invited for owner monitoring don't take a member place (as in assertRoom).
    const active = db.prepare("SELECT COUNT(*) n FROM company_members WHERE company_id = ? AND status = 'active' AND contractor = 0").get(c.id).n;
    if (!m.contractor && plan.members != null && active >= plan.members) throw new AuthError(402, `${c.name} has no free member places on its plan right now. Ask their admin to make room, then try again.`);
    db.prepare("UPDATE company_members SET status = 'active', accepted_at = datetime('now') WHERE id = ?").run(m.id);
    if (req.body?.switch) {
      db.prepare('UPDATE sessions SET company_id = ? WHERE token_hash = ?').run(c.id, req.sessionHash);
      db.prepare('UPDATE users SET company_id = ? WHERE id = ?').run(c.id, req.user.id);
    }
    res.json({ ok: true, company: { id: c.id, name: c.name } });
  })
);

authRouter.post('/invitations/:id/decline', requireUser, (req, res) => {
  db.prepare("DELETE FROM company_members WHERE id = ? AND user_id = ? AND status = 'pending'").run(req.params.id, req.user.id);
  res.json({ ok: true });
});

// Which prices the public pages show this browser: naira only for companies in Nigeria, US dollars for everyone else.
export function setRegionCookie(res, company) {
  if (company?.in_nigeria == null) return;
  res.cookie('p4d_region', company.in_nigeria ? 'ng' : 'intl', { path: '/', maxAge: 365 * 86400000, sameSite: 'lax' });
}

authRouter.post(
  '/signup',
  wrap(async (req, res) => {
    rateLimit(`signup:${req.ip}`, 5, 60 * 60000);
    const b = req.body || {};
    const company = String(b.company || '').trim();
    const name = String(b.name || '').trim();
    const email = String(b.email || '').trim().toLowerCase();
    if (!company) throw new AuthError(400, 'Enter your company name.');
    if (!name) throw new AuthError(400, 'Enter your name.');
    if (!isEmail(email)) throw new AuthError(400, 'Enter a valid email address.');
    const country = String(b.country || '').toUpperCase();
    if (!isCountry(country)) throw new AuthError(400, 'Choose the country where your company is based.');
    checkPassword(b.password);
    if (b.accept_terms !== true) throw new AuthError(400, 'Please accept the Terms of Service and Privacy Policy.');
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new AuthError(409, 'An account with this email already exists. Log in instead; another company can invite that account to join them.');

    // A partner link gives a longer trial. A link that is no longer valid just gives the usual one.
    const partner = b.partner ? activePartner(b.partner) : null;
    const trialDays = partner ? partner.trial_days : TRIAL_DAYS;
    const userId = tx(() => {
      // Every new company starts with a free trial of all paid features (no card needed).
      const trialEnds = new Date(Date.now() + trialDays * 86400000).toISOString();
      const cid = db
        .prepare('INSERT INTO companies (name, trial_ends_at, trial_days, partner_id, country, in_nigeria) VALUES (?, ?, ?, ?, ?, ?)')
        .run(company, trialEnds, trialDays, partner?.id ?? null, country, country === 'NG' ? 1 : 0).lastInsertRowid;
      // Without email sending there's no way to confirm the address, so the account counts as verified.
      const verifiedNow = !mailEnabled() || (PLATFORM_ADMIN_EMAIL && email === PLATFORM_ADMIN_EMAIL);
      const uid = db
        .prepare("INSERT INTO users (company_id, name, email, password_hash, role, terms_accepted_at, email_verified_at) VALUES (?,?,?,?,?,datetime('now'),?)")
        .run(cid, name, email, hashPassword(b.password), 'admin', verifiedNow ? new Date().toISOString() : null).lastInsertRowid;
      db.prepare("INSERT INTO company_members (company_id, user_id, role, status, accepted_at) VALUES (?, ?, 'admin', 'active', datetime('now'))").run(cid, uid);
      // Projects from before company accounts existed go to the platform owner's company.
      if (PLATFORM_ADMIN_EMAIL && email === PLATFORM_ADMIN_EMAIL) {
        db.prepare("UPDATE companies SET plan_override = 'business' WHERE id = ?").run(cid); // the platform owner's company
        const n = db.prepare('UPDATE projects SET company_id = ? WHERE company_id IS NULL').run(cid).changes;
        if (n) console.log(`Assigned ${n} existing project(s) to company #${cid} (${company}).`);
      }
      return uid;
    });
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    startSession(req, res, userId, user.company_id);
    setRegionCookie(res, { in_nigeria: country === 'NG' });
    let verificationSent = false;
    if (!user.email_verified_at) verificationSent = await sendVerification(req, user).catch((e) => (console.error('Verification email failed:', e.message), false));
    let repeats = [];
    try {
      repeats = flagSignup(req, user.company_id, email, b.device);
    } catch (e) {
      console.error('Repeat trial check failed:', e.message);
    }
    authEvents.emit('signup', { user: { ...user }, company: { id: user.company_id, name: company }, verificationSent, partner, trialDays, repeats });
    res.status(201).json({ ok: true, verification_sent: verificationSent, trial_days: trialDays, partner: partner ? partner.name : null });
  })
);

authRouter.post(
  '/login',
  wrap((req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    rateLimit(`login:${req.ip}`, 30);
    rateLimit(`login:${email}`, 10);
    const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    const ok = verifyPassword(password, u ? u.password_hash : DUMMY_HASH);
    if (!u || !ok) throw new AuthError(401, 'Incorrect email or password.');
    const company = pickCompany(u, u.company_id);
    if (!company) {
      // Someone invited by another company who has no usable company yet can still log in to accept.
      if (!pendingInvitations(u.id).length) throw new AuthError(403, noCompanyReason(u.id));
    }
    startSession(req, res, u.id, company?.id);
    res.json({ ok: true });
  })
);

authRouter.post('/logout', (req, res) => {
  if (req.sessionHash) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionHash);
  setSessionCookie(req, res, '', 0);
  res.json({ ok: true });
});

authRouter.post(
  '/password',
  requireUser,
  wrap((req, res) => {
    const { current, password } = req.body || {};
    if (!verifyPassword(String(current || ''), req.user.password_hash)) throw new AuthError(400, 'Your current password is incorrect.');
    checkPassword(password);
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(hashPassword(password), req.user.id);
    // Sign out other devices.
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(req.user.id, req.sessionHash);
    res.json({ ok: true });
  })
);

// Change your own display name (it's the same in every company you belong to).
authRouter.put('/profile', requireUser, (req, res) => {
  const name = String(req.body?.name || '').trim().replace(/\s+/g, ' ');
  if (!name) throw new AuthError(400, 'Enter your name.');
  if (name.length > 120) throw new AuthError(400, 'Your name can be up to 120 characters.');
  db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, req.user.id);
  res.json({ ok: true, name });
});

// ---------- email verification

const VERIFY_HOURS = 72;

/** Emails a fresh confirmation link (replacing earlier ones). Resolves to true if it was sent. */
async function sendVerification(req, user) {
  const base = appUrl(req) || `${req.protocol}://${req.get('host')}`;
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('DELETE FROM email_verifications WHERE user_id = ?').run(user.id);
  db.prepare('INSERT INTO email_verifications (token_hash, user_id, expires_at) VALUES (?,?,?)').run(
    sha256(token), user.id, new Date(Date.now() + VERIFY_HOURS * 3600000).toISOString()
  );
  return sendMail({ to: user.email, ...verifyEmail({ name: user.name, link: `${base}/verify-email?token=${token}`, hours: VERIFY_HOURS }) });
}

/** The welcome email, sent once an address is confirmed (fire and forget). */
function sendWelcome(req, user) {
  const base = appUrl(req) || `${req.protocol}://${req.get('host')}`;
  const site = (process.env.HOMEPAGE_URL || base).replace(/\/+$/, '');
  const c = db.prepare('SELECT name, trial_ends_at FROM companies WHERE id = ?').get(user.company_id) || {};
  const trialEnds = c.trial_ends_at && Date.parse(c.trial_ends_at) > Date.now()
    ? new Date(c.trial_ends_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    : null;
  sendMail({
    to: user.email,
    ...welcomeEmail({
      name: user.name,
      company: c.name || 'Your company',
      appLink: `${base}/`,
      pricingLink: `${site}/pricing`,
      trialEnds,
      contactEmail: process.env.CONTACT_EMAIL || process.env.LEGAL_CONTACT_EMAIL || '',
      whatsapp: String(process.env.CONTACT_WHATSAPP || '').replace(/[^\d]/g, ''),
    }),
  }).catch((e) => console.error('Welcome email failed:', e.message));
}

// Confirm an address from the emailed link (works whether or not the person is logged in on this device).
authRouter.post(
  '/verify-email',
  wrap((req, res) => {
    rateLimit(`verify:${req.ip}`, 30);
    const token = String(req.body?.token || '');
    const row = db
      .prepare('SELECT v.user_id FROM email_verifications v WHERE v.token_hash = ? AND v.expires_at > ?')
      .get(sha256(token), new Date().toISOString());
    if (!row) {
      // Already used? Then the account may simply be verified already.
      if (req.user?.email_verified_at) return res.json({ ok: true, already: true });
      throw new AuthError(400, 'This link is invalid or has expired. Log in and ask for a new one.');
    }
    db.prepare("UPDATE users SET email_verified_at = datetime('now') WHERE id = ? AND email_verified_at IS NULL").run(row.user_id);
    db.prepare('DELETE FROM email_verifications WHERE user_id = ?').run(row.user_id);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id);
    sendWelcome(req, user);
    authEvents.emit('verified', { user: { ...user } });
    res.json({ ok: true, email: user.email });
  })
);

authRouter.post(
  '/verify-email/resend',
  requireUser,
  wrap(async (req, res) => {
    if (req.user.email_verified_at) return res.json({ ok: true, already: true });
    rateLimit(`verify-resend:${req.user.id}`, 5, 60 * 60000);
    await sendVerification(req, req.user);
    res.json({ ok: true, email: req.user.email });
  })
);

// Fix a mistyped address before it's confirmed (then a new link goes to the corrected address).
authRouter.post(
  '/verify-email/change',
  requireUser,
  wrap(async (req, res) => {
    if (req.user.email_verified_at) throw new AuthError(400, 'Your email is already confirmed. Change it from Your account.');
    rateLimit(`verify-change:${req.user.id}`, 5, 60 * 60000);
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!isEmail(email)) throw new AuthError(400, 'Enter a valid email address.');
    if (email !== req.user.email && db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new AuthError(409, 'An account with this email already exists.');
    db.prepare('UPDATE users SET email = ? WHERE id = ?').run(email, req.user.id);
    await sendVerification(req, { ...req.user, email });
    res.json({ ok: true, email });
  })
);

// ---------- forgotten password

const RESET_MINUTES = 60;

/** Creates a single-use reset link for a user (replacing any earlier one). */
function createResetLink(req, userId, { minutes = RESET_MINUTES, invite = false } = {}) {
  const base = appUrl(req) || `${req.protocol}://${req.get('host')}`;
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(userId);
  db.prepare('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?,?,?)').run(
    sha256(token), userId, new Date(Date.now() + minutes * 60000).toISOString()
  );
  return `${base}/reset-password?token=${token}${invite ? '&invite=1' : ''}`;
}

const INVITE_DAYS = 7;

/** Emails a new team member a link to set their password. Returns { emailed, link }. */
async function sendTeamInvite(req, user) {
  const link = createResetLink(req, user.id, { minutes: INVITE_DAYS * 24 * 60, invite: true });
  let emailed = false;
  try {
    emailed = await sendMail({ to: user.email, ...teamInviteEmail({ name: user.name, company: req.company.name, inviter: req.user.name, link, days: INVITE_DAYS, monitoring: contractorInvite(req.company.id, user.id)?.name }) });
  } catch (e) {
    console.error('Team invitation email failed:', e.message);
  }
  return { emailed, link };
}

authRouter.post(
  '/forgot',
  wrap(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    rateLimit(`forgot:${req.ip}`, 10, 60 * 60000);
    rateLimit(`forgot:${email}`, 3, 60 * 60000);
    if (!isEmail(email)) throw new AuthError(400, 'Enter a valid email address.');
    const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    // Same answer whether or not the account exists, so the form can't be used to discover accounts.
    if (u) {
      try {
        const link = createResetLink(req, u.id);
        await sendMail({ to: u.email, ...resetEmail({ name: u.name, link, minutes: RESET_MINUTES }) });
      } catch (e) {
        console.error('Password reset email failed:', e.message);
      }
    }
    res.json({ ok: true });
  })
);

authRouter.post(
  '/reset',
  wrap((req, res) => {
    rateLimit(`reset:${req.ip}`, 20);
    const token = String(req.body?.token || '');
    checkPassword(req.body?.password);
    const row = db.prepare('SELECT pr.user_id FROM password_resets pr WHERE pr.token_hash = ? AND pr.expires_at > ?').get(sha256(token), new Date().toISOString());
    if (!row) throw new AuthError(400, 'This reset link is invalid or has expired. Please request a new one.');
    const person = db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id);
    const company = pickCompany(person, person.company_id);
    if (!company && !pendingInvitations(person.id).length) throw new AuthError(403, noCompanyReason(person.id));
    tx(() => {
      db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(hashPassword(req.body.password), row.user_id);
      // The reset link came by email, so the address is confirmed too.
      db.prepare("UPDATE users SET email_verified_at = datetime('now') WHERE id = ? AND email_verified_at IS NULL").run(row.user_id);
      db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(row.user_id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
    });
    startSession(req, res, row.user_id, company?.id);
    res.json({ ok: true });
  })
);

// ---------- details shown on the Terms / Privacy pages (public)

authRouter.get('/legal', (_req, res) => {
  res.json({
    business_name: process.env.LEGAL_BUSINESS_NAME || '[Your business name]',
    contact_email: process.env.LEGAL_CONTACT_EMAIL || PLATFORM_ADMIN_EMAIL || '[contact email]',
    governing_law: process.env.LEGAL_GOVERNING_LAW || '[country / state]',
    effective_date: process.env.LEGAL_EFFECTIVE_DATE || '[date]',
    ai_enabled: Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN),
    mail_enabled: mailEnabled(),
  });
});

// ---------- team management (company admins)

authRouter.get('/team', requireUser, requireCompany, (req, res) => {
  const allowed = allowedUserIds(req.company.id);
  const users = db
    .prepare(
      `SELECT u.*, m.role AS member_role, m.project_access, m.created_at AS joined_at FROM company_members m JOIN users u ON u.id = m.user_id
       WHERE m.company_id = ? AND m.status = 'active' ORDER BY m.created_at, m.id`
    )
    .all(req.company.id)
    .map((u) => ({
      ...publicUser({ ...u, role: u.member_role }),
      paused: !allowed.has(u.id),
      other_companies: otherCompanyCount(u.id, req.company.id),
      ...accessOf(req.company.id, u.id, u.member_role, u.project_access),
    }));
  const invitations = db
    .prepare(
      `SELECT m.id, m.user_id, m.role, m.project_access, m.invited_by, m.created_at, u.name, u.email FROM company_members m JOIN users u ON u.id = m.user_id
       WHERE m.company_id = ? AND m.status = 'pending' ORDER BY m.created_at`
    )
    .all(req.company.id)
    .map((r) => ({ ...r, ...accessOf(req.company.id, r.user_id, r.role, r.project_access), user_id: undefined }));
  const projects = db.prepare('SELECT id, name, code FROM projects WHERE company_id = ? AND deleted_at IS NULL ORDER BY lower(name)').all(req.company.id).map((p) => ({ ...p }));
  res.json({ users, invitations, projects, me: req.user.id, billing: billingSummary(req.company.id) });
});

/** A member's project access for the Team page. Admins always have every project. */
function accessOf(companyId, userId, role, access) {
  const selected = role !== 'admin' && access === 'selected';
  return {
    project_access: selected ? 'selected' : 'all',
    project_ids: selected ? memberProjectIds(companyId, userId) : [],
    admin_project_ids: selected ? memberProjectIds(companyId, userId, 'admin') : [],
  };
}

/**
 * Reads project access from a request body: 'all' (project member on every project), or 'selected' with ids of this
 * company's projects, and which of them they administer (`admin_project_ids`).
 */
function accessFrom(req, b, role) {
  if (role === 'admin' || b.project_access !== 'selected') return { access: 'all', ids: [], adminIds: [] };
  const ids = [...new Set((Array.isArray(b.project_ids) ? b.project_ids : []).map(Number))].filter((id) =>
    db.prepare('SELECT 1 FROM projects WHERE id = ? AND company_id = ? AND deleted_at IS NULL').get(id, req.company.id)
  );
  const admin = new Set((Array.isArray(b.admin_project_ids) ? b.admin_project_ids : []).map(Number));
  return { access: 'selected', ids, adminIds: ids.filter((id) => admin.has(id)) };
}

/** Saves a member's project access (replacing the projects they were added to). */
function saveAccess(req, userId, { access, ids, adminIds = [] }) {
  db.prepare('UPDATE company_members SET project_access = ? WHERE company_id = ? AND user_id = ?').run(access, req.company.id, userId);
  db.prepare('DELETE FROM member_projects WHERE company_id = ? AND user_id = ?').run(req.company.id, userId);
  const ins = db.prepare('INSERT OR IGNORE INTO member_projects (company_id, user_id, project_id, role, added_by) VALUES (?, ?, ?, ?, ?)');
  for (const id of ids) ins.run(req.company.id, userId, id, adminIds.includes(id) ? 'admin' : 'member', req.user.name);
}

/** Other companies (active or invited) a person belongs to, besides this one. */
const otherCompanyCount = (userId, companyId) => db.prepare('SELECT COUNT(*) n FROM company_members WHERE user_id = ? AND company_id != ?').get(userId, companyId).n;

/** Members plus pending invitations count towards the plan's member limit when inviting. */
/** The owner's project they're inviting a contractor to: it must have owner monitoring requested or running. */
function contractorProject(req, id) {
  const p = db.prepare('SELECT * FROM projects WHERE id = ? AND company_id = ? AND deleted_at IS NULL').get(Number(id), req.company.id);
  if (!p) throw new AuthError(404, 'Project not found');
  const s = db.prepare("SELECT 1 FROM pm_services WHERE project_id = ? AND service_type = 'owner_monitoring' AND status IN ('requested','approved','active','cancelled')").get(p.id);
  if (!s) throw new AuthError(400, 'Contractors can be invited free once owner monitoring is requested for the project.');
  return p;
}

function assertRoom(req) {
  const plan = planOf(req.company.id);
  const count = db.prepare('SELECT COUNT(*) n FROM company_members WHERE company_id = ? AND contractor = 0').get(req.company.id).n;
  if (plan.members != null && count >= plan.members) {
    throw new AuthError(402, `Your ${plan.name} plan allows up to ${plan.members} members (including pending invitations). Upgrade your plan to add more.`);
  }
}

/** Email someone who already has a Proj4D account an invitation to join this company (they accept in the app). */
async function sendJoinInvite(req, person) {
  const base = appUrl(req) || `${req.protocol}://${req.get('host')}`;
  try {
    return await sendMail({ to: person.email, ...companyInviteEmail({ name: person.name, company: req.company.name, inviter: req.user.name, link: `${base}/invitations`, monitoring: contractorInvite(req.company.id, person.user_id ?? person.id)?.name }) });
  } catch (e) {
    console.error('Company invitation email failed:', e.message);
    return false;
  }
}

authRouter.post(
  '/team',
  requireUser,
  requireAdmin,
  wrap(async (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const email = String(b.email || '').trim().toLowerCase();
    const role = b.role === 'admin' ? 'admin' : 'member';
    if (!name) throw new AuthError(400, 'Enter a name.');
    if (!isEmail(email)) throw new AuthError(400, 'Enter a valid email address.');
    // Owner monitoring: the owner invites their contractor's site supervisor to one project, free of the member limit.
    const contractor = b.contractor_project_id != null ? contractorProject(req, b.contractor_project_id) : null;
    const access = contractor ? { access: 'selected', ids: [contractor.id], adminIds: [] } : accessFrom(req, b, role);
    if (contractor && role !== 'member') throw new AuthError(400, 'Contractors join as members.');
    if (access.access === 'selected' && !access.ids.length) throw new AuthError(400, 'Choose at least one project, or give them access to all projects.');
    const room = () => (contractor ? null : assertRoom(req));
    const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (existing) {
      // They already have an account (maybe with another company): invite them to join; they accept in the app.
      const m = db.prepare('SELECT * FROM company_members WHERE company_id = ? AND user_id = ?').get(req.company.id, existing.id);
      if (m?.status === 'active') throw new AuthError(409, `${existing.email} is already on your team.`);
      if (m?.status === 'pending') throw new AuthError(409, `${existing.email} has already been invited. Use Resend on the Team page.`);
      room();
      tx(() => {
        db.prepare("INSERT INTO company_members (company_id, user_id, role, status, invited_by, contractor) VALUES (?, ?, ?, 'pending', ?, ?)").run(req.company.id, existing.id, role, req.user.name, contractor ? 1 : 0);
        saveAccess(req, existing.id, access);
      });
      const emailed = await sendJoinInvite(req, existing);
      return res.status(201).json({ ok: true, existing: true, emailed });
    }
    // Normally the person gets an email to set their own password; an admin can still set a temporary one instead.
    const manual = typeof b.password === 'string' && b.password.length > 0;
    if (manual) checkPassword(b.password);
    room();
    // People added by their company admin are vouched for, so they don't need to confirm their email.
    const uid = tx(() => {
      const id = db
        .prepare("INSERT INTO users (company_id, name, email, password_hash, role, must_change_password, email_verified_at) VALUES (?,?,?,?,?,?,datetime('now'))")
        .run(req.company.id, name, email, hashPassword(manual ? b.password : crypto.randomBytes(24).toString('base64url')), role, manual ? 1 : 0).lastInsertRowid;
      db.prepare("INSERT INTO company_members (company_id, user_id, role, status, invited_by, accepted_at, contractor) VALUES (?, ?, ?, 'active', ?, datetime('now'), ?)").run(req.company.id, id, role, req.user.name, contractor ? 1 : 0);
      saveAccess(req, id, access);
      return id;
    });
    if (manual) return res.status(201).json({ ok: true, emailed: false });
    const { emailed, link } = await sendTeamInvite(req, { id: uid, name, email });
    res.status(201).json({ ok: true, emailed, invite_link: emailed ? null : link });
  })
);

// Pending invitations to people with existing accounts: resend or cancel.
function pendingInvite(req, id) {
  const m = db
    .prepare("SELECT m.*, u.name, u.email FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.id = ? AND m.company_id = ? AND m.status = 'pending'")
    .get(id, req.company.id);
  if (!m) throw new AuthError(404, 'Invitation not found');
  return m;
}
authRouter.post(
  '/team/invitations/:mid/resend',
  requireUser,
  requireAdmin,
  wrap(async (req, res) => {
    const m = pendingInvite(req, req.params.mid);
    rateLimit(`join-invite:${m.id}`, 5, 60 * 60000);
    res.json({ ok: true, emailed: await sendJoinInvite(req, m), email: m.email });
  })
);
authRouter.delete('/team/invitations/:mid', requireUser, requireAdmin, (req, res) => {
  const m = pendingInvite(req, req.params.mid);
  db.prepare('DELETE FROM company_members WHERE id = ?').run(m.id);
  db.prepare('DELETE FROM member_projects WHERE company_id = ? AND user_id = ?').run(req.company.id, m.user_id);
  res.json({ ok: true });
});

// Email someone a fresh link to set their password (a new invitation, or a reset by their admin).
authRouter.post(
  '/team/:uid/invite',
  requireUser,
  requireAdmin,
  wrap(async (req, res) => {
    const u = teamMember(req, req.params.uid);
    rateLimit(`team-invite:${u.id}`, 5, 60 * 60000);
    const { emailed, link } = await sendTeamInvite(req, u);
    // The link goes to the person's own inbox, so it's safe even if they belong to other companies.
    res.json({ ok: true, emailed, invite_link: emailed || otherCompanyCount(u.id, req.company.id) ? null : link, email: u.email });
  })
);

/** An active member of the current company, with their role here. */
function teamMember(req, id) {
  const u = db
    .prepare("SELECT u.*, m.role AS member_role, m.id AS member_id FROM company_members m JOIN users u ON u.id = m.user_id WHERE u.id = ? AND m.company_id = ? AND m.status = 'active'")
    .get(id, req.company.id);
  if (!u) throw new AuthError(404, 'User not found');
  return { ...u, role: u.member_role };
}
const adminCount = (cid) => db.prepare("SELECT COUNT(*) n FROM company_members WHERE company_id = ? AND role = 'admin' AND status = 'active'").get(cid).n;

authRouter.put(
  '/team/:uid',
  requireUser,
  requireAdmin,
  wrap((req, res) => {
    const u = teamMember(req, req.params.uid);
    const b = req.body || {};
    if (b.role && b.role !== u.role) {
      const role = b.role === 'admin' ? 'admin' : 'member';
      if (u.role === 'admin' && role === 'member' && adminCount(req.company.id) <= 1) throw new AuthError(400, 'The company needs at least one admin.');
      db.prepare('UPDATE company_members SET role = ? WHERE id = ?').run(role, u.member_id);
      u.role = role;
    }
    if (b.project_access !== undefined) {
      const access = accessFrom(req, b, u.role);
      if (access.access === 'selected' && !access.ids.length) throw new AuthError(400, 'Choose at least one project, or give them access to all projects.');
      saveAccess(req, u.id, access);
    }
    if (b.password) {
      // A temporary password changes the person's login everywhere, so only for people who belong to this company alone.
      if (otherCompanyCount(u.id, req.company.id)) throw new AuthError(403, `${u.name} also belongs to another company, so you can't set their password. Email them a reset link instead.`);
      checkPassword(b.password);
      db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(hashPassword(b.password), u.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    }
    res.json({ ok: true });
  })
);

authRouter.delete(
  '/team/:uid',
  requireUser,
  requireAdmin,
  wrap((req, res) => {
    const u = teamMember(req, req.params.uid);
    if (u.id === req.user.id) throw new AuthError(400, "You can't remove yourself.");
    if (u.role === 'admin' && adminCount(req.company.id) <= 1) throw new AuthError(400, 'The company needs at least one admin.');
    tx(() => {
      db.prepare('DELETE FROM company_members WHERE id = ?').run(u.member_id);
      db.prepare('DELETE FROM member_projects WHERE company_id = ? AND user_id = ?').run(req.company.id, u.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND company_id = ?').run(u.id, req.company.id);
      const other = db.prepare("SELECT company_id FROM company_members WHERE user_id = ? AND status = 'active' ORDER BY created_at LIMIT 1").get(u.id);
      const any = db.prepare('SELECT 1 FROM company_members WHERE user_id = ? LIMIT 1').get(u.id);
      if (!any) db.prepare('DELETE FROM users WHERE id = ?').run(u.id); // no other companies or invitations: remove the account, as before
      else if (other && u.company_id === req.company.id) db.prepare('UPDATE users SET company_id = ? WHERE id = ?').run(other.company_id, u.id);
    });
    res.json({ ok: true });
  })
);

// ---------- platform owner

authRouter.get('/admin/companies', requireUser, requirePlatformAdmin, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT c.*,
        (SELECT COUNT(*) FROM company_members m WHERE m.company_id = c.id AND m.status = 'active') AS user_count,
        (SELECT COUNT(*) FROM projects p WHERE p.company_id = c.id AND p.deleted_at IS NULL) AS project_count,
        (SELECT COUNT(*) FROM reports r JOIN projects p ON p.id = r.project_id WHERE p.company_id = c.id) AS report_count,
        (SELECT MAX(u.last_login) FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = c.id AND m.status = 'active') AS last_login,
        (SELECT u.email FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = c.id AND m.role = 'admin' AND m.status = 'active' ORDER BY m.id LIMIT 1) AS admin_email,
        (SELECT u.email_verified_at IS NOT NULL FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = c.id AND m.role = 'admin' AND m.status = 'active' ORDER BY m.id LIMIT 1) AS admin_verified,
        (SELECT name FROM partners WHERE id = c.partner_id) AS partner_name
       FROM companies c ORDER BY c.created_at DESC, c.id DESC`
    )
    .all();
  const unassigned = db.prepare('SELECT COUNT(*) n FROM projects WHERE company_id IS NULL').get().n;
  res.json({
    companies: rows.map(({ signup_ip_hash, signup_device, signup_email_key, repeat_of, ...r }) => ({ ...r, repeat_of: repeatFlag({ repeat_of }), billing: billingSummary(r.id) })),
    unassigned_projects: unassigned,
    plans: Object.values(PLANS),
  });
});

// Lets the platform owner rescue a company admin who is locked out (works without email).
authRouter.post(
  '/admin/companies/:cid/reset-link',
  requireUser,
  requirePlatformAdmin,
  wrap((req, res) => {
    const u = db.prepare("SELECT u.* FROM company_members m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? AND m.role = 'admin' AND m.status = 'active' ORDER BY m.id LIMIT 1").get(req.params.cid);
    if (!u) throw new AuthError(404, 'This company has no admin user.');
    res.json({ email: u.email, name: u.name, link: createResetLink(req, u.id), minutes: RESET_MINUTES });
  })
);

authRouter.put(
  '/admin/companies/:cid',
  requireUser,
  requirePlatformAdmin,
  wrap((req, res) => {
    const c = db.prepare('SELECT * FROM companies WHERE id = ?').get(req.params.cid);
    if (!c) throw new AuthError(404, 'Company not found');
    // A likely repeat trial: dismiss the flag, or end the trial now (the company moves to Free).
    if (req.body?.clear_repeat) db.prepare('UPDATE companies SET repeat_of = NULL WHERE id = ?').run(c.id);
    if (req.body?.end_trial) db.prepare('UPDATE companies SET trial_ends_at = ? WHERE id = ? AND trial_ends_at > ?').run(new Date().toISOString(), c.id, new Date().toISOString());
    if (req.body?.pilot_group !== undefined) {
      const g = ['app', 'service'].includes(req.body.pilot_group) ? req.body.pilot_group : null;
      db.prepare('UPDATE companies SET pilot_group = ? WHERE id = ?').run(g, c.id);
    }
    if (req.body?.status !== undefined) {
      const status = req.body.status === 'suspended' ? 'suspended' : 'active';
      if (status === 'suspended' && c.id === req.company.id) throw new AuthError(400, "You can't suspend your own company.");
      db.prepare('UPDATE companies SET status = ? WHERE id = ?').run(status, c.id);
      if (status === 'suspended') db.prepare('DELETE FROM sessions WHERE company_id = ?').run(c.id); // their other companies are unaffected
    }
    res.json({ ok: true });
  })
);
