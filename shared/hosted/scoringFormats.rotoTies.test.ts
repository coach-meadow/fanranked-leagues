/**
 * SC6: roto ties have a set tie-breaker. Teams tied on standings points rank by the categories each
 * beats the other tied teams in, then keep the order they came in (the season read lists teams by draft position).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { rankRotoTotals, rotoFromValues } from "./scoringFormats";
import { applyRotoAdjustments } from "./commishOverrides";

test("SC6: two teams tied on points rank by the categories each wins against the other", () => {
  // Three categories, three teams. a and c tie on 6 points; c beats a in two categories, a beats c in one.
  const values = [
    { franchiseId: "a", values: { HR: 30, SB: 1, R: 1 } },
    { franchiseId: "b", values: { HR: 20, SB: 2, R: 3 } },
    { franchiseId: "c", values: { HR: 10, SB: 3, R: 2 } },
  ];
  const st = rotoFromValues(values, ["HR", "SB", "R"]);
  assert.deepEqual(st.totals.map((t) => [t.franchiseId, t.points]), [["b", 7], ["c", 6], ["a", 5]]);
  const tied = rotoFromValues([
    { franchiseId: "a", values: { HR: 30, SB: 1, R: 2 } },
    { franchiseId: "c", values: { HR: 10, SB: 3, R: 3 } },
    { franchiseId: "b", values: { HR: 20, SB: 2, R: 1 } },
  ], ["HR", "SB", "R"]);
  // a: 3+1+2 = 6, c: 1+3+3 = 7, b: 2+2+1 = 5. Now tie a and c by hand: c beats a in SB and R.
  const cats = tied.categories;
  assert.deepEqual(rankRotoTotals([{ franchiseId: "a", points: 6 }, { franchiseId: "c", points: 6 }], cats).map((t) => t.franchiseId), ["c", "a"]);
  // A tie the categories cannot split keeps the order the teams came in, whatever it is.
  const even = { HR: [{ franchiseId: "x", value: 1, points: 2 }, { franchiseId: "y", value: 0, points: 1 }], SB: [{ franchiseId: "y", value: 1, points: 2 }, { franchiseId: "x", value: 0, points: 1 }] };
  assert.deepEqual(rankRotoTotals([{ franchiseId: "x", points: 3 }, { franchiseId: "y", points: 3 }], even).map((t) => t.franchiseId), ["x", "y"]);
  assert.deepEqual(rankRotoTotals([{ franchiseId: "y", points: 3 }, { franchiseId: "x", points: 3 }], even).map((t) => t.franchiseId), ["y", "x"]);
});

test("SC6: the tie-breaker holds after a commissioner adjustment ties two teams", () => {
  const st = rotoFromValues([
    { franchiseId: "a", values: { HR: 30, SB: 3 } },
    { franchiseId: "b", values: { HR: 20, SB: 2 } },
  ], ["HR", "SB"]);
  // a 4, b 2. Taking 2 points off a ties them; a still beats b in both categories.
  const adj = applyRotoAdjustments(st, [{ franchiseId: "a", amount: -2, unit: "points", season: 2027 } as any]);
  assert.deepEqual(adj.totals.map((t) => [t.franchiseId, t.points]), [["a", 2], ["b", 2]]);
  const flipped = applyRotoAdjustments({ ...st, totals: [...st.totals].reverse() }, [{ franchiseId: "a", amount: -2, unit: "points", season: 2027 } as any]);
  assert.deepEqual(flipped.totals.map((t) => t.franchiseId), ["a", "b"]);
});
