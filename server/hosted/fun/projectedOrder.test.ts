import { test } from "node:test";
import assert from "node:assert/strict";
import { orderByProjection } from "./projectedOrder";

test("orderByProjection: highest projected points first, ties keep the pool's order, unprojected players last", () => {
  const ids = ["a", "b", "c", "d", "e"];
  const pts = new Map([["b", 10], ["c", 30], ["d", 10], ["a", 0]]);
  assert.deepEqual(orderByProjection(ids, pts), ["c", "b", "d", "a", "e"]);
});

test("orderByProjection: no projections leaves the order alone", () => {
  assert.deepEqual(orderByProjection(["x", "y"], new Map()), ["x", "y"]);
});
