/**
 * Server-Timing for the hosted league API (speed pass, Sep 26 2026). A request
 * wrapped by `serverTimingMiddleware` carries a small per-request tally in
 * AsyncLocalStorage; the pool's query method (server/db.ts) adds each query's
 * wall time to it, and the cached league reads (hosted/leagueReadCache.ts)
 * note hit, stale or miss. When the response writes its head the tally goes
 * out as one Server-Timing header, so the browser's devtools Timing tab shows
 * where a slow call spent its time:
 *
 *   db;dur=412.3;desc="38 queries", app;dur=96.1, cache;desc="miss scoreboard", total;dur=508.4
 *
 * `db` sums query time, so parallel queries can add up to more than `total`;
 * `app` is total minus db, floored at zero (JavaScript, waiting on the pool).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";

export interface RequestTiming {
  start: number;
  dbMs: number;
  dbCount: number;
  cache: string[];
}

const store = new AsyncLocalStorage<RequestTiming>();

export function currentTiming(): RequestTiming | undefined {
  return store.getStore();
}

/** Add one finished query to the current request's tally (no-op outside a timed request). */
export function noteQuery(ms: number): void {
  const t = store.getStore();
  if (!t) return;
  t.dbMs += ms;
  t.dbCount += 1;
}

/** Note a cache outcome ("hit scoreboard", "miss playoff-odds"). */
export function noteCache(label: string): void {
  const t = store.getStore();
  if (t && t.cache.length < 8) t.cache.push(label);
}

export function runTimed<T>(fn: () => T, start = performance.now()): T {
  return store.run({ start, dbMs: 0, dbCount: 0, cache: [] }, fn);
}

/** The header value for a tally at `now`. */
export function serverTimingHeader(t: RequestTiming, now = performance.now()): string {
  const total = Math.max(0, now - t.start);
  const parts = [
    `db;dur=${t.dbMs.toFixed(1)};desc="${t.dbCount} ${t.dbCount === 1 ? "query" : "queries"}"`,
    `app;dur=${Math.max(0, total - t.dbMs).toFixed(1)}`,
  ];
  if (t.cache.length) parts.push(`cache;desc="${t.cache.join(" ").replace(/"/g, "")}"`);
  parts.push(`total;dur=${total.toFixed(1)}`);
  return parts.join(", ");
}

/** Express middleware: time the rest of the request and send Server-Timing with the response head. */
export function serverTimingMiddleware(req: any, res: any, next: any) {
  const start = performance.now();
  runTimed(() => {
    const t = store.getStore()!;
    const writeHead = res.writeHead;
    res.writeHead = function patched(this: any, ...args: any[]) {
      try { if (!this.headersSent && !this.getHeader("Server-Timing")) this.setHeader("Server-Timing", serverTimingHeader(t)); } catch { /* headers already out */ }
      return writeHead.apply(this, args);
    };
    next();
  }, start);
}

/**
 * Wrap a pg Pool (or anything with a promise-returning query method) so every
 * query run inside a timed request is counted. Outside one it costs a single
 * AsyncLocalStorage read.
 */
export function instrumentPool(pool: any): void {
  if (!pool || typeof pool.query !== "function" || pool.__serverTiming) return;
  const query = pool.query;
  pool.query = function timedQuery(this: any, ...args: any[]) {
    if (!store.getStore() || typeof args[args.length - 1] === "function") return query.apply(this, args);
    const t0 = performance.now();
    const out = query.apply(this, args);
    if (out && typeof out.then === "function") {
      out.then(() => noteQuery(performance.now() - t0), () => noteQuery(performance.now() - t0));
    }
    return out;
  };
  pool.__serverTiming = true;
}
