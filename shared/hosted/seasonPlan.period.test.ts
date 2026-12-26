/**
 * A planned league's scoring period, part 2: weekly from another day, semi-weekly, bi-weekly, daily and
 * monthly build their regular-season windows, playoff weeks, trade deadline and calendar dates from the same plan.
 * That the Monday week is unchanged is seasonPlan.weekly.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applySeasonPlan, buildSeasonPlan, calendarLegend, deadlineChoices, planPeriod, samePlanPeriod, seasonMonths, seasonPlanLine, seasonPlanProblem, seasonPlanSentences,
  seasonPlanText, DEFAULT_SEASON_PLAN, PLAN_PERIOD_KINDS, type SeasonPlanOptions,
} from "./seasonPlan";
import { DEFAULT_PERIOD, MAX_PERIODS, periodWindowOf, playoffRoundCount, resolvePeriod, roundWeeksOf, validatePeriod, validateWindows, weeksBetween, withStartDay } from "./scoringPeriods";
import { seasonDatesProblem } from "./calendar";

const STD: SeasonPlanOptions = { ...DEFAULT_SEASON_PLAN };
const SIX = { teams: 6, weeksPerRound: 1 };
const build = (period: unknown, options: Partial<SeasonPlanOptions> = {}, playoffs: object = SIX, year = 2027) => buildSeasonPlan({ ...STD, ...options }, playoffs, year, { h2h: true, period });
const spans = (list: readonly { from: string; to: string }[]) => list.map((w) => `${w.from.slice(5)}..${w.to.slice(5)}`);
const shift = (iso: string, n: number) => new Date(Date.parse(iso + "T12:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const daysIn = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;

test("the Monday week written out, and custom ranges a plan cannot build, are the same plan as no period at all", () => {
  const options: SeasonPlanOptions = { start: "opening", openingDays: "own", allStar: "before", end: "skip", deadlineWeeks: 2 };
  for (const year of [2026, 2027, 2028]) for (const p of [{ teams: 0 }, { teams: 6 }, { teams: 8, weeksPerRound: 2 }]) {
    const base = buildSeasonPlan(options, p, year, { h2h: true });
    for (const period of [{ kind: "weekly", startDay: 1 }, { kind: "weekly" }, { kind: "custom", ranges: [{ startsOn: `${year}-04-01`, endsOn: `${year}-04-09` }] }, { kind: "nonsense" }, null]) {
      const plan = buildSeasonPlan(options, p, year, { h2h: true, period });
      assert.deepEqual(plan, base, `${year} ${JSON.stringify(period)}`);
      assert.deepEqual(seasonPlanText(plan), seasonPlanText(base));
    }
  }
  assert.deepEqual(planPeriod(undefined), DEFAULT_PERIOD);
  assert.deepEqual(planPeriod({ kind: "custom", startDay: 3, ranges: [{ startsOn: "2027-04-01", endsOn: "2027-04-09" }] }), DEFAULT_PERIOD);
  assert.deepEqual(PLAN_PERIOD_KINDS.map((k) => k.key), ["weekly", "daily", "semiweekly", "biweekly", "monthly"]);
});

test("weeksBetween: a start day moves the week; Monday is the cut it always made", () => {
  assert.deepEqual(weeksBetween("2027-03-25", "2027-04-11"), [{ from: "2027-03-25", to: "2027-03-28" }, { from: "2027-03-29", to: "2027-04-04" }, { from: "2027-04-05", to: "2027-04-11" }]);
  assert.deepEqual(weeksBetween("2027-03-25", "2027-04-11", 1), weeksBetween("2027-03-25", "2027-04-11"));
  assert.deepEqual(weeksBetween("2027-03-25", "2027-04-09", 4), [{ from: "2027-03-25", to: "2027-03-31" }, { from: "2027-04-01", to: "2027-04-07" }, { from: "2027-04-08", to: "2027-04-09" }]);
  assert.deepEqual(weeksBetween("2027-03-25", "2027-04-03", 0), [{ from: "2027-03-25", to: "2027-03-27" }, { from: "2027-03-28", to: "2027-04-03" }]);
  assert.deepEqual(weeksBetween("2027-04-05", "2027-04-04", 3), []);
});

test("weekly from Thursday: the weeks, the playoff weeks and the season's last day all follow the league's week", () => {
  const plan = build({ kind: "weekly", startDay: 4 });
  // Opening Day 2027 is a Wednesday, the last day of a Thursday week: one opening day, joined to the first full week.
  assert.deepEqual(spans(plan.regular.slice(0, 2)), ["03-24..03-31", "04-01..04-07"]);
  assert.equal(plan.regular.length, 22);
  assert.deepEqual(plan.regular[0], { week: 1, from: "2027-03-24", to: "2027-03-31", days: 8, joined: "openingDays" });
  assert.ok(plan.regular.slice(1).every((w) => w.joined === "allStar" || w.days === 7));
  assert.deepEqual(plan.playoffs.map((r) => `${r.short} ${r.from.slice(5)}..${r.to.slice(5)} ${r.weeks}`), ["Rd 1 09-02..09-08 1", "Semis 09-09..09-15 1", "Champ 09-16..09-22 1"]);
  // The last game is Sunday Sep 26; a Thursday week ends on a Wednesday, so the last four days are not scored.
  assert.deepEqual(plan.calendar, { openingDay: "2027-03-24", tradeDeadline: "2027-08-11", playoffsStart: "2027-09-02", seasonEnd: "2027-09-22" });
  assert.deepEqual(plan.unscored, [{ from: "2027-09-23", to: "2027-09-26" }]);
  const t = seasonPlanText(plan);
  assert.equal(t.endLabel, "Play through the last full week, to Wed, Sep 22");
  assert.equal(t.endLine, "Season ends Sep 22. Sep 23 to 26 not scored.");
  assert.equal(t.openingDays, 1);
  assert.equal(t.combineLabel, "Join them to the first full week (Week 1 runs 8 days)");
  assert.equal(t.skipStartOffered, true);
  // A Wednesday week starts on Opening Day: no opening days to place, and skipping them would start on Opening Day
  // again, so the choice is not offered. Other weeks keep it.
  const wed = build({ kind: "weekly", startDay: 3 });
  assert.deepEqual(spans(wed.regular.slice(0, 2)), ["03-24..03-30", "03-31..04-06"]);
  assert.equal(seasonPlanText(wed).openingDays, 0);
  assert.equal(seasonPlanText(wed).skipStartOffered, false);
  assert.equal(build({ kind: "weekly", startDay: 3 }, { start: "skip" }).start, "2027-03-24");
  assert.equal(seasonPlanText(build({ kind: "weekly", startDay: 0 })).skipStartOffered, true);
  assert.equal(seasonPlanText(build(null)).skipStartOffered, true);
  assert.equal(seasonPlanText(build({ kind: "daily" })).skipStartOffered, true);
  assert.equal(t.unit, "Week");
  assert.equal(t.calendarNote, "Fantasy weeks run Thursday to Wednesday, the playoff weeks too. The label on the left of each row is the first fantasy week in that row.");
  // Skip the final week ends one week sooner; a date moves back to a Wednesday.
  assert.equal(build({ kind: "weekly", startDay: 4 }, { end: "skip" }).end, "2027-09-15");
  assert.equal(build({ kind: "weekly", startDay: 4 }, { end: "custom", endDate: "2027-09-12" }).end, "2027-09-08");
  assert.equal(build({ kind: "weekly", startDay: 4 }, { start: "skip" }).start, "2027-03-25", "skipping the opening day starts the first full week");
});

test("weekly from Sunday: the four opening days join the first full week or stand alone", () => {
  const joined = build({ kind: "weekly", startDay: 0 });
  assert.deepEqual(joined.regular[0], { week: 1, from: "2027-03-24", to: "2027-04-03", days: 11, joined: "openingDays" });
  assert.equal(joined.end, "2027-09-25");
  const t = seasonPlanText(joined);
  assert.equal(t.skipLabel, "Skip the opening days, start Sun, Mar 28");
  assert.equal(t.openingDaysTitle, "The 4 Opening Days");
  assert.equal(t.combineLabel, "Join them to the first full week (Week 1 runs 11 days)");
  assert.equal(t.endLine, "Season ends Sep 25. Sep 26 not scored.");
  const own = build({ kind: "weekly", startDay: 0 }, { openingDays: "own" });
  assert.deepEqual(spans(own.regular.slice(0, 2)), ["03-24..03-27", "03-28..04-03"]);
  assert.equal(own.regular[0].note, "Opening Days only");
  assert.equal(build({ kind: "weekly", startDay: 0 }, { start: "skip" }).start, "2027-03-28");
  // A league set up mid-season starts on its own week's first day.
  assert.equal(buildSeasonPlan(STD, SIX, 2027, { period: { kind: "weekly", startDay: 0 }, from: "2027-05-19" }).start, "2027-05-23");
});

test("semi-weekly: each week is cut in two, the opening days join the first period, and the break keeps its choices", () => {
  const period = { kind: "semiweekly", startDay: 1, splitDay: 5 };
  const plan = build(period);
  assert.equal(plan.regular.length, 46);
  // Opening Day is a Wednesday, inside a Monday-to-Thursday period: two opening days, joined to Friday-to-Sunday.
  assert.deepEqual(plan.regular[0], { week: 1, from: "2027-03-24", to: "2027-03-28", days: 5, joined: "openingDays" });
  assert.deepEqual(spans(plan.regular.slice(1, 5)), ["03-29..04-01", "04-02..04-04", "04-05..04-08", "04-09..04-11"]);
  assert.deepEqual(spans(plan.regular.slice(-2)), ["08-30..09-02", "09-03..09-05"]);
  // The playoffs are whole weeks.
  assert.deepEqual(spans(plan.playoffs), ["09-06..09-12", "09-13..09-19", "09-20..09-26"]);
  assert.deepEqual(plan.calendar, { openingDay: "2027-03-24", tradeDeadline: "2027-08-15", playoffsStart: "2027-09-06", seasonEnd: "2027-09-26" });
  // 2027's break is Monday to Thursday, the whole first period of its week: joined after, the week is one matchup.
  const joined = plan.regular.find((w) => w.joined === "allStar")!;
  assert.deepEqual([joined.from, joined.to, joined.days], ["2027-07-12", "2027-07-18", 7]);
  const t = seasonPlanText(plan);
  assert.equal(t.unit, "Period");
  assert.equal(t.openingDaysTitle, "The 2 Opening Days");
  assert.equal(t.combineLabel, "Join them to the first full scoring period (Period 1 runs 5 days)");
  assert.equal(t.ownLabel, "Their own short scoring period");
  assert.equal(t.startLine, "Period 1: Mar 24 to 28, 5 days");
  assert.equal(t.allStarLine, `Period ${joined.week}: Jul 12 to 18, 7 days`);
  assert.equal(t.regularWord, "regular periods");
  assert.equal(t.endLabel, "Play through the last game");
  assert.equal(seasonPlanLine(plan), "46 scoring periods, Mar 24 to Sep 5, playoffs Sep 6 to 26, trade deadline Aug 15");
  // With no game day of its own, "its own matchup" is not offered, and a plan that stored it plays no matchup there.
  assert.deepEqual(t.allStarChoices.map((c) => c.key), ["after", "before", "skip"]);
  const own = build(period, { allStar: "own" });
  assert.deepEqual(own.allStarSkipped, { from: "2027-07-12", to: "2027-07-15" });
  assert.equal(seasonPlanText(own).allStarChoice, "skip");
  assert.equal(seasonPlanText(own).allStarLine, "Jul 12 to 15 not scored.");
  assert.ok(own.regular.every((w) => w.to < "2027-07-12" || w.from > "2027-07-15"));
  // 2026's break is Monday to Wednesday, so its period has Thursday to play: every choice is live.
  const y26 = build(period, { allStar: "own" }, SIX, 2026);
  assert.deepEqual(seasonPlanText(y26).allStarChoices.map((c) => c.key), ["after", "before", "own", "skip"]);
  assert.equal(y26.regular.find((w) => w.from === "2026-07-13")!.note, "1 game day");
  const before = build(period, { allStar: "before" }, SIX, 2026).regular.find((w) => w.joined === "allStar")!;
  assert.deepEqual([before.from, before.to], ["2026-07-10", "2026-07-16"]);
  // Opening Day on the day the second period starts: no opening days at all.
  const wed = build({ kind: "semiweekly", startDay: 1, splitDay: 3 });
  assert.deepEqual(wed.regular[0], { week: 1, from: "2027-03-24", to: "2027-03-28", days: 5 });
  assert.equal(seasonPlanText(wed).openingDays, 0);
});

test("bi-weekly: full weeks in pairs after the opening days, an odd last week joins the pair before, no All-Star choice", () => {
  const plan = build({ kind: "biweekly", startDay: 1 });
  assert.equal(plan.regular.length, 11);
  assert.deepEqual(plan.regular[0], { week: 1, from: "2027-03-24", to: "2027-04-11", days: 19, joined: "openingDays" });
  assert.deepEqual(spans(plan.regular.slice(1, 3)), ["04-12..04-25", "04-26..05-09"]);
  assert.deepEqual(spans(plan.regular.slice(-1)), ["08-16..09-05"]);
  assert.deepEqual(spans(plan.playoffs), ["09-06..09-12", "09-13..09-19", "09-20..09-26"]);
  assert.equal(plan.allStar, null);
  assert.equal(plan.allStarSkipped, null);
  const t = seasonPlanText(plan);
  assert.deepEqual(t.allStarChoices, []);
  assert.equal(t.allStarLine, "Period 8: Jul 5 to 18, 14 days. A two-week period plays through the break.");
  assert.equal(t.combineLabel, "Join them to the first full scoring period (Period 1 runs 19 days)");
  // Two-week rounds and the opening days alone.
  const long = build({ kind: "biweekly", startDay: 1 }, { openingDays: "own" }, { teams: 4, weeksPerRound: 2 });
  assert.deepEqual(spans(long.regular.slice(0, 2)), ["03-24..03-28", "03-29..04-11"]);
  assert.deepEqual(long.playoffs.map((r) => `${r.short} ${r.from.slice(5)}..${r.to.slice(5)} ${r.weeks}`), ["Semis 08-30..09-12 2", "Champ 09-13..09-26 2"]);
  // The deadline counts its weeks in days: three weeks before the regular season's last day.
  assert.equal(long.tradeDeadline, "2027-08-08");
});

test("daily: every day is a matchup, the break days have none, and the playoffs are still whole weeks", () => {
  const plan = build({ kind: "daily" });
  assert.equal(plan.regular.length, 162);
  assert.ok(plan.regular.every((w) => w.from === w.to && w.days === 1));
  assert.deepEqual(spans(plan.regular.slice(0, 2)), ["03-24..03-24", "03-25..03-25"]);
  assert.equal(plan.regular[plan.regular.length - 1].to, "2027-09-05");
  assert.deepEqual(plan.allStarSkipped, { from: "2027-07-12", to: "2027-07-15" });
  assert.deepEqual(plan.unscored, [{ from: "2027-07-12", to: "2027-07-15" }]);
  assert.ok(!plan.regular.some((w) => w.from >= "2027-07-12" && w.from <= "2027-07-15"));
  assert.equal(plan.allStar, null);
  assert.deepEqual(plan.playoffs.map((r) => `${r.short} ${r.from.slice(5)}..${r.to.slice(5)} ${r.weeks}`), ["Rd 1 09-06..09-12 1", "Semis 09-13..09-19 1", "Champ 09-20..09-26 1"]);
  assert.deepEqual(plan.calendar, { openingDay: "2027-03-24", tradeDeadline: "2027-08-15", playoffsStart: "2027-09-06", seasonEnd: "2027-09-26" });
  assert.ok(plan.windows.length <= MAX_PERIODS);
  const t = seasonPlanText(plan);
  assert.equal(t.openingDays, 0);
  assert.equal(t.startHint, "Every day is its own scoring period, so the opening days need no choice.");
  assert.deepEqual(t.allStarChoices, []);
  assert.equal(t.allStarLine, "No matchups Jul 12 to 15: MLB plays no games on the break days.");
  assert.equal(t.startLine, "Period 1: Mar 24, 1 day");
  assert.equal(t.calendarNote, "Scoring periods: Daily. Playoff rounds run in whole weeks. The label on the left of each row is the first scoring period in that row.");
  assert.equal(t.warning, null);
  // The start and end choices still mean what they say: the first Monday, seven days before the last game, or the date itself.
  const cut = build({ kind: "daily" }, { start: "skip", end: "custom", endDate: "2027-09-15", deadlineWeeks: 1 });
  assert.equal(cut.start, "2027-03-29");
  assert.equal(cut.end, "2027-09-15");
  assert.deepEqual(spans(cut.playoffs), ["08-26..09-01", "09-02..09-08", "09-09..09-15"]);
  assert.equal(cut.tradeDeadline, "2027-08-18");
  assert.equal(build({ kind: "daily" }, { end: "skip" }).end, "2027-09-19");
  // No bracket: every day to the last game, less the break.
  assert.equal(build({ kind: "daily" }, {}, { teams: 0 }).regular.length, 183);
  // A league set up mid-season starts the next day (SP11): the day it is set up is already under way.
  assert.equal(buildSeasonPlan(STD, SIX, 2027, { period: { kind: "daily" }, from: "2027-05-19" }).start, "2027-05-20");
});

test("monthly: calendar months before the playoffs, a short month joined to the one beside it", () => {
  const plan = build({ kind: "monthly" });
  assert.deepEqual(spans(plan.regular), ["03-24..04-30", "05-01..05-31", "06-01..06-30", "07-01..07-31", "08-01..09-05"]);
  assert.deepEqual(spans(plan.playoffs), ["09-06..09-12", "09-13..09-19", "09-20..09-26"]);
  assert.equal(plan.tradeDeadline, "2027-08-15");
  const t = seasonPlanText(plan);
  assert.equal(t.openingDays, 0);
  assert.match(t.startHint!, /^A month with fewer than two weeks/);
  assert.deepEqual(t.allStarChoices, []);
  assert.equal(t.allStarLine, "Period 4: Jul 1 to 31, 31 days. A monthly period plays through the break.");
  assert.equal(t.warning, null);
  assert.deepEqual(spans(build({ kind: "monthly" }, {}, { teams: 0 }).regular.slice(-2)), ["08-01..08-31", "09-01..09-26"]);
});

const PERIODS: Record<string, unknown>[] = [
  { kind: "weekly", startDay: 1 }, { kind: "weekly", startDay: 0 }, { kind: "weekly", startDay: 4 }, { kind: "weekly", startDay: 6 },
  { kind: "semiweekly", startDay: 1, splitDay: 5 }, { kind: "semiweekly", startDay: 0, splitDay: 3 }, { kind: "semiweekly", startDay: 2, splitDay: 3 },
  { kind: "biweekly", startDay: 1 }, { kind: "biweekly", startDay: 5 }, { kind: "daily" }, { kind: "monthly" },
];

test("every period: the playoff rounds are the weeks the bracket engine plays, and the windows are a schedule the season can hold", () => {
  const options: Partial<SeasonPlanOptions>[] = [
    {}, { start: "skip", end: "skip" }, { openingDays: "own", allStar: "own" }, { allStar: "before" }, { allStar: "skip" },
    { start: "custom", startDate: "04-14", end: "custom", endDate: "09-09" },
  ];
  const brackets = [{ teams: 0 }, { teams: 4, weeksPerRound: 1 }, { teams: 6, weeksPerRound: 2 }, { teams: 8, weeksPerRound: 1, roundWeeks: [1, 1, 2] }];
  for (const year of [2026, 2027]) for (const period of PERIODS) for (const o of options) for (const p of brackets) {
    const dated = { ...o, ...(o.startDate ? { startDate: `${year}-${o.startDate}` } : {}), ...(o.endDate ? { endDate: `${year}-${o.endDate}` } : {}) };
    const at = `${year} ${JSON.stringify(period)} ${JSON.stringify(o)} ${JSON.stringify(p)}`;
    assert.equal(seasonPlanProblem({ ...STD, ...dated }, p, year, { h2h: true, period }), null, at);
    const plan = build(period, dated, p, year);
    const asb = plan.frame.allStarBreak!;
    // The regular season: in order, no overlap, inside the MLB season, a game day in every period.
    assert.equal(validateWindows(plan.windows), null, at);
    assert.equal(seasonDatesProblem(year, { tradeDeadline: plan.tradeDeadline, windows: plan.windows }), null, at);
    assert.ok(plan.windows.length <= MAX_PERIODS, at);
    for (const w of plan.regular) {
      let games = 0;
      for (let d = w.from; d <= w.to; d = shift(d, 1)) if (d < asb.from || d > asb.to) games++;
      assert.ok(games > 0, `${at}: ${w.from} to ${w.to} has no game day`);
      assert.equal(w.days, daysIn(w.from, w.to), at);
    }
    // The playoffs (playoffEngine insertRound): round 1 starts the day after the regular season's last day, each
    // round is its weeks times seven days, the next starts the day after, and the last ends on Season Ends.
    let next = shift(plan.regular[plan.regular.length - 1].to, 1);
    assert.equal(plan.playoffsStart, next, at);
    for (const r of plan.playoffs) {
      assert.equal(r.from, next, `${at}: ${r.name} starts`);
      assert.equal(r.weeks, roundWeeksOf(p, r.round), at);
      assert.equal(r.to, shift(r.from, 7 * r.weeks - 1), `${at}: ${r.name} is ${r.weeks} whole weeks`);
      next = shift(r.to, 1);
    }
    assert.equal(plan.playoffs.length, playoffRoundCount(p.teams), at);
    assert.equal(plan.calendar.seasonEnd, shift(next, -1), at);
    assert.ok(plan.calendar.seasonEnd <= plan.frame.lastGame, at);
    assert.ok(plan.tradeDeadline >= plan.start && plan.tradeDeadline <= plan.regular[plan.regular.length - 1].to, at);
  }
});

test("the move limit and lineup lock window of a day (periodWindowOf) is the plan's own period once the opening days and the break are behind", () => {
  for (const period of PERIODS) {
    const plan = build(period, {}, SIX);
    for (const day of ["2027-05-12", "2027-06-20", "2027-08-10"]) {
      const mine = plan.regular.find((w) => w.from <= day && day <= w.to)!;
      assert.deepEqual(periodWindowOf(day, resolvePeriod(period), plan.calendar), { from: mine.from, to: mine.to }, `${JSON.stringify(period)} ${day}`);
    }
  }
});

test("a league without matchups keeps the Monday week whatever period it stores", () => {
  for (const period of PERIODS) {
    assert.deepEqual(buildSeasonPlan(STD, SIX, 2027, { h2h: false, period }), buildSeasonPlan(STD, SIX, 2027, { h2h: false }));
    assert.deepEqual(seasonPlanSentences(STD, { h2h: false, period }), seasonPlanSentences(STD, { h2h: false }));
  }
});

test("applySeasonPlan reads settings.schedule.period and never writes it", () => {
  const sections = (schedule: object, format = "h2h_categories") => ({ schedule: { plan: STD, divisionWeeks: 1, ...schedule }, playoffs: SIX, scoring: { format } });
  const none = applySeasonPlan(sections({}), 2027) as { sections: any; plan: any };
  assert.equal(none.plan.windows.length, 22);
  assert.ok(!("period" in none.sections.schedule));
  const period = { kind: "semiweekly", startDay: 1, splitDay: 5, ranges: [] };
  const half = applySeasonPlan(sections({ period }), 2027) as { sections: any; plan: any };
  assert.equal(half.plan.windows.length, 46);
  assert.deepEqual(half.sections.schedule.period, period);
  assert.equal(half.sections.schedule.divisionWeeks, 1);
  assert.deepEqual(half.sections.calendar, { openingDay: "2027-03-24", tradeDeadline: "2027-08-15", playoffsStart: "2027-09-06", seasonEnd: "2027-09-26" });
  const thu = applySeasonPlan(sections({ period: { kind: "weekly", startDay: 4 } }), 2027) as { sections: any; plan: any };
  assert.equal(thu.sections.calendar.seasonEnd, "2027-09-22");
  // Roto: the period is not its plan's business.
  const roto = applySeasonPlan(sections({ period }, "roto_5x5"), 2027) as { sections: any; plan: any };
  assert.deepEqual(roto.plan.windows, (applySeasonPlan(sections({}, "roto_5x5"), 2027) as { plan: any }).plan.windows);
});

test("the calendar of another period: rows P1 to Pn, a Period tooltip, the periods' legend key", () => {
  const plan = build({ kind: "daily" });
  const months = seasonMonths(plan);
  const april = months.find((m) => m.name === "April")!;
  assert.deepEqual(april.rows.map((r) => r.label), ["P9", "P13", "P20", "P27", "P34"]);
  assert.equal(april.rows[0].days[3]!.title, "Period 9, Apr 1");
  const july = months.find((m) => m.name === "July")!;
  assert.deepEqual(july.rows[2].days.map((d) => d!.kind), ["nog", "nog", "nog", "nog", "ra", "rb", "ra"]);
  assert.equal(july.rows[2].days[0]!.title, "Not scored");
  assert.equal(calendarLegend(months, seasonPlanText(plan).unit)[0].label, "Regular-Season Periods (Shades Alternate)");
  // A weekly league off Monday keeps the week's words.
  const thu = build({ kind: "weekly", startDay: 4 });
  const thuMonths = seasonMonths(thu);
  assert.equal(thuMonths.find((m) => m.name === "April")!.rows[0].label, "Wk 2");
  assert.equal(calendarLegend(thuMonths, seasonPlanText(thu).unit)[0].label, "Regular-Season Weeks (Shades Alternate)");
  assert.equal(calendarLegend(thuMonths)[0].label, "Regular-Season Weeks (Shades Alternate)");
});

test("the rule sentences name only the choices the period leaves", () => {
  const s = (period: unknown, o: Partial<SeasonPlanOptions> = {}) => seasonPlanSentences({ ...STD, ...o }, { h2h: true, playoffs: true, period });
  assert.deepEqual(s({ kind: "weekly", startDay: 4 }), ["The opening days join the first full week", "The All-Star break joins the week after", "The season plays through its last full week", "The trade deadline is 3 weeks before the playoffs"]);
  assert.deepEqual(s({ kind: "weekly", startDay: 0 }, { start: "skip", end: "custom", endDate: "2027-09-14" }).filter((x) => /starts|ends/.test(x)), ["The season starts the first Sunday; the opening days are not scored", "The season ends Sep 11"]);
  assert.deepEqual(s({ kind: "semiweekly", startDay: 1, splitDay: 5 }, { openingDays: "own", allStar: "skip" }), ["The opening days are their own short scoring period", "No matchup in the scoring period the All-Star break starts in", "The season plays through the last game", "The trade deadline is 3 weeks before the playoffs"]);
  assert.deepEqual(s({ kind: "biweekly", startDay: 1 }), ["The opening days join the first full scoring period", "The season plays through the last game", "The trade deadline is 3 weeks before the playoffs"]);
  assert.deepEqual(s({ kind: "daily" }, { end: "custom", endDate: "2027-09-15" }), ["No matchups on the All-Star break days", "The season ends Sep 15", "The trade deadline is 3 weeks before the playoffs"]);
  assert.deepEqual(s({ kind: "monthly" }, { end: "skip" }), ["The final week is not scored", "The trade deadline is 3 weeks before the playoffs"]);
});

test("the deadline choices and the problems speak the period's words", () => {
  const plan = build({ kind: "monthly" });
  assert.deepEqual(deadlineChoices(plan, { playoffs: true }).map((c) => c.label), ["1 week before the playoffs (Aug 29)", "2 weeks before the playoffs (Aug 22)", "3 weeks before the playoffs (Aug 15)", "4 weeks before the playoffs (Aug 8)"]);
  // No sooner than the end of the first period.
  const short = build({ kind: "monthly" }, { start: "custom", startDate: "2027-08-20", deadlineWeeks: 4 }, { teams: 2 });
  assert.equal(short.tradeDeadline, short.regular[0].to);
  assert.equal(seasonPlanProblem({ ...STD, start: "custom", startDate: "2027-09-20" }, { teams: 8 }, 2027, { h2h: true, period: { kind: "daily" } }), "Too few weeks: leave at least one regular-season scoring period before the playoffs. Start earlier, end later, or use fewer playoff weeks.");
  assert.match(seasonPlanProblem({ ...STD, start: "custom", startDate: "2027-09-20" }, { teams: 8 }, 2027, { h2h: true })!, /at least one regular-season week before/);
  assert.equal(seasonPlanText(build({ kind: "biweekly", startDay: 1 }, { start: "custom", startDate: "2027-06-07" })).warning, "Only 13 weeks of regular season. Try fewer playoff teams or 1-week rounds.");
});

test("samePlanPeriod: what builds the same plan is the same period; withStartDay keeps a semi-weekly split off the start day", () => {
  assert.ok(samePlanPeriod(undefined, { kind: "weekly", startDay: 1, splitDay: 5, ranges: [] }));
  assert.ok(samePlanPeriod({ kind: "custom", ranges: [] }, null));
  assert.ok(samePlanPeriod({ kind: "daily", startDay: 3 }, { kind: "daily" }));
  assert.ok(samePlanPeriod({ kind: "weekly", startDay: 4, splitDay: 2 }, { kind: "weekly", startDay: 4 }));
  assert.ok(!samePlanPeriod({ kind: "weekly", startDay: 4 }, { kind: "weekly" }));
  assert.ok(!samePlanPeriod({ kind: "semiweekly", startDay: 1, splitDay: 5 }, { kind: "semiweekly", startDay: 1, splitDay: 4 }));
  assert.ok(!samePlanPeriod({ kind: "biweekly" }, { kind: "weekly" }));
  assert.deepEqual(withStartDay({ kind: "semiweekly", startDay: 1, splitDay: 5, ranges: [] }, 5), { kind: "semiweekly", startDay: 5, splitDay: 2, ranges: [] });
  assert.deepEqual(withStartDay({ kind: "semiweekly", startDay: 1, splitDay: 5, ranges: [] }, 0), { kind: "semiweekly", startDay: 0, splitDay: 5, ranges: [] });
  assert.equal(validatePeriod(withStartDay({ kind: "semiweekly", startDay: 1, splitDay: 5, ranges: [] }, 5)), null);
});
