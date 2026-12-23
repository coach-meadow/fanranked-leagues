import { logTickFailure } from "../lib/dbPoolConfig";
import { acquireTickLock } from "../jobs/registry";
import {
  MISSING_TABLE_BACKOFF_MS,
  inBackoff,
  isMissingTableError,
  recordTick,
  registerWorker,
  setBackoff,
  workerLockKey,
  errorMessage,
} from "./workerStatus";

/**
 * A worker tick that never overlaps itself (hardening plan 1.6). setInterval
 * fires on the clock whether or not the last run finished; a slow statsapi
 * call could stack two syncs, and two notification drains could send the
 * same rows twice. This skips a tick while the previous one is still running.
 */
export function everyMs(ms: number, run: () => Promise<unknown> | unknown, label = "tick"): { stop: () => void; busy: () => boolean } {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await run(); }
    catch (err) { logTickFailure(`[${label}]`, err); }
    finally { busy = false; }
  }, ms);
  return { stop: () => clearInterval(timer), busy: () => busy };
}

export interface WorkerTickOptions {
  /** Log prefix without brackets ("hosted-fun"). Defaults to the worker name. */
  label?: string;
  /** Test seam for the backoff and heartbeat clock. */
  now?: () => number;
  /**
   * In-memory gate checked before the lock (perf, Oct 3 2026). False means the body has nothing to do, so the
   * tick records an OK heartbeat and returns without a query: no lock, no body. Keep it to plain memory reads.
   */
  shouldRun?: () => boolean;
}

/**
 * One hosted worker's tick, made observable (WP5, Oct 3 2026). Around `body`:
 *
 *  - heartbeat: every finished tick is recorded in workerStatus (OK, or the
 *    error and the streak), which the admin Jobs page shows and the stale
 *    alert reads;
 *  - cross-instance lock: the registry's advisory lock, keyed by worker name,
 *    so a deploy overlap or a second replica never runs the same worker twice.
 *    A tick that cannot get the lock is a no-op and records nothing;
 *  - backoff instead of latch-off: a "does not exist" failure (migration not
 *    applied) logs once, backs off 15 minutes and tries again, for as long as
 *    it keeps failing. A tick inside the window is skipped and records nothing;
 *  - any other error is logged through logTickFailure (one short line per
 *    10 minutes for a busy pooler, the full error otherwise) and the next tick
 *    runs.
 *
 * `body` returning normally is an OK tick, including "nothing to do"; so is a
 * tick that `shouldRun` turns away before the lock. Hand the
 * returned function to everyMs (and call it directly for a boot pass).
 */
export function workerTick(name: string, intervalMs: number, body: () => Promise<unknown> | unknown, opts: WorkerTickOptions = {}): () => Promise<void> {
  const label = opts.label ?? name;
  const now = opts.now ?? Date.now;
  registerWorker(name, intervalMs, now());
  let loggedMissing = false;
  return async () => {
    if (inBackoff(name, now())) return;
    // An idle tick is an OK tick, the same heartbeat the body would have recorded returning early.
    if (opts.shouldRun && !opts.shouldRun()) { recordTick(name, true, undefined, now()); return; }
    const lock = await acquireTickLock(workerLockKey(name));
    if (lock.got === false) return;
    try {
      await body();
      recordTick(name, true, undefined, now());
      loggedMissing = false;
    } catch (err) {
      const t = now();
      recordTick(name, false, err, t);
      if (isMissingTableError(err)) {
        setBackoff(name, t + MISSING_TABLE_BACKOFF_MS, t);
        if (!loggedMissing) {
          loggedMissing = true;
          console.warn(`[${label}] table missing (${errorMessage(err)}); trying again every ${MISSING_TABLE_BACKOFF_MS / 60_000} minutes until it exists`);
        }
        return;
      }
      logTickFailure(`[${label}]`, err);
    } finally {
      await lock.release();
    }
  };
}
