import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fitRankDollarScale, lineSeasons, MIN_CALIBRATION_POINTS, playerHorizon, playerSeasonValues, rankDollarScaleFor, SCALE_BOUNDS,
  windowSeasonValues,
} from "./horizonValue";
import { rankValue } from "../rankValue";

const line = (dollars: number[], from = 2027) => ({ from, dollars });
const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test("calibration: least squares through the origin recovers the dollars-per-rank-value scale", () => {
  const points = Array.from({ length: 200 }, (_, i) => ({ rank: i + 1, dollars: 1.3 * rankValue(i + 1) }));
  assert.equal(fitRankDollarScale(points), 1.3);
  // Noise around the line averages out; negative dollars count as zero.
  const noisy = points.map((p, i) => ({ ...p, dollars: p.dollars + (i % 2 ? 2 : -2) }));
  close(fitRankDollarScale(noisy), 1.3, 0.05);
});

test("calibration: too few points reads rankValue as dollars; the fit is clamped", () => {
  const few = Array.from({ length: MIN_CALIBRATION_POINTS - 1 }, (_, i) => ({ rank: i + 1, dollars: 99 }));
  assert.equal(fitRankDollarScale(few), 1);
  assert.equal(fitRankDollarScale([]), 1);
  const huge = Array.from({ length: 100 }, (_, i) => ({ rank: i + 1, dollars: 1000 }));
  assert.equal(fitRankDollarScale(huge), SCALE_BOUNDS.max);
  const zero = Array.from({ length: 100 }, (_, i) => ({ rank: i + 1, dollars: 0 }));
  assert.equal(fitRankDollarScale(zero), SCALE_BOUNDS.min);
});

test("calibration points: MLB players with a rank and a line covering the first season", () => {
  const mlb = Array.from({ length: 100 }, (_, i) => ({ prospect: false, rank: i + 1, line: line([2 * rankValue(i + 1)]) }));
  const noise = [
    { prospect: true, rank: 1, line: line([0]) }, // prospects are what it prices
    { prospect: false, rank: null, line: line([500]) }, // no rank
    { prospect: false, rank: 5, line: line([500], 2028) }, // line starts later
  ];
  assert.equal(rankDollarScaleFor([...mlb, ...noise], 2027), 2);
});

test("lineSeasons: the seasons asked, never below zero; null when not covered", () => {
  assert.deepEqual(lineSeasons(line([5, -1, 3]), 2027, 2), [5, 0]);
  assert.deepEqual(lineSeasons(line([5, 4, 3]), 2028, 2), [4, 3]);
  assert.equal(lineSeasons(line([5, 4, 3]), 2026, 1), null);
  assert.equal(lineSeasons(line([5, 4, 3]), 2027, 5), null);
  assert.equal(lineSeasons(null, 2027, 1), null);
});

test("MLB player: The projected dollars each season; no line = flat rank value", () => {
  const vet = { prospect: false, dynastyValueRank: 37 };
  assert.deepEqual(playerSeasonValues(vet, line([20, 15, 11, 7, 4, 2, 1]), 2027, 1.2), [20, 15, 11, 7, 4]);
  const r = 1.2 * rankValue(37);
  assert.deepEqual(playerSeasonValues(vet, null, 2027, 1.2), [r, r, r, r, r]);
});

test("prospect: rank value before the ETA season, Projected from the ETA season on", () => {
  const r = rankValue(40);
  const kid = { prospect: true, eta: 2029, dynastyValueRank: 40 };
  // Frank already above the rank value at the ETA: plain hand-off at 2029.
  assert.deepEqual(playerSeasonValues(kid, line([0, 1, 20, 25, 30, 30, 30]), 2027, 1), [r, r, 20, 25, 30]);
  // Unknown ETA = two seasons out.
  assert.deepEqual(playerSeasonValues({ ...kid, eta: null }, line([0, 1, 20, 25, 30, 30, 30]), 2027, 1), [r, r, 20, 25, 30]);
  // No line: rank value every season.
  assert.deepEqual(playerSeasonValues(kid, null, 2027, 1), [r, r, r, r, r]);
});

test("prospect hand-off guard: keeps his rank value until the projected line catches up (De Vries case)", () => {
  // ETA this season, but Frank has him arriving later (about $0 for three seasons).
  const elite = { prospect: true, eta: 2027, dynastyValueRank: 59 };
  const r = rankValue(59);
  const v = playerSeasonValues(elite, line([0, 0.3, 0.6, 7, 14, 20, 24]), 2027, 1);
  assert.deepEqual(v, [r, r, r, r, 14], "Projected takes over once he reaches the rank value");
  // Once handed off, Frank's own dips are kept.
  const dip = playerSeasonValues({ ...elite, dynastyValueRank: 400 }, line([30, 2, 25, 25, 25, 25, 25]), 2027, 1);
  assert.deepEqual(dip, [30, 2, 25, 25, 25]);
  // An ETA already past counts as this season.
  assert.deepEqual(playerSeasonValues({ ...elite, eta: 2024 }, line([30, 30, 30, 30, 30, 30, 30]), 2027, 1), [30, 30, 30, 30, 30]);
});

test("Dynasty Window seasons: a prospect counts 0 before his ETA season; the 1/3/5 values keep the full rank value", () => {
  const r = rankValue(41);
  // Unknown ETA = two seasons out (2029 for a 2027 draft).
  const made = playerHorizon({ prospect: true, eta: null, dynastyValueRank: 41 }, line([0, 0, 3.9, 7, 9.4, 8.2, 5.2]), 2027, 1);
  assert.deepEqual(made.window, [0, 0, Math.round(r * 10) / 10]);
  assert.equal(made.h1, Math.round(r * 10) / 10);
  assert.equal(made.h5, Math.round(r * 10) / 10);
  // ETA this season (or past): counted from season one.
  const now = playerHorizon({ prospect: true, eta: 2027, dynastyValueRank: 41 }, null, 2027, 1);
  assert.deepEqual(now.window, [r, r, r].map((v) => Math.round(v * 10) / 10));
  // ETA next season.
  assert.deepEqual(windowSeasonValues({ prospect: true, eta: 2028 }, [5, 6, 7, 8, 9], 2027), [0, 6, 7]);
  // Not a prospect: untouched.
  assert.deepEqual(windowSeasonValues({ prospect: false, eta: 2030 }, [5, 6, 7, 8, 9], 2027), [5, 6, 7]);
});

test("playerHorizon: means of the first 1/3/5 seasons and the three window seasons, rounded to 0.1", () => {
  const h = playerHorizon({ prospect: false, dynastyValueRank: 5 }, line([40.44, 31.06, 27.01, 20, 16, 12, 8]), 2027, 1);
  assert.deepEqual(h, { season: 2027, h1: 40.4, h3: 32.8, h5: 26.9, window: [40.4, 31.1, 27] });
});
