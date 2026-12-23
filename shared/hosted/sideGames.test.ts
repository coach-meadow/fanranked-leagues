import { test } from "node:test";
import assert from "node:assert/strict";
import { mondayOf, addDays, validatePickemPicks, scorePickem, seedOrder, buildBracket, pairingsFor, tallyRound, advanceBracket, validateBracketEntry, scoreBracketEntry, roundsFor, walkBracket } from "./sideGames";

test("pick-em weeks and scoring", () => {
  assert.equal(mondayOf("2027-06-10"), "2027-06-07"); assert.equal(mondayOf("2027-06-07"), "2027-06-07"); assert.equal(mondayOf("2027-06-13"), "2027-06-07");
  assert.equal(addDays("2027-06-07", 6), "2027-06-13");
  assert.equal(validatePickemPicks({ winners: { m1: "a", m2: "b" } }, "h2h", ["m1", "m2"], []), null);
  assert.match(validatePickemPicks({ winners: { m9: "a" } }, "h2h", ["m1"], []) ?? "", /not in this week/);
  assert.match(validatePickemPicks({ winners: {} }, "h2h", ["m1"], []) ?? "", /at least one/);
  assert.equal(validatePickemPicks({ top: "f1" }, "top", [], ["f1", "f2"]), null);
  assert.match(validatePickemPicks({ top: "zz" }, "top", [], ["f1"]) ?? "", /one team/);
  assert.deepEqual(scorePickem({ winners: { m1: "a", m2: "a", m3: "b" } }, { winners: { m1: "a", m2: "b", m3: "tie" } }), { points: 1, of: 2 });
  assert.deepEqual(scorePickem({ top: "f1" }, { top: "f1" }), { points: 1, of: 1 });
  assert.deepEqual(scorePickem(null, { top: "f1" }), { points: 0, of: 0 });
});

test("prospect bracket: seeding, pairings, votes, advancing, entries and scoring", () => {
  assert.deepEqual(seedOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
  assert.equal(seedOrder(16)[1], 16); assert.equal(roundsFor(16), 4);
  const seeds = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `Prospect ${i + 1}`, rank: i + 1 }));
  assert.throws(() => buildBracket(seeds.slice(0, 5), 8, "2027-06-01"), /needs 8/);
  const b = buildBracket(seeds, 8, "2027-06-01");
  assert.deepEqual(pairingsFor(b, 1), [["p1", "p8"], ["p4", "p5"], ["p2", "p7"], ["p3", "p6"]]);
  const w1 = tallyRound(b, 1, [{ pair: 0, playerId: "p8" }, { pair: 0, playerId: "p8" }, { pair: 0, playerId: "p1" }, { pair: 1, playerId: "p5" }]);
  assert.deepEqual(w1, ["p8", "p5", "p2", "p3"]);
  const b2 = advanceBracket(b, w1, "2027-06-08");
  assert.equal(b2.round, 2); assert.deepEqual(pairingsFor(b2, 2), [["p8", "p5"], ["p2", "p3"]]);
  const entry = { picks: { r1: ["p1", "p5", "p2", "p3"], r2: ["p1", "p2"], r3: ["p2"] } };
  assert.equal(validateBracketEntry(entry, b), null);
  assert.match(validateBracketEntry({ picks: { r1: ["p1", "p5", "p2", "p3"], r2: ["p8", "p2"], r3: ["p2"] } }, b) ?? "", /own matchup/);
  assert.match(validateBracketEntry({ picks: { r1: ["p1"] } }, b) ?? "", /Quarterfinals/);
  assert.deepEqual(scoreBracketEntry(entry, b2), { points: 3, max: 4 + 4 + 4 });
  const b3 = advanceBracket(b2, ["p5", "p2"], "2027-06-15");
  const b4 = advanceBracket(b3, ["p2"], "2027-06-22");
  assert.equal(b4.champion, "p2"); assert.equal(b4.round, 3); assert.equal(b4.closedAt, "2027-06-22");
  assert.deepEqual(scoreBracketEntry(entry, b4), { points: 3 + 2 + 4, max: 12 });
});

test("walkBracket plays a seeded bracket in order, with byes for the top seeds", () => {
  const played: string[] = [];
  const better = (a: number, b: number, final: boolean) => { played.push(`${a}v${b}${final ? " final" : ""}`); return Math.min(a, b); };
  assert.equal(walkBracket(6, better), 1);
  // seeds 1 and 2 sit out the first round; 1 can only meet 2 in the final
  assert.deepEqual(played, ["4v5", "3v6", "1v4", "2v3", "1v2 final"]);
  played.length = 0;
  assert.equal(walkBracket(4, (a, b) => Math.max(a, b)), 4);
  assert.equal(walkBracket(2, better), 1);
  assert.deepEqual(played, ["1v2 final"]);
  assert.equal(walkBracket(1, better), 1);
  assert.equal(walkBracket(0, better), null);
});
