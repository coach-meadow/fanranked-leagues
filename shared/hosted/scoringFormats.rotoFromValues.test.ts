/**
 * rotoFromValues: rotoStandings' points rule, taking each team's category values as given (a host's own
 * season totals). rotoStandings now runs through it, so it must give rotoStandings' exact board for the values
 * categoryValue works out, and rank given values the same way.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { categoryValue, rotoFromValues, rotoStandings, type StatLine } from "./scoringFormats";

const CATS = ["R", "HR", "SB", "AVG", "W", "SV", "ERA", "WHIP"];
const teams = Array.from({ length: 9 }, (_, i) => {
  const k = (i * 5) % 4;
  const totals: StatLine = { R: 60 + k * 2, HR: 12 + (i % 3), SB: i % 4, AB: 420 + k * 9, H: 105 + k * 3, W: 6 + (i % 2), SV: k, OUTS: i === 3 ? 0 : 310 + k * 7, ER: 41 + k, H_P: 92 + i, BB_P: 28 };
  return { franchiseId: `f${i}`, totals, ...(i === 5 ? { void: ["ERA"] } : {}) };
});

test("rotoFromValues over categoryValue's values is rotoStandings' board", () => {
  const values = teams.map((t) => ({ franchiseId: t.franchiseId, values: Object.fromEntries(CATS.map((c) => [c, t.void?.includes(c) ? null : categoryValue(c, t.totals)])) }));
  assert.deepEqual(rotoFromValues(values, CATS), rotoStandings(teams, CATS));
});

test("given values: best earns N, ties split, lower ERA wins, a missing value ranks last", () => {
  const board = rotoFromValues([
    { franchiseId: "a", values: { AVG: 0.271, ERA: 3.1 } },
    { franchiseId: "b", values: { AVG: 0.271, ERA: 2.8 } },
    { franchiseId: "c", values: { AVG: 0.255 } },
  ], ["AVG", "ERA"]);
  const pts = (cat: string, id: string) => board.categories[cat].find((l) => l.franchiseId === id)?.points;
  assert.equal(pts("AVG", "a"), 2.5);
  assert.equal(pts("AVG", "b"), 2.5);
  assert.equal(pts("AVG", "c"), 1);
  assert.equal(pts("ERA", "b"), 3);
  assert.equal(pts("ERA", "c"), 1);
  assert.deepEqual(board.totals.map((t) => t.franchiseId), ["b", "a", "c"]);
});
