// After a network failure the browser can reuse a connection that died, and a request on it never finishes. Reads that
// stall are cancelled (closing that connection) and tried once more; saves are never repeated automatically.
const STALL_MS = 20000;
async function send(url, opts, retry) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), STALL_MS);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } catch (e) {
    if (ctrl.signal.aborted && retry) return send(url, opts, false);
    const err = new Error(ctrl.signal.aborted ? 'Proj4D is taking too long to answer. Check your connection and try again.' : 'Can’t reach Proj4D. Check your connection and try again.');
    err.network = true;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function request(method, url, body) {
  const opts = { method, headers: {} };
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  // Only reads get the stall timeout: uploads, AI drafting and other saves can legitimately take longer.
  const res = method === 'GET' ? await send(url, opts, true) : await fetch(url, opts).catch((e) => {
    const err = new Error('Can’t reach Proj4D. Check your connection and try again.');
    err.network = true;
    throw err;
  });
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
