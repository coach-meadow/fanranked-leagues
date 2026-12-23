import { test } from "node:test";
import assert from "node:assert/strict";
import { simulatePlayoffOdds, strengthOf, winChance, gamesBack } from "./playoffOdds";
import { mulberry32 } from "../mockDraft/rng";
import { seedOrder } from "./standings";

test("strength pulls an early record toward average and blends in power when given", () => {
  assert.equal(Math.round(strengthOf(3, 0, 0) * 1000) / 1000, 0.667);
  assert.equal(strengthOf(0, 0, 0), 0.5);
  assert.equal(Math.round(strengthOf(10, 10, 0, 0.9) * 1000) / 1000, 0.7);
  assert.equal(winChance(0.5, 0.5), 0.5);
  assert.ok(winChance(0.75, 0.5) > 0.7 && winChance(0.75, 0.5) < 0.8);
});

test("a team well ahead is nearly certain, a team well behind nearly out, and the odds add to the spots", () => {
  const teams = [
    { franchiseId: "a", w: 12, l: 2, t: 0, pointsFor: 200, strength: 0.7 },
    { franchiseId: "b", w: 8, l: 6, t: 0, pointsFor: 150, strength: 0.55 },
    { franchiseId: "c", w: 6, l: 8, t: 0, pointsFor: 140, strength: 0.5 },
    { franchiseId: "d", w: 1, l: 13, t: 0, pointsFor: 90, strength: 0.3 },
  ];
  const remaining = [{ a: "a", b: "b" }, { a: "c", b: "d" }, { a: "a", b: "c" }, { a: "b", b: "d" }];
  const odds = simulatePlayoffOdds(teams, remaining, 2, 2000, mulberry32(7).next);
  assert.ok(odds.get("a")! > 99);
  assert.ok(odds.get("d")! < 1);
  assert.ok(odds.get("b")! > odds.get("c")!);
  const sum = Array.from(odds.values()).reduce((x, y) => x + y, 0);
  assert.ok(Math.abs(sum - 200) < 1.5, `sum ${sum}`);
});

test("everyone makes it when the spots cover the league, nobody when there are none", () => {
  const teams = [{ franchiseId: "a", w: 1, l: 0, t: 0, pointsFor: 1, strength: 0.5 }, { franchiseId: "b", w: 0, l: 1, t: 0, pointsFor: 0, strength: 0.5 }];
  assert.deepEqual(Array.from(simulatePlayoffOdds(teams, [], 2).values()), [100, 100]);
  assert.deepEqual(Array.from(simulatePlayoffOdds(teams, [], 0).values()), [0, 0]);
});

test("a category league hands out a week's categories per matchup, so a lead of a few categories is not a lock", () => {
  const teams = [
    { franchiseId: "a", w: 12, l: 6, t: 0, pointsFor: 12, strength: 0.55 },
    { franchiseId: "b", w: 10, l: 8, t: 0, pointsFor: 10, strength: 0.55 },
    { franchiseId: "c", w: 8, l: 10, t: 0, pointsFor: 8, strength: 0.5 },
    { franchiseId: "d", w: 6, l: 12, t: 0, pointsFor: 6, strength: 0.5 },
  ];
  const remaining = [{ a: "a", b: "b" }, { a: "c", b: "d" }, { a: "a", b: "c" }, { a: "b", b: "d" }, { a: "a", b: "d" }, { a: "b", b: "c" }];
  const one = simulatePlayoffOdds(teams, remaining, 2, 2000, mulberry32(3).next, 1);
  const cats = simulatePlayoffOdds(teams, remaining, 2, 2000, mulberry32(3).next, 18);
  assert.ok(one.get("a")! > 99, `one ${one.get("a")}`);
  assert.ok(cats.get("a")! < 95 && cats.get("a")! > 60, `cats ${cats.get("a")}`);
  assert.ok(cats.get("d")! > 1);
});

test("games back reads the standings way", () => {
  assert.equal(gamesBack({ w: 12, l: 6 }, { w: 10, l: 6 }), 1);
  assert.equal(gamesBack({ w: 12, l: 6 }, { w: 8, l: 8 }), 3);
  assert.equal(gamesBack({ w: 12, l: 6 }, { w: 12, l: 6 }), 0);
});

test("a division winner seeded first makes the field the bracket draws, and a better record stays out", () => {
  const team = (id: string, w: number, l: number) => ({ franchiseId: id, w, l, t: 0, pointsFor: 0, strength: 0.5 });
  // East's three teams all beat West's winner; two spots, no games left.
  const teams = [team("e1", 12, 2), team("e2", 11, 3), team("e3", 10, 4), team("w1", 6, 8), team("w2", 3, 11)];
  const divisions = { names: ["East", "West"], assignments: { e1: 0, e2: 0, e3: 0, w1: 1, w2: 1 } };
  const byRecord = simulatePlayoffOdds(teams, [], 2, 200, mulberry32(5).next);
  assert.equal(byRecord.get("w1"), 0);
  assert.equal(byRecord.get("e2"), 100);
  const winnersFirst = simulatePlayoffOdds(teams, [], 2, 200, mulberry32(5).next, 1, (ranked) => seedOrder(ranked, divisions, true));
  assert.equal(winnersFirst.get("e1"), 100);
  assert.equal(winnersFirst.get("w1"), 100);
  assert.equal(winnersFirst.get("e2"), 0);
  assert.equal(winnersFirst.get("w2"), 0);
});

test("seeding winners first still hands out exactly the field's spots across the simulations", () => {
  const team = (id: string, w: number, l: number) => ({ franchiseId: id, w, l, t: 0, pointsFor: 0, strength: 0.5 });
  const teams = [team("a", 6, 2), team("b", 5, 3), team("c", 4, 4), team("d", 3, 5), team("e", 2, 6), team("f", 1, 7)];
  const divisions = { names: ["One", "Two"], assignments: { a: 0, b: 0, c: 0, d: 1, e: 1, f: 1 } };
  const remaining = [{ a: "a", b: "d" }, { a: "b", b: "e" }, { a: "c", b: "f" }];
  const odds = simulatePlayoffOdds(teams, remaining, 3, 500, mulberry32(11).next, 1, (ranked) => seedOrder(ranked, divisions, true));
  const total = Array.from(odds.values()).reduce((s, v) => s + v, 0);
  assert.ok(Math.abs(total - 300) < 0.5, `odds add to ${total}`);
});

test("simsFor: one game a period keeps the default; a big many-opponent schedule is capped to a bounded run", async () => {
  const { simsFor, ODDS_SIMS, ODDS_MIN_SIMS, ODDS_DRAW_BUDGET } = await import("./playoffOdds");
  assert.equal(simsFor(2300, 18, 1), ODDS_SIMS);
  assert.equal(simsFor(390, 18, 1), ODDS_SIMS);
  assert.equal(simsFor(10, 18, 7), ODDS_SIMS);
  const big = simsFor(2300, 18, 7);
  assert.ok(big < ODDS_SIMS && big >= ODDS_MIN_SIMS);
  assert.ok(2300 * 18 * big <= ODDS_DRAW_BUDGET);
  assert.equal(simsFor(1e6, 18, 7), ODDS_MIN_SIMS);
});

test("k=1 odds do not change with the sim cap: the same seed gives the same table", () => {
  const teams = ["a", "b", "c", "d"].map((id, i) => ({ franchiseId: id, w: 3 - i, l: i, t: 0, pointsFor: 10 - i, strength: 0.6 - 0.1 * i }));
  const remaining = [{ a: "a", b: "b" }, { a: "c", b: "d" }, { a: "a", b: "c" }, { a: "b", b: "d" }];
  const one = [...simulatePlayoffOdds(teams, remaining, 2, 3000, mulberry32(5).next, 18)];
  const two = [...simulatePlayoffOdds(teams, remaining, 2, 3000, mulberry32(5).next, 18)];
  assert.deepEqual(one, two);
});

test("SC12: with the seeding given, simulated finishes rank by winning percentage and the league's tie-breakers", async () => {
  const sim = simulatePlayoffOdds, rng = (seed: number) => mulberry32(seed).next;
  const row = (franchiseId: string, w: number, l: number, pointsFor: number) => ({ franchiseId, w, l, t: 0, pct: w / (w + l), pointsFor, catWins: 0, divW: 0, divL: 0, divT: 0, division: null });
  // An odd league: A has played fewer games (10-5, .667), B more (11-9, .550). Nothing is left to play; one spot.
  const rows = [row("A", 10, 5, 100), row("B", 11, 9, 200)];
  const teams = rows.map((r) => ({ franchiseId: r.franchiseId, w: r.w, l: r.l, t: 0, pointsFor: r.pointsFor, strength: 0.5 }));
  const byWins = sim(teams, [], 1, 50, rng(1));
  assert.equal(byWins.get("B"), 100, "without the seeding, the most wins goes in");
  const seeded = sim(teams, [], 1, 50, rng(1), 1, undefined, { rows, h2h: new Map(), tiebreakers: ["points_for"], draftOrder: ["A", "B"] });
  assert.equal(seeded.get("A"), 100, "the seeding goes by winning percentage, as the bracket does");
  // Level on percentage: the league's tie-breaker (head-to-head here) decides, not points scored.
  const level = [row("C", 6, 4, 300), row("D", 6, 4, 100)];
  const h2h = new Map([["D|C", { w: 2, l: 0, t: 0 }], ["C|D", { w: 0, l: 2, t: 0 }]]);
  const t2 = level.map((r) => ({ franchiseId: r.franchiseId, w: r.w, l: r.l, t: 0, pointsFor: r.pointsFor, strength: 0.5 }));
  assert.equal(sim(t2, [], 1, 50, rng(2), 1, undefined, { rows: level, h2h, tiebreakers: ["h2h", "points_for"], draftOrder: ["C", "D"] }).get("D"), 100);
});
