import { test } from "node:test";
import assert from "node:assert/strict";
import { placesOf } from "./statRanks";

const p = (id: string, positions: string[], bat: boolean, arm: boolean) => ({ id, positions, bat: bat ? { HR: 1 } : null, arm: arm ? { K: 1 } : null });

test("players place among their side and overall, and one with no line has no rank", () => {
  const places = placesOf([
    p("bat1", ["OF"], true, false), p("arm1", ["SP"], false, true), p("hurt", ["1B"], false, false),
    p("both", ["DH", "SP"], true, true), p("arm2", ["SP", "RP"], false, true), p("mopUp", ["C"], true, true),
  ]);
  assert.deepEqual(Object.fromEntries(places), {
    bat1: { rank: 1, overallRank: 1, kind: "H" }, arm1: { rank: 1, overallRank: 2, kind: "P" }, both: { rank: 2, overallRank: 3, kind: "H" },
    arm2: { rank: 2, overallRank: 4, kind: "P" }, mopUp: { rank: 3, overallRank: 5, kind: "H" },
  });
});
