// A one-off email to every company admin when the Privacy Policy changes (the policy promises to tell them).
// The platform admin previews it and sends it from Platform admin. Each admin gets each notice once: sends are
// recorded per person, so pressing Send again (or after a restart) only reaches those not yet sent.
import express from 'express';
import { db } from './db.js';
import { isPlatformAdmin, requireUser } from './auth.js';
import { appUrl, mailEnabled, privacyUpdateEmail, sendMail } from './mail.js';

export const NOTICE = 'privacy-2027-01'; // change this for the next policy update
const GAP_MS = 600; // spacing between emails, to stay inside the email provider's rate limit

db.exec(`CREATE TABLE IF NOT EXISTS policy_notices (
  notice TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  email TEXT,
  sent_at TEXT DEFAULT (datetime('now')),
  error TEXT,
  PRIMARY KEY (notice, user_id)
)`);

/** Admins of active companies, one row per person (someone who runs two companies gets one email). */
function recipients() {
  return db
    .prepare(
      `SELECT DISTINCT u.id, u.name, u.email FROM company_members m JOIN users u ON u.id = m.user_id JOIN companies c ON c.id = m.company_id
       WHERE m.role = 'admin' AND m.status = 'active' AND c.status = 'active' ORDER BY u.id`
    )
    .all();
}
const sentIds = () => new Set(db.prepare('SELECT user_id FROM policy_notices WHERE notice = ? AND error IS NULL').all(NOTICE).map((r) => r.user_id));
const details = () => ({
  effective: process.env.LEGAL_EFFECTIVE_DATE || '',
  contact: process.env.LEGAL_CONTACT_EMAIL || process.env.PLATFORM_ADMIN_EMAIL || 'us',
});

let running = null; // the send in progress, if any

function status(req) {
  const all = recipients();
  const sent = sentIds();
  const errors = db.prepare('SELECT COUNT(*) n FROM policy_notices WHERE notice = ? AND error IS NOT NULL').get(NOTICE).n;
  const last = db.prepare('SELECT MAX(sent_at) t FROM policy_notices WHERE notice = ? AND error IS NULL').get(NOTICE).t;
  const link = `${appUrl(req) || ''}/privacy`;
  const preview = privacyUpdateEmail({ name: 'Ada', link, ...details() });
  return {
    notice: NOTICE,
    recipients: all.length,
    sent: all.filter((u) => sent.has(u.id)).length,
    waiting: all.filter((u) => !sent.has(u.id)).length,
    errors,
    last_sent_at: last,
    running: Boolean(running),
    mail_enabled: mailEnabled(),
    effective_date_set: Boolean(process.env.LEGAL_EFFECTIVE_DATE),
    preview: { subject: preview.subject, text: preview.text },
  };
}

async function sendAll(req) {
  const link = `${appUrl(req) || ''}/privacy`;
  const sent = sentIds();
  const save = db.prepare(
    `INSERT INTO policy_notices (notice, user_id, email, error) VALUES (?, ?, ?, ?)
     ON CONFLICT(notice, user_id) DO UPDATE SET email = excluded.email, error = excluded.error, sent_at = datetime('now')`
  );
  for (const u of recipients()) {
    if (sent.has(u.id)) continue;
    try {
      const ok = await sendMail({ to: u.email, ...privacyUpdateEmail({ name: u.name, link, ...details() }) });
      save.run(NOTICE, u.id, u.email, ok ? null : 'Email sending is not set up');
    } catch (e) {
      save.run(NOTICE, u.id, u.email, String(e.message || e).slice(0, 300));
    }
    await new Promise((r) => setTimeout(r, GAP_MS));
  }
}

export const policyNoticeRouter = express.Router();
const requirePlatformAdmin = (req, res, next) => (isPlatformAdmin(req.user) ? next() : res.status(403).json({ error: 'Not allowed.' }));

policyNoticeRouter.get('/admin/policy-notice', requireUser, requirePlatformAdmin, (req, res) => res.json(status(req)));
policyNoticeRouter.post('/admin/policy-notice/send', requireUser, requirePlatformAdmin, (req, res) => {
  if (req.body?.notice !== NOTICE) return res.status(400).json({ error: 'This notice has changed. Reload the page and check it again.' });
  if (!mailEnabled()) return res.status(400).json({ error: 'Email sending is not set up, so the notice can’t be sent.' });
  if (!running) {
    running = sendAll(req)
      .catch((e) => console.error('Policy notice failed:', e.message))
      .finally(() => {
        running = null;
      });
  }
  res.json(status(req));
});
