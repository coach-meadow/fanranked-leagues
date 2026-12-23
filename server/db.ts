import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "@shared/schema";
import { env } from "./config";
import { instrumentPool } from "./lib/serverTiming";
import { dbPoolBudgetFromEnv } from "./lib/dbPoolConfig";
import { markDbDown, markDbUp } from "./lib/dbReachability";

if (!env.DATABASE_URL) {
  throw new Error("DATABASE_URL must be set");
}

/**
 * The app's pool. Sizes come from server/lib/dbPoolConfig.ts, which documents
 * the connection budget: Supavisor session mode allows 15 connections, two
 * instances overlap on every Railway deploy, so one instance holds at most 7
 * (this pool's 6, including the job-lock client, plus the roster-lock pool's 1).
 * Override with DB_POOL_MAX / DB_POOL_MIN / DB_POOL_IDLE_MS / DB_POOL_WARM.
 *
 * History: the speed pass kept idle connections five
 * minutes with two always open and warmed four at boot, on pg's default max of
 * 10. That is 14 per instance with the lock pool, 28 during a deploy overlap,
 * and the Sep 27 deploy hit EMAXCONNSESSION (the scraper scheduler failed to
 * register). Idle connections now close after 30 seconds and one stays open;
 * TCP keepalive still stops a NAT or proxy from dropping them silently. A league
 * page's dozen parallel calls queue briefly on 6 connections; each is a few ms.
 */
const budget = dbPoolBudgetFromEnv();

export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  max: budget.main.max,
  min: budget.main.min,
  idleTimeoutMillis: budget.main.idleTimeoutMillis,
  // Sep 28 2026: a database restart left every pooled socket open and silent for four hours. Now a
  // checkout, a statement and a reply each have a ceiling, and pg drops a connection that hits one.
  connectionTimeoutMillis: budget.main.connectionTimeoutMillis,
  statement_timeout: budget.main.statementTimeoutMillis,
  query_timeout: budget.main.queryTimeoutMillis,
  keepAlive: true,
  // Scripts that import db still exit once their work is done: idle connections do not hold the event loop.
  allowExitOnIdle: true,
});
// A connection the server drops while idle surfaces here; the pool discards it. Unhandled, it would crash the process.
pool.on("error", (err) => console.warn("[db] idle connection dropped:", err?.message ?? err));
instrumentPool(pool);

export const db = drizzle(pool, { schema });

/**
 * Is the database answering? One `select 1` on a pooled connection, raced
 * against `timeoutMs` so a dead socket cannot hold the caller. Used by /healthz
 * and the watchdog (server/lib/dbWatchdog.ts). Each answer also sets the
 * process's "database down" flag (server/lib/dbReachability.ts).
 */
export async function pingDb(timeoutMs = 3_000): Promise<{ ok: true; ms: number } | { ok: false; ms: number; error: string }> {
  const t0 = Date.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      pool.query("select 1"),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`ping timed out after ${timeoutMs} ms`)), timeoutMs); timer.unref?.(); }),
    ]);
    markDbUp();
    return { ok: true, ms: Date.now() - t0 };
  } catch (e: any) {
    markDbDown();
    return { ok: false, ms: Date.now() - t0, error: String(e?.message ?? e) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * The pool's live counters plus its size, for the watchdog's busy check
 * (server/lib/dbWatchdog.ts poolSaturated) and the vitals line.
 */
export function poolStats(): { totalCount: number; idleCount: number; waitingCount: number; max: number } {
  return { totalCount: pool.totalCount, idleCount: pool.idleCount, waitingCount: pool.waitingCount, max: budget.main.max };
}

/** Open a few connections before the first request needs them (called once at boot). */
export async function warmPool(connections = budget.warm): Promise<void> {
  const n = Math.min(connections, Math.max(0, budget.main.max - 1));
  const clients = await Promise.all(Array.from({ length: n }, () => pool.connect().catch(() => null)));
  await Promise.all(clients.map(async (c) => { if (!c) return; try { await c.query("select 1"); } finally { c.release(); } }));
}

/**
 * Shutdown step: let connections close as soon as they are released (so the
 * old instance frees its Supavisor slots while in-flight requests finish).
 */
export function shrinkPoolForShutdown(): void {
  const opts = (pool as any).options;
  if (opts) { opts.min = 0; opts.idleTimeoutMillis = 1_000; }
}

/**
 * Close the pool. pool.end() waits for checked-out clients (a still-running job,
 * the job-lock client if it was not released), so this gives up after
 * `timeoutMs`; process exit closes whatever is left.
 */
export async function endPool(timeoutMs = 3_000): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    pool.end().catch((e) => console.warn("[db] pool.end failed:", e?.message ?? e)),
    new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); timer.unref?.(); }),
  ]);
  if (timer) clearTimeout(timer);
}
