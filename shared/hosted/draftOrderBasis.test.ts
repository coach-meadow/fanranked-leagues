import { test } from "node:test";
import assert from "node:assert/strict";
import { bracketDraftOrder, bracketOrderOffered, bracketResultsOf, draftOrderBasisOf } from "./draftOrderBasis";
import { bracketPlaces, lostInRounds, playoffShapeChanged, toiletBowlFormatOf } from "./bracket";
import { orderNote, projectedOrder } from "./pickBoard";
import { orderHowLine } from "./draftOrderView";

test("the settings read as today's behaviour until a league picks otherwise", () => {
  assert.equal(draftOrderBasisOf({}), "reverse_standings");
  assert.equal(draftOrderBasisOf({ draft: { orderBasis: "nonsense" } }), "reverse_standings");
  assert.equal(draftOrderBasisOf({ draft: { orderBasis: "brackets" } }), "brackets");
  assert.equal(toiletBowlFormatOf({}), "losers");
  assert.equal(toiletBowlFormatOf({ toiletBowlFormat: "winners" }), "winners");
  assert.equal(bracketOrderOffered({}), false);
  assert.equal(bracketOrderOffered({ playoffs: { toiletBowl: true } }), false);
  assert.equal(bracketOrderOffered({ playoffs: { toiletBowl: true, toiletBowlFormat: "winners" } }), true);
  assert.equal(bracketOrderOffered({ draft: { orderBasis: "brackets" } }), true);
});

test("a seeded bracket's format holds once it is under way, as its other options do", () => {
  assert.equal(playoffShapeChanged({ teams: 6, toiletBowl: true }, { teams: 6, toiletBowl: true, toiletBowlFormat: "winners" }), true);
  assert.equal(playoffShapeChanged({ teams: 6, toiletBowl: true }, { teams: 6, toiletBowl: true, toiletBowlFormat: "losers" }), false);
});

test("bracketPlaces: the winner first, then by the round each team went out, then seed; placement games win", () => {
  // A 6-team bracket: 3v6 and 4v5 in round 1 (6 and 5 win), 1v5 and 2v6 in round 2 (5 and 2 win), 2 beats 5.
  const seeds = { s1: 1, s2: 2, s3: 3, s4: 4, s5: 5, s6: 6 };
  const rows = [
    { playoffRound: 1, status: "final", franchiseA: "s3", franchiseB: "s6", w: "s6" },
    { playoffRound: 1, status: "final", franchiseA: "s4", franchiseB: "s5", w: "s5" },
    { playoffRound: 2, status: "final", franchiseA: "s1", franchiseB: "s5", w: "s5" },
    { playoffRound: 2, status: "final", franchiseA: "s2", franchiseB: "s6", w: "s2" },
    { playoffRound: 3, status: "final", franchiseA: "s2", franchiseB: "s5", w: "s2" },
    { playoffRound: 3, status: "scheduled", franchiseA: "s9", franchiseB: "s8", w: "s9" },
  ];
  const lostIn = lostInRounds(rows, (m) => m.w);
  assert.deepEqual(lostIn, { s3: 1, s4: 1, s1: 2, s6: 2, s5: 3 }, "an unfinished game names no loser");
  assert.deepEqual(bracketPlaces({ seeds, winner: "s2", lostIn }), { s2: 1, s5: 2, s1: 3, s6: 4, s3: 5, s4: 6 });
  assert.deepEqual(bracketPlaces({ seeds, winner: "s2", lostIn, places: { s6: 3, s1: 4 } }), { s2: 1, s5: 2, s6: 3, s1: 4, s3: 5, s4: 6 }, "a third-place game's result stands");
  assert.equal(bracketPlaces({ seeds, winner: null, lostIn }), null, "no winner yet");
});

test("bracketDraftOrder: the non-playoff places, winner first, then the playoff teams, champion last", () => {
  const results = bracketResultsOf({ finish: { c: 1, d: 2, e: 3 }, toiletPlaces: { b: 1, a: 2 } });
  assert.deepEqual(bracketDraftOrder(["a", "b", "c", "d", "e"], results), ["b", "a", "e", "d", "c"]);
  // An archived season's awards carry the finish as playoffFinish.
  assert.deepEqual(bracketDraftOrder(["a", "b", "c", "d", "e"], bracketResultsOf({ playoffFinish: { c: 1, d: 2, e: 3 }, toiletPlaces: { b: 1, a: 2 } })), ["b", "a", "e", "d", "c"]);
  // A team new to the league picks first; a team that left is dropped.
  assert.deepEqual(bracketDraftOrder(["a", "b", "c", "d", "n"], results), ["n", "b", "a", "d", "c"]);
  // No champion yet, or teams missed the playoffs and their bracket gave no places: no order.
  assert.equal(bracketDraftOrder(["a", "b", "c"], bracketResultsOf({ toiletPlaces: { a: 1 } })), null);
  assert.equal(bracketDraftOrder(["a", "b", "c", "d", "e"], bracketResultsOf({ finish: { c: 1, d: 2, e: 3 } })), null);
  // Every team made the playoffs: the finish alone orders them.
  assert.deepEqual(bracketDraftOrder(["c", "d"], bracketResultsOf({ finish: { c: 1, d: 2 } })), ["d", "c"]);
});

test("the projected order and the order's note under the brackets", () => {
  // The ranking handed in is the bracket order turned over, so it reads like worst first.
  assert.deepEqual(projectedOrder(["c", "d", "e", "a", "b"], "last_season", "brackets"), ["b", "a", "e", "d", "c"]);
  assert.equal(orderNote("last_season", "brackets"), "Order not set yet: the non-playoff bracket's winner picks first and the champion last.");
  assert.equal(orderNote("standings", "worst_first"), "Order not set yet: worst record picks first.", "unchanged for every other league");
  assert.equal(orderHowLine({ method: "brackets", source: "last_season" }), "Non-playoff bracket, then playoff finish: the non-playoff bracket's winner picks first and the champion last");
  assert.equal(orderHowLine({ method: "standings", source: "standings", fallback: "brackets" }), "Reverse standings: the worst team picks first, since the brackets have no final results yet");
  assert.equal(orderHowLine({ method: "standings", source: "standings" }), "Reverse standings: the worst team picks first");
});
