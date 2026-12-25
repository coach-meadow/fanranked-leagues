/** rotoFromValues: rotoStandings' points rule, taking each team's category values as given (a host's own season totals). */
import test from "node:test";
import assert from "node:assert/strict";
import { rotoFromValues, rotoStandings, type StatLine } from "./scoringFormats";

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
