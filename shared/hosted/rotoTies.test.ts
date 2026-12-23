import { test } from "node:test";
import assert from "node:assert/strict";
import { rotoStandings } from "./scoringFormats";

test("roto: empty categories tie, they do not hand the first team the top points (playoff readiness B1)", () => {
  const teams = [
    { franchiseId: "a", totals: {} },
    { franchiseId: "b", totals: {} },
    { franchiseId: "c", totals: {} },
  ];
  const r = rotoStandings(teams, ["HR", "AVG", "ERA"]);
  for (const cat of ["HR", "AVG", "ERA"]) {
    const pts = r.categories[cat].map((l) => l.points);
    assert.deepEqual(pts, [2, 2, 2], `${cat} splits three ways before anyone has played`);
  }
  assert.deepEqual(r.totals.map((t) => t.points), [6, 6, 6]);
  // One team with innings and two without: the pitcher-less teams share the bottom.
  const r2 = rotoStandings([
    { franchiseId: "a", totals: { OUTS: 27, ER: 2 } },
    { franchiseId: "b", totals: {} },
    { franchiseId: "c", totals: {} },
  ], ["ERA"]);
  const byId = Object.fromEntries(r2.categories.ERA.map((l) => [l.franchiseId, l.points]));
  assert.equal(byId.a, 3);
  assert.equal(byId.b, 1.5);
  assert.equal(byId.c, 1.5);
});
