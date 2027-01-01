// Watches the data disk (database + uploads). The platform admin is emailed and notified when it passes 80%, 90% and
// 95% full (once per level; it re-arms when space is freed), and Platform admin shows the numbers. Near full, new
// uploads are refused with a clear message, so the database always has room to write.
import fs from 'node:fs';
import path from 'node:path';
import { db, DATA_DIR, UPLOAD_DIR } from './db.js';
import { isPlatformAdmin, requireUser } from './auth.js';
import { sendMail, diskAlertEmail, appUrl } from './mail.js';
import { sendToUser } from './notifications.js';
import express from 'express';

db.exec('CREATE TABLE IF NOT EXISTS platform_settings (key TEXT PRIMARY KEY, value TEXT)');

const LEVELS = [95, 90, Number(process.env.DISK_WARN_PCT) || 80]; // highest first
const BLOCK_PCT = 97; // refuse new uploads from here
const MIN_FREE = 50 * 1024 * 1024; // ...or when less than 50 MB is left
const CHECK_MS = 60 * 60 * 1000; // hourly

let last = null; // the latest reading

function dirBytes(dir) {
  let n = 0;
  let names = [];
  try {
    names = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const d of names) {
    const p = path.join(dir, d.name);
    try {
      n += d.isDirectory() ? dirBytes(p) : fs.statSync(p).size;
    } catch {}
  }
  return n;
}
const fileBytes = (p) => {
  try {
    return fs.statSync(p).size;
  } catch {
    return 0;
  }
};

/** Disk size and use, plus what the database and uploads take. */
export function readDisk({ sizes = true } = {}) {
  const s = fs.statfsSync(DATA_DIR);
  let total = s.blocks * s.bsize;
  let free = s.bavail * s.bsize;
  // Tests only: DISK_FAKE_FILE names a JSON file {"total": bytes, "free": bytes} read on every check.
  if (process.env.DISK_FAKE_FILE && process.env.NODE_ENV !== 'production') {
    try {
      ({ total, free } = JSON.parse(fs.readFileSync(process.env.DISK_FAKE_FILE, 'utf8')));
    } catch {}
  }
  const used = total - free;
  const r = { total, used, free, pct: total ? Math.round((used / total) * 1000) / 10 : 0, at: new Date().toISOString() };
  if (sizes) {
    const dbFile = path.join(DATA_DIR, 'sitepulse.db');
    r.database = fileBytes(dbFile) + fileBytes(`${dbFile}-wal`) + fileBytes(`${dbFile}-shm`);
    r.uploads = dirBytes(UPLOAD_DIR);
    r.photos = db.prepare('SELECT COUNT(*) n FROM photos').get().n;
  } else if (last) {
    Object.assign(r, { database: last.database, uploads: last.uploads, photos: last.photos });
  }
  return r;
}

const getLevel = () => Number(db.prepare("SELECT value FROM platform_settings WHERE key = 'disk_alert_level'").get()?.value || 0);
const setLevel = (n) => db.prepare("INSERT INTO platform_settings (key, value) VALUES ('disk_alert_level', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(n));

/** Check the disk and alert when a new level is passed. Returns the reading. */
export async function checkDisk() {
  const r = readDisk();
  last = r;
  const reached = LEVELS.find((l) => r.pct >= l) || 0;
  const before = getLevel();
  if (reached > before) {
    setLevel(reached);
    const to = (process.env.PLATFORM_ADMIN_EMAIL || '').trim().toLowerCase();
    const link = `${appUrl() || ''}/admin`;
    if (to) await sendMail({ to, ...diskAlertEmail({ ...r, link, blockPct: BLOCK_PCT }) }).catch((e) => console.error('Disk alert email failed:', e.message));
    const admin = to && db.prepare('SELECT id FROM users WHERE email = ?').get(to);
    if (admin) sendToUser(admin.id, { title: `Proj4D storage ${Math.round(r.pct)}% full`, body: 'Increase the disk size in Render before uploads stop.', url: '/admin', urgency: 'high' }).catch(() => {});
    console.warn(`[disk] ${r.pct}% full (${(r.free / 1e9).toFixed(2)} GB free)`);
  } else if (reached < before) {
    setLevel(reached); // space was freed or the disk grew: warn again next time it fills
  }
  return r;
}

const SMALL = 256 * 1024; // forms without files (a daily report with no photos) still go through

/** Refuse uploads when the disk is nearly full, before the upload is written. */
export function guardUploads(req, res, next) {
  if (!String(req.headers['content-type'] || '').startsWith('multipart/form-data')) return next();
  if (Number(req.headers['content-length'] || Infinity) <= SMALL) return next();
  let r;
  try {
    r = readDisk({ sizes: false });
  } catch {
    return next();
  }
  if (r.pct >= BLOCK_PCT || r.free < MIN_FREE) {
    checkDisk().catch(() => {});
    return res.status(507).json({ error: 'Proj4D’s storage is full, so files can’t be uploaded right now. Our team has been alerted; please try again later. You can still save a report without photos.' });
  }
  next();
}

export function startDiskWatch() {
  const run = () => checkDisk().catch((e) => console.error('Disk check failed:', e.message));
  setTimeout(run, 30 * 1000);
  setInterval(run, CHECK_MS).unref();
}

export const diskRouter = express.Router();
diskRouter.get('/admin/disk', requireUser, async (req, res) => {
  if (!isPlatformAdmin(req.user)) return res.status(403).json({ error: 'Not allowed.' });
  const r = await checkDisk(); // looking also checks, so a level passed since the last hourly check alerts now
  res.json({ ...r, warn_pct: LEVELS[LEVELS.length - 1], block_pct: BLOCK_PCT });
});
