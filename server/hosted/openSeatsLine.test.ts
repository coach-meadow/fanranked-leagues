/** The draft screens describe unclaimed seats from the league's Open Seats setting. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { openSeatsModeOf, openSeatsStartLine, openSeatsClaimLine, isClaimedOnlyKind, autodraftStartLine } from "./draftMath";

test("the draft start line counts open teams as before, and a public room's house teams apart, as the (E7)", () => {
  assert.equal(autodraftStartLine(9, 2, 0), "Draft started with 9 teams. 2 open teams are drafted automatically.");
  assert.equal(autodraftStartLine(9, 1, 0), "Draft started with 9 teams. One open team is drafted automatically.");
  assert.equal(autodraftStartLine(12, 0, 10), "Draft started with 12 teams. 10 house teams are drafted by the computer.");
  assert.equal(autodraftStartLine(12, 0, 1), "Draft started with 12 teams. One house team is drafted by the computer.");
  assert.equal(autodraftStartLine(12, 1, 9), "Draft started with 12 teams. 9 house teams are drafted by the computer. One open team is drafted automatically.");
});
