import { test } from "node:test";
import assert from "node:assert/strict";
import { bySeedOdds, chanceText, gamesBack, lastFinalWeek, perMatchupOf, pointsPerWeekOf, seedColumnOdds, seedColumns, simulatePlayoffOdds, simulateSeedOdds, strengthOf, winChance, winTails, type OddsSeeding } from "./playoffOdds";
import { mulberry32 } from "../mockDraft/rng";
import { rankStandings, seedOrder, winPct, type Tiebreaker } from "./standings";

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
  assert.deepEqual(run(4, 1, undefined, L.seeding), [[99.8, 98, 87, 74.8, 31.8, 6.4, 1.8, 0.4], 14000]);
  assert.deepEqual(run(6, 1, L.winnersFirst, L.seeding), [[100, 100, 100, 98, 93.2, 77.6, 24.8, 6.4], 14000]);
  // A category matchup takes one draw, where it took one a category.
  assert.equal(run(4, 3, undefined, L.seeding)[1], 14000);
});

test("a category matchup's one draw spreads the wins as a coin per category does", () => {
  for (const [p, n] of [[0.5, 3], [0.63, 10], [0.2, 18]] as const) {
    const tails = winTails(p, n);
    const choose = (k: number) => { let c = 1; for (let i = 0; i < k; i++) c = (c * (n - i)) / (i + 1); return c; };
    for (let k = 1; k <= n; k++) {
      let want = 0;
      for (let j = k; j <= n; j++) want += choose(j) * p ** j * (1 - p) ** (n - j);
      assert.ok(Math.abs(tails[k - 1] - want) < 1e-12, `${k} or more of ${n} at ${p}`);
    }
  }
  assert.deepEqual(winTails(0.37, 1), [0.37], "one win a matchup is the coin itself");
});

test("a simulated finish ranks as rankStandings ranks the same finish, every tie-breaker and division counted", () => {
  const L = eightTeams();
  const rng = mulberry32(5).next;
  const h2h = new Map<string, { w: number; l: number; t: number }>();
  for (const { a, b } of L.remaining) { const w = Math.floor(rng() * 3), l = 2 - w; h2h.set(`${a}|${b}`, { w, l, t: 1 }); h2h.set(`${b}|${a}`, { w: l, l: w, t: 1 }); }
  // Close records, so most finishes need the tie-breakers.
  const rows = L.seeding.rows.map((r, i) => ({ ...r, w: 10, l: 10, t: 0, pct: 0.5, pointsFor: 50 + (i % 2), catWins: i % 3, divW: i % 4, divL: 2, divT: 1 }));
  const teams = L.teams.map((t, i) => ({ ...t, w: 10, l: 10, t: 0, pointsFor: rows[i].pointsFor }));
  for (const tiebreakers of [["h2h", "points_for"], ["division", "h2h"], ["category_wins", "draft_position"]] as Tiebreaker[][]) for (let seed = 0; seed < 40; seed++) {
    const seeding: OddsSeeding = { rows, h2h, tiebreakers, draftOrder: [...L.ids].reverse() };
    const got = simulateSeedOdds(teams, L.remaining, 8, 1, mulberry32(seed).next, 1, undefined, seeding);
    // The same season by hand: the same draws, the rows added up, ranked by the standings' own function.
    const draw = mulberry32(seed).next;
    const after = new Map(rows.map((r) => [r.franchiseId, { ...r }]));
    const pairs = new Map(Array.from(h2h, ([k, v]) => [k, { ...v }]));
    for (const { a, b } of L.remaining) {
      const p = winChance(teams.find((t) => t.franchiseId === a)!.strength, teams.find((t) => t.franchiseId === b)!.strength);
      const [won, lost] = draw() < p ? [a, b] : [b, a];
      const W = after.get(won)!, X = after.get(lost)!;
      W.w++; X.l++; W.pointsFor++; W.catWins++;
      if (W.division === X.division) { W.divW++; X.divL++; }
      pairs.get(`${won}|${lost}`)!.w++; pairs.get(`${lost}|${won}`)!.l++;
    }
    const want = rankStandings(Array.from(after.values()).map((r) => ({ ...r, pct: winPct(r.w, r.l, r.t) })), tiebreakers, pairs, seeding.draftOrder).map((r) => r.franchiseId);
    const order = L.ids.slice().sort((x, y) => got.get(x)!.seeds.indexOf(100) - got.get(y)!.seeds.indexOf(100));
    assert.deepEqual(order, want, `${tiebreakers.join(", ")}, season ${seed}`);
  }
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

/** A fixed list of draws, in order. */
const draws = (...xs: number[]) => { let i = 0; return () => xs[i++ % xs.length]; };
const oddsRow = (franchiseId: string, w: number, l: number, pointsFor: number) => ({ franchiseId, w, l, t: 0, pct: winPct(w, l, 0), pointsFor, catWins: 0, divW: 0, divL: 0, divT: 0, division: null });

test("a points league's Points For grows by each team's points a week, never by its wins", () => {
  // A (4-4, 79 points over 8 weeks) splits its two games left and ends 5-5, level with B (5-5, 90 over 10 weeks, done).
  // Points For breaks the tie: A ends near 79 + 2 x 9.875 = 98.75, ahead of B, where adding A's one win made it 80.
  const rows = [oddsRow("A", 4, 4, 79), oddsRow("B", 5, 5, 90), oddsRow("X", 0, 10, 10)];
  const teams = rows.map((r) => ({ franchiseId: r.franchiseId, w: r.w, l: r.l, t: 0, pointsFor: r.pointsFor, strength: 0.5 }));
  const left = [{ a: "A", b: "X", week: 11 }, { a: "A", b: "X", week: 12 }];
  const seeding: OddsSeeding = { rows, h2h: new Map(), tiebreakers: ["points_for"], draftOrder: ["B", "A", "X"] };
  const ppw = pointsPerWeekOf(rows, new Map([["A", 8], ["B", 10], ["X", 10]]));
  assert.equal(ppw.get("A"), 9.875);
  const pts = simulatePlayoffOdds(teams, left, 1, 1, draws(0, 0.999), 1, undefined, seeding, { pointsPerWeek: ppw });
  assert.equal(pts.get("A"), 100);
});

test("the league median game: each week left adds a game against the median to every team that plays", () => {
  // A and B are level at 5-5 and both win their last game; A beats the median that week and B does not.
  const rows = [oddsRow("A", 5, 5, 50), oddsRow("B", 5, 5, 60), oddsRow("X", 0, 10, 0), oddsRow("Y", 0, 10, 0)];
  const teams = rows.map((r) => ({ franchiseId: r.franchiseId, w: r.w, l: r.l, t: 0, pointsFor: r.pointsFor, strength: 0.5 }));
  const left = [{ a: "A", b: "X", week: 11 }, { a: "B", b: "Y", week: 11 }];
  const seeding: OddsSeeding = { rows, h2h: new Map(), tiebreakers: ["points_for"], draftOrder: ["A", "B", "X", "Y"] };
  // Two game draws (both first teams win), then a median draw for A, X, B and Y in that order.
  const rand = () => draws(0, 0, 0, 0.99, 0.99, 0.99);
  assert.equal(simulatePlayoffOdds(teams, left, 1, 1, rand(), 1, undefined, seeding).get("B"), 100, "no median game: level, B on points");
  assert.equal(simulatePlayoffOdds(teams, left, 1, 1, rand(), 1, undefined, seeding, { medianPerWeek: 1 }).get("A"), 100, "A's win over the median puts it ahead");
});

test("the games a matchup hands out come from the matchups, not records that hold median games and adjustments", () => {
  const cats = (wins: number, losses: number, ties: number) => ({ kind: "h2h_categories", wins, losses, ties });
  assert.equal(perMatchupOf([{ result: cats(6, 3, 1) }, { result: cats(4, 5, 1) }], "each_category"), 10);
  assert.equal(perMatchupOf([{ result: cats(6, 3, 1) }], "most_categories"), 1);
  assert.equal(perMatchupOf([{ result: { kind: "h2h_points", a: 90, b: 80, winner: "a" } }, { result: { kind: "bye" } }, { result: null }], "each_category"), 1);
  assert.equal(perMatchupOf([], "each_category"), 1);
});
