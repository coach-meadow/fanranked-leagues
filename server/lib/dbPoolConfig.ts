/**
 * Postgres connection budget and the helpers that keep a full
 * pooler from turning into noisy failures. Pure: no pg import, no DATABASE_URL,
 * so tests load it without a database.
 *
 * THE BUDGET. DATABASE_URL points at Supabase's Supavisor pooler in SESSION
 * mode (port 5432). In session mode every client connection holds one server
 * connection, and Supavisor caps them at the project's pool_size: 15. Railway
 * starts the new instance before it stops the old one, so for a few seconds on
 * every deploy TWO app instances share those 15. Everything one instance can
 * hold at once:
 *
 *   main pool (server/db.ts)            DB_POOL_MAX, default 6
 *     of which: the job-lock client     1 (server/jobs/jobLock.ts checks one
 *                                         client out of the main pool and keeps it)
 *   roster-replace lock pool            DB_LOCK_POOL_MAX, default 1
 *     (server/sync/rosterReplaceLock.ts)
 *   ------------------------------------------------------------
 *   one instance                        7
 *   two overlapping instances           14  (cap 15, one spare)
 *
 * Before this change: main pool 10 (pg default) with min 2 held for five
 * minutes and four opened at boot, plus a lock pool of 4: 14 per instance, 28
 * during a deploy overlap, and the new instance's boot work (job registration,
 * hosted-worker first ticks) got EMAXCONNSESSION.
 *
 * If Supavisor's pool_size is raised in Supabase, raise DB_POOL_MAX to match:
 * keep 2 x (DB_POOL_MAX + DB_LOCK_POOL_MAX) at or under pool_size.
 */

export interface DbPoolOptions {
  max: number;
  min: number;
  idleTimeoutMillis: number;
  /** How long a checkout may wait for a connection to open before failing (pg `connectionTimeoutMillis`). */
  connectionTimeoutMillis: number;
  /** Server-side `statement_timeout` set on every connection; a query the database itself cancels. */
  statementTimeoutMillis: number;
  /** Client-side `query_timeout`: a query whose reply never arrives (a dead pooler socket) fails here. */
  queryTimeoutMillis: number;
}

export interface DbPoolBudget {
  main: DbPoolOptions;
  /** Connections to open at boot (never more than main.max). */
  warm: number;
  /** Max connections for the roster-replace advisory-lock pool. */
  lockMax: number;
}

export const DEFAULT_POOL_MAX = 6;
export const DEFAULT_POOL_MIN = 1;
export const DEFAULT_IDLE_MS = 30_000;
export const DEFAULT_WARM = 2;
export const DEFAULT_LOCK_POOL_MAX = 1;
/**
 * Timeouts. Supabase Postgres restarted at 10:31 UTC; Supavisor
 * kept the app's sockets open, so every query waited forever and nothing in
 * the pool ever errored or reconnected. With these, a hung query fails in two
 * minutes at most, pg discards the connection, and the next checkout dials a
 * fresh one. The statement timeout is a few seconds under the query timeout so
 * the database cancels a slow query first and the client only fires for a
 * socket that will never answer. Override with DB_CONNECT_TIMEOUT_MS,
 * DB_STATEMENT_TIMEOUT_MS and DB_QUERY_TIMEOUT_MS.
 */
export const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;
export const DEFAULT_STATEMENT_TIMEOUT_MS = 120_000;
export const DEFAULT_QUERY_TIMEOUT_MS = 125_000;

function intFrom(raw: string | undefined, fallback: number, lo: number, hi: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, Math.floor(n)));
}

/** Pool sizes from the environment, clamped to sane ranges; defaults are the budget above. */
export function dbPoolBudgetFromEnv(env: Record<string, string | undefined> = process.env): DbPoolBudget {
  const max = intFrom(env.DB_POOL_MAX, DEFAULT_POOL_MAX, 2, 100);
  const min = intFrom(env.DB_POOL_MIN, DEFAULT_POOL_MIN, 0, max);
  const idleTimeoutMillis = intFrom(env.DB_POOL_IDLE_MS, DEFAULT_IDLE_MS, 1_000, 30 * 60_000);
  // Leave at least one slot free at boot for the job-lock client and the first request.
  const warm = intFrom(env.DB_POOL_WARM, DEFAULT_WARM, 0, Math.max(0, max - 1));
  const lockMax = intFrom(env.DB_LOCK_POOL_MAX, DEFAULT_LOCK_POOL_MAX, 1, 20);
  const connectionTimeoutMillis = intFrom(env.DB_CONNECT_TIMEOUT_MS, DEFAULT_CONNECT_TIMEOUT_MS, 1_000, 120_000);
  const statementTimeoutMillis = intFrom(env.DB_STATEMENT_TIMEOUT_MS, DEFAULT_STATEMENT_TIMEOUT_MS, 1_000, 3_600_000);
  const queryTimeoutMillis = intFrom(env.DB_QUERY_TIMEOUT_MS, DEFAULT_QUERY_TIMEOUT_MS, 1_000, 3_600_000);
  return { main: { max, min, idleTimeoutMillis, connectionTimeoutMillis, statementTimeoutMillis, queryTimeoutMillis }, warm, lockMax };
}

/**
 * True for errors that mean "the database is briefly unreachable or full",
 * which clear up on their own: Supavisor's session cap (EMAXCONNSESSION), a
 * Postgres too-many-connections (53300), a dropped or reset connection, a
 * server shutting down during a restart. A worker tick that hits one of these
 * simply tries again on its next tick.
 */
export function isTransientDbError(err: unknown): boolean {
  if (!err) return false;
  const e = err as { code?: unknown; message?: unknown; cause?: unknown };
  const code = typeof e.code === "string" ? e.code : "";
  if (["53300", "57P01", "57P02", "57P03", "08000", "08001", "08003", "08006", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE"].includes(code)) return true;
  const msg = String(typeof e.message === "string" ? e.message : err);
  if (/EMAXCONN|max clients reached|too many clients|remaining connection slots|Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error|terminating connection due to administrator command|Cannot use a pool after calling end/i.test(msg)) return true;
  // drizzle wraps the driver error ("Failed query: ...") with the original on .cause.
  if (e.cause && e.cause !== err) return isTransientDbError(e.cause);
  return false;
}

/**
 * Logs a worker failure. A transient DB error logs one short warning per label
 * per `quietMs` (default 10 minutes) instead of a full stack every tick; any
 * other error logs as before. Returns true when the error was transient.
 */
export function createTickFailureLogger(opts: {
  quietMs?: number;
  now?: () => number;
  warn?: (...args: unknown[]) => void;
  error?: (...args: unknown[]) => void;
} = {}) {
  const quietMs = opts.quietMs ?? 10 * 60_000;
  const now = opts.now ?? Date.now;
  const warn = opts.warn ?? ((...a: unknown[]) => console.warn(...a));
  const error = opts.error ?? ((...a: unknown[]) => console.error(...a));
  const lastLogged = new Map<string, number>();
  return (label: string, err: unknown, what = "tick failed"): boolean => {
    if (!isTransientDbError(err)) {
      error(`${label} ${what}:`, err);
      return false;
    }
    const t = now();
    const prev = lastLogged.get(label);
    if (prev === undefined || t - prev >= quietMs) {
      lastLogged.set(label, t);
      const msg = err instanceof Error ? err.message : String(err);
      warn(`${label} ${what}: database busy (${msg}); retrying on the next tick`);
    }
    return true;
  };
}

/** The shared logger the hosted workers use. */
export const logTickFailure = createTickFailureLogger();
