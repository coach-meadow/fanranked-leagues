/**
 * Postgres advisory lock for the job registry: one process runs a given job
 * tick, any other process that fires the same tick skips it.
 *
 * Why: Railway PR preview environments copied production's variables
 * (TOKEN_ENCRYPTION_KEY, DATABASE_URL), so every open PR's preview ran the
 * full scheduler against the prod database beside the real server. League
 * sync, scrapers and the legality sweep ran two or three times a night from
 * Sep 17 to Sep 26 2026, milliseconds apart, and managers got the same
 * legality email twice or three times. config.ts now keeps schedulers off
 * outside production; this lock covers any other second copy (a deploy
 * overlap, a stray server with ENABLE_SCHEDULERS).
 *
 * How:
 *   - One dedicated client, checked out of the app's existing pg pool once and
 *     kept, holds every job lock. Session-level advisory locks belong to the
 *     connection that took them, so they must all live on the same client.
 *     DATABASE_URL points at the Supavisor pooler in SESSION mode (port 5432),
 *     where a client keeps one server connection, so session locks hold. In
 *     transaction mode (6543) they would not; keep the scheduler on 5432.
 *   - The key is the job name plus the tick's UTC minute
 *     (registry.jobTickKey), hashed with hashtextextended into the bigint lock
 *     space. Tomorrow's tick is a different key, so a long run never blocks
 *     the next one.
 *   - Release waits until at least minHoldMs after the lock was taken. A fast
 *     job can finish before a second process even asks, and releasing at once
 *     would hand that process the same tick. Holding a minute-keyed lock for
 *     90 seconds costs nothing.
 *   - If the client drops, its locks go with it; the next tick reconnects.
 *     Any lock-store error returns null and the registry runs the job anyway
 *     (fail open), which is how every job behaved before this guard.
 *
 * No DDL: advisory locks need no table.
 */
import type { JobLockProvider } from "./registry";

/** The slice of pg.Pool / pg.PoolClient this module uses (so tests can fake it). */
export interface LockQueryClient {
  query(text: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
  release?(err?: Error | boolean): void;
  on?(event: "error", listener: (err: Error) => void): unknown;
}
export interface LockPool {
  connect(): Promise<LockQueryClient>;
}

export interface PgJobLockOptions {
  /** Minimum time a taken lock stays held. Default 90s. */
  minHoldMs?: number;
  /** Test seams. */
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
}

export function createPgJobLock(pool: LockPool, opts: PgJobLockOptions = {}): JobLockProvider {
  const minHoldMs = opts.minHoldMs ?? 90_000;
  const now = opts.now ?? Date.now;
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => {
    const t = setTimeout(fn, ms);
    (t as any).unref?.();
    return t;
  });

  let client: LockQueryClient | null = null;
  let connecting: Promise<LockQueryClient> | null = null;
  const takenAt = new Map<string, number>();

  const drop = (c: LockQueryClient | null, err?: Error) => {
    if (!c || client !== c) return;
    client = null;
    takenAt.clear(); // the server released them with the session
    try { c.release?.(err ?? true); } catch { /* already gone */ }
  };

  const getClient = async (): Promise<LockQueryClient> => {
    if (client) return client;
    if (!connecting) {
      connecting = pool.connect().then((c) => {
        client = c;
        c.on?.("error", (err) => { console.warn(`[jobs] tick-lock client error: ${err.message}`); drop(c, err); });
        return c;
      }).finally(() => { connecting = null; });
    }
    return connecting;
  };

  return {
    async tryAcquire(key: string): Promise<boolean | null> {
      let c: LockQueryClient | null = null;
      try {
        c = await getClient();
        const r = await c.query("select pg_try_advisory_lock(hashtextextended($1, 0)) as ok", [key]);
        const ok = r.rows[0]?.ok === true;
        if (ok) takenAt.set(key, now());
        return ok;
      } catch (e) {
        console.warn(`[jobs] tick lock ${key} unavailable: ${e instanceof Error ? e.message : String(e)}`);
        drop(c, e instanceof Error ? e : undefined);
        return null;
      }
    },

    async release(key: string): Promise<void> {
      const at = takenAt.get(key);
      if (at === undefined) return;
      const unlock = async () => {
        if (takenAt.get(key) !== at) return;
        takenAt.delete(key);
        const c = client;
        if (!c) return;
        try {
          await c.query("select pg_advisory_unlock(hashtextextended($1, 0))", [key]);
        } catch (e) {
          drop(c, e instanceof Error ? e : undefined);
        }
      };
      const wait = at + minHoldMs - now();
      if (wait > 0) setTimer(() => { void unlock(); }, wait);
      else await unlock();
    },

    /**
     * Shutdown: give the dedicated client back destroyed, so its Supavisor slot
     * frees now and the server drops every lock it held. The next tryAcquire
     * (none, once jobs are stopped) would reconnect.
     */
    async close(): Promise<void> {
      drop(client);
    },
  };
}
