// Partner links: a partner (an association, a supplier, a consultant who refers clients) gets a signup link such as
// https://proj4d.com/signup?partner=acme. Companies that sign up through it get a longer free trial (30 days unless the
// platform admin sets another length) and are counted against that partner on the platform admin page.
// The partners table, the companies' partner_id and activePartner() live in plans.js (signup needs them).
import express from 'express';
import { db } from './db.js';
import { isPlatformAdmin, requireUser } from './auth.js';
import { PAID, PARTNER_CODE_RE, PARTNER_TRIAL_DAYS, activePartner } from './plans.js';

const MAX_TRIAL_DAYS = 90;
const normCode = (c) => String(c || '').trim().toLowerCase();
const requirePlatformAdmin = (req, res, next) => (isPlatformAdmin(req.user) ? next() : res.status(403).json({ error: 'Not allowed.' }));

export const partnersRouter = express.Router();

// Public: what the signup page shows for a partner link ("30-day free trial with Acme").
partnersRouter.get('/partners/:code', (req, res) => {
  const p = activePartner(req.params.code);
  if (!p) return res.status(404).json({ error: 'This partner link is not valid any more.' });
  res.json({ code: p.code, name: p.name, trial_days: p.trial_days });
});

// ---------- platform admin

const cleanTrial = (v) => {
  const n = Math.round(Number(v));
  if (!(n >= 1 && n <= MAX_TRIAL_DAYS)) throw Object.assign(new Error(`Trial length must be between 1 and ${MAX_TRIAL_DAYS} days.`), { status: 400 });
  return n;
};
const fail = (res, e) => res.status(e.status || 500).json({ error: e.status ? e.message : 'Something went wrong.' });

function partnerRows() {
  const rows = db.prepare('SELECT * FROM partners ORDER BY active DESC, created_at DESC, id DESC').all();
  const companies = db.prepare('SELECT id, partner_id, plan, current_period_end, trial_ends_at FROM companies WHERE partner_id IS NOT NULL').all();
  const now = Date.now();
  // Paying: has a paid subscription running (even while still inside the trial). On trial: trial running, not paying yet.
  const paying = (c) => PAID.includes(c.plan) && Date.parse(c.current_period_end || 0) > now;
  const onTrial = (c) => !paying(c) && Date.parse(c.trial_ends_at || 0) > now;
  return rows.map((p) => {
    const mine = companies.filter((c) => c.partner_id === p.id);
    return { ...p, signups: mine.length, on_trial: mine.filter(onTrial).length, paying: mine.filter(paying).length };
  });
}

partnersRouter.get('/admin/partners', requireUser, requirePlatformAdmin, (_req, res) => res.json({ partners: partnerRows() }));

partnersRouter.post('/admin/partners', requireUser, requirePlatformAdmin, (req, res) => {
  try {
    const b = req.body || {};
    const code = normCode(b.code);
    const name = String(b.name || '').trim();
    if (!name) throw Object.assign(new Error('Enter the partner’s name.'), { status: 400 });
    if (!PARTNER_CODE_RE.test(code)) throw Object.assign(new Error('The link code must be 3 to 40 lowercase letters, numbers or hyphens, starting and ending with a letter or number.'), { status: 400 });
    if (db.prepare('SELECT 1 FROM partners WHERE code = ?').get(code)) throw Object.assign(new Error('That link code is already used by another partner.'), { status: 409 });
    const days = b.trial_days == null || b.trial_days === '' ? PARTNER_TRIAL_DAYS : cleanTrial(b.trial_days);
    db.prepare('INSERT INTO partners (code, name, trial_days, notes) VALUES (?, ?, ?, ?)').run(code, name.slice(0, 120), days, String(b.notes || '').trim().slice(0, 500) || null);
    res.status(201).json({ partners: partnerRows() });
  } catch (e) {
    fail(res, e);
  }
});

partnersRouter.put('/admin/partners/:id', requireUser, requirePlatformAdmin, (req, res) => {
  try {
    const p = db.prepare('SELECT * FROM partners WHERE id = ?').get(req.params.id);
    if (!p) throw Object.assign(new Error('Partner not found.'), { status: 404 });
    const b = req.body || {};
    const name = b.name === undefined ? p.name : String(b.name).trim().slice(0, 120);
    if (!name) throw Object.assign(new Error('Enter the partner’s name.'), { status: 400 });
    const days = b.trial_days === undefined ? p.trial_days : cleanTrial(b.trial_days);
    const active = b.active === undefined ? p.active : b.active ? 1 : 0;
    const notes = b.notes === undefined ? p.notes : String(b.notes || '').trim().slice(0, 500) || null;
    // Changing the trial length only affects companies that sign up from now on.
    db.prepare('UPDATE partners SET name = ?, trial_days = ?, active = ?, notes = ? WHERE id = ?').run(name, days, active, notes, p.id);
    res.json({ partners: partnerRows() });
  } catch (e) {
    fail(res, e);
  }
});
