import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  registerJob,
  unregisterJob,
  runJobNow,
  listJobs,
  stopAllJobs,
  withTimeout,
  runWithRetry,
  seasonGate,
  bootJitterMs,
} from "./registry";

// A cron that is valid but effectively never fires during a test run
// (00:00 UTC on Jan 1). Jobs are driven with runJobNow() instead.
const NEVER = "0 0 1 1 *";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(() => {
  stopAllJobs();
});

test("registerJob + listJobs: name, schedule and empty lastRun", () => {
  registerJob({ name: "t-basic", cron: NEVER, run: async () => {} });
  const [job] = listJobs().filter((j) => j.name === "t-basic");
  assert.equal(job.schedule, NEVER);
  assert.equal(job.running, false);
  assert.equal(job.runs, 0);
  assert.equal(job.lastRun, null);
});

test("registerJob rejects an invalid cron without throwing", () => {
  const ok = registerJob({ name: "t-bad-cron", cron: "not a cron", run: async () => {} });
  assert.equal(ok, false);
  assert.equal(listJobs().some((j) => j.name === "t-bad-cron"), false);
});

test("runJobNow records ok with duration and attempts", async () => {
  let calls = 0;
  registerJob({ name: "t-ok", cron: NEVER, run: async () => { calls++; } });
  const r = await runJobNow("t-ok", "test");
  assert.equal(r.status, "ok");
  assert.equal(calls, 1);
  const [job] = listJobs().filter((j) => j.name === "t-ok");
  assert.equal(job.runs, 1);
  assert.equal(job.lastRun?.ok, true);
  assert.equal(job.lastRun?.attempts, 1);
  assert.equal(typeof job.lastRun?.durationMs, "number");
  assert.equal(job.lastRun?.error, null);
});

test("runJobNow records fail with the error message", async () => {
  registerJob({ name: "t-fail", cron: NEVER, run: async () => { throw new Error("boom"); } });
  const r = await runJobNow("t-fail", "test");
  assert.equal(r.status, "fail");
  assert.equal(r.error, "boom");
  const [job] = listJobs().filter((j) => j.name === "t-fail");
  assert.equal(job.lastRun?.ok, false);
  assert.equal(job.lastRun?.error, "boom");
});

test("overlap guard: a second run while the first is in flight is skipped", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let calls = 0;
  registerJob({ name: "t-overlap", cron: NEVER, run: async () => { calls++; await gate; } });

  const first = runJobNow("t-overlap", "test");
  await wait(5);
  const second = await runJobNow("t-overlap", "test");
  assert.equal(second.status, "skipped");
  assert.equal(listJobs().find((j) => j.name === "t-overlap")?.running, true);
  assert.equal(listJobs().find((j) => j.name === "t-overlap")?.skippedOverlaps, 1);

  release();
  const r1 = await first;
  assert.equal(r1.status, "ok");
  assert.equal(calls, 1);
  assert.equal(listJobs().find((j) => j.name === "t-overlap")?.running, false);

  // Once the first run settles the job runs again.
  const third = await runJobNow("t-overlap", "test");
  assert.equal(third.status, "ok");
  assert.equal(calls, 2);
});

test("timeoutMs: a slow run is recorded as a failure", async () => {
  registerJob({ name: "t-timeout", cron: NEVER, timeoutMs: 20, run: () => wait(500) });
  const r = await runJobNow("t-timeout", "test");
  assert.equal(r.status, "fail");
  assert.match(r.error ?? "", /Timed out after 0\.02s: t-timeout/);
});

test("withTimeout resolves fast promises and rejects slow ones", async () => {
  assert.equal(await withTimeout(Promise.resolve(7), 50, "fast"), 7);
  await assert.rejects(withTimeout(wait(300), 10, "slow"), /Timed out after 0\.01s: slow/);
});

test("runWithRetry: backoff sequence, attempts, and success on a later attempt", async () => {
  const slept: number[] = [];
  let n = 0;
  const r = await runWithRetry(
    async () => { n++; if (n < 3) throw new Error(`fail ${n}`); return "done"; },
    { label: "t-retry", maxAttempts: 3, backoffMs: [15, 45, 135], sleepFn: async (ms) => { slept.push(ms); } },
  );
  assert.deepEqual(r, { ok: true, value: "done", attempts: 3 });
  assert.deepEqual(slept, [15, 45]);
});

test("runWithRetry: gives up after maxAttempts and reports the last error + cause", async () => {
  const slept: number[] = [];
  const err = new Error("always");
  const r = await runWithRetry(
    async () => { throw err; },
    { label: "t-retry-fail", maxAttempts: 3, backoffMs: [10, 30, 90], sleepFn: async (ms) => { slept.push(ms); } },
  );
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.error, "always");
    assert.equal(r.cause, err);
    assert.equal(r.attempts, 3);
  }
  assert.deepEqual(slept, [10, 30]);
});

test("runWithRetry: isFailure treats a resolved value as retryable; abortOn stops early", async () => {
  const slept: number[] = [];
  let n = 0;
  const r = await runWithRetry(
    async () => { n++; return { success: false, error: n === 1 ? "parse glitch" : "skipped: concurrent scrape already running" }; },
    {
      label: "t-scraper",
      maxAttempts: 3,
      backoffMs: [1, 2, 3],
      isFailure: (v) => (v.success ? null : v.error),
      abortOn: (msg) => msg.includes("concurrent scrape already running"),
      sleepFn: async (ms) => { slept.push(ms); },
    },
  );
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.attempts, 2);
    assert.match(r.error, /concurrent scrape already running/);
  }
  assert.deepEqual(slept, [1]);
});

test("registerJob retries/backoffMs drive runJobNow", async () => {
  let n = 0;
  registerJob({
    name: "t-job-retry",
    cron: NEVER,
    retries: 2,
    backoffMs: [1, 1],
    run: async () => { n++; if (n < 3) throw new Error("flaky"); },
  });
  const r = await runJobNow("t-job-retry", "test");
  assert.equal(r.status, "ok");
  assert.equal(n, 3);
  assert.equal(listJobs().find((j) => j.name === "t-job-retry")?.lastRun?.attempts, 3);
});

test("bootDelayMs runs once after registration; stopAllJobs clears a pending boot timer", async () => {
  let ran = 0;
  registerJob({ name: "t-boot", bootDelayMs: 5, run: async () => { ran++; } });
  await wait(150);
  assert.equal(ran, 1);
  assert.equal(listJobs().find((j) => j.name === "t-boot")?.schedule, "boot+5ms");

  let neverRan = 0;
  registerJob({ name: "t-boot-cancel", bootDelayMs: 30, run: async () => { neverRan++; } });
  stopAllJobs();
  await wait(120);
  assert.equal(neverRan, 0);
});

test("intervalMs fires repeatedly and stops with unregisterJob", async () => {
  let ticks = 0;
  registerJob({ name: "t-interval", intervalMs: 5, run: async () => { ticks++; } });
  await wait(150);
  assert.ok(ticks >= 2, `expected >=2 ticks, got ${ticks}`);
  unregisterJob("t-interval");
  await wait(20);
  const after = ticks;
  await wait(60);
  assert.equal(ticks, after);
});

test("re-registering a name replaces the previous job", () => {
  registerJob({ name: "t-replace", cron: NEVER, run: async () => {} });
  registerJob({ name: "t-replace", cron: "0 0 2 1 *", run: async () => {} });
  const matches = listJobs().filter((j) => j.name === "t-replace");
  assert.equal(matches.length, 1);
  assert.equal(matches[0].schedule, "0 0 2 1 *");
});

test("stopAllJobs clears the registry", () => {
  registerJob({ name: "t-stop-1", cron: NEVER, run: async () => {} });
  registerJob({ name: "t-stop-2", intervalMs: 60_000, run: async () => {} });
  registerJob({ name: "t-stop-3", cron: NEVER, bootDelayMs: 60_000, run: async () => {} });
  assert.equal(listJobs().length, 3);
  stopAllJobs();
  assert.equal(listJobs().length, 0);
});

test("registerJobModules retries a registration that fails while the pooler is full, then succeeds", async () => {
  const { registerJobModules } = await import("./registry");
  let calls = 0;
  const slept: number[] = [];
  const r = await registerJobModules(
    [
      ["flaky", async () => {
        calls++;
        if (calls < 3) throw new Error("(EMAXCONNSESSION) max clients reached in session mode");
        registerJob({ name: "t-flaky-registered", cron: NEVER, run: async () => {} });
      }],
      ["steady", async () => { registerJob({ name: "t-steady-registered", cron: NEVER, run: async () => {} }); }],
    ],
    { maxAttempts: 5, backoffMs: [5_000, 10_000, 30_000, 60_000], sleepFn: async (ms) => { slept.push(ms); } },
  );
  assert.deepEqual(r.failed, []);
  assert.equal(calls, 3);
  assert.deepEqual(slept, [5_000, 10_000]);
  const names = listJobs().map((j) => j.name);
  assert.ok(names.includes("t-flaky-registered"));
  assert.ok(names.includes("t-steady-registered"));
});

test("registerJobModules gives up after the last attempt and reports the module", async () => {
  const { registerJobModules } = await import("./registry");
  let calls = 0;
  const r = await registerJobModules(
    [["always down", async () => { calls++; throw new Error("(EMAXCONNSESSION) max clients reached"); }]],
    { maxAttempts: 5, backoffMs: [1], sleepFn: async () => {} },
  );
  assert.equal(calls, 5);
  assert.deepEqual(r.failed, ["always down"]);
});

test("when gate: a clock tick outside the gate skips cheaply, logs once a day, and admin runs ignore it", async () => {
  let calls = 0;
  registerJob({ name: "t-gated", cron: NEVER, when: seasonGate("baseball"), run: async () => { calls++; } });
  const winter = Date.parse("2026-12-10T12:00:00Z");
  const logs: string[] = [];
  const orig = console.log;
  console.log = (...a: unknown[]) => { logs.push(a.join(" ")); };
  try {
    assert.equal((await runJobNow("t-gated", "scheduled", winter)).status, "skipped");
    assert.equal((await runJobNow("t-gated", "interval", winter + 60_000)).status, "skipped");
    assert.equal((await runJobNow("t-gated", "boot", winter + 120_000)).status, "skipped");
    assert.equal((await runJobNow("t-gated", "scheduled", winter + 86_400_000)).status, "skipped");
  } finally {
    console.log = orig;
  }
  assert.equal(calls, 0);
  const skipLogs = logs.filter((l) => l.includes("t-gated skip: outside baseball season"));
  assert.equal(skipLogs.length, 2, "one line per UTC day");
  const job = listJobs().find((j) => j.name === "t-gated")!;
  assert.equal(job.skippedGated, 4);
  assert.equal(job.runs, 0);
  assert.match(job.schedule, /\(baseball season\)$/);

  // In season the same job runs.
  assert.equal((await runJobNow("t-gated", "scheduled", Date.parse("2026-10-03T12:00:00Z"))).status, "ok");
  // An admin run is never gated.
  assert.equal((await runJobNow("t-gated", "admin", winter)).status, "ok");
  assert.equal(calls, 2);
});

test("timeout keeps the job marked running until the real work settles (W-11)", async () => {
  let release!: () => void;
  const work = new Promise<void>((r) => { release = r; });
  let calls = 0;
  registerJob({ name: "t-timeout-overlap", cron: NEVER, timeoutMs: 20, run: async () => { calls++; await work; } });
  const first = await runJobNow("t-timeout-overlap", "test");
  assert.equal(first.status, "fail");
  // The attempt timed out but is still running: the next tick must not stack on it.
  assert.equal(listJobs().find((j) => j.name === "t-timeout-overlap")?.running, true);
  assert.equal((await runJobNow("t-timeout-overlap", "test")).status, "skipped");
  assert.equal(calls, 1);
  release();
  await wait(10);
  assert.equal(listJobs().find((j) => j.name === "t-timeout-overlap")?.running, false);
  release();
  assert.equal((await runJobNow("t-timeout-overlap", "test")).status, "ok");
  assert.equal(calls, 2);
});

test("bootJitterMs is deterministic, inside the span, and spreads names apart", () => {
  const a = bootJitterMs("admin-stripe-warm", 20_000);
  assert.equal(a, bootJitterMs("admin-stripe-warm", 20_000));
  assert.ok(a >= 0 && a <= 20_000);
  assert.notEqual(a, bootJitterMs("player-news-mlb", 20_000));
  assert.equal(bootJitterMs("x", 0), 0);
});
