// After a network failure the browser can reuse a connection that died, and a request on it never finishes. Reads that
// stall are cancelled (closing that connection) and tried once more. Saves carry a unique key instead (see saveWithKey).
const STALL_MS = 20000;
async function send(url, opts, retry) {
  const ctrl = new AbortController();
  const { timeoutMs = STALL_MS, ...init } = opts;
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } catch (e) {
    if (ctrl.signal.aborted && retry) return send(url, opts, false);
    const err = new Error(ctrl.signal.aborted ? 'Proj4D is taking too long to answer. Check your connection and try again.' : 'Can’t reach Proj4D. Check your connection and try again.');
    err.network = true;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const newKey = () =>
  globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;

// A save that hasn't answered after a while asks the server whether it got it (server/requestKeys.js):
//   unknown → it was lost on a dead connection: cancel and send it again with the same key;
//   running → still being worked on (uploads, AI drafting): keep waiting;
//   done    → finished but the answer was lost: send it again, and the server returns the first answer.
// The same key means the server never runs it twice.
const FIRST_CHECK_MS = 10000;
const CHECK_EVERY_MS = 8000;
async function saveWithKey(url, opts) {
  const key = newKey();
  opts = { ...opts, headers: { ...opts.headers, 'Idempotency-Key': key } };
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    let resend = false;
    let lost = false;
    let checking = true;
    const watch = (async () => {
      let failed = 0;
      await new Promise((r) => setTimeout(r, FIRST_CHECK_MS));
      while (checking) {
        let state = null;
        try {
          const r = await send(`/api/request-status/${key}`, { cache: 'no-store', timeoutMs: 4000 }, false);
          state = (await r.json()).state;
          failed = 0;
        } catch {
          failed++;
        }
        if (!checking) return;
        if (state === 'unknown' || state === 'done') {
          resend = true;
          return ctrl.abort();
        }
        // Each check that times out closes one dead connection, so try again straight away; a browser keeps up to 6.
        if (failed >= 7) {
          lost = true;
          return ctrl.abort();
        }
        if (!failed) await new Promise((r) => setTimeout(r, CHECK_EVERY_MS));
      }
    })();
    try {
      const res = await fetch(url, { ...opts, signal: ctrl.signal });
      if (res.status === 503 && res.headers.get('Content-Type')?.includes('json') && attempt < 3) {
        const d = await res.clone().json().catch(() => null);
        if (d?.code === 'resend') continue;
      }
      return res;
    } catch {
      if (resend && attempt < 3) continue;
      const err = new Error(
        lost || resend
          ? 'Can’t reach Proj4D, so this may not have been saved. Check your connection and try again.'
          : 'Can’t reach Proj4D. Check your connection and try again.',
      );
      err.network = true;
      throw err;
    } finally {
      checking = false;
      watch.catch(() => {});
    }
  }
}

async function request(method, url, body) {
  const opts = { method, headers: {} };
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = method === 'GET' ? await send(url, opts, true) : await saveWithKey(url, opts);
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    // Session expired or logged out elsewhere: send the app back to the login screen.
    window.dispatchEvent(new Event('sp:unauthorized'));
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data?.code;
    throw err;
  }
  return data;
}

export const api = {
  get: (u) => request('GET', u),
  post: (u, b) => request('POST', u, b),
  put: (u, b) => request('PUT', u, b),
  del: (u) => request('DELETE', u),
};

export const fmtDate = (d, opts = { day: 'numeric', month: 'short', year: 'numeric' }) =>
  d ? new Date(d + 'T00:00:00').toLocaleDateString(undefined, opts) : '—';

export const todayISO = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
