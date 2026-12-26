import { test } from "node:test";
import assert from "node:assert/strict";
import { warmInOrder } from "./warmInOrder";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
/** Parts that finish when told to, and what has been asked for. */
function parts(n: number) {
  const asked: number[] = [];
  const finish: (() => void)[] = [];
  const list = Array.from({ length: n }, (_, k) => ({ preload: () => { asked.push(k); return new Promise<void>((ok, no) => { finish[k] = k === 1 ? () => no(new Error("offline")) : ok; }); } }));
  return { list, asked, finish };
}
const soon = (fn: () => void) => { const h = setTimeout(fn, 0); return () => clearTimeout(h); };

test("one part at a time, in order, past one that fails", async () => {
  const p = parts(3);
  const w = warmInOrder(p.list, soon);
  await tick(5);
  assert.deepEqual(p.asked, [0], "the second waits for the first to arrive");
  p.finish[0](); await tick(5);
  p.finish[1](); await tick(5);
  assert.deepEqual(p.asked, [0, 1, 2]);
  w.stop();
});

test("a tap starts nothing and holds the rest, then the warm-up goes on, never two at once", async () => {
  const p = parts(4);
  const w = warmInOrder(p.list, soon, 40);
  await tick(5);
  w.hold();
  p.finish[0](); await tick(15);
  assert.deepEqual(p.asked, [0]);
  await tick(50);
  assert.deepEqual(p.asked, [0, 1]);
  w.hold(); await tick(60);
  assert.deepEqual(p.asked, [0, 1], "the hold ends while the second is still on its way: the third still waits for it");
  p.finish[1](); await tick(5);
  assert.deepEqual(p.asked, [0, 1, 2]);
  w.stop(); p.finish[2](); await tick(5);
  assert.deepEqual(p.asked, [0, 1, 2], "the page left");
});
