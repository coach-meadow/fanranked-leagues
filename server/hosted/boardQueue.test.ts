import { test } from "node:test";
import assert from "node:assert/strict";
import { boardQueueIds, QUEUE_MAX } from "./boardQueue";

test("a board becomes a queue in the board's order, keeping only players this draft can take", () => {
  const inPool = new Set(["a", "c", "d"]);
  assert.deepEqual(boardQueueIds(["a", "b", "c", "e", "d"], (id) => inPool.has(id)), { ids: ["a", "c", "d"], outside: 2 });
});

test("the queue stops at its cap; players past it are neither queued nor counted as outside the pool", () => {
  const board = Array.from({ length: QUEUE_MAX + 50 }, (_, i) => `p${i}`);
  const { ids, outside } = boardQueueIds(board, () => true);
  assert.equal(ids.length, QUEUE_MAX);
  assert.equal(ids[0], "p0");
  assert.equal(ids[QUEUE_MAX - 1], `p${QUEUE_MAX - 1}`);
  assert.equal(outside, 0);
});

test("an empty board, or one with nobody in the pool, makes an empty queue", () => {
  assert.deepEqual(boardQueueIds([], () => true), { ids: [], outside: 0 });
  assert.deepEqual(boardQueueIds(["x", "y"], () => false), { ids: [], outside: 2 });
});
