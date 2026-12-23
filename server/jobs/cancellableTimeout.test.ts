import { test } from "node:test";
import assert from "node:assert/strict";
import { withCancellableTimeout } from "./registry";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("withCancellableTimeout: a fast run resolves and is never aborted", async () => {
  let seen: AbortSignal | undefined;
  const v = await withCancellableTimeout(async (signal) => { seen = signal; return 7; }, 50, "fast");
  assert.equal(v, 7);
  await wait(70);
  assert.equal(seen?.aborted, false);
});

test("withCancellableTimeout: a rejection before the deadline passes through", async () => {
  await assert.rejects(withCancellableTimeout(async () => { throw new Error("parse failed"); }, 50, "x"), /parse failed/);
});

test("withCancellableTimeout: on timeout the run is aborted and the error waits for it to wind down", async () => {
  const events: string[] = [];
  const p = withCancellableTimeout((signal) => new Promise<number>((_, reject) => {
    signal.addEventListener("abort", () => {
      events.push("aborted");
      // The attempt takes a moment to close its page and record its job.
      setTimeout(() => { events.push("wound down"); reject(signal.reason); }, 30);
    });
  }), 20, "slow scrape");
  await assert.rejects(p, /Timed out after 0\.02s: slow scrape/);
  assert.deepEqual(events, ["aborted", "wound down"]);
});

test("withCancellableTimeout: a run that ignores the signal is only waited on for settleMs", async () => {
  const started = Date.now();
  await assert.rejects(withCancellableTimeout(() => new Promise<void>(() => {}), 10, "stuck", 40), /Timed out/);
  const took = Date.now() - started;
  assert.ok(took >= 45 && took < 1_000, `took ${took}ms`);
});
