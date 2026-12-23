import { test } from "node:test";
import assert from "node:assert/strict";
import { rankTrendRows } from "./rankTrend";

test("rank trend: the latest rank, the move over a week of snapshots, best first and unranked last", () => {
  const teams = [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }];
  const rows = rankTrendRows(teams, {
    a: [3, 3, 3, 3, 3, 3, 3, 2, 1], // nine days: the week back is index 1 (3), now 1
    b: [1, 2, null],                // short: compares with the first day; the last rank on record is 2
  });
  assert.deepEqual(rows.map((r) => r.id), ["a", "b", "c"]);
  assert.equal(rows[0].last, 1); assert.equal(rows[0].delta, 2);
  assert.equal(rows[1].last, 2); assert.equal(rows[1].delta, -1);
  assert.deepEqual(rows[2], { id: "c", name: "C", ranks: [], last: null, delta: null });
});
