/** rotoFromValues: rotoStandings' points rule, taking each team's category values as given (a host's own season totals). */
import test from "node:test";
import assert from "node:assert/strict";
import { rotoFromValues, rotoLineValue, rotoStandings, type StatLine } from "./scoringFormats";

test("rotoStandings: a voided category earns a team last place in it", () => {
  const totals: StatLine = { OUTS: 300, ER: 30, H_P: 90, BB_P: 30 };
  const board = rotoStandings([{ franchiseId: "a", totals, void: ["ERA"] }, { franchiseId: "b", totals: { ...totals, ER: 60 } }], ["ERA"]);
  assert.deepEqual(board.categories.ERA.map((l) => [l.franchiseId, l.value == null, l.points]), [["b", false, 2], ["a", true, 1]]);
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

test("NF-3: a best K/BB (strikeouts, no walks) says so on its line, so it still ranks first once JSON drops the Infinity", () => {
  const board = rotoStandings([
    { franchiseId: "a", totals: { K_P: 40, BB_P: 10, OUTS: 90 } },
    { franchiseId: "b", totals: { K_P: 12, BB_P: 0, OUTS: 30 } },
    { franchiseId: "c", totals: { K_P: 30, BB_P: 15, OUTS: 90 } },
  ], ["KBB"]);
  const wire: typeof board = JSON.parse(JSON.stringify(board));
  const b = wire.categories.KBB.find((l) => l.franchiseId === "b")!;
  assert.equal(b.value, null, "the value itself cannot travel, and prints as it always has");
  assert.equal(b.best, true);
  assert.equal(rotoLineValue(b), Infinity);
  assert.equal(rotoLineValue(wire.categories.KBB.find((l) => l.franchiseId === "a")!), 4);
  assert.equal(wire.categories.KBB.find((l) => l.franchiseId === "a")!.best, undefined, "only the best ratio carries the flag");
});
