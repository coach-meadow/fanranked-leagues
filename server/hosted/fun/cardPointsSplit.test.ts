/**
 * Card and board points split hitter and pitcher stats. A value
 * line reuses one field name for both sides (so, bb), the ledger does not
 * (K_B / K_P, BB / BB_P, H / H_P). These prove each line scores only its own
 * side's weights and that the card's points match the season engine's points
 * over the same games.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { pointsScore, sumStatLines, DEFAULT_POINTS_WEIGHTS, type StatLine } from "@shared/hosted/scoringFormats";
import { buildDynastyBoard, valueLinePoints, valueStat, type UniversePlayer } from "./dynastyUniverse";
import { cardLineFrom } from "./playerCard";
import { valuationPointsWeights } from "../playerValues";

/** Weights that punish every overlap: hitter and pitcher keys with different signs. */
const W: Record<string, number> = { BB: 1, K_B: -1, H: 1, "1B": 1, XBH: 2, HR: 4, K_P: 3, BB_P: -2, H_P: -1, IP: 1, ER: -2, W: 5 };

const pitcherLine = { games: 1, ip: 6, so: 8, bb: 3, h: 5, er: 2, wins: 1, losses: 0, saves: 0, holds: 0, qs: 1 };
const hitterLine = { games: 1, pa: 5, ab: 4, hits: 2, doubles: 1, triples: 0, hr: 1, runs: 1, rbi: 2, sb: 0, cs: 0, bb: 1, so: 2, hbp: 0, tb: 7 };

test("a pitcher line with SO and BB scores only pitcher weights", () => {
  // 6 IP*1 + 8 K*3 - 3 BB*2 - 5 H*1 - 2 ER*2 + 1 W*5 = 6 + 24 - 6 - 5 - 4 + 5 = 20
  assert.equal(valueLinePoints([{ stats: pitcherLine, role: "P" }], W), 20);
  // The old reading gave his walks the hitter BB weight and scored his strikeouts under K_B too.
  assert.ok(Number.isNaN(valueStat(pitcherLine, "BB", "P")), "a pitcher line has no hitter walks");
  assert.ok(Number.isNaN(valueStat(pitcherLine, "K_B", "P")), "a pitcher line has no hitter strikeouts");
  assert.equal(valueStat(pitcherLine, "BB_P", "P"), 3);
  assert.equal(valueStat(pitcherLine, "H_P", "P"), 5);
});

test("a hitter line scores only hitter weights", () => {
  // H 2 + 1B 0 + XBH 2*2 + HR 4 + BB 1 - K_B 2 = 2 + 0 + 4 + 4 + 1 - 2 = 9
  assert.equal(valueLinePoints([{ stats: hitterLine, role: "H" }], W), 9);
  assert.ok(Number.isNaN(valueStat(hitterLine, "K_P", "H")), "a hitter line has no pitching strikeouts");
  assert.ok(Number.isNaN(valueStat(hitterLine, "BB_P", "H")));
  assert.equal(valueStat(hitterLine, "XBH", "H"), 2);
});

test("a two-way player sums both lines", () => {
  const both = valueLinePoints([{ stats: hitterLine, role: "H" }, { stats: pitcherLine, role: "P" }], W);
  assert.equal(both, 29);
  const card = cardLineFrom({ stats: hitterLine }, { stats: pitcherLine }, ["HR", "K_P", "BB", "BB_P"], W);
  assert.equal(card!.points, 29);
  assert.equal(card!.cats.BB, 1, "hitter walks read off the hitter line");
  assert.equal(card!.cats.BB_P, 3, "walks allowed read off the pitcher line");
  assert.equal(card!.cats.K_P, 8);
  assert.equal(card!.cats.IP, 6);
  assert.equal(card!.cats.AB, 4);
});

test("the dynasty board scores a two-way hitter record with his pitcher twin's line under the one rule", () => {
  const U = (id: string, positions: string[]): UniversePlayer => ({ id, name: id, team: "LAD", positions, isProspect: false, age: null, eta: null, mlbamId: null, consensusRank: null });
  const ln = (playerId: string, stats: Record<string, number>) => ({ playerId, name: playerId, team: "LAD", positions: [], stats } as any);
  const base = {
    universe: [U("h-only", ["OF"]), U("p-only", ["SP"])],
    lines: { hitters: [ln("h-only", hitterLine)], pitchers: [ln("p-only", pitcherLine)] },
    values: new Map(), scope: "all" as const, pool: "all" as const, rostered: new Set<string>(), cats: ["BB", "BB_P"], weights: W,
  };
  const h = buildDynastyBoard({ ...base, slot: "H" });
  assert.equal(h[0].points, 9);
  assert.equal(h[0].cats.BB, 1); assert.equal(h[0].cats.BB_P, null, "a hitter row has no walks allowed");
  const p = buildDynastyBoard({ ...base, slot: "P" });
  assert.equal(p[0].points, 20);
  assert.equal(p[0].cats.BB, null, "a pitcher row has no hitter walks"); assert.equal(p[0].cats.BB_P, 3);
});

test("card points match the season engine's points over the same games", () => {
  // The ledger as ingest writes it: one line per game, split keys, IP as outs.
  const hitterGames: StatLine[] = [
    { AB: 4, H: 2, "2B": 1, "3B": 0, HR: 1, R: 1, RBI: 2, BB: 1, K_B: 1, SB: 1, CS_B: 0, HBP: 0, SF: 0 },
    { AB: 3, H: 1, "2B": 0, "3B": 1, HR: 0, R: 2, RBI: 0, BB: 2, K_B: 2, SB: 0, CS_B: 1, HBP: 1, SF: 0 },
  ];
  const pitcherGames: StatLine[] = [
    { OUTS: 18, ER: 2, K_P: 8, BB_P: 3, H_P: 5, W: 1, L: 0, SV: 0, HLD: 0, QS: 1 },
    { OUTS: 16, ER: 4, K_P: 5, BB_P: 1, H_P: 7, W: 0, L: 1, SV: 0, HLD: 0, QS: 0 },
  ];
  const weights = { ...DEFAULT_POINTS_WEIGHTS, "1B": 1, XBH: 1 };
  // The same span as a Player Values line (the loader's field names, IP in thirds).
  const hitLine = { games: 2, ab: 7, hits: 3, doubles: 1, triples: 1, hr: 1, runs: 3, rbi: 2, bb: 3, so: 3, sb: 1, cs: 1, hbp: 1, tb: 8 };
  const pitchLine = { games: 2, ip: 34 / 3, so: 13, bb: 4, h: 12, er: 6, wins: 1, losses: 1, saves: 0, holds: 0, qs: 1 };

  const engineH = pointsScore(sumStatLines(hitterGames), weights);
  const engineP = pointsScore(sumStatLines(pitcherGames), weights);
  const engineBoth = pointsScore(sumStatLines([...hitterGames, ...pitcherGames]), weights);
  const r1 = (x: number) => Math.round(x * 10) / 10;
  assert.equal(cardLineFrom({ stats: hitLine }, null, [], weights)!.points, r1(engineH));
  assert.equal(cardLineFrom(null, { stats: pitchLine }, [], weights)!.points, r1(engineP));
  assert.equal(cardLineFrom({ stats: hitLine }, { stats: pitchLine }, [], weights)!.points, r1(engineBoth));
});

test("Player Values points weights split by side and spread derived keys", () => {
  const w = valuationPointsWeights({ BB: 1, K_B: -1, K_P: 3, BB_P: -2, H_P: -1, XBH: 2, "2B": 1, NW: 2 });
  assert.deepEqual(w.hitters, { bb: 1, so: -1, doubles: 3, triples: 2, hr: 2 });
  assert.deepEqual(w.pitchers, { so: 3, bb: -2, h: -1, wins: 2, losses: -2 });
});
