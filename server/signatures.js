// Electronic signatures. Each person (company user or client portal user) saves one signature (drawn or uploaded);
// signing a document copies it, so later changes to the saved signature never alter signed documents. Each signature
// records who signed, as what, when, from which device, and is voided if the document is reopened or changed.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, UPLOAD_DIR } from './db.js';

db.exec(`
CREATE TABLE IF NOT EXISTS saved_signatures (
  owner_kind TEXT NOT NULL,            -- user | client
  owner_id INTEGER NOT NULL,
  filename TEXT NOT NULL,
  updated_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (owner_kind, owner_id)
);
CREATE TABLE IF NOT EXISTS doc_signatures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_type TEXT NOT NULL,              -- daily_report | progress_report | application | certificate | variation | inspection | ncr | minutes | instruction
  doc_id INTEGER NOT NULL,
  slot TEXT NOT NULL,                  -- e.g. prepared, checked, submitted, certified, approved, closed, accepted, issued
  signer_kind TEXT NOT NULL,           -- user | client
  signer_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  capacity TEXT,                       -- what they signed as, e.g. "Site manager", "Certifier"
  org TEXT,
  filename TEXT NOT NULL,
  signed_at TEXT DEFAULT (datetime('now')),
  ip TEXT, user_agent TEXT,
  voided_at TEXT, void_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_docsig ON doc_signatures(doc_type, doc_id);
`);
// The signer's position (e.g. "Site Manager", "Resident Engineer"), printed under their name.
if (!db.prepare('PRAGMA table_info(saved_signatures)').all().some((c) => c.name === 'title')) db.exec('ALTER TABLE saved_signatures ADD COLUMN title TEXT');

export class SignatureError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    if (code) this.code = code;
  }
}

const saved = (kind, id) => db.prepare('SELECT * FROM saved_signatures WHERE owner_kind = ? AND owner_id = ?').get(kind, id);
const rm = (f) => f && fs.rm(path.join(UPLOAD_DIR, f), { force: true }, () => {});

/** Store a signature image from a data URL (PNG or JPEG, from the drawing pad or an uploaded photo). */
function saveImage(kind, id, dataUrl, title) {
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) throw new SignatureError(400, 'Draw your signature or choose a picture of it.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 300) throw new SignatureError(400, 'That signature looks empty. Draw it again.');
  if (buf.length > 1.5 * 1024 * 1024) throw new SignatureError(400, 'That picture is too large. Use one under 1.5 MB.');
  const filename = `sig-${kind}-${id}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${m[1] === 'png' ? 'png' : 'jpg'}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, filename), buf);
  const old = saved(kind, id);
  db.prepare("INSERT INTO saved_signatures (owner_kind, owner_id, filename, title, updated_at) VALUES (?,?,?,?, datetime('now')) ON CONFLICT(owner_kind, owner_id) DO UPDATE SET filename = excluded.filename, title = excluded.title, updated_at = excluded.updated_at").run(kind, id, filename, title);
  if (old) rm(old.filename);
}

/** Routes for the signed-in person's own signature. `who(req)` returns { kind, id } or null. */
export function signatureRoutes(router, who, prefix = '/me/signature') {
  const info = (req, s) => ({ has: Boolean(s), title: s?.title || '', updated_at: s?.updated_at || null, url: s ? `${req.baseUrl}${prefix}/image?v=${encodeURIComponent(s.updated_at)}` : null });
  router.get(prefix, (req, res) => {
    const w = who(req);
    const s = w && saved(w.kind, w.id);
    res.json(info(req, s));
  });
  router.get(`${prefix}/image`, (req, res) => {
    const w = who(req);
    const s = w && saved(w.kind, w.id);
    if (!s) return res.status(404).json({ error: 'No signature saved.' });
    res.set('Cache-Control', 'private, max-age=60');
    res.sendFile(path.join(UPLOAD_DIR, s.filename));
  });
  router.put(prefix, (req, res) => {
    const w = who(req);
    if (!w) throw new SignatureError(401, 'Please log in.');
    const title = String(req.body?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || null;
    if (req.body?.image) saveImage(w.kind, w.id, req.body.image, title);
    else if (saved(w.kind, w.id)) db.prepare('UPDATE saved_signatures SET title = ? WHERE owner_kind = ? AND owner_id = ?').run(title, w.kind, w.id);
    else throw new SignatureError(400, 'Draw your signature or choose a picture of it.');
    res.json(info(req, saved(w.kind, w.id)));
  });
  router.delete(prefix, (req, res) => {
    const w = who(req);
    const s = w && saved(w.kind, w.id);
    if (s) {
      db.prepare('DELETE FROM saved_signatures WHERE owner_kind = ? AND owner_id = ?').run(w.kind, w.id);
      rm(s.filename);
    }
    res.json({ has: false });
  });
}

/** The signer for a company user or a client portal user. */
export const userSigner = (req, capacity, org = null) => ({ kind: 'user', id: req.user.id, name: req.user.name, capacity, org: org ?? req.company?.name ?? null });
export const clientSigner = (req, capacity, { name, org } = {}) => ({ kind: 'client', id: req.portalClient.id, name: name || req.portalClient.name, capacity, org: org || null });

/** Call before changing a document's state, so a missing signature stops the action before anything happens. */
export function requireSaved(signer) {
  if (!saved(signer.kind, signer.id)) throw new SignatureError(400, 'Add your signature first.', 'no_signature');
}

/** Sign a document slot (replaces an earlier signature in the same slot). */
export function signDoc(req, { type, id, slot, signer }) {
  const s = saved(signer.kind, signer.id);
  if (!s) throw new SignatureError(400, 'Add your signature first.', 'no_signature');
  const copy = `sigdoc-${type}-${id}-${slot}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${path.extname(s.filename)}`;
  fs.copyFileSync(path.join(UPLOAD_DIR, s.filename), path.join(UPLOAD_DIR, copy));
  voidSignatures(type, id, 'Signed again', [slot]);
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim().slice(0, 64);
  db.prepare('INSERT INTO doc_signatures (doc_type, doc_id, slot, signer_kind, signer_id, name, capacity, org, filename, ip, user_agent) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(
    type, id, slot, signer.kind, signer.id, String(signer.name).slice(0, 120), (s.title || signer.capacity) ? String(s.title || signer.capacity).slice(0, 80) : null, signer.org ? String(signer.org).slice(0, 160) : null, copy, ip || null, String(req.headers['user-agent'] || '').slice(0, 300) || null
  );
}

/** Sign when the request asks for it (body.sign). Returns true if signed. */
export function maybeSign(req, args) {
  if (!wantsSign(req)) return false;
  signDoc(req, args);
  return true;
}
export const wantsSign = (req) => req.body?.sign === true || req.body?.sign === 'true' || req.body?.sign === '1';

/** Void a document's signatures (all slots, or the slots given) when it's reopened, withdrawn or changed. */
export function voidSignatures(type, id, reason, slots = null) {
  const list = db.prepare('SELECT id, slot FROM doc_signatures WHERE doc_type = ? AND doc_id = ? AND voided_at IS NULL').all(type, id).filter((s) => !slots || slots.includes(s.slot));
  for (const s of list) db.prepare("UPDATE doc_signatures SET voided_at = datetime('now'), void_reason = ? WHERE id = ?").run(reason, s.id);
  return list.length;
}

/** Valid signatures on a document, by slot: { slot: { name, capacity, org, signed_at, path, ref } }. */
export function signaturesFor(type, id) {
  const out = {};
  for (const s of db.prepare('SELECT * FROM doc_signatures WHERE doc_type = ? AND doc_id = ? AND voided_at IS NULL ORDER BY id').all(type, id)) {
    out[s.slot] = { name: s.name, capacity: s.capacity, org: s.org, signed_at: s.signed_at, kind: s.signer_kind, ref: `S${String(s.id).padStart(6, '0')}`, path: path.join(UPLOAD_DIR, s.filename) };
  }
  return out;
}
/** For the app and portal: signatures without file paths. */
export function signaturesPublic(type, id) {
  return Object.fromEntries(Object.entries(signaturesFor(type, id)).map(([k, s]) => [k, { name: s.name, capacity: s.capacity, org: s.org, signed_at: s.signed_at, ref: s.ref }]));
}

// ------------------------------------------------------------------ PDF
const stamp = (iso) => {
  const d = new Date(String(iso).replace(' ', 'T') + 'Z');
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}, ${d.toISOString().slice(11, 16)} UTC`;
};

/**
 * Two signature boxes side by side (or one). Each box: { label, sig } where sig comes from signaturesFor(); without a sig
 * the box shows a blank line to sign by hand, and `fallback` text (e.g. "Recorded from the certifier's certificate").
 */
export function signatureBlock(doc, C, boxes) {
  const L = doc.page.margins.left;
  const W = doc.page.width - L - doc.page.margins.right;
  const h = 96;
  if (doc.y + h + 10 > doc.page.height - doc.page.margins.bottom - 20) {
    doc.addPage();
    doc.y = doc.page.margins.top;
  } else doc.moveDown(1);
  const top = doc.y;
  const bw = boxes.length > 1 ? W * 0.46 : W * 0.5;
  boxes.filter(Boolean).forEach((b, i) => {
    const x = L + i * (W - bw);
    const lineY = top + 52;
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(C.muted).text(String(b.label).toUpperCase(), x, top, { width: bw });
    if (b.sig) {
      try {
        doc.image(b.sig.path, x, top + 11, { fit: [bw * 0.7, 40], valign: 'bottom' });
      } catch {}
    }
    doc.moveTo(x, lineY).lineTo(x + bw, lineY).lineWidth(0.7).strokeColor(C.ink).stroke();
    if (b.sig) {
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(C.ink).text([b.sig.name, b.sig.capacity].filter(Boolean).join(', '), x, lineY + 4, { width: bw });
      if (b.sig.org) doc.font('Helvetica').fontSize(7.5).fillColor(C.muted).text(b.sig.org, x, doc.y + 1, { width: bw, lineBreak: false, ellipsis: true, height: 10 });
      doc.font('Helvetica').fontSize(7).fillColor(C.muted).text(`Signed electronically in Proj4D on ${stamp(b.sig.signed_at)} · Ref ${b.sig.ref}`, x, doc.y + 1, { width: bw });
    } else {
      doc.font('Helvetica').fontSize(8).fillColor(C.muted).text(b.fallback || 'Name, signature and date', x, lineY + 4, { width: bw });
    }
  });
  doc.y = top + h;
  doc.x = L;
}

export const signaturesRouter = express.Router();
