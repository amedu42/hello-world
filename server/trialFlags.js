// Likely repeat free trials: flagged for the platform admin, never blocked (one person can run two real companies).
// At signup we keep, for the new company: a hash of the signup IP address, a random device ID the browser keeps, the
// work email domain (not Gmail, Yahoo and the like) and the admin's email written in a standard form (Gmail ignores
// dots and anything after a "+"). A new company is flagged when any of these matches a company that already had a trial.
import crypto from 'node:crypto';
import { db } from './db.js';

/** Adds the columns (called by auth.js once the companies table exists). */
export function ensureTrialColumns() {
  const cols = db.prepare('PRAGMA table_info(companies)').all().map((c) => c.name);
  for (const c of ['signup_ip_hash', 'signup_device', 'signup_domain', 'signup_email_key', 'repeat_of', 'repeat_checked_at']) {
    if (!cols.includes(c)) db.exec(`ALTER TABLE companies ADD COLUMN ${c} TEXT`);
  }
}

// Free email providers: a shared domain says nothing about the company.
const FREE_MAIL = new Set(
  'gmail.com googlemail.com yahoo.com yahoo.co.uk ymail.com rocketmail.com hotmail.com hotmail.co.uk outlook.com live.com msn.com icloud.com me.com mac.com aol.com proton.me protonmail.com zoho.com mail.com gmx.com gmx.net yandex.com yandex.ru hey.com fastmail.com'.split(' ')
);
const IP_DAYS = 60; // an IP address is only compared with recent signups (addresses get reused), and only counts with another sign

const sha = (s) => crypto.createHash('sha256').update(`proj4d-signup:${s}`).digest('hex').slice(0, 32);

/** The email in a standard form: lower case, "+tag" dropped, and for Gmail the dots too. */
export function emailKey(email) {
  const [user, domain] = String(email).toLowerCase().split('@');
  if (!domain) return null;
  let u = user.split('+')[0];
  const d = domain === 'googlemail.com' ? 'gmail.com' : domain;
  if (d === 'gmail.com') u = u.replace(/\./g, '');
  return `${u}@${d}`;
}
export const workDomain = (email) => {
  const d = String(email).toLowerCase().split('@')[1];
  return d && !FREE_MAIL.has(d) ? d : null;
};

/** Record the new company's signup signals and flag it if it looks like a repeat. Returns the matches. */
export function flagSignup(req, companyId, email, device) {
  const ip = req.ip ? sha(req.ip) : null;
  const dev = typeof device === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(device) ? device : null;
  const domain = workDomain(email);
  const key = emailKey(email);
  db.prepare('UPDATE companies SET signup_ip_hash = ?, signup_device = ?, signup_domain = ?, signup_email_key = ? WHERE id = ?').run(ip, dev, domain, key, companyId);
  const since = new Date(Date.now() - IP_DAYS * 86400000).toISOString().replace('T', ' ').slice(0, 19);
  const others = db
    .prepare(
      `SELECT id, name, signup_ip_hash, signup_device, signup_domain, signup_email_key, created_at FROM companies
       WHERE id != ? AND trial_ends_at IS NOT NULL AND (
         (signup_device IS NOT NULL AND signup_device = ?) OR (signup_domain IS NOT NULL AND signup_domain = ?) OR
         (signup_email_key IS NOT NULL AND signup_email_key = ?) OR (signup_ip_hash IS NOT NULL AND signup_ip_hash = ? AND created_at > ?))
       ORDER BY id DESC LIMIT 10`
    )
    .all(companyId, dev, domain, key, ip, since);
  const matches = others.map((o) => ({
    id: o.id,
    name: o.name,
    reasons: [
      dev && o.signup_device === dev && 'same device',
      domain && o.signup_domain === domain && `same email domain (${domain})`,
      key && o.signup_email_key === key && 'same email address, written differently',
      ip && o.signup_ip_hash === ip && 'same internet connection',
    ].filter(Boolean),
  }))
    // Mobile networks put many people behind one address, so a shared connection alone isn't a sign.
    .filter((m) => m.reasons.some((r) => r !== 'same internet connection'));
  db.prepare("UPDATE companies SET repeat_of = ?, repeat_checked_at = datetime('now') WHERE id = ?").run(matches.length ? JSON.stringify(matches) : null, companyId);
  return matches;
}

/** The flag shown in Platform admin, or null. A cleared flag stays cleared. */
export function repeatFlag(row) {
  if (!row.repeat_of) return null;
  try {
    return JSON.parse(row.repeat_of);
  } catch {
    return null;
  }
}
