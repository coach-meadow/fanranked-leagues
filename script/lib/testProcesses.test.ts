import assert from "node:assert/strict";
import test from "node:test";
import { lanes, needsOwnProcess, shardOf } from "./testProcesses";

test("a file that mocks a module, or asks for it, gets a process of its own", () => {
  assert.equal(needsOwnProcess('mock.module("../db", { namedExports: {} });'), true);
  assert.equal(needsOwnProcess("// test-isolation: own-process (sets globalThis.fetch)"), true);
  assert.equal(needsOwnProcess('process.env.ADMIN_EMAILS = "boss@fanranked.test";'), true);
  assert.equal(needsOwnProcess('process.env["TZ"] ??= "UTC";'), true);
  assert.equal(needsOwnProcess("delete process.env.STRIPE_KEY;"), true);
  assert.equal(needsOwnProcess("globalThis.fetch = fakeFetch;"), true);
  assert.equal(needsOwnProcess("(globalThis as { window?: unknown }).window = fakeWindow;"), true);
  assert.equal(needsOwnProcess("(globalThis as any).localStorage = store;"), true);
  assert.equal(needsOwnProcess('globalThis["navigator"] = nav;'), true);
  assert.equal(needsOwnProcess("Object.assign(globalThis, { window });"), true);
  assert.equal(needsOwnProcess('import { x } from "./x";\ntest("x", () => {});'), false);
  // Reading is fine, and so is a comparison.
  assert.equal(needsOwnProcess('if (process.env.CI === "true") skip();'), false);
  assert.equal(needsOwnProcess("assert.ok(globalThis.window == null);"), false);
  assert.equal(needsOwnProcess("const myglobal = { x: 1 }; myglobal.x = 2;"), false);
});

test("the parts of a split run cover every file once, slow ones spread across them", () => {
  const files = Array.from({ length: 10 }, (_, i) => `f${i}`);
  const parts = [1, 2, 3].map((k) => shardOf(files, `${k}/3`));
  assert.deepEqual(parts[0], ["f0", "f3", "f6", "f9"]);
  assert.deepEqual(parts.flat().sort(), [...files].sort());
  assert.deepEqual(shardOf(files, null), files);
});

test("a split by weight gives every part about the same work, and every file goes to one part", () => {
  const seconds: Record<string, number> = { slow: 60, big: 30, mid: 20 };
  const files = ["a", "slow", "b", "big", "c", "mid", ...Array.from({ length: 70 }, (_, i) => `f${i}`)];
  const weigh = (f: string) => seconds[f] ?? 1;
  const parts = [1, 2, 3].map((k) => shardOf(files, `${k}/3`, weigh));
  assert.deepEqual(parts.map((p) => p.reduce((sum, f) => sum + weigh(f), 0)), [61, 61, 61]);
  assert.deepEqual(parts.flat().sort(), [...files].sort());
  // More parts than files leaves some with nothing to run.
  assert.deepEqual([1, 2, 3].map((k) => shardOf(["x", "y"], `${k}/3`, weigh)), [["x"], ["y"], []]);
});

test("lanes run side by side, each a series of runs no longer than the cap", () => {
  const files = Array.from({ length: 7 }, (_, i) => i);
  assert.deepEqual(lanes(files, 2, 3), [
    [[0, 2, 4], [6]],
    [[1, 3, 5]],
  ]);
  assert.deepEqual(lanes([1], 4, 3), [[[1]]]);
  assert.deepEqual(lanes([], 2, 3), []);
});
