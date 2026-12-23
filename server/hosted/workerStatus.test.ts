/**
 * Worker health (WP5): the in-memory status map, stale detection, the backoff
 * window, the stale alert (once per incident, cleared on recovery), and the
 * workerTick wrapper: a throwing tick leaves the map updated and the other
 * workers untouched, a tick that cannot get the lock records nothing, a
 * missing table backs off and retries after the window.
 */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  MISSING_TABLE_BACKOFF_MS,
  STALE_INTERVALS,
  checkStaleWorkers,
  inBackoff,
  isMissingTableError,
  isStale,
  recordTick,
  registerWorker,
  resetWorkerStatuses,
  setBackoff,
  staleLine,
  workerStatus,
  workerStatuses,
} from "./workerStatus";
import { workerTick } from "./tick";
import { setJobLockProvider, type JobLockProvider } from "../jobs/registry";

const T0 = Date.UTC(2026, 9, 3, 12, 0, 0);
const MIN = 60_000;

beforeEach(() => resetWorkerStatuses());
afterEach(() => setJobLockProvider(null));

// ── the map ──────────────────────────────────────────────────────────────────

test("recordTick: an OK tick stamps lastTickAt and lastOkAt; a failure keeps the streak and the message", () => {
  registerWorker("a", 5 * MIN, T0);
  recordTick("a", true, undefined, T0 + MIN);
  let s = workerStatus("a")!;
  assert.equal(s.lastTickAt, T0 + MIN);
  assert.equal(s.lastOkAt, T0 + MIN);
  assert.equal(s.consecutiveErrors, 0);

  recordTick("a", false, new Error("boom"), T0 + 2 * MIN);
  recordTick("a", false, "plain string", T0 + 3 * MIN);
  s = workerStatus("a")!;
  assert.equal(s.lastTickAt, T0 + 3 * MIN);
  assert.equal(s.lastOkAt, T0 + MIN, "a failed tick never moves lastOkAt");
  assert.equal(s.consecutiveErrors, 2);
  assert.equal(s.lastError, "plain string");
  assert.equal(s.lastErrorAt, T0 + 3 * MIN);

  recordTick("a", true, undefined, T0 + 4 * MIN);
  s = workerStatus("a")!;
  assert.equal(s.consecutiveErrors, 0, "recovery clears the streak");
  assert.equal(s.lastError, "plain string", "the last error stays readable after recovery");
});

test("workerStatuses: sorted by name, every field plus the computed stale flag", () => {
  registerWorker("zeta", MIN, T0);
  registerWorker("alpha", MIN, T0);
  recordTick("alpha", true, undefined, T0);
  const list = workerStatuses(T0 + 30_000);
  assert.deepEqual(list.map((s) => s.name), ["alpha", "zeta"]);
  assert.deepEqual(Object.keys(list[0]).sort(), [
    "backoffUntil", "consecutiveErrors", "intervalMs", "lastError", "lastErrorAt", "lastOkAt", "lastTickAt", "name", "stale", "staleAlertedAt", "startedAt",
  ]);
  assert.equal(list[0].stale, false);
});

// ── stale detection ──────────────────────────────────────────────────────────

test("isStale: more than STALE_INTERVALS intervals since the last OK (or since registration when it never ticked)", () => {
  const s = registerWorker("w", MIN, T0);
  assert.equal(STALE_INTERVALS, 3);
  assert.equal(isStale(s, T0 + 3 * MIN), false, "exactly three intervals is still fine");
  assert.equal(isStale(s, T0 + 3 * MIN + 1), true, "never ticked: measured from registration");
  recordTick("w", true, undefined, T0 + 10 * MIN);
  assert.equal(isStale(s, T0 + 12 * MIN), false);
  assert.equal(isStale(s, T0 + 13 * MIN + 1), true);
  recordTick("w", false, new Error("x"), T0 + 13 * MIN);
  assert.equal(isStale(s, T0 + 13 * MIN + 1), true, "failed ticks do not count as alive");
});

test("isStale: a worker with no known cadence is never stale", () => {
  recordTick("unregistered", true, undefined, T0);
  const s = workerStatus("unregistered")!;
  assert.equal(s.intervalMs, 0);
  assert.equal(isStale(s, T0 + 365 * 24 * 60 * MIN), false);
});

// ── backoff ──────────────────────────────────────────────────────────────────

test("backoff window: inBackoff inside, not at or after the end; an OK tick clears it", () => {
  registerWorker("b", MIN, T0);
  setBackoff("b", T0 + MISSING_TABLE_BACKOFF_MS, T0);
  assert.equal(inBackoff("b", T0), true);
  assert.equal(inBackoff("b", T0 + MISSING_TABLE_BACKOFF_MS - 1), true);
  assert.equal(inBackoff("b", T0 + MISSING_TABLE_BACKOFF_MS), false);
  setBackoff("b", T0 + MISSING_TABLE_BACKOFF_MS, T0);
  recordTick("b", true, undefined, T0 + 1);
  assert.equal(workerStatus("b")!.backoffUntil, null);
  assert.equal(inBackoff("b", T0 + 2), false);
  assert.equal(inBackoff("never-registered", T0), false);
});

test("isMissingTableError: the Postgres message, drizzle's wrapped form, and nothing else", () => {
  assert.equal(isMissingTableError(new Error('relation "hosted_daily_picks" does not exist')), true);
  assert.equal(isMissingTableError(Object.assign(new Error("Failed query: select ..."), { cause: new Error('relation "x" does not exist') })), true);
  assert.equal(isMissingTableError(new Error("connection terminated")), false);
  assert.equal(isMissingTableError(null), false);
});

// ── stale alert ──────────────────────────────────────────────────────────────

test("checkStaleWorkers: one email per incident to every admin, stamped; cleared when the worker recovers; mails again next time", async () => {
  registerWorker("notifySender", 20_000, T0);
  registerWorker("funWorker", 5 * MIN, T0);
  recordTick("notifySender", true, undefined, T0);
  recordTick("funWorker", false, new Error('relation "hosted_daily_picks" does not exist'), T0);
  const sent: { to: string[]; subject: string; text: string }[] = [];
  const deps = { adminEmails: ["jd@example.com", "ops@example.com"], send: async (m: { to: string[]; subject: string; text: string }) => { sent.push(m); } };

  // The sender runs this check from its own 20-second tick, so it is always fresh here.
  const check = async (nowMs: number) => { recordTick("notifySender", true, undefined, nowMs); return checkStaleWorkers(nowMs, deps); };

  // Not yet stale: nothing.
  let r = await check(T0 + 10 * MIN);
  assert.deepEqual(r, { alerted: [], recovered: [] });
  assert.equal(sent.length, 0);

  // Fun worker crosses three intervals (15 min).
  r = await check(T0 + 15 * MIN + 1);
  assert.deepEqual(r.alerted, ["funWorker"]);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ["jd@example.com", "ops@example.com"]);
  assert.equal(sent[0].subject, "Worker stale: funWorker");
  assert.match(sent[0].text, /^Worker stale: funWorker, last OK never, last error relation "hosted_daily_picks" does not exist/);
  assert.equal(workerStatus("funWorker")!.staleAlertedAt, T0 + 15 * MIN + 1);

  // Still stale on the next tick: no second email.
  r = await check(T0 + 16 * MIN);
  assert.deepEqual(r.alerted, []);
  assert.equal(sent.length, 1);

  // Recovery clears the stamp.
  recordTick("funWorker", true, undefined, T0 + 17 * MIN);
  r = await check(T0 + 17 * MIN + 1);
  assert.deepEqual(r, { alerted: [], recovered: ["funWorker"] });
  assert.equal(workerStatus("funWorker")!.staleAlertedAt, null);

  // A new incident mails again, and the line shows the real last OK time.
  r = await check(T0 + 40 * MIN);
  assert.deepEqual(r.alerted, ["funWorker"]);
  assert.equal(sent.length, 2);
  assert.match(sent[1].text, new RegExp(`last OK ${new Date(T0 + 17 * MIN).toISOString()}`));
});

test("checkStaleWorkers: several workers stale at once share one email; a failing send still stamps (no 20-second retry storm)", async () => {
  registerWorker("a", MIN, T0);
  registerWorker("b", MIN, T0);
  registerWorker("c", MIN, T0);
  recordTick("c", true, undefined, T0 + 5 * MIN);
  let calls = 0;
  const deps = { adminEmails: ["jd@example.com"], send: async () => { calls++; throw new Error("Resend down"); } };
  const r = await checkStaleWorkers(T0 + 5 * MIN, deps);
  assert.deepEqual(r.alerted, ["a", "b"]);
  assert.equal(calls, 1);
  assert.ok(workerStatus("a")!.staleAlertedAt);
  const again = await checkStaleWorkers(T0 + 5 * MIN + 20_000, deps);
  assert.deepEqual(again.alerted, []);
  assert.equal(calls, 1);
});

test("checkStaleWorkers: no admin list, no email, but the stamp still marks the incident", async () => {
  registerWorker("a", MIN, T0);
  let calls = 0;
  const r = await checkStaleWorkers(T0 + 5 * MIN, { adminEmails: [], send: async () => { calls++; } });
  assert.deepEqual(r.alerted, ["a"]);
  assert.equal(calls, 0);
  assert.equal(staleLine(workerStatus("a")!), "Worker stale: a, last OK never, last error none");
});

// ── workerTick: the wrapper every hosted worker runs through ─────────────────

test("workerTick: a tick that throws updates its own status and leaves the other workers' ticks and statuses alone", async () => {
  let now = T0;
  const clock = () => now;
  let goodRuns = 0;
  const good = workerTick("good", MIN, async () => { goodRuns++; }, { now: clock });
  const bad = workerTick("bad", MIN, async () => { throw new Error("connection terminated"); }, { now: clock });

  await good(); await bad();
  now += 1000;
  await bad(); await good();

  assert.equal(goodRuns, 2);
  const g = workerStatus("good")!;
  assert.equal(g.consecutiveErrors, 0);
  assert.equal(g.lastOkAt, T0 + 1000);
  assert.equal(g.lastError, null);
  const b = workerStatus("bad")!;
  assert.equal(b.consecutiveErrors, 2);
  assert.equal(b.lastOkAt, null);
  assert.equal(b.lastError, "connection terminated");
  assert.equal(b.backoffUntil, null, "an ordinary error does not back off; the next tick runs");
});

test("workerTick: a missing table backs off 15 minutes (a tick inside the window is skipped and records nothing) and retries after it, for as long as it fails", async () => {
  let now = T0;
  let runs = 0;
  let present = false;
  const tick = workerTick("fun", 5 * MIN, async () => {
    runs++;
    if (!present) throw new Error('relation "hosted_daily_picks" does not exist');
  }, { now: () => now, label: "hosted-fun" });

  await tick();
  let s = workerStatus("fun")!;
  assert.equal(runs, 1);
  assert.equal(s.consecutiveErrors, 1);
  assert.equal(s.backoffUntil, T0 + MISSING_TABLE_BACKOFF_MS);
  assert.equal(s.lastTickAt, T0);

  now = T0 + 5 * MIN; await tick();
  now = T0 + 10 * MIN; await tick();
  s = workerStatus("fun")!;
  assert.equal(runs, 1, "ticks inside the window never run the body");
  assert.equal(s.lastTickAt, T0, "and record nothing");
  assert.equal(s.consecutiveErrors, 1);

  // Window over, still failing: one more try, a fresh window.
  now = T0 + MISSING_TABLE_BACKOFF_MS; await tick();
  s = workerStatus("fun")!;
  assert.equal(runs, 2);
  assert.equal(s.consecutiveErrors, 2);
  assert.equal(s.backoffUntil, now + MISSING_TABLE_BACKOFF_MS);

  // Migration applied: the next try after the window succeeds and clears the backoff.
  present = true;
  now += MISSING_TABLE_BACKOFF_MS; await tick();
  s = workerStatus("fun")!;
  assert.equal(runs, 3);
  assert.equal(s.consecutiveErrors, 0);
  assert.equal(s.backoffUntil, null);
  assert.equal(s.lastOkAt, now);
});

test("workerTick: a tick that cannot get the cross-instance lock is a no-op and records nothing; the lock is keyed by worker name and released after the tick", async () => {
  const held = new Set<string>(["worker:taken"]);
  const log: string[] = [];
  const provider: JobLockProvider = {
    async tryAcquire(key) { log.push(`try ${key}`); return !held.has(key); },
    async release(key) { log.push(`release ${key}`); },
  };
  setJobLockProvider(provider);
  let runs = 0;
  const taken = workerTick("taken", MIN, async () => { runs++; }, { now: () => T0 });
  const free = workerTick("free", MIN, async () => { runs++; }, { now: () => T0 });

  await taken();
  assert.equal(runs, 0);
  assert.equal(workerStatus("taken")!.lastTickAt, null);
  assert.deepEqual(log, ["try worker:taken"]);

  await free();
  assert.equal(runs, 1);
  assert.equal(workerStatus("free")!.lastOkAt, T0);
  assert.deepEqual(log, ["try worker:taken", "try worker:free", "release worker:free"]);
});

test("workerTick: shouldRun false skips the lock and the body but keeps the heartbeat; true runs the tick as before", async () => {
  const log: string[] = [];
  setJobLockProvider({ async tryAcquire(key) { log.push(`try ${key}`); return true; }, async release(key) { log.push(`release ${key}`); } });
  let live = false;
  let runs = 0;
  let now = T0;
  const tick = workerTick("fast", 1_000, async () => { runs++; }, { now: () => now, shouldRun: () => live });

  await tick();
  assert.equal(runs, 0);
  assert.deepEqual(log, [], "an idle tick takes no lock (no query)");
  assert.equal(workerStatus("fast")!.lastOkAt, T0, "an idle tick is an OK heartbeat, so the worker never reads stale");

  // The live flag flips (the 5-second tick saw an active draft): the very next tick locks and runs.
  live = true; now = T0 + 1_000;
  await tick();
  assert.equal(runs, 1);
  assert.deepEqual(log, ["try worker:fast", "release worker:fast"]);
  assert.equal(workerStatus("fast")!.lastOkAt, T0 + 1_000);

  // Back to idle: no lock again.
  live = false; now = T0 + 2_000;
  await tick();
  assert.equal(runs, 1);
  assert.equal(log.length, 2);
});

test("workerTick: a tick inside a backoff window is skipped before shouldRun is asked", async () => {
  let asked = 0;
  const tick = workerTick("gated", MIN, async () => {}, { now: () => T0, shouldRun: () => { asked++; return false; } });
  setBackoff("gated", T0 + MIN, T0);
  await tick();
  assert.equal(asked, 0);
  assert.equal(workerStatus("gated")!.lastOkAt, null, "the backoff stays in place");
  assert.equal(workerStatus("gated")!.backoffUntil, T0 + MIN);
});

test("workerTick: a lock store that errors fails open (the tick runs, as before the guard)", async () => {
  setJobLockProvider({ async tryAcquire() { throw new Error("pooler full"); }, async release() {} });
  let runs = 0;
  const tick = workerTick("open", MIN, async () => { runs++; }, { now: () => T0 });
  await tick();
  assert.equal(runs, 1);
  assert.equal(workerStatus("open")!.lastOkAt, T0);
});
