import { test } from "node:test";
import assert from "node:assert/strict";
import { seasonPeriods, seasonWeeks, periodWindows, periodWindowOf, regularSeasonBounds, weeklyBuildDefaults, weekScoringState, PERIOD_KINDS, validatePeriod, validatePeriodRanges, validateWindows, resolvePeriod, periodResetNote, roundWeeksOf, validateRoundWeeks, playoffRoundCount, roundWeeksLine, periodLabel } from "./scoringPeriods";
import { defaultCalendar } from "./calendar";
import { resolveRules, validateRules, weekWindowOf, moveAllowance, lockAtMs, lockFor, locksPerWindow } from "./rules";

// The 2027 default calendar: Opening Day Wed Mar 24 (MLB_SEASON_DATES), playoffs Wed Sep 1, so the regular season runs Mar 24 to Aug 31.
const CAL = defaultCalendar(2027);
const contiguous = (w: { startsOn: string; endsOn: string }[]) => w.every((x, i) => i === 0 || Date.parse(x.startsOn) - Date.parse(w[i - 1].endsOn) === 86_400_000);

test("periods: weekly is the Monday week the site always built", () => {
  const w = seasonPeriods(CAL);
  assert.deepEqual(w, seasonWeeks(CAL), "the default matches seasonWeeks exactly");
  assert.equal(w.length, 22);
  assert.deepEqual(w[0], { week: 1, startsOn: "2027-03-29", endsOn: "2027-04-04" });
  assert.deepEqual(w[21], { week: 22, startsOn: "2027-08-23", endsOn: "2027-08-29" });
  assert.ok(contiguous(w));
  // A Sunday start day moves every boundary back a day.
  const sun = seasonPeriods(CAL, { kind: "weekly", startDay: 0 });
  assert.deepEqual([sun.length, sun[0].startsOn, sun[0].endsOn, sun[21].endsOn], [22, "2027-03-28", "2027-04-03", "2027-08-28"]);
});

test("Build the Schedule opens on the league's own season, not next week on the clock", () => {
  const { from, to } = regularSeasonBounds(CAL);
  const open = (today: string, period?: { kind: "weekly"; startDay: number }) => weeklyBuildDefaults(period, from, to, today);
  assert.deepEqual(open("2026-11-07"), { startsOn: "2027-03-29", weeks: 22 }, "a 2027 league built in November starts in March");
  assert.deepEqual(open("2026-11-07", { kind: "weekly", startDay: 0 }), { startsOn: "2027-03-28", weeks: 22 }, "it follows Week Starts On");
  assert.deepEqual(open("2027-06-02"), { startsOn: "2027-06-07", weeks: 12 }, "mid-season it starts at the next week and counts what is left");
  assert.deepEqual(open("2027-06-07"), { startsOn: "2027-06-14", weeks: 11 }, "a week starting today has already begun");
  assert.deepEqual(open("2027-11-03"), { startsOn: "2027-11-08", weeks: 22 }, "with the season over it falls back to next week on the clock");
});

test("the scoring period hints hold at any number of opponents", () => {
  for (const kind of PERIOD_KINDS) assert.doesNotMatch(kind.desc, /matchup/i, kind.label);
});

test("the commissioner's scoring list says where each week stands", () => {
  const week = { startsOn: "2027-03-29", endsOn: "2027-04-04", final: false };
  assert.equal(weekScoringState(week, "2027-03-28"), "not started");
  assert.equal(weekScoringState(week, "2027-03-29"), "in progress");
  assert.equal(weekScoringState(week, "2027-04-04"), "in progress");
  assert.equal(weekScoringState(week, "2027-04-05"), "ended, not scored");
  assert.equal(weekScoringState({ ...week, final: true }, "2027-03-28"), "final");
});

test("periods: daily is every day of the regular season", () => {
  const w = seasonPeriods(CAL, { kind: "daily" });
  // Opening Day 2027 is Mar 24 (MLB_SEASON_DATES).
  assert.equal(w.length, 161);
  assert.deepEqual(w[0], { week: 1, startsOn: "2027-03-24", endsOn: "2027-03-24" });
  assert.deepEqual(w[160], { week: 161, startsOn: "2027-08-31", endsOn: "2027-08-31" });
  assert.ok(contiguous(w));
});

test("periods: semi-weekly splits each week Mon-Thu and Fri-Sun, or at the chosen day", () => {
  const w = seasonPeriods(CAL, { kind: "semiweekly" });
  assert.equal(w.length, 44);
  assert.deepEqual(w.slice(0, 2).map((x) => [x.startsOn, x.endsOn]), [["2027-03-29", "2027-04-01"], ["2027-04-02", "2027-04-04"]]);
  assert.deepEqual([w[43].startsOn, w[43].endsOn], ["2027-08-27", "2027-08-29"]);
  assert.ok(contiguous(w));
  const wed = seasonPeriods(CAL, { kind: "semiweekly", splitDay: 3 });
  assert.deepEqual(wed.slice(0, 2).map((x) => [x.startsOn, x.endsOn]), [["2027-03-29", "2027-03-30"], ["2027-03-31", "2027-04-04"]]);
});

test("periods: bi-weekly pairs the weeks and folds an odd last week into the last pair", () => {
  const w = seasonPeriods(CAL, { kind: "biweekly" });
  assert.equal(w.length, 11);
  assert.deepEqual([w[0].startsOn, w[0].endsOn, w[10].startsOn, w[10].endsOn], ["2027-03-29", "2027-04-11", "2027-08-16", "2027-08-29"]);
  assert.ok(contiguous(w));
  // 5 full weeks: two pairs, the fifth week joins the second.
  const odd = periodWindows({ kind: "biweekly" }, "2027-05-03", "2027-06-06");
  assert.deepEqual(odd.map((x) => [x.startsOn, x.endsOn]), [["2027-05-03", "2027-05-16"], ["2027-05-17", "2027-06-06"]]);
});

test("periods: monthly follows the calendar and folds a short opening stub into April", () => {
  const w = seasonPeriods(CAL, { kind: "monthly" });
  assert.deepEqual(w.map((x) => [x.startsOn, x.endsOn]), [["2027-03-24", "2027-04-30"], ["2027-05-01", "2027-05-31"], ["2027-06-01", "2027-06-30"], ["2027-07-01", "2027-07-31"], ["2027-08-01", "2027-08-31"]]);
  // A stub under two weeks at the end joins the month before.
  const tail = periodWindows({ kind: "monthly" }, "2027-06-01", "2027-08-05");
  assert.deepEqual(tail.map((x) => [x.startsOn, x.endsOn]), [["2027-06-01", "2027-06-30"], ["2027-07-01", "2027-08-05"]]);
});

test("periods: custom ranges are kept as saved and validated", () => {
  const ranges = [{ startsOn: "2027-03-26", endsOn: "2027-04-11" }, { startsOn: "2027-04-12", endsOn: "2027-04-18" }, { startsOn: "2027-04-19", endsOn: "2027-05-09" }];
  assert.deepEqual(seasonPeriods(CAL, { kind: "custom", ranges }).map((w) => w.week), [1, 2, 3]);
  assert.equal(validatePeriodRanges(ranges, "2027-03-26", "2027-08-31"), null);
  assert.match(validatePeriodRanges([], null, null)!, /at least one/);
  assert.match(validatePeriodRanges([ranges[0], { startsOn: "2027-04-10", endsOn: "2027-04-20" }])!, /overlaps period 1/);
  assert.match(validatePeriodRanges([ranges[0], { startsOn: "2027-04-14", endsOn: "2027-04-20" }])!, /day after period 1/);
  assert.match(validatePeriodRanges([{ startsOn: "2027-04-10", endsOn: "2027-04-01" }])!, /ends before it starts/);
  assert.match(validatePeriodRanges([{ startsOn: "2027-03-20", endsOn: "2027-04-01" }], "2027-03-26", "2027-08-31")!, /before the season/);
  assert.match(validatePeriodRanges([{ startsOn: "2027-08-20", endsOn: "2027-09-05" }], "2027-03-26", "2027-08-31")!, /after the season/);
  assert.equal(validatePeriod({ kind: "custom", ranges }), null);
  assert.match(validatePeriod({ kind: "custom", ranges: [] })!, /at least one/);
  assert.match(validatePeriod({ kind: "fortnightly" })!, /kind/);
  assert.match(validatePeriod({ kind: "weekly", startDay: 7 })!, /startDay/);
  assert.match(validatePeriod({ kind: "semiweekly", startDay: 1, splitDay: 1 })!, /split day/);
  assert.deepEqual(resolvePeriod(null), { kind: "weekly", startDay: 1, splitDay: 5, ranges: [] });
});

test("periods: schedule windows must be dated, ordered and clear of each other", () => {
  assert.equal(validateWindows(seasonPeriods(CAL, { kind: "daily" })), null, "a daily season fits under the cap");
  assert.match(validateWindows([])!, /windows required/);
  assert.match(validateWindows([{ week: 1, startsOn: "2027-04-01", endsOn: "2027-04-07" }, { week: 2, startsOn: "2027-04-05", endsOn: "2027-04-10" }])!, /overlaps/);
  assert.equal(validateWindows([{ week: 1, startsOn: "2027-04-01", endsOn: "2027-04-07" }, { week: 2, startsOn: "2027-04-12", endsOn: "2027-04-18" }]), null, "a gap is allowed (the All-Star break)");
});

test("periods: the move-limit window follows the league's period", () => {
  const league = (period?: any) => ({ settings: period ? { schedule: { period } } : {}, seasonYear: 2027 });
  // Weekly (and no league at all) stays Monday to Sunday, in season and out.
  assert.deepEqual(weekWindowOf("2027-06-09"), { from: "2027-06-07", to: "2027-06-13" });
  assert.deepEqual(weekWindowOf("2027-06-09", league()), { from: "2027-06-07", to: "2027-06-13" });
  assert.deepEqual(weekWindowOf("2027-03-27", league()), { from: "2027-03-22", to: "2027-03-28" }, "opening weekend falls back to its calendar week");
  assert.deepEqual(weekWindowOf("2027-06-09", league({ kind: "daily" })), { from: "2027-06-09", to: "2027-06-09" });
  assert.deepEqual(weekWindowOf("2027-06-09", league({ kind: "biweekly" })), { from: "2027-06-07", to: "2027-06-20" });
  assert.deepEqual(weekWindowOf("2027-06-17", league({ kind: "biweekly" })), { from: "2027-06-07", to: "2027-06-20" });
  assert.deepEqual(weekWindowOf("2027-06-11", league({ kind: "semiweekly" })), { from: "2027-06-11", to: "2027-06-13" });
  assert.deepEqual(weekWindowOf("2027-06-09", league({ kind: "monthly" })), { from: "2027-06-01", to: "2027-06-30" });
  assert.deepEqual(weekWindowOf("2027-04-05", league({ kind: "custom", ranges: [{ startsOn: "2027-03-26", endsOn: "2027-04-11" }] })), { from: "2027-03-26", to: "2027-04-11" });
  assert.deepEqual(periodWindowOf("2027-10-06", { kind: "monthly" }, CAL), { from: "2027-10-01", to: "2027-10-31" }, "outside the season: the calendar month");
  // The limit line says when it resets.
  const rules = resolveRules({ transactions: { weeklyLimit: 2, seasonLimit: 0 } });
  assert.match(moveAllowance(rules, 2, 0).reason!, /Moves reset Monday\./);
  assert.match(moveAllowance(rules, 2, 0, periodResetNote({ kind: "biweekly" })).reason!, /next scoring period starts/);
  assert.equal(periodResetNote({ kind: "daily" }), "Moves reset tomorrow.");
  assert.equal(periodLabel({ kind: "semiweekly" }), "Semi-Weekly, Mon-Thu and Fri-Sun");
});

test("periods: playoff rounds can differ in length", () => {
  assert.equal(roundWeeksOf({ weeksPerRound: 2 }, 3), 2, "no list: every round is weeksPerRound");
  assert.deepEqual([1, 2, 3].map((r) => roundWeeksOf({ weeksPerRound: 1, roundWeeks: [1, 1, 2] }, r)), [1, 1, 2]);
  assert.equal(roundWeeksOf({ weeksPerRound: 1, roundWeeks: [2] }, 2), 1, "rounds past the list fall back");
  assert.equal(validateRoundWeeks([1, 2, 4]), null);
  assert.match(validateRoundWeeks([1, 5])!, /1-4 weeks/);
  assert.match(validateRoundWeeks("2")!, /list/);
  assert.deepEqual([2, 4, 6, 8, 12].map(playoffRoundCount), [1, 2, 3, 3, 4]);
  assert.equal(roundWeeksLine({ teams: 8, weeksPerRound: 1, roundWeeks: [1, 1, 2] }), "rounds of 1, 1 and 2 weeks");
  assert.equal(roundWeeksLine({ teams: 4, weeksPerRound: 2 }), "2 weeks a round");
});

test("lineup periods: cadence period is valid, per-day locks override the league lock", () => {
  assert.equal(validateRules({ lineups: { cadence: "period" } }), null);
  assert.match(validateRules({ lineups: { cadence: "monthly" } })!, /daily, weekly or once per scoring period/);
  assert.equal(validateRules({ lineups: { lockByDay: { "0": "13:00", "6": "first_pitch" } } }), null);
  assert.match(validateRules({ lineups: { lockByDay: { "7": "13:00" } } })!, /weekdays/);
  assert.match(validateRules({ lineups: { lockByDay: { "1": "noon" } } })!, /lockByDay\.1/);
  const rules = resolveRules({ lineups: { cadence: "period", lock: "first_pitch", lockByDay: { "0": "13:00" } } });
  assert.equal(locksPerWindow(rules), true);
  assert.equal(locksPerWindow(resolveRules({ lineups: { cadence: "weekly", lock: "first_pitch" } })), true);
  assert.equal(locksPerWindow(resolveRules(null)), false);
  // Sunday Jun 13 2027 locks at 1:00 pm ET (17:00Z); Monday keeps first pitch.
  assert.equal(lockFor(rules, "2027-06-13"), "13:00");
  assert.equal(lockAtMs(rules, "2027-06-13", Date.parse("2027-06-13T23:10:00Z")), Date.parse("2027-06-13T17:00:00Z"));
  assert.equal(lockAtMs(rules, "2027-06-14", Date.parse("2027-06-14T23:10:00Z")), Date.parse("2027-06-14T23:10:00Z"));
  // And the other way: a fixed league lock with first pitch on one day.
  const fixed = resolveRules({ lineups: { cadence: "daily", lock: "19:00", lockByDay: { "3": "first_pitch" } } });
  assert.equal(lockAtMs(fixed, "2027-06-16", Date.parse("2027-06-16T17:05:00Z")), Date.parse("2027-06-16T17:05:00Z"));
  assert.equal(lockAtMs(fixed, "2027-06-17", Date.parse("2027-06-17T23:10:00Z")), Date.parse("2027-06-17T23:00:00Z"));
  // RS-07: a day game before the fixed hour locks at its first pitch.
  assert.equal(lockAtMs(fixed, "2027-06-17", Date.parse("2027-06-17T17:05:00Z")), Date.parse("2027-06-17T17:05:00Z"));
  // Leagues without lockByDay resolve exactly as before.
  assert.equal(resolveRules({ lineups: { cadence: "weekly", lock: "first_pitch" } }).lineups.lockByDay, undefined);
});
