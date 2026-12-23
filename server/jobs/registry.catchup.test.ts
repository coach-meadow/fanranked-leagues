import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  registerJob,
  stopAllJobs,
  listJobs,
  seasonGate,
  setJobLockProvider,
  setRunRecorder,
  catchUpDecision,
  catchUpWindowMs,
  runBootCatchUp,
  jobTickKey,
  bootJitterMs,
  CATCH_UP_SPREAD_MS,
  CATCH_UP_RETRY_MS,
  type RunRecorder,
} from "./registry";

const at = (iso: string) => Date.parse(iso);
const HOUR = 3_600_000;
const DAILY = "0 8 * * *";

afterEach(() => {
  stopAllJobs();
  setJobLockProvider(null);
  setRunRecorder(null);
});

/** Collect scheduled callbacks instead of waiting on timers. */
function manualClock() {
  const queue: { fn: () => void; ms: number }[] = [];
  return { queue, schedule: (fn: () => void, ms: number) => { queue.push({ fn, ms }); } };
}

const flush = () => new Promise((r) => setTimeout(r, 5));

test("catchUpDecision: ran after the fire -> skip; no run -> run; older run -> run", () => {
  const now = at("2026-10-03T08:20:00Z");
  const fire = at("2026-10-03T08:00:00Z");
  assert.deepEqual(catchUpDecision({ cron: DAILY }, fire + 1_000, now), { run: false, why: "ran" });
  assert.deepEqual(catchUpDecision({ cron: DAILY }, fire, now), { run: false, why: "ran" });
  assert.deepEqual(catchUpDecision({ cron: DAILY }, null, now), { run: true, fireMs: fire });
  // Yesterday's success does not cover today's fire.
  assert.deepEqual(catchUpDecision({ cron: DAILY }, fire - 24 * HOUR, now), { run: true, fireMs: fire });
});

test("catchUpDecision: the deploy at 07:59:50 that skipped league-sync-daily is caught up on the next boot", () => {
  // Booted 08:01: the 08:00 tick never fired in this process.
  const d = catchUpDecision({ cron: DAILY }, at("2026-10-02T08:00:01Z"), at("2026-10-03T08:01:00Z"));
  assert.deepEqual(d, { run: true, fireMs: at("2026-10-03T08:00:00Z") });
});

test("catchUpDecision: a fire older than the window waits for its next fire", () => {
  // 20 h cap for a daily job: 08:00 + 20 h = 04:00 next day.
  assert.equal(catchUpDecision({ cron: DAILY }, null, at("2026-10-04T03:59:00Z")).run, true);
  assert.deepEqual(catchUpDecision({ cron: DAILY }, null, at("2026-10-04T04:01:00Z")), { run: false, why: "last fire is outside the catch-up window" });
  assert.equal(catchUpWindowMs(24 * HOUR), 20 * HOUR);
  assert.equal(catchUpWindowMs(6 * HOUR), 6 * HOUR);
  assert.equal(catchUpWindowMs(7 * 24 * HOUR), 7 * 24 * HOUR);
});

test("catchUpDecision: season-gated jobs are skipped when the gate was closed at the fire", () => {
  const winter = at("2026-12-10T08:30:00Z");
  assert.deepEqual(catchUpDecision({ cron: DAILY, when: seasonGate("baseball") }, null, winter), { run: false, why: "outside baseball season" });
  assert.equal(catchUpDecision({ cron: DAILY, when: seasonGate("baseball") }, null, at("2026-10-03T08:30:00Z")).run, true);
});

test("catchUpDecision: no cron or an unreadable cron is never caught up", () => {
  assert.equal(catchUpDecision({}, null, Date.now()).run, false);
  assert.equal(catchUpDecision({ cron: "0 8 L * *" }, null, Date.now()).run, false);
});

test("runBootCatchUp: one history read, only due catchUp jobs run, with the missed tick and spread delays", async () => {
  const now = at("2026-10-03T08:20:00Z");
  const ran: string[] = [];
  const NEVER_FIRES_TODAY = "0 0 1 1 *";
  registerJob({ name: "c-missed", cron: DAILY, catchUp: true, run: () => { ran.push("c-missed"); } });
  registerJob({ name: "c-failed-only", cron: DAILY, catchUp: true, run: () => { ran.push("c-failed-only"); } });
  registerJob({ name: "c-done", cron: DAILY, catchUp: true, run: () => { ran.push("c-done"); } });
  registerJob({ name: "c-not-opted", cron: DAILY, run: () => { ran.push("c-not-opted"); } });
  registerJob({ name: "c-yearly", cron: NEVER_FIRES_TODAY, catchUp: true, run: () => { ran.push("c-yearly"); } });

  const reads: string[][] = [];
  const keys: string[] = [];
  setJobLockProvider({ tryAcquire: async (k) => { keys.push(k); return true; }, release: async () => {} });
  const clock = manualClock();
  const r = await runBootCatchUp({
    nowMs: now,
    schedule: clock.schedule,
    // c-failed-only only has a failed run today, so it is absent from the successful-run map.
    lastSuccessfulStarts: async (names) => { reads.push(names); return new Map([["c-done", at("2026-10-03T08:00:04Z")]]); },
  });
  assert.equal(reads.length, 1, "one query for every opted-in job");
  assert.deepEqual([...reads[0]].sort(), ["c-done", "c-failed-only", "c-missed", "c-yearly"]);
  assert.deepEqual([...r.due].sort(), ["c-failed-only", "c-missed"]);
  assert.deepEqual(clock.queue.map((q) => q.ms).sort(), [bootJitterMs("c-failed-only", CATCH_UP_SPREAD_MS), bootJitterMs("c-missed", CATCH_UP_SPREAD_MS)].sort());
  assert.equal(ran.length, 0, "nothing runs before its delay");

  for (const q of clock.queue.splice(0)) q.fn();
  await flush();
  assert.deepEqual([...ran].sort(), ["c-failed-only", "c-missed"]);
  // The lock key is the missed 08:00 tick, the same one the scheduled run used.
  assert.ok(keys.includes(jobTickKey("c-missed", at("2026-10-03T08:00:00Z"))));
});

test("runBootCatchUp: an unreadable run history skips the catch-up and never throws", async () => {
  let ran = 0;
  registerJob({ name: "c-any", cron: DAILY, catchUp: true, run: () => { ran++; } });
  const clock = manualClock();
  const r = await runBootCatchUp({ nowMs: at("2026-10-03T08:20:00Z"), schedule: clock.schedule, lastSuccessfulStarts: async () => { throw new Error("relation admin_job_runs does not exist"); } });
  assert.deepEqual(r.due, []);
  assert.equal(clock.queue.length, 0);
  assert.equal(ran, 0);
});

test("runBootCatchUp: no catchUp jobs means no query at all", async () => {
  registerJob({ name: "c-plain", cron: DAILY, run: () => {} });
  let reads = 0;
  await runBootCatchUp({ nowMs: at("2026-10-03T08:20:00Z"), lastSuccessfulStarts: async () => { reads++; return new Map(); } });
  assert.equal(reads, 0);
});

test("runBootCatchUp: catch-up runs are recorded with trigger catchup", async () => {
  const rows: Parameters<RunRecorder>[0][] = [];
  setRunRecorder((r) => { rows.push(r); });
  registerJob({ name: "c-rec", cron: DAILY, catchUp: true, run: () => {} });
  const clock = manualClock();
  await runBootCatchUp({ nowMs: at("2026-10-03T08:20:00Z"), schedule: clock.schedule, lastSuccessfulStarts: async () => new Map() });
  clock.queue.splice(0).forEach((q) => q.fn());
  await flush();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].trigger, "catchup");
  assert.equal(rows[0].ok, true);
});

test("runBootCatchUp: a tick held by the old instance is retried later, and dropped once that run succeeded", async () => {
  let ran = 0;
  registerJob({ name: "c-held", cron: DAILY, catchUp: true, run: () => { ran++; } });
  let held = true;
  setJobLockProvider({ tryAcquire: async () => !held, release: async () => {} });
  const clock = manualClock();
  let history = new Map<string, number>();
  await runBootCatchUp({ nowMs: at("2026-10-03T08:20:00Z"), schedule: clock.schedule, lastSuccessfulStarts: async () => history });
  clock.queue.splice(0).forEach((q) => q.fn());
  await flush();
  assert.equal(ran, 0);
  assert.equal(listJobs().find((j) => j.name === "c-held")?.skippedElsewhere, 1);
  // Still held at the first retry: one more retry is queued.
  assert.equal(clock.queue.length, 1);
  assert.equal(clock.queue[0].ms, CATCH_UP_RETRY_MS);
  clock.queue.splice(0).forEach((q) => q.fn());
  await flush();
  assert.equal(ran, 0);
  assert.equal(clock.queue.length, 1);
  // The old instance was killed (lock free, still no success): the last retry runs it.
  held = false;
  clock.queue.splice(0).forEach((q) => q.fn());
  await flush();
  assert.equal(ran, 1);

  // Second case: the old instance finished fine, so the retry sees the success and stands down.
  stopAllJobs();
  ran = 0;
  held = true;
  registerJob({ name: "c-held", cron: DAILY, catchUp: true, run: () => { ran++; } });
  history = new Map();
  await runBootCatchUp({ nowMs: at("2026-10-03T08:20:00Z"), schedule: clock.schedule, lastSuccessfulStarts: async () => history });
  clock.queue.splice(0).forEach((q) => q.fn());
  await flush();
  history = new Map([["c-held", at("2026-10-03T08:00:02Z")]]);
  held = false;
  clock.queue.splice(0).forEach((q) => q.fn());
  await flush();
  assert.equal(ran, 0);
  assert.equal(clock.queue.length, 0);
});
