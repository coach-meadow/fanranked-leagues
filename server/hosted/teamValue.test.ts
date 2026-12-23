import { test } from "node:test";
import assert from "node:assert/strict";
import { teamDollars, averageAge } from "./teamValue";
import type { PlayerValue } from "./playerValues";

const pv = (dollars: number, kind: "H" | "P"): PlayerValue => ({ dollars, rate: null, net: null, rank: 1, rateRank: null, kind });

test("team dollars add each roster's players, split hitters and pitchers, and rank the teams", () => {
  const values = new Map<string, PlayerValue>([["h1", pv(30.4, "H")], ["h2", pv(-2, "H")], ["p1", pv(12.2, "P")], ["h3", pv(50, "H")]]);
  const rows = [
    { franchiseId: "A", playerId: "h1" }, { franchiseId: "A", playerId: "h2" }, { franchiseId: "A", playerId: "p1" }, { franchiseId: "A", playerId: "unpriced" },
    { franchiseId: "B", playerId: "h3" },
    { franchiseId: "C", playerId: "unpriced2" },
  ];
  const out = teamDollars(values, rows);
  assert.deepEqual(out.map((t) => [t.franchiseId, t.total, t.hitters, t.pitchers, t.rank]), [["B", 50, 50, 0, 1], ["A", 41, 28, 12, 2], ["C", 0, 0, 0, 3]]);
});

test("teams with the same total share the better rank", () => {
  const values = new Map<string, PlayerValue>([["x", pv(10, "H")], ["y", pv(10, "P")], ["z", pv(5, "H")]]);
  const out = teamDollars(values, [{ franchiseId: "A", playerId: "x" }, { franchiseId: "B", playerId: "y" }, { franchiseId: "C", playerId: "z" }]);
  assert.deepEqual(out.map((t) => t.rank), [1, 1, 3]);
});

test("average age skips unknown ages and rounds to one decimal", () => {
  assert.equal(averageAge([27, 28, null, 0, 30]), 28.3);
  assert.equal(averageAge([null]), null);
});
