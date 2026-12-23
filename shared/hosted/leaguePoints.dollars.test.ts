/**
 * A points league's seasons in dollars at the league's own rate: the spendable dollars, the rate, the
 * pool's year-one dollars against the budget, a season above replacement with its band, an estimated season, a season at
 * or under replacement with the edge rule's part under replacement, and the row join with its fallbacks.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { leagueSpendable, playerPoints, pointsContext, pointsSeasonDollars, seasonsInPointsDollars, type PointsSeason, type PointsStoredSeason, type PointsValueLine, type SideWeights } from "./leaguePoints";
import { seasonsInLeague, storedBelow } from "./leagueFrank";

const W: SideWeights = {
  hitters: { singles: 1, doubles: 2, triples: 3, hr: 4, runs: 1, rbi: 1, sb: 2, bb: 1, hbp: 1, so: -1 },
  pitchers: { ip: 1, so: 1, wins: 10, saves: 7, er: -1, qs: 3, holds: 3, losses: -5 },
};
type Line = Record<string, number>;
const season = (playerType: "hitter" | "pitcher", yearsOut: number, stats: Line, extra: Partial<PointsStoredSeason> = {}): PointsStoredSeason => ({
  season: 2026 + yearsOut, yearsOut, playerType, stats, dollars: 10, p25: 5, p75: 15, pActive: 1, ...extra,
});
const hitLine = (pa: number, avg: number, hr: number, runs: number, rbi: number, sb: number): Line => ({ pa, ab: Math.round(pa * 0.88), avg, hr, runs, rbi, sb, age: 27 });
const pitLine = (ip: number, so: number, wins: number, saves: number, era: number): Line => ({ ip, so, wins, saves, era, whip: 1.2, age: 28 });
const vl = (playerId: string, stats: Line): PointsValueLine => ({ playerId, stats });

/** The rule file's own fixture: four hitters and three pitchers with lines, one rank-only hitter. */
function fixture() {
  const seasons = new Map<string, PointsStoredSeason[]>([
    ["star", [season("hitter", 1, hitLine(650, 0.3, 35, 100, 105, 15)), season("hitter", 2, hitLine(640, 0.295, 33, 98, 100, 12), { pActive: 0.9 })]],
    ["good", [season("hitter", 1, hitLine(600, 0.27, 22, 80, 75, 8)), season("hitter", 2, hitLine(590, 0.27, 21, 78, 72, 7), { pActive: 0.8 })]],
    ["fringe", [season("hitter", 1, hitLine(450, 0.24, 12, 50, 48, 3)), season("hitter", 2, hitLine(400, 0.24, 10, 45, 40, 2), { pActive: 0.5 })]],
    ["noline", [season("hitter", 1, hitLine(300, 0.25, 8, 35, 30, 2)), season("hitter", 2, hitLine(300, 0.25, 8, 35, 30, 2))]],
    ["rankonly", [season("hitter", 1, { age: 20, pa: 0 }, { dollars: 0, p25: 0, p75: 0, pActive: 0 }), season("hitter", 2, { age: 21, pa: 0 }, { dollars: 4, p25: 1, p75: 9, pActive: 0.6 })]],
    ["ace", [season("pitcher", 1, pitLine(190, 220, 15, 0, 3.0)), season("pitcher", 2, pitLine(185, 210, 14, 0, 3.2), { pActive: 0.9 })]],
    ["closer", [season("pitcher", 1, pitLine(72, 112, 4, 29, 2.5)), season("pitcher", 2, pitLine(61.7, 127.8, 3.9, 67.4, 1.84), { pActive: 0.8 })]],
    ["setup", [season("pitcher", 1, pitLine(65, 70, 3, 0, 3.8)), season("pitcher", 2, pitLine(60, 66, 3, 5, 3.9), { pActive: 0.7 })]],
  ]);
  const valueLines = {
    hitters: [
      vl("star", { pa: 650, doubles: 39, triples: 3, bb: 78, hbp: 6.5, so: 130 }),
      vl("good", { pa: 600, doubles: 24, triples: 6, bb: 48, hbp: 6, so: 132 }),
      vl("fringe", { pa: 450, doubles: 18, triples: 0, bb: 27, hbp: 0, so: 135 }),
      vl("noline", { pa: 0, doubles: 0 }),
    ],
    pitchers: [
      vl("ace", { ip: 190, qs: 22, holds: 0, losses: 7 }),
      vl("closer", { ip: 72, qs: 0, holds: 2, losses: 3 }),
      vl("setup", { ip: 65, qs: 0, holds: 26, losses: 4 }),
    ],
  };
  return { seasons, valueLines };
}

const HITTERS = ["star", "good", "fringe", "noline"];
const PITCHERS = ["ace", "closer", "setup"];
const TEAMS = 2, BUDGET = 100, POOL = { hitters: 3, pitchers: 3 };

test("spendable: teams x budget, less $1 for every pool spot (the valuation's own floor)", () => {
  assert.equal(leagueSpendable(12, 260, { hitters: 168, pitchers: 108 }), 12 * 260 - 276);
  assert.equal(leagueSpendable(TEAMS, BUDGET, POOL), 194);
});

test("the rate: spendable dollars over the pool's year-one points above replacement; no budget, no rate", () => {
  const { seasons, valueLines } = fixture();
  const spendable = leagueSpendable(TEAMS, BUDGET, POOL);
  const ctx = pointsContext({ weights: W, pool: POOL, seasons, valueLines, spendable });
  // The pool: the top three of each side by year-one expected points (the ranking replacement is cut from).
  const y1 = (id: string) => playerPoints(id, seasons.get(id)!, ctx)!.seasons[0];
  const top = (ids: string[], n: number) => ids.map(y1).sort((a, b) => b.expected! - a.expected!).slice(0, n);
  const poolPoints = [...top(HITTERS, 3), ...top(PITCHERS, 3)].reduce((s, x) => s + x.aboveReplacement, 0);
  assert.ok(poolPoints > 0);
  assert.ok(Math.abs(ctx.dollarsPerPoint - spendable / poolPoints) < 0.01 * ctx.dollarsPerPoint, `${ctx.dollarsPerPoint} vs ${spendable / poolPoints}`);
  // One rate for both sides: a point is a point.
  assert.equal(typeof ctx.dollarsPerPoint, "number");
  assert.equal(pointsContext({ weights: W, pool: POOL, seasons, valueLines }).dollarsPerPoint, 0, "built without a budget: no rate");
  assert.equal(pointsContext({ weights: W, pool: POOL, seasons, valueLines, spendable: 0 }).dollarsPerPoint, 0);
  assert.equal(pointsContext({ weights: W, pool: POOL, seasons, valueLines, spendable: -5 }).dollarsPerPoint, 0);
});

test("the pool's year-one dollars add up to the league's budget, less $1 for each side's replacement player (who reads $0)", () => {
  const { seasons, valueLines } = fixture();
  const ctx = pointsContext({ weights: W, pool: POOL, seasons, valueLines, spendable: leagueSpendable(TEAMS, BUDGET, POOL) });
  const y1 = (id: string) => playerPoints(id, seasons.get(id)!, ctx)!.seasons[0];
  const top = (ids: string[], n: number) => ids.map(y1).sort((a, b) => b.expected! - a.expected!).slice(0, n);
  const pool = [...top(HITTERS, 3), ...top(PITCHERS, 3)];
  const total = pool.reduce((s, x) => s + pointsSeasonDollars(x, ctx.dollarsPerPoint).dollars, 0);
  const atReplacement = pool.filter((x) => x.aboveReplacement === 0).length;
  assert.equal(atReplacement, 2, "the last player in each side's pool is replacement level");
  // Every year-one pActive in the fixture is 1, so each priced player's $1 floor is a whole dollar.
  assert.ok(Math.abs(total - (TEAMS * BUDGET - atReplacement)) < 0.3, `${total} vs ${TEAMS * BUDGET - atReplacement}`);
});

const pts = (s: Partial<PointsSeason>): PointsSeason => ({ season: 2027, pActive: 1, conditional: 400, expected: 400, aboveReplacement: 100, low: 60, high: 150, estimated: false, ...s });

test("a season above replacement: rate x points above replacement plus $1 x pActive; the band moves with it, never under $0", () => {
  assert.deepEqual(pointsSeasonDollars(pts({ pActive: 0.8 }), 0.5), { dollars: 50.8, p25: 30.8, p75: 75.8 });
  assert.deepEqual(pointsSeasonDollars(pts({ pActive: null }), 0.5), { dollars: 51, p25: 31, p75: 76 }, "no pActive reads as 1");
  assert.deepEqual(pointsSeasonDollars(pts({ pActive: 1, aboveReplacement: 10, low: -20, high: 15 }), 0.5), { dollars: 6, p25: 0, p75: 8.5 }, "the low never under $0");
  assert.deepEqual(pointsSeasonDollars(pts({ aboveReplacement: 33.3, low: 20, high: 50 }), 0.37), { dollars: 13.3, p25: 8.4, p75: 19.5 }, "to the tenth");
  assert.deepEqual(pointsSeasonDollars(pts({ pActive: 0.8 }), 0.5, -4), { dollars: 50.8, p25: 30.8, p75: 75.8 }, "above replacement never takes the part under it");
});

test("an estimated season (no stored line): rate x points above replacement, no $1", () => {
  assert.deepEqual(pointsSeasonDollars(pts({ estimated: true, conditional: null, expected: null, pActive: 0.6, aboveReplacement: 40, low: 10, high: 90 }), 0.5), { dollars: 20, p25: 5, p75: 45 });
});

test("at or under replacement: $0 from the points, then the part under replacement the edge rule shows", () => {
  assert.deepEqual(pointsSeasonDollars(pts({ aboveReplacement: 0, low: 0, high: 0 }), 0.5), { dollars: 0, p25: 0, p75: 0 });
  assert.deepEqual(pointsSeasonDollars(pts({ aboveReplacement: 0, low: 0, high: 0 }), 0.5, -3.4), { dollars: -3.4, p25: -3.4, p75: -3.4 });
  assert.deepEqual(pointsSeasonDollars(pts({ estimated: true, aboveReplacement: 0, low: 0, high: 0 }), 0.5, -1.2), { dollars: -1.2, p25: -1.2, p75: -1.2 });
});

test("seasonsInPointsDollars: matched seasons take the points' dollars; the part under replacement as the edge rule adds it; the rest keeps the edge rule", () => {
  type Row = { season: number; dollars: number | null; p25: number | null; p75: number | null; pActive?: number | null; dollarsRaw?: number | null; rank: number };
  const rows: Row[] = [
    { season: 2026, dollars: 3, p25: 1, p75: 5, rank: 9 },
    { season: 2027, dollars: 10, p25: 5, p75: 15, pActive: 1, rank: 9 },
    { season: 2028, dollars: 0, p25: 0, p75: 2, pActive: 0.8, dollarsRaw: -2.5, rank: 9 },
    { season: 2029, dollars: 6, p25: 2, p75: 9, pActive: 0.6, dollarsRaw: -1, rank: 9 },
    { season: 2030, dollars: 5, p25: 2, p75: 8, pActive: 0.5, rank: 9 },
  ];
  const points = { seasons: [
    pts({ season: 2026, aboveReplacement: 0, low: 0, high: 0 }),
    pts({ season: 2027, aboveReplacement: 0, low: 0, high: 0 }),
    // A thin stored line far under replacement: no negative from the points, only Frank's stored part.
    pts({ season: 2028, aboveReplacement: 0, low: 0, high: 0, pActive: 0.8 }),
    pts({ season: 2029, aboveReplacement: 20, low: 10, high: 30, pActive: 0.6 }),
  ] };
  const out = seasonsInPointsDollars(rows, points, 0.5, 4, 2027, -1.7);
  const edged = seasonsInLeague(rows, 4, 2027, -1.7);
  assert.deepEqual(out[0], { ...rows[0], dollars: 0, p25: 0, p75: 0 }, "before the priced season: no part under replacement");
  assert.deepEqual(out[1], { ...rows[1], dollars: -1.7, p25: -1.7, p75: -1.7 }, "the priced season: the league price under $0");
  assert.equal(storedBelow(rows[2]), -2.5);
  assert.deepEqual(out[2], { ...rows[2], dollars: -2.5, p25: -2.5, p75: -2.5 }, "a later season: Frank's stored part");
  assert.deepEqual(out[3], { ...rows[3], dollars: 10.6, p25: 5.6, p75: 15.6 }, "above replacement: no part under it, though the row has one");
  assert.deepEqual(out[4], edged[4], "a season the points lack keeps the edge rule");
  assert.equal(out[3].rank, 9, "every other field kept");
  // No points for him, or no rate: exactly the edge rule.
  assert.deepEqual(seasonsInPointsDollars(rows, null, 0.5, 4, 2027, -1.7), edged);
  assert.deepEqual(seasonsInPointsDollars(rows, points, 0, 4, 2027, -1.7), edged);
});
