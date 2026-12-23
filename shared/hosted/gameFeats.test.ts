import { test } from "node:test";
import assert from "node:assert/strict";
import { lineFeats, playFeats, qualityAppearance, fiveInningQualityAppearance, type PbpPlay } from "./gameFeats";

test("lineFeats: multi-hit games and the cycle", () => {
  assert.deepEqual(lineFeats({ H: 1, AB: 4 }), {});
  assert.deepEqual(lineFeats({ H: 2, AB: 4 }), { MHG: 1 });
  assert.deepEqual(lineFeats({ H: 4, "2B": 1, "3B": 1, HR: 1 }), { MHG: 1, CYC: 1 });
  assert.deepEqual(lineFeats({ H: 4, "2B": 2, "3B": 1, HR: 1 }), { MHG: 1 }, "no single, no cycle");
});

test("lineFeats: relief wins, no-hitters and perfect games", () => {
  // Quality appearances have their own test below; these lines carry no earned runs, so most of them earn one.
  const feats = (line: Record<string, number>) => { const { QA: _qa, QA3: _qa3, ...rest } = lineFeats(line); return rest; };
  assert.deepEqual(feats({ W: 1, GS: 1, OUTS: 18 }), {});
  assert.deepEqual(feats({ W: 1, OUTS: 3 }), { RW: 1 });
  // A complete-game no-hitter with a walk is not perfect.
  assert.deepEqual(feats({ GS: 1, CG: 1, OUTS: 27, TBF: 29, H_P: 0, BB_P: 2, W: 1 }), { NH: 1 });
  assert.deepEqual(feats({ GS: 1, CG: 1, OUTS: 27, TBF: 27, H_P: 0, BB_P: 0, HBP_P: 0, W: 1 }), { NH: 1, PG: 1 });
  // Reaching on an error: 27 outs from 28 batters is not perfect.
  assert.deepEqual(feats({ GS: 1, CG: 1, OUTS: 27, TBF: 28, H_P: 0 }), { NH: 1 });
  // A rain-shortened complete game is a no-hitter but never perfect (under 27 outs).
  assert.deepEqual(feats({ GS: 1, CG: 1, OUTS: 18, TBF: 18, H_P: 0 }), { NH: 1 });
  assert.deepEqual(feats({ GS: 1, CG: 1, OUTS: 27, TBF: 30, H_P: 3 }), {});
});

test("quality appearances: the earned runs an outing may carry for its length", () => {
  // Innings in outs: 1 1/3 = 4, 2 1/3 = 7, 2 2/3 = 8, 5 = 15, 5 1/3 = 16, 7 2/3 = 23, 8 = 24.
  const qa: [number, number, boolean][] = [
    [3, 0, false], [4, 0, true], [7, 0, true], [7, 1, false],
    [8, 1, true], [15, 1, true], [15, 2, false],
    [16, 2, true], [23, 2, true], [23, 3, false],
    [24, 3, true], [27, 3, true], [27, 4, false],
  ];
  for (const [outs, er, yes] of qa) assert.equal(qualityAppearance(outs, er), yes, `${outs} outs, ${er} earned`);
  // Five innings or more at 4.50 or better: one earned run for every two innings.
  const five: [number, number, boolean][] = [[14, 0, false], [15, 2, true], [15, 3, false], [18, 3, true], [18, 4, false], [21, 3, true], [27, 4, true], [27, 5, false]];
  for (const [outs, er, yes] of five) assert.equal(fiveInningQualityAppearance(outs, er), yes, `${outs} outs, ${er} earned`);
  // On the line: a starter and a reliever both earn one, and a hitter's line never does.
  assert.deepEqual(lineFeats({ GS: 1, OUTS: 18, ER: 2 }), { QA: 1, QA3: 1 });
  assert.deepEqual(lineFeats({ OUTS: 6 }), { QA: 1 });
  assert.deepEqual(lineFeats({ GS: 1, OUTS: 15, ER: 2 }), { QA3: 1 }, "five innings and two runs: 3.60, but one run too many for its band");
  assert.deepEqual(lineFeats({ H: 1, AB: 4 }), {});
});

const play = (eventType: string, batter: number, inning: number, half: "top" | "bottom", awayScore: number, homeScore: number, rbi = 0): PbpPlay => ({
  result: { eventType, rbi, awayScore, homeScore }, about: { inning, halfInning: half, isComplete: true }, matchup: { batter: { id: batter } },
});

test("playFeats: grand slams are home runs with 4 RBI", () => {
  const f = playFeats([play("home_run", 11, 3, "top", 4, 0, 4), play("home_run", 12, 4, "bottom", 4, 1, 1), play("strikeout", 13, 9, "bottom", 4, 1)]);
  assert.deepEqual(Object.fromEntries(f), { 11: { GSH: 1 } });
});

test("playFeats: a ground ball double play counts for the pitcher, never the batter", () => {
  const dp = (batter: number, pitcher: number, eventType = "grounded_into_double_play"): PbpPlay => ({ ...play(eventType, batter, 3, "top", 0, 0), matchup: { batter: { id: batter }, pitcher: { id: pitcher } } });
  // Two for pitcher 70, one for 71; a line drive double play is not grounded into.
  const f = playFeats([dp(80, 70), dp(81, 70), dp(82, 71), dp(83, 70, "double_play"), play("strikeout", 84, 4, "top", 0, 0)]);
  assert.deepEqual(Object.fromEntries(f), { 70: { GIDP_P: 2 }, 71: { GIDP_P: 1 } });
});

test("playFeats: a walk-off hit is the last play, bottom 9th or later, taking the lead", () => {
  const plays = [play("single", 21, 9, "top", 3, 2), play("double", 22, 9, "bottom", 3, 3, 1), play("single", 23, 9, "bottom", 3, 4, 1)];
  assert.deepEqual(Object.fromEntries(playFeats(plays)), { 23: { WOH: 1 } });
  // Extra innings, a walk-off grand slam earns both.
  const slam = [play("strikeout", 30, 10, "top", 5, 5), play("home_run", 31, 10, "bottom", 5, 9, 4)];
  assert.deepEqual(Object.fromEntries(playFeats(slam)), { 31: { GSH: 1, WOH: 1 } });
  // A walk with the bases loaded ends the game but is not a hit.
  assert.deepEqual(Object.fromEntries(playFeats([play("walk", 40, 9, "bottom", 2, 3, 1)])), {});
  // The home team already led: the last play of a game the home side won is not a walk-off.
  assert.deepEqual(Object.fromEntries(playFeats([play("single", 50, 8, "bottom", 1, 3), play("single", 51, 9, "bottom", 1, 4, 1)])), {});
  // Top of the 9th never walks off.
  assert.deepEqual(Object.fromEntries(playFeats([play("single", 60, 9, "top", 4, 3, 1)])), {});
  assert.equal(playFeats(null).size, 0);
});
