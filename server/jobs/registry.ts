/**
 * One job registry for every background job the server runs. Before this, 12 registration points across scheduler.ts,
 * server/schedulers/*, server/agents/*.scheduler.ts, sync/ and four football
 * data-service files each called node-cron on their own, with three
 * hand-rolled retry loops, two byte-identical `withTimeout` copies, two
 * anonymous crons and no shared record of what ran or how it ended.
 *
 * What lives here:
 *   - registerJob(): a named node-cron task (always spreading CRON_UTC), or an
 *     interval, or a boot-only one-shot, wrapped in one runner that gives every
 *     job an overlap guard, an optional timeout, optional retry-with-backoff,
 *     uniform `[jobs] <name> start|ok(ms)|fail(ms)` log lines and an in-memory
 *     lastRun record.
 *   - startAllJobs(): loads every job module (each calls registerJob) inside
 *     the schedulersEnabled guard in server/index.ts.
 *   - stopAllJobs(): stops and destroys every task and clears every timer.
 *   - listJobs(): the in-memory registry, for the admin ops surface.
 *   - withTimeout() / runWithRetry(): the single implementation of the two
 *     helpers scheduler.ts and leagueSyncScheduler.ts used to carry privately.
 *   - runBootCatchUp() / shutdownJobs()' interruption rows: the deploy safety
 *     net.
 *
 * Log-based tracking only: no job_runs table (DDL is out of scope for D1).
 *
 * One run per tick across processes: every scheduled, interval
 * and boot run first takes a Postgres advisory lock keyed on job name + tick
 * minute (see jobLock.ts). A second process that fires the same tick finds the
 * lock held and skips. Railway PR preview environments inherited production's
 * TOKEN_ENCRYPTION_KEY and DATABASE_URL and ran every cron against the prod
 * database next to the real server (2-3 copies a night, Sep 17-26); config.ts
 * now keeps schedulers off outside the production environment, and this lock
 * covers whatever else starts a second copy (deploy overlap, a stray server).
 * The hosted setInterval workers take the same lock through acquireTickLock,
 * keyed by worker name (server/hosted/tick.ts, WP5).
 *
 * Nothing here changes what a job does or when it fires. Cron expressions and
 * job bodies moved over verbatim from the modules named above.
 */
import cron, { type ScheduledTask } from "node-cron";
import { CRON_UTC } from "../lib/cronUtc";
import { isActiveSeason, type Sport } from "@shared/constants/sports";
import { cronPeriodMs, previousFire } from "./cronMath";

export interface JobSpec {
  /** Unique, stable, kebab-case. Also the node-cron task name. */
  name: string;
  /** UTC cron expression. Exactly one of cron / intervalMs / bootDelayMs-only. */
  cron?: string;
  /** Fixed-interval schedule (ms). Kept for the consensus snapshot, which was an hourly setInterval. */
  intervalMs?: number;
  /** Run once, this many ms after registration (in addition to any schedule). */
  bootDelayMs?: number;
  run: () => Promise<unknown> | unknown;
  /** Reject the run after this long. Does NOT cancel the underlying work. */
  timeoutMs?: number;
  /** Additional attempts after a failure. Default 0 (no retry). */
  retries?: number;
  /** Delay before retry i+1 is backoffMs[i]; the last entry repeats. */
  backoffMs?: number[];
  /**
   * Gate for clock-driven runs (scheduled, interval, boot): a tick whose time
   * fails `test` is skipped before the lock and the overlap guard, and the
   * skip is logged at most once a UTC day per job. Admin and test runs ignore
   * it. Build season gates with seasonGate() below.
   */
  when?: JobGate;
  /**
   * Boot catch-up. Railway restarts the one Node process on
   * every merge, and node-cron only fires while the process is up, so a deploy
   * across a daily job's minute skipped it until tomorrow and a deploy during
   * the run killed it without a trace. With catchUp, a boot that finds the
   * latest scheduled fire (inside catchUpWindowMs) without a successful
   * admin_job_runs row since runs the job once, 60 to 180 s after boot,
   * through the normal path (gate, tick lock, timeout, recording).
   * ONLY for jobs whose body is safe to run twice on the same day;
   */
  catchUp?: boolean;
}

/** A cheap, synchronous run condition; `label` shows in listJobs' schedule. */
export interface JobGate {
  label: string;
  test: (now: Date) => boolean;
}

/** `when` gate for jobs that only matter during `sport`'s active season (shared/constants/sports.ts). */
export function seasonGate(sport: Sport): JobGate {
  return { label: `${sport} season`, test: (now) => isActiveSeason(sport, now) };
}

export interface JobLastRun {
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  ok: boolean | null;
  error: string | null;
  attempts: number;
}

export interface JobInfo {
  name: string;
  schedule: string;
  running: boolean;
  runs: number;
  skippedOverlaps: number;
  /** Ticks skipped because another process already held this tick's lock. */
  skippedElsewhere: number;
  /** Ticks skipped because the job's `when` gate was closed (out of season). */
  skippedGated: number;
  lastRun: JobLastRun | null;
}

/**
 * Cross-instance guard. tryAcquire resolves true when this process owns the
 * tick, false when another process does, and null when the lock store is
 * unavailable (the run then goes ahead: failing open keeps the old behavior).
 * release is called when the run settles; the provider decides how long the
 * lock actually stays held.
 */
export interface JobLockProvider {
  tryAcquire(key: string): Promise<boolean | null>;
  release(key: string): Promise<void>;
  /** Shutdown: free whatever connection the provider holds. */
  close?(): Promise<void>;
}

interface JobEntry {
  spec: JobSpec;
  task: ScheduledTask | null;
  interval: NodeJS.Timeout | null;
  bootTimer: NodeJS.Timeout | null;
  running: boolean;
  runs: number;
  skippedOverlaps: number;
  skippedElsewhere: number;
  skippedGated: number;
  /** UTC day (YYYY-MM-DD) the last gate skip was logged, so it logs once a day. */
  gateLoggedDay: string | null;
  lastRun: JobLastRun | null;
  /** Reason of the run in flight (or last run), for the shutdown interruption row. */
  trigger: string | null;
}

const jobs = new Map<string, JobEntry>();

/** Reasons that fire on a clock, so every process fires them at once. Admin and test runs skip the lock. */
const LOCKED_REASONS = new Set(["scheduled", "interval", "boot", "catchup"]);

let lockProvider: JobLockProvider | null = null;

/** Set while a site's own catch-up runs (JobSite.catchUp): clock-driven runs wait for it. */
let held: Promise<void> | null = null;

const ranSince = (name: string, ms: number): boolean => {
  const last = jobs.get(name)?.lastRun;
  return last?.ok === true && Date.parse(last.startedAt) >= ms;
};

/** Set once by shutdownJobs (SIGTERM); final for the process. */
let shuttingDown = false;

/** Install (or with null, remove) the cross-instance lock. startAllJobs installs the Postgres one. */
export function setJobLockProvider(provider: JobLockProvider | null): void {
  lockProvider = provider;
}

/** Lock key for one tick of one job: the name plus the UTC minute the tick belongs to. */
export function jobTickKey(name: string, tickMs: number): string {
  const minute = new Date(Math.floor(tickMs / 60_000) * 60_000).toISOString().slice(0, 16);
  return `job:${name}:${minute}`;
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/**
 * Reject `promise` after `ms`. Note this does NOT cancel the underlying work:
 * a too-short timeout on a long crawl lets a retry stack a second live run on
 * top of the first (concurrent Yahoo crawls double-refreshed the OAuth token
 * and got the grant revoked on 7/5 and 7/6). Size timeouts generously.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out after ${ms / 1000}s: ${label}`)), ms);
    promise.then(
      (val) => { clearTimeout(timer); resolve(val); },
      (err) => { clearTimeout(timer); reject(err); }
    );
  });
}

const TIMED_OUT = Symbol("timed out");

/**
 * Like withTimeout, but the work is CANCELLED, not abandoned:
 * `run` gets an AbortSignal that fires at the deadline, and the timeout error
 * is only thrown once the run has wound down (or `settleMs` passed), so a
 * retry never starts while the timed-out attempt still holds its page or
 * connection. Rejections from `run` before the deadline pass straight through.
 */
export async function withCancellableTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  ms: number,
  label: string,
  settleMs = 30_000,
): Promise<T> {
  const ac = new AbortController();
  const running = run(ac.signal);
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms);
  });
  try {
    const first = await Promise.race([running, deadline]);
    if (first !== TIMED_OUT) return first as T;
  } finally {
    clearTimeout(timer);
  }
  const err = new Error(`Timed out after ${ms / 1000}s: ${label}`);
  ac.abort(err);
  let settleTimer: NodeJS.Timeout | undefined;
  await Promise.race([
    running.then(() => {}, () => {}),
    new Promise<void>((resolve) => { settleTimer = setTimeout(resolve, settleMs); }),
  ]);
  clearTimeout(settleTimer);
  throw err;
}

/**
 * A stable 0..spanMs offset derived from the job name. Boot runs that share a
 * delay (two jobs at 90 s) add it so a deploy does not fire them in the same
 * instant; deterministic so every boot spreads them the same way.
 */
export function bootJitterMs(name: string, spanMs: number): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return spanMs > 0 ? h % (spanMs + 1) : 0;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface RetryOptions<T> {
  label: string;
  /** Total attempts including the first. */
  maxAttempts: number;
  /** Delay before attempt i+1 is backoffMs[i-1]; the last entry repeats. */
  backoffMs: number[];
  /** Per-attempt timeout (via withTimeout). Omit for none. */
  timeoutMs?: number;
  /**
   * Treat a RESOLVED value as a failure when this returns a message. Lets a
   * scraper's `{ success: false, error }` result retry alongside thrown errors.
   */
  isFailure?: (value: T) => string | null;
  /** Given a failure message, return true to stop retrying immediately. */
  abortOn?: (errorMessage: string) => boolean;
  /** Test seam; defaults to a real timer. */
  sleepFn?: (ms: number) => Promise<void>;
}

export type RetryResult<T> =
  | { ok: true; value: T; attempts: number }
  | { ok: false; error: string; cause: unknown; attempts: number };

/**
 * Bounded exponential-backoff retry. One implementation for what
 * scheduler.ts (scrapers: 3 attempts, 15s/45s/135s, `success:false` retryable,
 * overlap-guard bail-out) and leagueSyncScheduler.ts (per league: 3 attempts,
 * 10s/30s/90s, throw-only) each hand-rolled.
 */
export async function runWithRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts: RetryOptions<T>,
): Promise<RetryResult<T>> {
  const maxAttempts = Math.max(1, opts.maxAttempts);
  const doSleep = opts.sleepFn ?? sleep;
  let lastError = "Unknown error";
  let lastCause: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const p = fn(attempt);
      const value = opts.timeoutMs ? await withTimeout(p, opts.timeoutMs, opts.label) : await p;
      const failure = opts.isFailure ? opts.isFailure(value) : null;
      if (failure === null || failure === undefined) {
        if (attempt > 1) console.log(`[jobs] ${opts.label} succeeded on attempt ${attempt}`);
        return { ok: true, value, attempts: attempt };
      }
      lastError = failure;
      lastCause = null;
      if (opts.abortOn?.(lastError)) {
        return { ok: false, error: lastError, cause: null, attempts: attempt };
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : "Unknown error";
      lastCause = err;
      if (opts.abortOn?.(lastError)) {
        return { ok: false, error: lastError, cause: err, attempts: attempt };
      }
    }
    if (attempt < maxAttempts) {
      const backoff = opts.backoffMs[Math.min(attempt - 1, opts.backoffMs.length - 1)] ?? 0;
      console.warn(`[jobs] ${opts.label} attempt ${attempt} failed (${lastError}); retrying in ${backoff / 1000}s`);
      await doSleep(backoff);
    }
  }
  return { ok: false, error: lastError, cause: lastCause, attempts: maxAttempts };
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

function describeSchedule(spec: JobSpec): string {
  const parts: string[] = [];
  if (spec.cron) parts.push(spec.cron);
  if (spec.intervalMs) parts.push(`every ${spec.intervalMs}ms`);
  if (spec.bootDelayMs !== undefined) parts.push(`boot+${spec.bootDelayMs}ms`);
  const schedule = parts.join(" + ") || "manual";
  return spec.when ? `${schedule} (${spec.when.label})` : schedule;
}

/**
 * Execute one job through the shared wrapper. Skips (and logs) if the same
 * job's previous run is still in flight. Resolves with the outcome; never
 * rejects, so cron callbacks and timers can call it fire-and-forget.
 */
export async function runJobNow(name: string, reason = "scheduled", tickMs: number = Date.now()): Promise<{ status: "ok" | "fail" | "skipped"; error?: string }> {
  const entry = jobs.get(name);
  if (!entry) return { status: "fail", error: `unknown job ${name}` };
  // Season gate first: an out-of-season tick costs no lock query and logs
  // one line a day at most.
  const gate = entry.spec.when;
  if (gate && LOCKED_REASONS.has(reason) && !gate.test(new Date(tickMs))) {
    entry.skippedGated++;
    const day = new Date(tickMs).toISOString().slice(0, 10);
    if (entry.gateLoggedDay !== day) {
      entry.gateLoggedDay = day;
      console.log(`[jobs] ${name} skip: outside ${gate.label} (${reason}; logged once a day)`);
    }
    return { status: "skipped" };
  }
  if (entry.running) {
    entry.skippedOverlaps++;
    console.warn(`[jobs] ${name} skip: previous run still in progress (${reason})`);
    return { status: "skipped" };
  }
  entry.running = true;

  // One process per tick: the in-process flag above cannot see another server.
  const lockKey = LOCKED_REASONS.has(reason) ? jobTickKey(name, tickMs) : null;
  const lock = lockKey ? await acquireTickLock(lockKey) : null;
  if (lock?.got === false) {
    entry.running = false;
    entry.skippedElsewhere++;
    console.warn(`[jobs] ${name} skip: another process holds ${lockKey} (${reason})`);
    return { status: "skipped" };
  }
  if (lock && lock.got === null && lockProvider) console.warn(`[jobs] ${name}: tick lock unavailable, running without it (${reason})`);

  try {
    return await executeEntry(entry, name, reason);
  } finally {
    if (lock) await lock.release();
  }
}

/**
 * Take the cross-instance lock `key` for one run. `got` is true when this
 * process owns it, false when another process does (skip the run), and null
 * when there is no lock store (run anyway: failing open is how every job
 * behaved before the guard). Call release when the run settles. The hosted
 * workers (server/hosted/tick.ts) share this with the job runner, keyed by
 * worker name, so a deploy overlap or a second replica never runs the same
 * worker twice.
 */
export async function acquireTickLock(key: string): Promise<{ got: boolean | null; release: () => Promise<void> }> {
  const provider = lockProvider;
  if (!provider) return { got: null, release: async () => {} };
  let got: boolean | null;
  try { got = await provider.tryAcquire(key); } catch { got = null; }
  return { got, release: () => provider.release(key).catch(() => {}) };
}

/**
 * Install the Postgres tick lock once per process. startAllJobs calls it, and
 * so does the hosted-worker start in server/index.ts, so a worker's first tick
 * is guarded even when it fires before the job modules finish loading.
 */
let lockInstall: Promise<void> | null = null;
export function installJobLock(): Promise<void> {
  if (!lockInstall) {
    lockInstall = (async () => {
      if (lockProvider || shuttingDown) return;
      const [{ db }, { createPgJobLock }] = await Promise.all([import("../db"), import("./jobLock")]);
      setJobLockProvider(createPgJobLock((db as any).$client));
    })().catch((e) => {
      console.error(`[jobs] tick lock not installed: ${e instanceof Error ? e.message : String(e)}`);
    });
  }
  return lockInstall;
}

/** Optional durable history (admin rebuild P4d): startAllJobs installs a
 *  recorder that writes admin_job_runs once migration 0095 is applied. */
export type RunRecorder = (r: { name: string; trigger: string; startedAt: string; finishedAt: string | null; durationMs: number | null; ok: boolean | null; error: string | null; attempts: number }) => Promise<void> | void;
let runRecorder: RunRecorder | null = null;
export function setRunRecorder(r: RunRecorder | null): void {
  runRecorder = r;
}

async function executeEntry(entry: JobEntry, name: string, reason = "scheduled"): Promise<{ status: "ok" | "fail"; error?: string }> {
  const { spec } = entry;
  entry.runs++;
  entry.trigger = reason;
  const t0 = Date.now();
  entry.lastRun = { startedAt: new Date(t0).toISOString(), finishedAt: null, durationMs: null, ok: null, error: null, attempts: 0 };
  console.log(`[jobs] ${name} start`);
  // A timeout rejects the attempt but cannot cancel it. Track each attempt's
  // real promise and hold `running` until all of them settle, so the next
  // tick cannot start a second copy on top of a timed-out one (W-11).
  const live = new Set<Promise<unknown>>();
  const result = await runWithRetry(() => {
    const p = Promise.resolve().then(() => spec.run());
    live.add(p);
    p.then(() => live.delete(p), () => live.delete(p));
    return p;
  }, {
    label: name,
    maxAttempts: (spec.retries ?? 0) + 1,
    backoffMs: spec.backoffMs ?? [],
    timeoutMs: spec.timeoutMs,
  });
  const ms = Date.now() - t0;
  const finished = entry.lastRun;
  finished.finishedAt = new Date().toISOString();
  finished.durationMs = ms;
  finished.attempts = result.attempts;
  if (live.size === 0) {
    entry.running = false;
  } else {
    console.warn(`[jobs] ${name}: ${live.size} timed-out attempt(s) still running; ticks skip until they settle`);
    void Promise.allSettled(Array.from(live)).then(() => { entry.running = false; });
  }
  if (runRecorder) {
    const rec = { name, trigger: reason, ...finished, ok: result.ok, error: result.ok ? null : result.error ?? null };
    Promise.resolve(runRecorder(rec)).catch(() => {});
  }
  if (result.ok) {
    finished.ok = true;
    console.log(`[jobs] ${name} ok(${ms}ms)`);
    return { status: "ok" };
  }
  finished.ok = false;
  finished.error = result.error;
  console.error(`[jobs] ${name} fail(${ms}ms): ${result.error}`);
  return { status: "fail", error: result.error };
}

/**
 * Register (and start) one job. Re-registering an existing name replaces it:
 * the old task/timers are stopped first. Returns false (and logs) instead of
 * throwing on an invalid cron, so one bad expression cannot take down boot.
 */
export function registerJob(spec: JobSpec): boolean {
  if (!spec.name) throw new Error("registerJob: name is required");
  // A registration retry that lands after SIGTERM must not start new tasks.
  if (shuttingDown) return false;
  if (spec.cron && !cron.validate(spec.cron)) {
    console.warn(`[jobs] ${spec.name}: invalid cron expression "${spec.cron}", not registered`);
    return false;
  }
  if (!spec.cron && !spec.intervalMs && spec.bootDelayMs === undefined) {
    throw new Error(`registerJob: ${spec.name} needs cron, intervalMs or bootDelayMs`);
  }
  if (jobs.has(spec.name)) unregisterJob(spec.name);

  const entry: JobEntry = {
    spec, task: null, interval: null, bootTimer: null,
    running: false, runs: 0, skippedOverlaps: 0, skippedElsewhere: 0, skippedGated: 0, gateLoggedDay: null, lastRun: null, trigger: null,
  };
  const fire = (reason: string, tickMs?: number) => {
    if (!held) { void runJobNow(spec.name, reason, tickMs); return; }
    // A tick that came during the site's own catch-up waits for it, and stands down if the catch-up ran the job since.
    const at = tickMs ?? Date.now();
    void held.then(() => { if (!ranSince(spec.name, at)) void runJobNow(spec.name, reason, at); });
  };

  if (spec.cron) {
    // node-cron hands over the matched date, so every process keys the same tick.
    entry.task = cron.schedule(spec.cron, (ctx) => fire("scheduled", ctx?.date ? new Date(ctx.date).getTime() : undefined), { ...CRON_UTC, name: spec.name });
  }
  if (spec.intervalMs) {
    entry.interval = setInterval(() => fire("interval"), spec.intervalMs);
  }
  if (spec.bootDelayMs !== undefined) {
    entry.bootTimer = setTimeout(() => { entry.bootTimer = null; fire("boot"); }, spec.bootDelayMs);
  }
  jobs.set(spec.name, entry);
  console.log(`[jobs] registered ${spec.name} → "${describeSchedule(spec)}"`);
  return true;
}

export function unregisterJob(name: string): boolean {
  const entry = jobs.get(name);
  if (!entry) return false;
  if (entry.task) { entry.task.stop(); entry.task.destroy(); }
  if (entry.interval) clearInterval(entry.interval);
  if (entry.bootTimer) clearTimeout(entry.bootTimer);
  jobs.delete(name);
  return true;
}

export function listJobs(): JobInfo[] {
  return Array.from(jobs.values()).map((e) => ({
    name: e.spec.name,
    schedule: describeSchedule(e.spec),
    running: e.running,
    runs: e.runs,
    skippedOverlaps: e.skippedOverlaps,
    skippedElsewhere: e.skippedElsewhere,
    skippedGated: e.skippedGated,
    lastRun: e.lastRun ? { ...e.lastRun } : null,
  }));
}

/** The registered specs, for the daily job digest (it needs each cron and season gate). */
export function listJobSpecs(): JobSpec[] {
  return Array.from(jobs.values(), (e) => e.spec);
}

export function stopAllJobs(): void {
  const names = Array.from(jobs.keys());
  for (const name of names) unregisterJob(name);
  for (const t of catchUpTimers) clearTimeout(t);
  catchUpTimers.clear();
  console.log(`[jobs] stopped ${names.length} job(s)`);
}

// ---------------------------------------------------------------------------
// Boot catch-up: see JobSpec.catchUp.
// ---------------------------------------------------------------------------

const HOUR_MS = 3_600_000;
/** A daily job missed more than this long ago waits for its next fire instead. */
export const CATCH_UP_DAILY_CAP_MS = 20 * HOUR_MS;
/** The run-history read happens this long after the job modules load... */
export const CATCH_UP_BASE_MS = 60_000;
/** ...and each due job then waits a further 0..this, spread by name, so a boot never fires them together. */
export const CATCH_UP_SPREAD_MS = 120_000;
/** A catch-up that found its tick held elsewhere looks again this often, this many times. */
export const CATCH_UP_RETRY_MS = 10 * 60_000;
export const CATCH_UP_RETRIES = 2;

const catchUpTimers = new Set<NodeJS.Timeout>();

/**
 * How far back a missed fire still gets caught up: the job's period (time
 * between its last two fires), capped at 20 h when that period is a day or
 * less. The cap keeps a late catch-up on the same calendar day as the missed
 * fire for every daily job here (all fire between 03:00 and 12:00 UTC).
 */
export function catchUpWindowMs(periodMs: number): number {
  return periodMs <= 24 * HOUR_MS ? Math.min(periodMs, CATCH_UP_DAILY_CAP_MS) : periodMs;
}

export type CatchUpDecision = { run: true; fireMs: number } | { run: false; why: string };

/**
 * Pure: should a boot at `nowMs` catch `spec` up, given the start of its
 * latest successful recorded run (null when none)? Runs only when the latest
 * scheduled fire is inside the window, its season gate was open then, and no
 * successful run started at or after it. A failed or interrupted run does not
 * count as done.
 */
export function catchUpDecision(spec: Pick<JobSpec, "cron" | "when">, lastOkStartMs: number | null, nowMs: number): CatchUpDecision {
  if (!spec.cron) return { run: false, why: "no cron" };
  const fireMs = previousFire(spec.cron, nowMs);
  const periodMs = cronPeriodMs(spec.cron, nowMs);
  if (fireMs === null || periodMs === null) return { run: false, why: "cron not understood" };
  if (nowMs - fireMs > catchUpWindowMs(periodMs)) return { run: false, why: "last fire is outside the catch-up window" };
  if (spec.when && !spec.when.test(new Date(fireMs))) return { run: false, why: `outside ${spec.when.label}` };
  if (lastOkStartMs !== null && lastOkStartMs >= fireMs) return { run: false, why: "ran" };
  return { run: true, fireMs };
}

export interface CatchUpDeps {
  /** Start of each named job's latest successful run (one query for all). Throwing skips the catch-up. */
  lastSuccessfulStarts: (names: string[]) => Promise<Map<string, number>>;
  nowMs?: number;
  /** Test seam: defaults to an unref'd timer tracked so stopAllJobs clears it. */
  schedule?: (fn: () => void, ms: number) => void;
}

/**
 * Read the run history once for every catchUp job and schedule each one that
 * missed its latest fire. Runs go through runJobNow with reason "catchup" and
 * the missed fire as the tick, so the tick lock key matches the scheduled one:
 * a deploy-overlap copy still running that tick holds the lock, and a second
 * booting process trying the same catch-up finds it held. Never throws; a
 * failed read logs and skips (boot must not depend on this).
 */
export async function runBootCatchUp(deps: CatchUpDeps): Promise<{ due: string[] }> {
  const due: string[] = [];
  if (shuttingDown) return { due };
  const specs = listJobSpecs().filter((s) => s.catchUp && s.cron);
  if (specs.length === 0) return { due };
  const nowMs = deps.nowMs ?? Date.now();
  let lastOk: Map<string, number>;
  try {
    lastOk = await deps.lastSuccessfulStarts(specs.map((s) => s.name));
  } catch (e) {
    console.warn(`[jobs] catch-up skipped: run history unreadable (${e instanceof Error ? e.message : String(e)})`);
    return { due };
  }
  const schedule = deps.schedule ?? ((fn: () => void, ms: number) => {
    const t = setTimeout(() => { catchUpTimers.delete(t); fn(); }, ms);
    t.unref?.();
    catchUpTimers.add(t);
  });
  for (const spec of specs) {
    const d = catchUpDecision(spec, lastOk.get(spec.name) ?? null, nowMs);
    if (!d.run) continue;
    due.push(spec.name);
    const delay = bootJitterMs(spec.name, CATCH_UP_SPREAD_MS);
    console.log(`[jobs] catch-up: ${spec.name} has no successful run since its ${new Date(d.fireMs).toISOString()} fire; running in ${Math.round(delay / 1000)}s`);
    // A skip usually means the old instance still holds this tick's lock
    // mid-run during the deploy overlap. If that instance is then killed,
    // nobody would rerun it, so look again later and go if it is still missing.
    const attempt = async (retriesLeft: number): Promise<void> => {
      if (shuttingDown) return;
      const r = await runJobNow(spec.name, "catchup", d.fireMs);
      if (r.status !== "skipped" || retriesLeft <= 0) return;
      schedule(() => {
        void deps.lastSuccessfulStarts([spec.name]).then((again) => {
          const d2 = catchUpDecision(spec, again.get(spec.name) ?? null, deps.nowMs ?? Date.now());
          if (d2.run && d2.fireMs === d.fireMs) return attempt(retriesLeft - 1);
        }, () => {});
      }, CATCH_UP_RETRY_MS);
    };
    schedule(() => { void attempt(CATCH_UP_RETRIES); }, delay);
  }
  console.log(`[jobs] catch-up checked ${specs.length} job(s): ${due.length ? `${due.length} due (${due.join(", ")})` : "none due"}`);
  return { due };
}

// ---------------------------------------------------------------------------
// Boot: load every job module. Each module registers its own jobs; a failure
// in one module is logged and does not stop the others (the same isolation
// the seven parallel init blocks in server/index.ts used to give). The lists
// live outside this file, so a league site runs its own list without
// FanRanked's: leagueJobs.ts and siteJobs.ts.
// ---------------------------------------------------------------------------

/** One job module: a label for the log, and the load that registers its jobs. */
export type JobModule = readonly [label: string, load: () => Promise<unknown>];

/** Where finished runs are kept, for the admin Jobs page and the boot catch-up. */
export interface JobRunLog {
  recordJobRun: RunRecorder;
  lastSuccessfulJobStarts: CatchUpDeps["lastSuccessfulStarts"];
}

export interface JobSite {
  modules: readonly JobModule[];
  /** Left out, runs live in memory only and a deploy's missed runs are not caught up. */
  loadRunLog?: () => Promise<JobRunLog>;
  /**
   * The site's own catch-up, in place of runBootCatchUp: it runs once every job is registered, and no scheduled,
   * interval or boot run starts until it settles, so what was missed always goes before what is due now.
   */
  catchUp?: () => Promise<void>;
}

/**
 * Load every job module in parallel. Registration is synchronous per job; the
 * only awaited work is the scraper scheduler's one DB read of ranking_sources.
 * Job bodies are never awaited here.
 */
let started: Promise<void> | null = null;

export function startAllJobs(site: JobSite): Promise<void> {
  // Once per process: a second call would re-import nothing new but re-run every
  // module's registration, replacing live tasks mid-tick.
  if (!started) started = loadAllJobModules(site);
  return started;
}

/**
 * Boot-time registration retry. A module whose registration
 * reads the database (the scraper scheduler reads ranking_sources) failed for
 * the life of the process when the pooler was full during a deploy overlap:
 * that boot registered 63 jobs instead of 158 and no ranking scraper ran until
 * the next restart. Each failing module now retries 5 times over about two
 * minutes (5s, 10s, 30s, 60s). Registration is idempotent: registerJob
 * replaces a job of the same name, so a half-finished first attempt is safe.
 */
export const REGISTRATION_ATTEMPTS = 5;
export const REGISTRATION_BACKOFF_MS = [5_000, 10_000, 30_000, 60_000];


export async function registerJobModules(
  modules: readonly JobModule[],
  opts: { maxAttempts?: number; backoffMs?: number[]; sleepFn?: (ms: number) => Promise<void> } = {},
): Promise<{ failed: string[] }> {
  const failed: string[] = [];
  await Promise.all(
    modules.map(async ([label, load]) => {
      const r = await runWithRetry(() => load(), {
        label: `${label} registration`,
        maxAttempts: opts.maxAttempts ?? REGISTRATION_ATTEMPTS,
        backoffMs: opts.backoffMs ?? REGISTRATION_BACKOFF_MS,
        sleepFn: opts.sleepFn,
        // Stop retrying once the process is shutting down.
        abortOn: () => shuttingDown,
      });
      if (!r.ok) {
        failed.push(label);
        console.error(`[jobs] ${label}: registration failed after ${r.attempts} attempt(s): ${r.error}`);
      }
    }),
  );
  return { failed };
}

async function loadAllJobModules({ modules, loadRunLog, catchUp }: JobSite): Promise<void> {
  let release = () => {};
  if (catchUp) held = new Promise<void>((resolve) => { release = () => { held = null; resolve(); }; });
  await installJobLock();
  try {
    if (loadRunLog) setRunRecorder((await loadRunLog()).recordJobRun);
  } catch (e) {
    console.error(`[jobs] run recorder not installed: ${e instanceof Error ? e.message : String(e)}`);
  }
  await registerJobModules(modules);
  if (shuttingDown) return release();
  const names = Array.from(jobs.keys());
  console.log(`[jobs] ${names.length} job(s) registered: ${names.join(", ")}`);
  if (catchUp) {
    try { await catchUp(); }
    catch (e) { console.error("[jobs] the site's catch-up failed:", e); }
    return release();
  }
  if (!loadRunLog) return;
  const t = setTimeout(() => {
    catchUpTimers.delete(t);
    void loadRunLog()
      .then(({ lastSuccessfulJobStarts }) => runBootCatchUp({ lastSuccessfulStarts: lastSuccessfulJobStarts }))
      .catch((e) => console.warn(`[jobs] catch-up skipped: ${e instanceof Error ? e.message : String(e)}`));
  }, CATCH_UP_BASE_MS);
  t.unref?.();
  catchUpTimers.add(t);
}

/** Error text on the admin_job_runs row a shutdown writes for a run it cut short. */
export const INTERRUPTED_ERROR = "interrupted by shutdown";
/** Shutdown never waits longer than this for those rows. */
export const INTERRUPTED_RECORD_BUDGET_MS = 1_500;

/**
 * Write one failed row for every run still in flight, so a run a deploy
 * kills shows on the Jobs page and in the digest instead of vanishing (only
 * finished runs were recorded). If the run does finish before the process
 * exits it records its real outcome as a second row with the same start; the
 * catch-up and the digest read the newest outcome, so that one wins.
 */
function recordInterruptedRuns(entries: JobEntry[], nowMs: number): Promise<unknown> {
  const recorder = runRecorder;
  if (!recorder) return Promise.resolve();
  const writes: Promise<unknown>[] = [];
  for (const e of entries) {
    const run = e.lastRun;
    if (!e.running || !run || run.finishedAt !== null) continue;
    const startedMs = Date.parse(run.startedAt);
    console.warn(`[jobs] ${e.spec.name} interrupted by shutdown after ${nowMs - startedMs}ms`);
    writes.push(Promise.resolve().then(() => recorder({
      name: e.spec.name,
      trigger: e.trigger ?? "scheduled",
      startedAt: run.startedAt,
      finishedAt: new Date(nowMs).toISOString(),
      durationMs: nowMs - startedMs,
      ok: false,
      error: INTERRUPTED_ERROR,
      attempts: Math.max(1, run.attempts),
    })).catch(() => {}));
  }
  return Promise.all(writes);
}

/**
 * SIGTERM: record runs cut short, stop every job, stop any registration retry
 * and free the job-lock client's connection. Unlike stopAllJobs (which tests
 * call between cases), this is final for the process. The interruption rows
 * get at most INTERRUPTED_RECORD_BUDGET_MS; server/index.ts does not await
 * this anyway, so shutdown is never held up.
 */
export async function shutdownJobs(): Promise<void> {
  shuttingDown = true;
  const interrupted = recordInterruptedRuns(Array.from(jobs.values()), Date.now());
  stopAllJobs();
  const provider = lockProvider;
  lockProvider = null;
  let budget: NodeJS.Timeout | undefined;
  await Promise.all([
    Promise.race([interrupted, new Promise<void>((resolve) => { budget = setTimeout(resolve, INTERRUPTED_RECORD_BUDGET_MS); budget.unref?.(); })]),
    (async () => { try { await provider?.close?.(); } catch { /* exiting anyway */ } })(),
  ]);
  clearTimeout(budget);
}
