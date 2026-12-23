/**
 * The Rules tab's point values. The league's 25 values printed as one line
 * in stored key order: "H 1, L -4, R 1, W 5, ... HA -0.5, K -0.5, K 1, RBI 1, BBA -1, HB -0.5", hitting and pitching
 * mixed and two entries both "K".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ruleBook } from "./rulesBook";

/** The league's weights, in the order its settings store them. */
const WEIGHTS = { H: 1, L: -4, R: 1, W: 5, "1B": 1, "2B": 2, "3B": 3, BB: 1, BS: -2, CG: 5, ER: -1, HR: 4, IP: 3, NH: 5, QS: 5, SB: 2, SV: 7, HBP: 1, HLD: 4, H_P: -0.5, K_B: -0.5, K_P: 1, RBI: 1, BB_P: -1, HBP_P: -0.5 };
const book = (scoring: Record<string, unknown>) => ruleBook({ league: { kind: "dynasty", leagueType: "keeper", seasonYear: 2027, state: "setup", teamCount: 12, settings: { scoring } }, franchises: [], isCommissioner: false, today: "2026-12-05", draft: null } as any);

test("a points league's values read as a Hitting Points row and a Pitching Points row, in the one stat order, with signs", () => {
  const { pointRows, points } = book({ format: "h2h_points", weights: WEIGHTS }).scoring;
  assert.deepEqual(pointRows.map((r) => r.label), ["Hitting Points", "Pitching Points"]);
  assert.equal(pointRows[0].short, "R +1, H +1, 1B +1, 2B +2, 3B +3, HR +4, RBI +1, SB +2, BB +1, HBP +1, K -0.5");
  assert.equal(pointRows[1].short, "IP +3, W +5, L -4, K +1, HLD +4, SV +7, BS -2, QS +5, CG +5, ER -1, HA -0.5, BBA -1, HB -0.5, NH +5");
  // Every stored value is in one row or the other: 11 hitting and 14 pitching.
  assert.equal(pointRows[0].short.split(", ").length + pointRows[1].short.split(", ").length, Object.keys(WEIGHTS).length);
  // The one-row form (the constitution's line) names each side, so the two strikeout values cannot be confused.
  assert.equal(points?.label, "Points per Stat");
  assert.equal(points?.short, `Hitting: ${pointRows[0].short}. Pitching: ${pointRows[1].short}`);
});

test("a stat worth 0 is left out, a hitting-only list has one row, and a category league has none", () => {
  const hitters = book({ format: "points", weights: { HR: 4, R: 1, IP: 0 } }).scoring;
  assert.deepEqual(hitters.pointRows, [{ label: "Hitting Points", short: "R +1, HR +4", full: "R +1, HR +4" }]);
  assert.equal(hitters.points?.short, "Hitting: R +1, HR +4");
  const cats = book({ format: "h2h_categories", categories: ["R", "HR", "ERA"] }).scoring;
  assert.deepEqual(cats.pointRows, []);
  assert.equal(cats.points, null);
});
