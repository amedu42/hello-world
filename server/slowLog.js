// Lines in the server log (Render → Logs) that show why Proj4D was slow or didn't answer:
//   [slow] a request that took longer than SLOW_REQUEST_MS (default 2000 ms) to answer, or never answered;
//   [stall] the server froze (busy with one job, so nothing else could answer) for longer than STALL_MS;
//   [memory] memory use getting close to the plan's limit (MEMORY_WARN_MB, default 400 MB; Starter has 512 MB);
//   [start] / [stop] when the server starts and why it stops (a deploy or restart).
// Only the method, path (never the query string, which can hold sign-in tokens), status, time and size are written.
import { monitorEventLoopDelay } from 'node:perf_hooks';

const SLOW_MS = Number(process.env.SLOW_REQUEST_MS) || 2000;
const STALL_MS = Number(process.env.STALL_MS) || 500;
const MEMORY_WARN_MB = Number(process.env.MEMORY_WARN_MB) || 400;
const mb = (n) => Math.round(n / 1048576);

/** Middleware: logs requests that took longer than SLOW_MS, or whose connection closed before an answer was sent. */
export function slowRequests(req, res, next) {
  const start = process.hrtime.bigint();
  let logged = false;
  const log = (how) => {
    if (logged) return;
    logged = true;
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    if (how === 'finished' && ms < SLOW_MS) return;
    const path = req.originalUrl.split('?')[0].slice(0, 120);
    const size = res.get('Content-Length');
    console.warn(
      `[slow] ${req.method} ${path} ${how === 'finished' ? res.statusCode : 'closed before answering'} ${Math.round(ms)}ms` +
        (size ? ` ${Math.round(size / 1024)}KB` : ''),
    );
  };
  res.on('finish', () => log('finished'));
  res.on('close', () => log(res.writableFinished ? 'finished' : 'closed'));
  next();
}

export function startServerWatch() {
  console.log(`[start] ${new Date().toISOString()} memory ${mb(process.memoryUsage().rss)}MB, node ${process.version}`);

  // Event-loop stalls: a timer that should fire every 250 ms, and how late it actually fired.
  let expected = Date.now() + 250;
  setInterval(() => {
    const late = Date.now() - expected;
    if (late > STALL_MS) console.warn(`[stall] the server was frozen for ${late}ms (nothing could answer meanwhile)`);
    expected = Date.now() + 250;
  }, 250).unref();

  // Memory: warn when close to the limit (at most every 5 minutes), and a summary every hour.
  const delay = monitorEventLoopDelay({ resolution: 20 });
  delay.enable();
  let warnedAt = 0;
  setInterval(() => {
    const m = process.memoryUsage();
    if (mb(m.rss) >= MEMORY_WARN_MB && Date.now() - warnedAt > 300000) {
      warnedAt = Date.now();
      console.warn(`[memory] ${mb(m.rss)}MB in use (heap ${mb(m.heapUsed)}MB) — close to the plan's limit`);
    }
  }, 15000).unref();
  setInterval(() => {
    const m = process.memoryUsage();
    console.log(
      `[health] memory ${mb(m.rss)}MB (heap ${mb(m.heapUsed)}MB), longest freeze in the last hour ${Math.round(delay.max / 1e6)}ms, up ${Math.round(process.uptime() / 60)} min`,
    );
    delay.reset();
  }, 3600000).unref();

  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.once(sig, () => {
      console.log(`[stop] ${new Date().toISOString()} ${sig} received (a deploy or restart), up ${Math.round(process.uptime() / 60)} min`);
      process.exit(0);
    });
  }
  process.on('uncaughtException', (e) => {
    console.error('[crash]', e);
    process.exit(1);
  });
}
