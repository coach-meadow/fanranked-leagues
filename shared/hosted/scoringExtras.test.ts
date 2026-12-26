import { test } from "node:test";
import assert from "node:assert/strict";
import {
  medianOf, pointsVsMedian, categoriesVsMedian, medianRecord, medianGameOn, medianModeOf,
  resolveExcludeGames, validateExcludeGames, exclusionChanges, optimalSide, optimalPointsOn,
} from "./scoringExtras";
import { resolveRules, validateRules, capBySlot, capPitching, slotCapOf, capsOn, underIpMinimum, type PitchDay } from "./rules";
import { h2hCategories } from "./scoringFormats";

test("median game: medians, points outcomes and category outcomes per mode", () => {
  assert.equal(medianOf([3, 1, 2]), 2);
  assert.equal(medianOf([4, 1, 3, 2]), 2.5);
  assert.equal(medianOf([]), null);

  const pts = pointsVsMedian(new Map([["a", 3], ["b", 6], ["c", 9], ["d", 12]]));
  assert.equal(pts.median, 7.5);
  assert.deepEqual(["a", "b", "c", "d"].map((f) => pts.sides.get(f)!.outcome), ["l", "l", "w", "w"]);
  const odd = pointsVsMedian(new Map([["a", 3], ["b", 6], ["c", 9]]));
  assert.equal(odd.sides.get("b")!.outcome, "t");

  const totals = new Map([
    ["a", { HR: 1, ER: 1, OUTS: 27 }],
    ["b", { HR: 3, ER: 6, OUTS: 27 }],
    ["c", { HR: 5, ER: 3, OUTS: 27 }],
  ]);
  const cats = categoriesVsMedian(totals, ["HR", "ERA"], null);
  assert.equal(cats.medians.HR, 3);
  const a = cats.sides.get("a")!, c = cats.sides.get("c")!;
  // a: HR below the median (loss), ERA 1.00 below the 3.00 median, lower wins (win).
  assert.deepEqual(a.perCategory.map((x) => x.outcome), ["l", "w"]);
  assert.equal(a.outcome, "t");
  assert.deepEqual({ w: c.wins, l: c.losses, t: c.ties }, { w: 1, l: 0, t: 1 });
  assert.equal(c.outcome, "w");
  assert.deepEqual(medianRecord(c, "each"), { w: 1, l: 0, t: 1 });
  assert.deepEqual(medianRecord(c, "total"), { w: 1, l: 0, t: 0 });
  // A voided category reads null and loses to the median.
  const voided = categoriesVsMedian(totals, ["ERA"], null, new Map([["a", ["ERA"]]]));
  assert.equal(voided.sides.get("a")!.perCategory[0].outcome, "l");

  assert.equal(medianGameOn({ scoring: { format: "h2h_points" } }), false);
  assert.equal(medianGameOn({ scoring: { format: "h2h_points", medianGame: true } }), true);
  assert.equal(medianGameOn({ scoring: { format: "roto_5x5", medianGame: true } }), false);
  assert.equal(medianModeOf({ scoring: { h2hMode: "most_categories" } }), "total");
  assert.equal(medianModeOf({ scoring: {} }), "each");
  assert.equal(medianModeOf({ scoring: { medianMode: "total" } }), "total");
});

test("NF-4: a best K/BB beats a median that sits between a finite K/BB and a best one; two best middles tie", () => {
  const staff = (K_P: number, BB_P: number) => ({ K_P, BB_P, OUTS: 27 });
  // Four teams, two of them walking nobody: the upper middle value is a best ratio and the lower one 3.00.
  const four = categoriesVsMedian(new Map([["a", staff(6, 3)], ["b", staff(9, 3)], ["c", staff(5, 0)], ["d", staff(7, 0)]]), ["KBB"], null);
  assert.deepEqual(["a", "b", "c", "d"].map((f) => four.sides.get(f)!.perCategory[0].outcome), ["l", "l", "w", "w"]);
  // Six teams, four walking nobody: both middle values are the best, so those teams tie the median (two best ratios tie).
  const six = categoriesVsMedian(new Map([["a", staff(6, 3)], ["b", staff(9, 3)], ["c", staff(5, 0)], ["d", staff(7, 0)], ["e", staff(4, 0)], ["f", staff(8, 0)]]), ["KBB"], null);
  assert.deepEqual(["a", "b", "c", "d", "e", "f"].map((f) => six.sides.get(f)!.perCategory[0].outcome), ["l", "l", "t", "t", "t", "t"]);
});

test("excluded games: clean lists, validation, and what changed", () => {
  assert.deepEqual(resolveExcludeGames({}), { dates: [], gamePks: [] });
  assert.deepEqual(resolveExcludeGames({ scoring: { excludeGames: { dates: ["2027-04-02", "bad", "2027-04-01"], gamePks: [5, "7", -1, 5] } } }), { dates: ["2027-04-01", "2027-04-02"], gamePks: [5, 7] });
  assert.equal(validateExcludeGames({ dates: ["2027-04-01"], gamePks: [1] }), null);
  assert.ok(validateExcludeGames({ dates: ["April 1"] }));
  assert.ok(validateExcludeGames({ gamePks: [1.5] }));
  assert.deepEqual(exclusionChanges({ dates: ["2027-04-01"], gamePks: [1, 2] }, { dates: ["2027-04-02"], gamePks: [2, 3] }), { dates: ["2027-04-01", "2027-04-02"], gamePks: [1, 3] });
});

test("optimal lineup: bench points never read below zero; points formats only", () => {
  assert.deepEqual(optimalSide(10, 16), { actual: 10, optimal: 16, bench: 6 });
  assert.deepEqual(optimalSide(10, 9.5), { actual: 10, optimal: 10, bench: 0 });
  assert.equal(optimalPointsOn({ scoring: { format: "h2h_points" } }), true);
  assert.equal(optimalPointsOn({ scoring: { format: "points" } }), true);
  assert.equal(optimalPointsOn({ scoring: { format: "h2h_categories" } }), false);
});

test("stat caps by position: per-slot games caps fall back to the league cap; pitcher slots cap only when listed", () => {
  const rules = resolveRules({ gamesCapPerSlot: 3, gamesCapBySlot: { C: 1, RP: 2 } } as any);
  assert.equal(slotCapOf(rules, "C", false), 1);
  assert.equal(slotCapOf(rules, "OF", false), 3);
  assert.equal(slotCapOf(rules, "RP", true), 2);
  assert.equal(slotCapOf(rules, "SP", true), 0);
  assert.equal(capsOn(resolveRules(null)), false);
  assert.equal(capsOn(resolveRules({ startsMax: 7 } as any)), true);
  const lines = [
    { date: "2027-04-01", slot: "C", games: 1, line: { HR: 1 } },
    { date: "2027-04-02", slot: "C", games: 1, line: { HR: 1 } },
    { date: "2027-04-01", slot: "OF", games: 1, line: { HR: 1 } },
    { date: "2027-04-02", slot: "OF", games: 1, line: { HR: 1 } },
  ];
  const r = capBySlot(lines, (s) => slotCapOf(rules, s, false));
  assert.equal(r.line.HR, 3);
  assert.deepEqual(r.games, { C: 1, OF: 2 });
  assert.equal(validateRules({ gamesCapBySlot: { C: 5 }, startsMax: 7, ipMax: 60, gsMinimum: 2 }), null);
  assert.ok(validateRules({ startsMax: -1 }));
  assert.ok(validateRules({ gamesCapBySlot: { C: 1.5 } }));
});

test("pitcher caps: starts past the cap do not count (date order), relief still does; the innings cap stops the outing that passes it", () => {
  const days: PitchDay[] = [
    { date: "2027-04-03", key: "sp2", line: { GS: 1, OUTS: 18, K_P: 9 } },
    { date: "2027-04-01", key: "sp1", line: { GS: 1, OUTS: 15, K_P: 5 } },
    { date: "2027-04-02", key: "rp1", line: { OUTS: 3, K_P: 2 } },
  ];
  const starts = capPitching(days, { startsMax: 1, ipMax: 0 });
  assert.equal(starts.line.K_P, 7, "the 04-01 start and the relief outing count; the 04-03 start does not");
  assert.equal(starts.starts, 1);
  const innings = capPitching(days, { startsMax: 0, ipMax: 7 });
  assert.equal(innings.line.K_P, 7, "5 + 1 innings fit under 7; the 6-inning start would pass it");
  assert.equal(innings.capped, true);
  assert.equal(capPitching(days, { startsMax: 0, ipMax: 0 }).line.K_P, 16);
});

test("pitcher caps: a start past the starts cap does not score, so it never crosses the innings cap and later relief still counts (replay R3)", () => {
  const days: PitchDay[] = [
    { date: "2027-04-01", key: "sp1", line: { GS: 1, OUTS: 18, K_P: 6 } },
    // Past the starts cap: it does not score. Its 7 innings would also cross the 10-inning cap.
    { date: "2027-04-02", key: "sp2", line: { GS: 1, OUTS: 21, K_P: 8 } },
    { date: "2027-04-03", key: "rp1", line: { OUTS: 3, K_P: 2 } },
    { date: "2027-04-04", key: "rp2", line: { OUTS: 6, K_P: 3 } },
    // This relief outing would take the counted innings from 9 to 11: the innings cap stops it and every one after.
    { date: "2027-04-05", key: "rp3", line: { OUTS: 6, K_P: 4 } },
    { date: "2027-04-06", key: "rp4", line: { OUTS: 1, K_P: 1 } },
  ];
  const r = capPitching(days, { startsMax: 1, ipMax: 10 });
  assert.equal(r.line.K_P, 11, "the first start and the two relief outings after the skipped start count");
  assert.equal(r.starts, 1);
  assert.equal(r.outs, 27);
  assert.equal(r.capped, true);
  // A start under the starts cap that crosses the innings cap still stops the period, as before.
  const crossing = capPitching([{ date: "2027-04-01", key: "sp1", line: { GS: 1, OUTS: 33, K_P: 9 } }, { date: "2027-04-02", key: "rp1", line: { OUTS: 3, K_P: 2 } }], { startsMax: 2, ipMax: 10 });
  assert.equal(crossing.line.K_P, undefined);
  assert.equal(crossing.capped, true);
});

test("weekly innings and starts minimums: a staff under them loses the rate categories in head-to-head", () => {
  const rules = resolveRules({ ipMinimum: 5, gsMinimum: 1 } as any);
  const small = { OUTS: 9, ER: 0, GS: 1 };
  const big = { OUTS: 27, ER: 3, GS: 1 };
  assert.equal(underIpMinimum(small, rules), true);
  assert.equal(underIpMinimum(big, rules), false);
  assert.equal(underIpMinimum({ OUTS: 30, ER: 0, GS: 0 }, rules), true, "no starts is under the starts minimum");
  const r = h2hCategories(small, big, ["ERA"], null, { a: ["ERA", "WHIP", "K9"] });
  assert.equal(r.perCategory[0].winner, "b");
  assert.equal(h2hCategories(small, big, ["ERA"]).perCategory[0].winner, "a");
});
