import { test } from "node:test";
import assert from "node:assert/strict";
import { categoryScorer, optimizeLineup, optimizeMethodLine, optimizeNoMovesLine, OPTIMIZE_REASON_LINES, type OptimizerPlayer } from "./lineupOptimizer";
import { pointsScore } from "./scoringFormats";

const P = (id: string, positions: string[], seat: string, value: number, over: Partial<OptimizerPlayer> = {}): OptimizerPlayer =>
  ({ id, positions, seat, value, plays: true, locked: false, ...over });
const seats = (r: ReturnType<typeof optimizeLineup>) => r.seat;

test("eligibility: a better bench bat takes the spot he fits, and a reshuffle makes room where only that works", () => {
  const r = optimizeLineup({
    slots: { C: 1, OF: 1, UTIL: 1, BN: 2 },
    players: [P("c", ["C"], "C", 2), P("of", ["OF"], "OF", 3), P("u", ["1B"], "UTIL", 1), P("bat", ["OF"], "BN", 5)],
  });
  // bat (5) is the best OF; of (3) moves to UTIL; u (1) sits.
  assert.equal(seats(r).bat, "OF");
  assert.equal(seats(r).of, "UTIL");
  assert.equal(seats(r).u, "BN");
  assert.equal(seats(r).c, "C");
  assert.deepEqual(r.moves.map((m) => `${m.playerId}:${m.from}>${m.to}`), ["u:UTIL>BN", "bat:BN>OF", "of:OF>UTIL"]);
  assert.equal(r.before, 6);
  assert.equal(r.after, 10);
});

test("a player never takes a spot he is not eligible for", () => {
  const r = optimizeLineup({ slots: { C: 1, BN: 2 }, players: [P("c", ["C"], "C", 1), P("star", ["SS"], "BN", 9)] });
  assert.equal(seats(r).star, "BN");
  assert.equal(r.moves.length, 0);
});

test("locks: a locked starter keeps his seat and a locked bench player stays benched", () => {
  const r = optimizeLineup({
    slots: { OF: 2, BN: 2 },
    players: [P("lockedBad", ["OF"], "OF", 0.1, { locked: true }), P("ok", ["OF"], "OF", 1), P("lockedGood", ["OF"], "BN", 9, { locked: true }), P("good", ["OF"], "BN", 5)],
  });
  assert.equal(seats(r).lockedBad, "OF");
  assert.equal(seats(r).lockedGood, "BN");
  assert.equal(seats(r).good, "OF");
  assert.equal(seats(r).ok, "BN");
});

test("reserve spots stay put: IL and minors players never move", () => {
  const r = optimizeLineup({ slots: { OF: 1, BN: 1, IR: 1, MiLB: 1 }, players: [P("hurt", ["OF"], "IR", 9, { onIl: true }), P("kid", ["OF"], "MiLB", 9, { prospect: true }), P("of", ["OF"], "BN", 1)] });
  assert.equal(seats(r).hurt, "IR");
  assert.equal(seats(r).kid, "MiLB");
  assert.equal(seats(r).of, "OF");
});

test("a starter with a game is never benched for a player without one, whatever the values", () => {
  const r = optimizeLineup({ slots: { SP: 1, BN: 1 }, players: [P("bad", ["SP"], "SP", -4), P("idle", ["SP"], "BN", 0, { plays: false })] });
  assert.equal(seats(r).bad, "SP");
  // An idle starter gives up his seat to one with a game.
  const s = optimizeLineup({ slots: { OF: 1, BN: 1 }, players: [P("idle", ["OF"], "OF", 7, { plays: false }), P("plays", ["OF"], "BN", 0.2)] });
  assert.equal(seats(s).plays, "OF");
  assert.equal(seats(s).idle, "BN");
});

test("ties keep the current starter, then the lower id", () => {
  const r = optimizeLineup({ slots: { OF: 1, BN: 2 }, players: [P("a", ["OF"], "BN", 2), P("z", ["OF"], "OF", 2), P("b", ["OF"], "BN", 2)] });
  assert.equal(seats(r).z, "OF");
  assert.equal(r.moves.length, 0);
  const s = optimizeLineup({ slots: { OF: 1, BN: 2 }, players: [P("b", ["OF"], "BN", 2), P("a", ["OF"], "BN", 2)] });
  assert.equal(seats(s).a, "OF");
});

test("starts cap: only the starts the period has left are seated, best first; the rest are capped", () => {
  const r = optimizeLineup({
    slots: { SP: 3, BN: 3 },
    caps: { startsLeft: 1, inningsLeft: null },
    players: [P("ace", ["SP"], "BN", 20, { starts: 1, innings: 6 }), P("meh", ["SP"], "SP", 8, { starts: 1, innings: 5 }), P("rest", ["SP"], "SP", 0, { plays: false })],
  });
  assert.equal(seats(r).ace, "SP");
  assert.equal(seats(r).meh, "BN");
  assert.deepEqual(r.capped, ["meh"]);
});

test("innings cap: a pitcher whose innings would pass what is left stays benched; relievers who fit still start", () => {
  const r = optimizeLineup({
    slots: { P: 3, BN: 3 },
    caps: { startsLeft: null, inningsLeft: 6 },
    players: [P("sp", ["SP"], "BN", 15, { starts: 1, innings: 5.5 }), P("sp2", ["SP"], "BN", 12, { starts: 1, innings: 6 }), P("rp", ["RP"], "BN", 2, { innings: 0.4 })],
  });
  assert.equal(seats(r).sp, "P");
  assert.equal(seats(r).sp2, "BN");
  assert.equal(seats(r).rp, "P");
  assert.deepEqual(r.capped, ["sp2"]);
});

test("a locked starter's start counts against the starts cap", () => {
  const r = optimizeLineup({ slots: { SP: 2, BN: 2 }, caps: { startsLeft: 1, inningsLeft: null }, players: [P("gone", ["SP"], "SP", 5, { locked: true, starts: 1 }), P("next", ["SP"], "BN", 9, { starts: 1 })] });
  assert.equal(seats(r).next, "BN");
});

test("two-way: his whole line counts from a hitter seat, so he takes UTIL over a pitcher seat when both are open", () => {
  const r = optimizeLineup({
    slots: { UTIL: 1, SP: 1, BN: 2 },
    players: [P("ohtani", ["DH", "SP"], "SP", 12, { pitchValue: 7, starts: 1, innings: 6 }), P("arm", ["SP"], "BN", 6, { starts: 1 }), P("bat", ["1B"], "BN", 3)],
  });
  assert.equal(seats(r).ohtani, "UTIL");
  assert.equal(seats(r).arm, "SP");
  assert.equal(seats(r).bat, "BN");
  // With the hitter seat held by a locked bat, he pitches from SP at his pitching value.
  const s = optimizeLineup({
    slots: { UTIL: 1, SP: 1, BN: 2 },
    players: [P("ohtani", ["DH", "SP"], "BN", 12, { pitchValue: 7 }), P("locked", ["1B"], "UTIL", 1, { locked: true }), P("arm", ["SP"], "SP", 6)],
  });
  assert.equal(seats(s).ohtani, "SP");
  assert.equal(seats(s).arm, "BN");
});

test("an empty bench: nothing to move, and open spots stay open", () => {
  const r = optimizeLineup({ slots: { C: 1, OF: 2, BN: 0 }, players: [P("c", ["C"], "C", 1), P("of", ["OF"], "OF", 2)] });
  assert.equal(r.moves.length, 0);
  assert.equal(r.before, r.after);
  const none = optimizeLineup({ slots: { C: 1, BN: 1 }, players: [] });
  assert.deepEqual(none.moves, []);
});

test("Minimum Starters per Spot: a player is shifted into the listed spot, and a shortfall nobody can fill is reported", () => {
  // Both pitchers fit SP and P; the pick would leave SP to whoever came first, the minimum puts one there.
  const r = optimizeLineup({
    slots: { SP: 1, P: 1, BN: 1 },
    minActive: { SP: 1 },
    players: [P("rp", ["RP"], "BN", 9), P("sp", ["SP"], "P", 5)],
  });
  assert.equal(seats(r).sp, "SP");
  assert.equal(seats(r).rp, "P");
  assert.deepEqual(r.shortfalls, []);
  const s = optimizeLineup({ slots: { C: 1, BN: 1 }, minActive: { C: 1 }, players: [P("of", ["OF"], "BN", 3)] });
  assert.deepEqual(s.shortfalls, [{ slot: "C", want: 1, have: 0 }]);
});

test("a capped pitcher is brought in only to meet a minimum nobody else can", () => {
  const r = optimizeLineup({ slots: { SP: 1, BN: 2 }, minActive: { SP: 1 }, caps: { startsLeft: 0, inningsLeft: null }, players: [P("sp", ["SP"], "BN", 9, { starts: 1 })] });
  assert.equal(seats(r).sp, "SP");
  assert.deepEqual(r.capped, []);
});

test("category vs points: the same two players order differently by the league's scoring", () => {
  // Speed: 2 SB, a .200 day; power: 1 HR, no steals.
  const speed = { AB: 4, H: 1, SB: 2, R: 1 };
  const power = { AB: 4, H: 1, HR: 1, R: 1, RBI: 1 };
  const weights = { HR: 4, RBI: 1, R: 1, H: 1, SB: 1 };
  const pts = (l: Record<string, number>) => pointsScore(l, weights);
  const byPoints = optimizeLineup({ slots: { OF: 1, BN: 1 }, players: [P("speed", ["OF"], "OF", pts(speed)), P("power", ["OF"], "BN", pts(power))] });
  assert.equal(byPoints.seat.power, "OF");
  // A steals-only league: speed's steals count, power's homer does not.
  const score = categoryScorer([speed, power], ["SB", "AVG"]);
  const byCats = optimizeLineup({ slots: { OF: 1, BN: 1 }, players: [P("speed", ["OF"], "BN", score(speed)), P("power", ["OF"], "OF", score(power))] });
  assert.equal(byCats.seat.speed, "OF");
});

test("categoryScorer: counts add, rates move the team rate, lower-is-better categories count the other way, idle is zero", () => {
  const ace = { OUTS: 18, ER: 1, K_P: 8, H_P: 4, BB_P: 1 };
  const bad = { OUTS: 12, ER: 5, K_P: 2, H_P: 8, BB_P: 3 };
  const score = categoryScorer([ace, bad], ["K_P", "ERA", "WHIP"]);
  assert.ok(score(ace) > 0);
  assert.ok(score(ace) > score(bad));
  assert.ok(score(bad) < 0, "a bad line hurts the ratios more than its strikeouts help");
  assert.equal(score({}), 0);
  // A category nobody moves weighs nothing.
  assert.equal(categoryScorer([ace, bad], ["SV"])(ace), 0);
});

test("the printed lines carry no em-dashes", () => {
  for (const s of [optimizeMethodLine("points"), optimizeMethodLine("categories"), optimizeNoMovesLine(true), optimizeNoMovesLine(false), ...Object.values(OPTIMIZE_REASON_LINES)]) assert.ok(!s.includes("—"), s);
});
