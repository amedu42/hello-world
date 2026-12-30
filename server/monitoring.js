// Owner monitoring: checking that site photos were taken on site, on the day reported.
// The site team's app records, for each photo, the time and place stored in the photo itself (when the phone kept them)
// and where the phone was when the photo was added. Each photo is checked against the report date and the project's
// site location; the Proj4D reviewer sees the result in the weekly verified progress report.
import { db } from './db.js';

{
  const pcols = db.prepare('PRAGMA table_info(projects)').all().map((c) => c.name);
  if (!pcols.includes('site_lat')) db.exec('ALTER TABLE projects ADD COLUMN site_lat REAL');
  if (!pcols.includes('site_lng')) db.exec('ALTER TABLE projects ADD COLUMN site_lng REAL');
  const cols = db.prepare('PRAGMA table_info(photos)').all().map((c) => c.name);
  for (const [c, t] of [['taken_at', 'TEXT'], ['photo_lat', 'REAL'], ['photo_lng', 'REAL'], ['device_lat', 'REAL'], ['device_lng', 'REAL'], ['device_acc', 'REAL'], ['added_at', 'TEXT']]) {
    if (!cols.includes(c)) db.exec(`ALTER TABLE photos ADD COLUMN ${c} ${t}`);
  }
}

export const NEAR_M = 300; // a photo within this distance of the site (plus the phone's stated accuracy, up to 200 m) is on site
const TIME_DAYS = 1; // ... and taken within a day of the report date

const num = (v, lo, hi) => {
  const n = Number(v);
  return v === null || v === undefined || v === '' || !Number.isFinite(n) || n < lo || n > hi ? null : n;
};

/** One photo's metadata as sent by the app; anything malformed is dropped. */
export function cleanPhotoMeta(m = {}) {
  const taken = typeof m.taken_at === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(m.taken_at) ? m.taken_at.slice(0, 16) : null;
  return {
    taken_at: taken,
    photo_lat: num(m.photo_lat, -90, 90),
    photo_lng: num(m.photo_lng, -180, 180),
    device_lat: num(m.device_lat, -90, 90),
    device_lng: num(m.device_lng, -180, 180),
    device_acc: num(m.device_acc, 0, 100000),
  };
}

/** Reads "6.4281, 3.4219" or a Google / Apple / OpenStreetMap link into { lat, lng }, or null. */
export function parseLocation(input) {
  const s = String(input || '').trim();
  const pats = [/@(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/, /[?&](?:q|ll|query|mlat)=(-?\d{1,2}\.\d+)(?:,|%2C|&mlon=)\s*(-?\d{1,3}\.\d+)/i, /!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/, /#map=\d+\/(-?\d{1,2}\.\d+)\/(-?\d{1,3}\.\d+)/, /^(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/];
  for (const re of pats) {
    const m = s.match(re);
    if (m) {
      const lat = num(m[1], -90, 90);
      const lng = num(m[2], -180, 180);
      if (lat != null && lng != null) return { lat, lng };
    }
  }
  return null;
}

/** Metres between two points. */
export function distanceM(aLat, aLng, bLat, bLng) {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(bLat - aLat);
  const dLng = rad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const dayGap = (a, b) => Math.round(Math.abs(Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000);

/**
 * Check one photo. status: verified (time and place both check out), check (something missing, so the reviewer
 * decides) or mismatch (taken on another day or away from the site). reasons explain it in words.
 */
export function checkPhoto(ph, reportDate, site) {
  const reasons = [];
  let time = 'missing';
  if (ph.taken_at) {
    const gap = dayGap(ph.taken_at.slice(0, 10), reportDate);
    time = gap <= TIME_DAYS ? 'ok' : 'off';
    if (time === 'off') reasons.push(`taken ${gap} days from the report date`);
  } else reasons.push('no time in the photo');

  let place = 'missing';
  let distance = null;
  if (!site) {
    place = 'no_site';
    reasons.push('site location not set');
  } else {
    const points = [];
    if (ph.photo_lat != null && ph.photo_lng != null) points.push({ d: distanceM(site.lat, site.lng, ph.photo_lat, ph.photo_lng), slack: 0 });
    if (ph.device_lat != null && ph.device_lng != null) points.push({ d: distanceM(site.lat, site.lng, ph.device_lat, ph.device_lng), slack: Math.min(ph.device_acc || 0, 200) });
    if (points.length) {
      const best = points.reduce((a, b) => (a.d - a.slack <= b.d - b.slack ? a : b));
      distance = Math.round(best.d);
      place = best.d - best.slack <= NEAR_M ? 'ok' : 'off';
      if (place === 'off') reasons.push(`${distance >= 1000 ? `${(distance / 1000).toFixed(1)} km` : `${distance} m`} from the site`);
    } else reasons.push('no location');
  }
  const status = time === 'off' || place === 'off' ? 'mismatch' : time === 'ok' && place === 'ok' ? 'verified' : 'check';
  return { status, time, place, distance_m: distance, reasons };
}

export const siteOf = (p) => (p && p.site_lat != null && p.site_lng != null ? { lat: p.site_lat, lng: p.site_lng } : null);

/** Every photo in the project's daily reports from `from` to `to`, checked, and the totals. */
export function verifyPeriod(project, from, to) {
  const site = siteOf(project);
  const photos = db
    .prepare(
      `SELECT ph.*, r.report_date, r.supervisor FROM photos ph JOIN reports r ON r.id = ph.report_id
       WHERE r.project_id = ? AND r.report_date BETWEEN ? AND ? ORDER BY r.report_date, ph.id`
    )
    .all(project.id, from, to)
    .map((ph) => ({ id: ph.id, filename: ph.filename, caption: ph.caption, report_date: ph.report_date, supervisor: ph.supervisor, taken_at: ph.taken_at, ...checkPhoto(ph, ph.report_date, site) }));
  const reportDays = db.prepare('SELECT COUNT(DISTINCT report_date) n FROM reports WHERE project_id = ? AND report_date BETWEEN ? AND ?').get(project.id, from, to).n;
  let workDays = 0;
  for (let t = Date.parse(from + 'T00:00:00Z'); t <= Date.parse(to + 'T00:00:00Z'); t += 86400000) if (![0, 6].includes(new Date(t).getUTCDay())) workDays++;
  const count = (st) => photos.filter((p) => p.status === st).length;
  return {
    from,
    to,
    site_set: Boolean(site),
    report_days: reportDays,
    work_days: workDays,
    photos: photos.length,
    verified: count('verified'),
    check: count('check'),
    mismatch: count('mismatch'),
    list: photos,
  };
}

/** A short line for a photo caption: "Verified on site, 12 Jan 09:14" or "To check: no location". */
export function stampText(p) {
  const when = p.taken_at ? new Date(p.taken_at + 'Z').toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' }) : null;
  if (p.status === 'verified') return `Verified on site${when ? `, ${when}` : ''}`;
  return `${p.status === 'mismatch' ? 'Does not match' : 'To check'}: ${p.reasons.join(', ')}`;
}
