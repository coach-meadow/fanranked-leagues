/**
 * Worker health (WP5) for the fun worker: a tick that fails because a table is
 * missing (migration unapplied) backs off 15 minutes instead of switching the
 * worker off for good; a tick inside the window is skipped; the status map
 * carries the error. Drives the registered ticks directly, never setInterval.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { registerFunWorker, tickStep } from "./funWorker";
import { MISSING_TABLE_BACKOFF_MS, resetWorkerStatuses, workerStatus } from "../workerStatus";
import { plugInSideGames } from "../games";

plugInSideGames();

afterEach(() => resetWorkerStatuses());

/** A database whose every call fails the way Postgres does before a migration is applied. */
function missingTableDb(table: string) {
  const fail = () => { throw new Error(`relation "${table}" does not exist`); };
  return new Proxy({}, { get: () => fail }) as any;
}

test("tickStep: a missing table propagates (so the backoff applies); any other failure is swallowed into the step's fallback", async () => {
  const failed: string[] = [];
  await assert.rejects(
    tickStep("locks", failed, async () => { throw new Error('relation "hosted_daily_picks" does not exist'); }, 0),
    /does not exist/,
  );
  assert.deepEqual(failed, []);
  const v = await tickStep("locks", failed, async () => { throw new Error("statsapi 503"); }, 7);
  assert.equal(v, 7);
  assert.deepEqual(failed, ["locks"]);
});
