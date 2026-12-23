/**
 * stampedRead: one load while the stamp reads the same, a fresh load when it moves or the value is too old, one load
 * shared by callers at the same moment, and a failed load is not kept.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { stampedRead } from "./stampedRead";

function harness(maxAgeMs = 60_000) {
  const state = { stamp: "a", loads: 0, stamps: 0, clock: 1_000 };
  const shared = stampedRead({
    stamp: async () => { state.stamps++; return state.stamp; },
    load: async () => ({ n: ++state.loads }),
    maxAgeMs,
    now: () => state.clock,
  });
  return { state, shared };
}

test("the same stamp: loaded once, the same value handed out, the stamp asked every time", async () => {
  const { state, shared } = harness();
  const first = await shared.read();
  const second = await shared.read();
  assert.equal(first, second);
  assert.equal(state.loads, 1);
  assert.equal(state.stamps, 2);
});

test("a moved stamp loads again", async () => {
  const { state, shared } = harness();
  await shared.read();
  state.stamp = "b";
  assert.deepEqual(await shared.read(), { n: 2 });
  assert.deepEqual(await shared.read(), { n: 2 });
  assert.equal(state.loads, 2);
});

test("a value older than the limit loads again, though the stamp reads the same", async () => {
  const { state, shared } = harness(60_000);
  await shared.read();
  state.clock += 59_999;
  await shared.read();
  assert.equal(state.loads, 1);
  state.clock += 1;
  await shared.read();
  assert.equal(state.loads, 2);
});

test("callers at the same moment share one load", async () => {
  const { state, shared } = harness();
  const [a, b, c] = await Promise.all([shared.read(), shared.read(), shared.read()]);
  assert.equal(state.loads, 1);
  assert.equal(a, b);
  assert.equal(b, c);
});

test("a failed load reaches the caller and is not kept", async () => {
  let fail = true;
  let loads = 0;
  const shared = stampedRead({
    stamp: async () => "a",
    load: async () => { loads++; if (fail) throw new Error("down"); return "rows"; },
    maxAgeMs: 60_000,
  });
  await assert.rejects(shared.read(), /down/);
  fail = false;
  assert.equal(await shared.read(), "rows");
  assert.equal(loads, 2);
});

test("clear: the next read loads", async () => {
  const { state, shared } = harness();
  await shared.read();
  shared.clear();
  await shared.read();
  assert.equal(state.loads, 2);
});
