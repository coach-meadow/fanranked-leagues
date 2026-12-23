import { test } from "node:test";
import assert from "node:assert/strict";
import { keepWhileBuilding } from "./buildingQuery";

test("keepWhileBuilding: a building answer keeps the data on screen, marked refreshing", () => {
  const old = { trades: [1, 2], building: false };
  const kept = keepWhileBuilding(old, { building: true, message: "Pricing" }) as any;
  assert.deepEqual(kept.trades, [1, 2]);
  assert.equal(kept.refreshing, true);
  assert.equal(kept.building, false);
  // Already marked: the same object comes back, so nothing re-renders.
  assert.equal(keepWhileBuilding(kept, { building: true }), kept);
});

test("keepWhileBuilding: a first building answer and a real answer pass through", () => {
  assert.deepEqual(keepWhileBuilding(undefined, { building: true }), { building: true });
  assert.deepEqual(keepWhileBuilding({ building: true }, { building: true, message: "x" }), { building: true, message: "x" });
  const fresh = { trades: [3] };
  assert.deepEqual(keepWhileBuilding({ trades: [1], refreshing: true }, fresh), fresh);
});
