import { test } from "node:test";
import assert from "node:assert/strict";
import { projectedSlot, projectPickValues } from "./pickProjection";

test("pick slots follow the original team's projected finish; values price accordingly", () => {
  assert.equal(projectedSlot(1, 12), "early");
  assert.equal(projectedSlot(4, 12), "early");
  assert.equal(projectedSlot(5, 12), "mid");
  assert.equal(projectedSlot(9, 12), "late");
  assert.equal(projectedSlot(null, 12), "mid");
  const now = new Date("2027-06-01T12:00:00Z");
  // Standings best first: A, B, C. Draft order C, B, A.
  const picks = [
    { id: "pa", season: 2028, round: 1, originalFranchiseId: "A", currentFranchiseId: "A" },
    { id: "pc", season: 2028, round: 1, originalFranchiseId: "C", currentFranchiseId: "A" },
    { id: "px", season: 2028, round: 2, originalFranchiseId: "Z", currentFranchiseId: "B" },
  ];
  const out = projectPickValues(picks, ["A", "B", "C"], 12, now);
  const pa = out.find((p) => p.id === "pa")!, pc = out.find((p) => p.id === "pc")!, px = out.find((p) => p.id === "px")!;
  assert.equal(pa.position, 3); assert.equal(pa.slot, "late");
  assert.equal(pc.position, 1); assert.equal(pc.slot, "early");
  assert.ok(pc.value > pa.value, "the worst team's first-rounder is worth more");
  assert.equal(px.position, null); assert.equal(px.slot, "mid");
  assert.equal(pc.rank, 25); assert.equal(pa.rank, 70);
});
