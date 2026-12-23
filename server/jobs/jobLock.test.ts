/**
 * One run per tick across processes: the registry's advisory-lock guard, the
 * Postgres lock provider against a fake server, double registration, and the
 * scheduler gate that keeps Railway PR previews from running prod crons.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import cron from "node-cron";
import {
  registerJob,
  runJobNow,
  listJobs,
  stopAllJobs,
  setJobLockProvider,
  jobTickKey,
  type JobLockProvider,
} from "./registry";
import { createPgJobLock, type LockPool, type LockQueryClient } from "./jobLock";
import { resolveSchedulerGate } from "../config";

const NEVER = "0 0 1 1 *";
const TICK = Date.UTC(2026, 8, 27, 6, 10, 0);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(() => {
  stopAllJobs();
  setJobLockProvider(null);
});

/**
 * A fake Postgres that keeps session advisory locks per connection, the way
 * the server does: a lock taken by one session is refused to every other one
 * until that session unlocks it.
 */
function fakePgServer() {
  const holders = new Map<string, number>();
  let nextSession = 1;
  let queries = 0;
  const pool = (): LockPool => ({
    async connect(): Promise<LockQueryClient> {
      const session = nextSession++;
      return {
        async query(text: string, params?: unknown[]) {
          queries++;
          const key = String(params?.[0]);
          await wait(1); // a network round trip
          if (text.includes("pg_try_advisory_lock")) {
            const holder = holders.get(key);
            if (holder !== undefined && holder !== session) return { rows: [{ ok: false }] };
            holders.set(key, session);
            return { rows: [{ ok: true }] };
          }
          if (text.includes("pg_advisory_unlock")) {
            if (holders.get(key) === session) holders.delete(key);
            return { rows: [{ pg_advisory_unlock: true }] };
          }
          throw new Error(`unexpected query ${text}`);
        },
        release() {},
      };
    },
  });
  return { pool, holders, queries: () => queries };
}

/** Two "processes": one shared fake server, one lock provider (own session) each. */
function twoProcesses(minHoldMs = 0) {
  const server = fakePgServer();
  const a = createPgJobLock(server.pool(), { minHoldMs });
  const b = createPgJobLock(server.pool(), { minHoldMs });
  return { server, a, b };
}

/** Route each call to process A or B, so one registry stands in for two servers firing the same tick. */
function alternating(a: JobLockProvider, b: JobLockProvider): JobLockProvider {
  let n = 0;
  const owner = new Map<string, JobLockProvider>();
  return {
    async tryAcquire(key) {
      const p = n++ % 2 === 0 ? a : b;
      const got = await p.tryAcquire(key);
      if (got) owner.set(key, p);
      return got;
    },
    async release(key) {
      await owner.get(key)?.release(key);
      owner.delete(key);
    },
  };
}

test("jobTickKey: same name and minute give the same key; the next minute does not", () => {
  assert.equal(jobTickKey("hosted-legality", TICK), "job:hosted-legality:2026-09-27T06:10");
  assert.equal(jobTickKey("hosted-legality", TICK + 59_999), jobTickKey("hosted-legality", TICK));
  assert.notEqual(jobTickKey("hosted-legality", TICK + 60_000), jobTickKey("hosted-legality", TICK));
  assert.notEqual(jobTickKey("hosted-waivers", TICK), jobTickKey("hosted-legality", TICK));
});

test("two processes firing the same tick concurrently run the body once", async () => {
  const { a, b } = twoProcesses(60_000);
  // Process A runs the job; process B is a second server with its own registry
  // entry. The in-process overlap flag cannot see B, so B is simulated by
  // entering through the lock with A's run still in flight.
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  registerJob({ name: "t-two-proc", cron: NEVER, run: async () => { calls++; await gate; } });

  setJobLockProvider(a);
  const first = runJobNow("t-two-proc", "scheduled", TICK);
  await wait(10);
  const key = jobTickKey("t-two-proc", TICK);
  assert.equal(await b.tryAcquire(key), false, "B must not get the tick A holds");
  release();
  assert.equal((await first).status, "ok");
  assert.equal(calls, 1);
});

test("a second process arriving after a fast run finished still skips the tick (min hold)", async () => {
  const { a, b } = twoProcesses(60_000);
  let calls = 0;
  registerJob({ name: "t-fast", cron: NEVER, run: async () => { calls++; } });

  setJobLockProvider(a);
  assert.equal((await runJobNow("t-fast", "scheduled", TICK)).status, "ok");
  setJobLockProvider(b);
  const second = await runJobNow("t-fast", "scheduled", TICK + 250);
  assert.equal(second.status, "skipped");
  assert.equal(calls, 1);
  assert.equal(listJobs().find((j) => j.name === "t-fast")?.skippedElsewhere, 1);

  // The next tick is a different key and runs normally.
  assert.equal((await runJobNow("t-fast", "scheduled", TICK + 60_000)).status, "ok");
  assert.equal(calls, 2);
});

test("concurrent scheduled fires through a shared lock run the body once", async () => {
  const { a, b } = twoProcesses(60_000);
  setJobLockProvider(alternating(a, b));
  let calls = 0;
  registerJob({ name: "t-race", cron: NEVER, run: async () => { calls++; await wait(20); } });
  const results = await Promise.all([
    runJobNow("t-race", "scheduled", TICK),
    runJobNow("t-race", "scheduled", TICK + 3),
    runJobNow("t-race", "scheduled", TICK + 7),
  ]);
  assert.equal(calls, 1);
  assert.deepEqual(results.map((r) => r.status).sort(), ["ok", "skipped", "skipped"]);
});

test("release unlocks after the minimum hold, not before", async () => {
  const timers: Array<{ fn: () => void; ms: number }> = [];
  let clock = TICK;
  const server = fakePgServer();
  const lock = createPgJobLock(server.pool(), { minHoldMs: 90_000, now: () => clock, setTimer: (fn, ms) => { timers.push({ fn, ms }); return 0; } });
  const key = jobTickKey("t-hold", TICK);
  assert.equal(await lock.tryAcquire(key), true);
  clock += 5_000;
  await lock.release(key);
  assert.equal(server.holders.has(key), true, "still held right after a 5s run");
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 85_000);
  timers[0].fn();
  await wait(10);
  assert.equal(server.holders.has(key), false, "released once the hold elapsed");
});

test("a broken lock store fails open: the job still runs", async () => {
  const lock = createPgJobLock({ connect: async () => { throw new Error("ECONNREFUSED"); } });
  setJobLockProvider(lock);
  let calls = 0;
  registerJob({ name: "t-open", cron: NEVER, run: async () => { calls++; } });
  assert.equal((await runJobNow("t-open", "scheduled", TICK)).status, "ok");
  assert.equal(calls, 1);
});

test("admin runs skip the tick lock", async () => {
  const deny: JobLockProvider = { tryAcquire: async () => false, release: async () => {} };
  setJobLockProvider(deny);
  let calls = 0;
  registerJob({ name: "t-admin", cron: NEVER, run: async () => { calls++; } });
  assert.equal((await runJobNow("t-admin", "scheduled", TICK)).status, "skipped");
  assert.equal((await runJobNow("t-admin", "admin")).status, "ok");
  assert.equal(calls, 1);
});

test("double registration keeps one registry entry and one live node-cron task", () => {
  const liveTasks = () => Array.from(cron.getTasks().values()).filter((t: any) => t.name === "t-double" && t.getStatus() !== "destroyed" && t.getStatus() !== "stopped");
  registerJob({ name: "t-double", cron: NEVER, run: async () => {} });
  registerJob({ name: "t-double", cron: NEVER, run: async () => {} });
  registerJob({ name: "t-double", cron: NEVER, run: async () => {} });
  assert.equal(listJobs().filter((j) => j.name === "t-double").length, 1);
  assert.equal(liveTasks().length, 1);
});

test("scheduler gate: off in a Railway PR preview even with production's key", () => {
  const pr = resolveSchedulerGate({ TOKEN_ENCRYPTION_KEY: "k", ENABLE_SCHEDULERS: true, ENABLE_HOSTED_WORKERS: "true", RAILWAY_ENVIRONMENT_NAME: "Fantasy Baseball Leagues-Dynasty-Fantas-pr-2050" });
  assert.equal(pr.schedulers, false);
  assert.equal(pr.hostedWorkers, false);
  assert.match(pr.reason, /pr-2050.*not production/);

  const prod = resolveSchedulerGate({ TOKEN_ENCRYPTION_KEY: "k", RAILWAY_ENVIRONMENT_NAME: "production" });
  assert.equal(prod.schedulers, true);
  assert.equal(prod.hostedWorkers, true);

  const laptop = resolveSchedulerGate({});
  assert.equal(laptop.schedulers, false);
  assert.equal(laptop.hostedWorkers, false);
  assert.equal(resolveSchedulerGate({ ENABLE_SCHEDULERS: true }).schedulers, true);
  assert.equal(resolveSchedulerGate({ ENABLE_HOSTED_WORKERS: "true" }).hostedWorkers, true);
});
