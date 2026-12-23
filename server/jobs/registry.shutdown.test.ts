// Its own file: shutdownJobs is final for the process, so it cannot share one with the other registry tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  registerJob,
  runJobNow,
  setRunRecorder,
  shutdownJobs,
  INTERRUPTED_ERROR,
  INTERRUPTED_RECORD_BUDGET_MS,
  type RunRecorder,
} from "./registry";

test("shutdown writes one failed 'interrupted by shutdown' row per run in flight, within the budget", async () => {
  const rows: Parameters<RunRecorder>[0][] = [];
  setRunRecorder(async (r) => {
    // A wedged database write for one job must not hold shutdown past the budget.
    if (r.name === "s-wedged" && r.error === INTERRUPTED_ERROR) await new Promise((resolve) => setTimeout(resolve, 10_000).unref());
    rows.push(r);
  });
  const NEVER = "0 0 1 1 *";
  let release!: () => void;
  const work = new Promise<void>((r) => { release = r; });
  registerJob({ name: "s-long", cron: NEVER, run: async () => { await work; } });
  registerJob({ name: "s-idle", cron: NEVER, run: async () => {} });
  registerJob({ name: "s-wedged", cron: NEVER, run: async () => { await new Promise(() => {}); } });
  registerJob({ name: "s-done", cron: NEVER, run: async () => {} });
  await runJobNow("s-done", "scheduled");
  assert.equal(rows.length, 1, "the finished run was recorded as usual");

  const inFlight = runJobNow("s-long", "catchup");
  void runJobNow("s-wedged", "scheduled");
  await new Promise((r) => setTimeout(r, 5));

  const t0 = Date.now();
  // shutdownJobs waits on an unref'd budget timer and the wedged write is unref'd too, so without a live handle the
  // event loop drains before the budget fires and node:test cancels the test. A real server has its listener open.
  const keepAlive = setInterval(() => {}, 1000);
  try {
    await shutdownJobs();
  } finally {
    clearInterval(keepAlive);
  }
  assert.ok(Date.now() - t0 < INTERRUPTED_RECORD_BUDGET_MS + 500);
  const interrupted = rows.filter((r) => r.error === INTERRUPTED_ERROR);
  assert.equal(interrupted.length, 1, "s-long only: idle and finished jobs write nothing, and s-wedged's write is still hanging");
  const row = interrupted[0];
  assert.equal(row.name, "s-long");
  assert.equal(row.ok, false);
  assert.equal(row.trigger, "catchup");
  assert.ok(row.finishedAt && row.durationMs !== null && row.durationMs >= 0);
  assert.ok(row.attempts >= 1);

  // If the run then finishes before the process exits, its real outcome is recorded too (the newest outcome wins downstream).
  release();
  await inFlight;
  const real = rows.filter((r) => r.name === "s-long" && r.ok === true);
  assert.equal(real.length, 1);
  assert.equal(real[0].startedAt, row.startedAt);

  // Registration after shutdown is refused, so nothing else can start.
  assert.equal(registerJob({ name: "s-late", cron: NEVER, run: async () => {} }), false);
});
