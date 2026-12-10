// Saves that survive a dead connection.
//
// After a network failure the browser can send a request on a connection that died, and it never arrives (or its answer
// never comes back). The app gives every save a unique Idempotency-Key. If a save takes long, the app asks
// GET /api/request-status/:key whether the server has it:
//   unknown → it never arrived: the app sends it again;
//   running → it's being worked on (an upload, AI drafting): the app keeps waiting;
//   done    → it finished but the answer was lost: the app sends it again and gets the stored answer back.
// Sending a save again with the same key never runs it twice: the server answers with the first result.
import express from 'express';

const KEEP_MS = 15 * 60000; // how long a finished save's answer is kept for a repeat
const MAX_BODY = 1024 * 1024; // answers bigger than this aren't stored (the repeat gets a plain "done")
const KEY = /^[A-Za-z0-9-]{16,64}$/;
const entries = new Map(); // key -> { state: 'running'|'done', status, type, body, at, waiters: [] }

setInterval(() => {
  const now = Date.now();
  for (const [k, e] of entries) if (e.at < now - (e.state === 'done' ? KEEP_MS : 3600000)) entries.delete(k);
}, 60000).unref();

function finish(e, res, body) {
  if (e.state === 'done' || e.dead) return;
  e.state = 'done';
  e.at = Date.now();
  e.status = res.statusCode;
  e.type = res.get('Content-Type') || null;
  if (body != null) {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
    if (buf.length <= MAX_BODY) e.body = buf;
  }
  for (const w of e.waiters.splice(0)) w();
}

function replay(e, res) {
  res.set('Idempotent-Replay', 'true');
  if (e.body) {
    if (e.type) res.set('Content-Type', e.type);
    return res.status(e.status).send(e.body);
  }
  return res.status(e.status >= 400 ? e.status : 200).json({ ok: true, replayed: true });
}

/** Middleware: runs each keyed save once; a repeat gets the first answer (waiting for it if still running). */
export function idempotency(req, res, next) {
  const key = req.get('Idempotency-Key');
  if (!key || ['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !KEY.test(key)) return next();
  const id = `${req.user?.id || '-'} ${req.method} ${req.originalUrl.split('?')[0]}`;
  const seen = entries.get(key);
  if (seen) {
    if (seen.id !== id) return res.status(409).json({ error: 'This request key was already used for something else.' });
    if (seen.state === 'done') return replay(seen, res);
    return seen.waiters.push((gone) =>
      gone ? res.status(503).json({ error: 'Please try again.', code: 'resend' }) : replay(seen, res),
    );
  }
  const e = { id, state: 'running', at: Date.now(), waiters: [] };
  entries.set(key, e);
  if (entries.size > 5000) for (const [k, o] of entries) if (o.state === 'done' && entries.size > 4000) entries.delete(k);
  const send = res.send.bind(res);
  res.send = (body) => {
    // res.json and res.send(object) call send again with the text; capture that one.
    if (typeof body === 'string' || Buffer.isBuffer(body)) finish(e, res, body);
    return send(body);
  };
  // Files, streams and redirects: done when the answer has gone (or the connection closed after it was made).
  res.on('finish', () => finish(e, res, null));
  res.on('close', () => {
    if (e.state === 'done') return;
    if (res.headersSent) return finish(e, res, null);
    if (!req.complete) {
      // The connection died while the save was still being sent (a big upload): it never fully arrived, so forget it
      // and let the app send it again.
      e.dead = true;
      if (entries.get(key) === e) entries.delete(key);
      for (const w of e.waiters.splice(0)) w(true);
    }
    // Otherwise the save arrived and is still being worked on; its answer is stored when it's made.
  });
  next();
}

export const requestKeysRouter = express.Router();
requestKeysRouter.get('/request-status/:key', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const e = KEY.test(req.params.key) ? entries.get(req.params.key) : null;
  res.json({ state: e ? e.state : 'unknown' });
});
