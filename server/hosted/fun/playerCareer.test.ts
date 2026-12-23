/**
 * The player card's Career view: one season's row from that season's lines and priced pool, and the
 * chart's tiers cut on a pool's dollars.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { scoringContext } from "@shared/hosted/scoringFormats";
import type { PlayerValue } from "../playerValues";
import { careerRow } from "./playerCareer";
import { tierCuts } from "./playerProfile";

const CATS = ["R", "HR", "RBI", "SB", "AVG"];
const hitter = (playerId: string, stats: Record<string, number>) => ({ playerId, positions: ["2B"], stats });
const lines = {
  hitters: [
    hitter("garcia", { games: 140, pa: 528, ab: 500, hits: 141, doubles: 25, triples: 2, hr: 18, runs: 58, rbi: 70, sb: 22, cs: 4, bb: 24, so: 85, hbp: 2, tb: 224, avg: 0.282 }),
    hitter("other", { games: 150, pa: 650, ab: 580, hits: 170, doubles: 30, triples: 1, hr: 30, runs: 95, rbi: 99, sb: 5, cs: 1, bb: 60, so: 120, hbp: 4, tb: 292, avg: 0.293 }),
  ],
  pitchers: [],
};
const value = (dollars: number, rank: number): PlayerValue => ({ dollars, rate: null, net: null, rank, rateRank: null, kind: "H" });
const values = new Map<string, PlayerValue>([["garcia", value(14.5, 61)], ["other", value(31.2, 12)]]);

test("careerRow: the season's line in the league's columns with the dollars and rank that season earned", () => {
  const row = careerRow({ season: 2024, team: "WSH", age: 24 }, "garcia", lines, values, false, CATS, scoringContext({}))!;
  assert.deepEqual([row.key, row.label, row.season, row.team, row.age], ["2024", "2024 WSH", 2024, "WSH", 24]);
  assert.equal(row.g, 140);
  assert.deepEqual([row.stats.HR, row.stats.R, row.stats.RBI, row.stats.SB], [18, 58, 70, 22]);
  assert.equal(row.stats.AVG, 0.282);
  assert.deepEqual([row.value, row.rank], [14.5, 61]);
  // A season split between clubs prints the year alone.
  assert.equal(careerRow({ season: 2026, team: null, age: 26 }, "garcia", lines, values, false, CATS, null)!.label, "2026");
});

test("careerRow: a season too short to price keeps its stats and has no value; no line that season is no row", () => {
  const unpriced = careerRow({ season: 2020, team: "WSH", age: 20 }, "garcia", lines, new Map(), false, CATS, null)!;
  assert.equal(unpriced.stats.HR, 18);
  assert.deepEqual([unpriced.value, unpriced.rank], [null, null]);
  assert.equal(careerRow({ season: 2019, team: null, age: 19 }, "nobody", lines, values, false, CATS, null), null);
});

test("tierCuts: a star is three a team, a starter fills a lineup spot, each cut read off the pool's dollars", () => {
  const league = { settings: { roster: { slots: { C: 1, "1B": 1, "2B": 1, "3B": 1, SS: 1, OF: 3, UTIL: 1, SP: 5, RP: 2, BN: 5 } } } };
  // 200 hitters priced $40 down to $0.20, best first.
  const dollars = Array.from({ length: 200 }, (_, i) => Math.round((40 - i * 0.2) * 10) / 10);
  const t = tierCuts(league, 10, dollars, false);
  assert.equal(t.kind, "H");
  assert.deepEqual([t.star.rank, t.star.dollars], [30, dollars[29]]);
  assert.deepEqual([t.starter.rank, t.starter.dollars], [90, dollars[89]], "nine hitter spots a team");
  assert.equal(t.poolSize, 200);
  assert.ok(t.bench.rank > t.starter.rank && t.bench.dollars <= t.starter.dollars);
  const p = tierCuts(league, 10, dollars, true);
  assert.deepEqual([p.kind, p.starter.rank], ["P", 70], "seven pitcher spots a team");
  // A cut past the end of a short pool reads its last dollars, never nothing.
  assert.equal(tierCuts(league, 10, [5, 4, 3], false).starter.dollars, 3);
});
