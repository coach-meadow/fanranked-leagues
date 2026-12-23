/**
 * Weekly best ball (Best Ball 40 plan F8, Oct 15 2026): a public room picks each team's best lineup once per
 * Monday-to-Sunday week, Opening Day through Season End with the short first and last weeks kept. Every league
 * someone creates still picks daily, and its words do not change.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bestBallPeriodOf, bestBallPeriods, bestBallLeagueProblem, bestBallRulesLine, bestBallLineupLine, bestBallInviteLines, withBestBallLeague } from "./bestBallLeague";
import { defaultCalendar, resolveCalendar } from "./calendar";
import { seasonPeriods, periodOf } from "./scoringPeriods";
import { buildSeasonPlan, DEFAULT_SEASON_PLAN } from "./seasonPlan";
import { shiftIsoDay } from "./etTime";
import { rulesSummary } from "./rulesSummary";

const DAY = withBestBallLeague({ scoring: { format: "points" } });
const WEEK = withBestBallLeague({ scoring: { format: "points" }, bestBallLeague: { period: "week" } });
const span = (w: { startsOn: string; endsOn: string }) => `${w.startsOn}..${w.endsOn}`;

test("the period is week only in a best ball league that says so", () => {
  assert.equal(bestBallPeriodOf(WEEK), "week");
  assert.equal(bestBallPeriodOf(DAY), "day");
  assert.equal(bestBallPeriodOf({ bestBallLeague: { period: "week" } }), "day", "not a best ball league");
  assert.equal(bestBallPeriodOf({}), "day");
  assert.equal(bestBallPeriodOf(null), "day");
});

test("2027: 27 weeks from Thu, Mar 25 to Sun, Sep 26, each day once, the All-Star week its own", () => {
  const p = bestBallPeriods(defaultCalendar(2027));
  assert.equal(p.length, 27);
  assert.deepEqual(p[0], { week: 1, startsOn: "2027-03-25", endsOn: "2027-03-28" });
  assert.equal(span(p[1]), "2027-03-29..2027-04-04");
  assert.equal(span(p[16]), "2027-07-12..2027-07-18");
  assert.deepEqual(p[26], { week: 27, startsOn: "2027-09-20", endsOn: "2027-09-26" });
  p.forEach((w, i) => assert.equal(w.week, i + 1));
  for (let i = 1; i < p.length; i++) assert.equal(p[i].startsOn, shiftIsoDay(p[i - 1].endsOn, 1), `week ${i + 1} follows week ${i}`);
  const days = p.reduce((n, w) => n + Math.round((Date.parse(w.endsOn) - Date.parse(w.startsOn)) / 86_400_000) + 1, 0);
  assert.equal(days, 186);
  // The same weeks the season plan builds with the opening days on their own and no playoffs.
  const plan = buildSeasonPlan({ ...DEFAULT_SEASON_PLAN, openingDays: "own", end: "last" }, { teams: 0 }, 2027, { h2h: false });
  assert.deepEqual(p, plan.windows);
  // Other leagues' periods are unchanged: full weeks from the first Monday to the playoffs.
  const others = seasonPeriods(defaultCalendar(2027), periodOf({}));
  assert.equal(others.length, 22);
  assert.equal(others[0].startsOn, "2027-03-29");
});

test("a saved calendar moves the edges: a Monday opener has no short week, a midweek end a short last one", () => {
  const p = bestBallPeriods(resolveCalendar({ openingDay: "2027-03-29", seasonEnd: "2027-09-22" }, 2027, "season"));
  assert.equal(span(p[0]), "2027-03-29..2027-04-04");
  assert.equal(span(p[p.length - 1]), "2027-09-20..2027-09-22");
  assert.equal(p.length, 26);
});

test("a weekly best ball league scores season points with no caps; a daily one keeps both", () => {
  assert.equal(bestBallLeagueProblem(WEEK), null);
  assert.match(String(bestBallLeagueProblem({ ...WEEK, scoring: { format: "h2h_points" } })), /season points, not head-to-head/);
  for (const cap of [{ gamesCapPerSlot: 7 }, { gamesCapBySlot: { SP: 2 } }, { startsMax: 12 }, { ipMax: 60 }]) {
    assert.match(String(bestBallLeagueProblem({ ...WEEK, rules: { ...WEEK.rules, ...cap } })), /no games, starts or innings caps/, JSON.stringify(cap));
    assert.equal(bestBallLeagueProblem({ ...DAY, rules: { ...DAY.rules, ...cap } }), null, `daily keeps ${JSON.stringify(cap)}`);
  }
  assert.equal(bestBallLeagueProblem({ ...DAY, scoring: { format: "h2h_points" } }), null);
  assert.match(String(bestBallLeagueProblem({ ...DAY, bestBallLeague: { enabled: true, period: "month" } })), /every day or every week/);
});

test("the words: a daily league reads as before, a weekly one says every week", () => {
  assert.equal(bestBallRulesLine(DAY), "Draft and hold: no adds, drops, waiver claims or trades. Every day, the highest-scoring legal lineup on each roster counts.");
  assert.equal(bestBallLineupLine(DAY), "The best legal lineup is set for every team each day from the whole active roster, so lineups never lock.");
  assert.equal(bestBallRulesLine(WEEK), "Draft and hold: no adds, drops, waiver claims or trades. Every week, Monday to Sunday, the highest-scoring legal lineup on each roster counts.");
  assert.equal(bestBallLineupLine(WEEK), "The best legal lineup is set for every team each week, Monday to Sunday, from the whole active roster, so lineups never lock.");
  const tile = rulesSummary(WEEK, { leagueType: "redraft", teamCount: 12 }).find((r) => r.label === "Best Ball")!;
  assert.match(tile.detail, /Every week, Monday to Sunday/);
  for (const line of [bestBallRulesLine(WEEK), bestBallLineupLine(WEEK), ...Object.values(bestBallInviteLines("week")), ...Object.values(bestBallInviteLines("day"))]) {
    assert.ok(!/[—–]/.test(line), `no dashes: ${line}`);
  }
});
