import { test } from "node:test";
import assert from "node:assert/strict";
import { bySeedOdds, chanceText, gamesBack, lastFinalWeek, seedColumnOdds, seedColumns, simulatePlayoffOdds, simulateSeedOdds, strengthOf, winChance, type OddsSeeding } from "./playoffOdds";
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

/** Eight teams, every pair once more to play, in two divisions. */
function eightTeams() {
  const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const teams = ids.map((id, i) => ({ franchiseId: id, w: 20 - i, l: 12 + i, t: i % 3, pointsFor: 200 - i * 3, strength: 0.62 - i * 0.03 }));
  const remaining = ids.flatMap((a, i) => ids.slice(i + 1).map((b) => ({ a, b })));
  const divisions = { names: ["E", "W"], assignments: { a: 0, b: 0, c: 0, d: 0, e: 1, f: 1, g: 1, h: 1 } };
  const rows = teams.map((t, i) => ({ franchiseId: t.franchiseId, w: t.w, l: t.l, t: t.t, pct: (t.w + t.t / 2) / (t.w + t.l + t.t), pointsFor: t.pointsFor, catWins: t.w, divW: 0, divL: 0, divT: 0, division: i < 4 ? 0 : 1 }));
  const seeding: OddsSeeding = { rows, h2h: new Map(), tiebreakers: ["h2h", "points_for"], draftOrder: ids };
  return { ids, teams, remaining, seeding, winnersFirst: (ranked: string[]) => seedOrder(ranked, divisions, true) };
}

test("counting the seeds leaves the odds as they were, draw for draw", () => {
  // The numbers the simulation gave before it counted seeds, with the draws it took.
  const L = eightTeams();
  const run = (spots: number, per: number, seed?: (r: string[]) => string[], seeding?: OddsSeeding) => {
    const rng = mulberry32(42); let draws = 0;
    const next = () => { draws++; return rng.next(); };
    return [Array.from(simulatePlayoffOdds(L.teams, L.remaining, spots, 500, next, per, seed, seeding).values()), draws];
  };
  assert.deepEqual(run(4, 1), [[99.8, 99, 97.8, 60.4, 33.4, 9, 0.4, 0.2], 14000]);
  assert.deepEqual(run(4, 3, undefined, L.seeding), [[99.6, 95.6, 84.2, 69.8, 35.2, 11, 4, 0.6], 42000]);
  assert.deepEqual(run(6, 3, L.winnersFirst, L.seeding), [[100, 99.8, 99.4, 95.6, 88.8, 72.8, 26.8, 16.8], 42000]);
});

test("each team's seeds add to its odds, and each seed goes to one team, division winners first", () => {
  const L = eightTeams();
  const odds = simulateSeedOdds(L.teams, L.remaining, 4, 500, mulberry32(42).next, 3, L.winnersFirst, L.seeding);
  for (const o of odds.values()) { assert.equal(o.seeds.length, 4); assert.ok(Math.abs(o.seeds.reduce((n, v) => n + v, 0) - o.odds) < 0.3); }
  for (let k = 0; k < 4; k++) assert.ok(Math.abs(Array.from(odds.values()).reduce((n, o) => n + o.seeds[k], 0) - 100) < 0.5);
  // Two divisions: one of the West's four always holds the 1st or the 2nd seed.
  assert.ok(Math.abs(["e", "f", "g", "h"].reduce((n, id) => n + odds.get(id)!.seeds[0] + odds.get(id)!.seeds[1], 0) - 100) < 0.5);
});

test("a decided season is one seed at 100, and a field as big as the league still seeds everyone", () => {
  const L = eightTeams();
  const done = simulateSeedOdds(L.teams, [], 4, 200, mulberry32(1).next, 1, undefined, L.seeding);
  assert.deepEqual(done.get("b"), { odds: 100, seeds: [0, 100, 0, 0] });
  assert.deepEqual(done.get("h"), { odds: 0, seeds: [0, 0, 0, 0] });
  const all = simulateSeedOdds(L.teams, [], 10, 200, mulberry32(1).next, 1, undefined, L.seeding);
  assert.equal(all.get("h")!.odds, 100);
  assert.deepEqual(all.get("h")!.seeds, [0, 0, 0, 0, 0, 0, 0, 100]);
  assert.deepEqual(Array.from(done, ([id, o]) => ({ id, ...o })).reverse().sort(bySeedOdds).slice(0, 4).map((t) => t.id), ["a", "b", "c", "d"], "teams already in read in seed order");
});

test("the seed columns: by name to six, plain numbers past it, one column for the tail past eight", () => {
  assert.deepEqual(seedColumns(4).map((c) => c.label), ["1st", "2nd", "3rd", "4th"]);
  assert.deepEqual(seedColumns(8).map((c) => c.label), ["1", "2", "3", "4", "5", "6", "7", "8"]);
  const twelve = seedColumns(12);
  assert.equal(twelve.at(-1)!.label, "8-12");
  assert.equal(seedColumnOdds([0, 0, 0, 0, 0, 0, 0, 10.1, 5.2, 3, 0, 1], twelve.at(-1)!), 19.3);
  assert.deepEqual([0, 0.3, 1, 45.5, 99.6, 100].map(chanceText), ["0", "<1", "1", "46", ">99", "100"]);
});

test("the last week played to the end leaves out a week still open and the playoffs", () => {
  const m = (week: number, status: string, playoffRound: number | null = null) => ({ week, status, playoffRound });
  assert.equal(lastFinalWeek([m(1, "final"), m(2, "final"), m(2, "live"), m(3, "scheduled")]), 1);
  assert.equal(lastFinalWeek([m(1, "final"), m(2, "final"), m(3, "final", 1)]), 2);
  assert.equal(lastFinalWeek([m(1, "scheduled")]), null);
});
