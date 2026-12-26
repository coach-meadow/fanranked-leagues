/**
 * Which dates a settings save writes on a planned league. The
 * league stored Fantrax's Jul 15 trade deadline beside a plan whose weeks choice gives Aug 1; any scoring or playoff
 * save put Aug 1 back with no notice.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { planAfterRelayedRules, planOnSave } from "./seasonPlan";

const PRESEASON = Date.parse("2026-12-05T17:00:00Z");
const IN_SEASON = Date.parse("2027-05-01T17:00:00Z");
const PLAN = { start: "opening", openingDays: "combine", allStar: "after", end: "skip", deadlineWeeks: 4 };
/**The Helper's Opening Day a day before the plan's and its Jul 15 over the plan's Aug 1. With 2027 Opening Day now Mar 24 in the season table, the stored day is Mar 23.
 */
const league = {
  id: "MP", seasonYear: 2027, teamCount: 12,
  settings: {
    schedule: { plan: PLAN, period: { kind: "weekly", startDay: 1 } }, scoring: { format: "h2h_points", weights: { HR: 4, HLD: 4 } }, playoffs: { teams: 6, weeksPerRound: 1, consolation: true },
    calendar: { draftDate: "2027-03-13", openingDay: "2027-03-23", tradeDeadline: "2027-07-15", playoffsStart: "2027-08-30", seasonEnd: "2027-09-19" },
  },
};
/** A database with no scored matchup: the season has not started until Opening Day. */
const noFinals = { select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }) } as any;
const merge = (patch: Record<string, any>) => Object.fromEntries(Object.entries({ ...league.settings, ...patch }).map(([k, v]) => [k, patch[k] && !Array.isArray(patch[k]) ? { ...(league.settings as any)[k], ...patch[k] } : v]));

test("a point value or playoff option save keeps the imported trade deadline, which the plan takes as its chosen date", async () => {
  const scoring = await planOnSave(noFinals, league, merge({ scoring: { weights: { HR: 4, HLD: 3 } } }), { scoring: { weights: { HR: 4, HLD: 3 } } }, PRESEASON);
  assert.equal(scoring.applied, true);
  assert.equal(scoring.settings.calendar.tradeDeadline, "2027-07-15");
  assert.equal(scoring.settings.schedule.plan.deadlineDate, "2027-07-15", "the plan holds the date, so no later save moves it");
  // The plan writes the rest: Opening Day is the first day a matchup covers, not Fantrax's day before it (SE5).
  assert.deepEqual(scoring.settings.calendar, { ...league.settings.calendar, openingDay: "2027-03-24" });
  const thirdPlace = await planOnSave(noFinals, league, merge({ playoffs: { consolation: false } }), { playoffs: { consolation: false } }, PRESEASON);
  assert.equal(thirdPlace.settings.calendar.tradeDeadline, "2027-07-15");
});

test("the whole schedule section sent back unchanged is not a plan save", async () => {
  // The Schedule panel once sent the stored section with one key changed (SBV3); the plan in it is the stored plan.
  const patch = { schedule: { ...league.settings.schedule, opponentsPerPeriod: 2 } };
  const out = await planOnSave(noFinals, league, merge(patch), patch, PRESEASON);
  assert.equal(out.settings.calendar.tradeDeadline, "2027-07-15");
  assert.equal(out.settings.calendar.openingDay, "2027-03-24", "the plan's first scored day (SE5)");
});

test("a save that moves the playoffs writes the dates it moved and no others", async () => {
  // Two-week rounds: the playoffs start three weeks sooner. In a league whose plan gives its own date, the plan's "4
  // weeks before the playoffs" moves with them; the imported league keeps its chosen Jul 15.
  const patch = { playoffs: { weeksPerRound: 2 } };
  const own = { ...league, settings: { ...league.settings, calendar: { ...league.settings.calendar, openingDay: "2027-03-24", tradeDeadline: "2027-08-01" } } };
  const out = await planOnSave(noFinals, own, { ...own.settings, playoffs: { ...own.settings.playoffs, ...patch.playoffs } }, patch, PRESEASON);
  assert.equal(out.settings.calendar.playoffsStart, "2027-08-09");
  assert.equal(out.settings.calendar.tradeDeadline, "2027-07-04");
  assert.equal(out.settings.calendar.seasonEnd, "2027-09-19");
  assert.equal(out.settings.calendar.openingDay, "2027-03-24");
  const imported = await planOnSave(noFinals, league, merge(patch), patch, PRESEASON);
  assert.equal(imported.settings.calendar.playoffsStart, "2027-08-09");
  assert.equal(imported.settings.calendar.tradeDeadline, "2027-07-15");
});

test("a changed plan writes all four dates, and a chosen deadline date is kept by every later save", async () => {
  const dated = { ...PLAN, deadlineDate: "2027-07-15" };
  const patch = { schedule: { plan: dated } };
  const out = await planOnSave(noFinals, league, merge(patch), patch, PRESEASON);
  assert.deepEqual(out.settings.calendar, { draftDate: "2027-03-13", openingDay: "2027-03-24", tradeDeadline: "2027-07-15", playoffsStart: "2027-08-30", seasonEnd: "2027-09-19" });
  assert.equal(out.settings.schedule.plan.deadlineDate, "2027-07-15");
  // The repaired league: every later scoring, playoff or plan save keeps Jul 15.
  const repaired = { ...league, settings: out.settings };
  const allStar = { schedule: { plan: { ...dated, allStar: "own" } } };
  const later = await planOnSave(noFinals, repaired, { ...out.settings, schedule: { ...out.settings.schedule, ...allStar.schedule } }, allStar, PRESEASON);
  assert.equal(later.settings.calendar.tradeDeadline, "2027-07-15");
  // Going back to a weeks choice is a plan change like any other.
  const weeks = { schedule: { plan: { ...PLAN, deadlineWeeks: 2 } } };
  const back = await planOnSave(noFinals, repaired, { ...out.settings, schedule: { ...out.settings.schedule, ...weeks.schedule } }, weeks, PRESEASON);
  assert.equal(back.settings.calendar.tradeDeadline, "2027-08-15");
  // A date outside the regular season is refused with its reason.
  const bad = { schedule: { plan: { ...PLAN, deadlineDate: "2027-09-05" } } };
  await assert.rejects(() => planOnSave(noFinals, league, merge(bad), bad, PRESEASON), /trade deadline has to fall in the regular season/);
});

test("a League Calendar save that clears a date the plan owns gets the plan's date, not the stock default", async () => {
  // Reset to Defaults from an older page: every stored date arrives cleared (SB4). The merged calendar has lost them.
  const patch = { calendar: { draftDate: null, openingDay: null, tradeDeadline: null, playoffsStart: null, seasonEnd: null } };
  const out = await planOnSave(noFinals, league, { ...league.settings, calendar: {} }, patch, PRESEASON);
  assert.equal(out.applied, true);
  assert.deepEqual(out.settings.calendar, { openingDay: "2027-03-24", tradeDeadline: "2027-07-15", playoffsStart: "2027-08-30", seasonEnd: "2027-09-19" }, "the deadline the league plays, Jul 15, which the plan takes as its own");
  // A league whose stored deadline is the plan's own gets the plan's date back the same way.
  const own = { ...league, settings: { ...league.settings, calendar: { ...league.settings.calendar, tradeDeadline: "2027-08-01" } } };
  const reset = await planOnSave(noFinals, own, { ...own.settings, calendar: {} }, patch, PRESEASON);
  assert.equal(reset.settings.calendar.tradeDeadline, "2027-08-01");
  // A calendar save that touches none of the four (the draft date) leaves the plan alone.
  const draft = await planOnSave(noFinals, league, merge({ calendar: { draftDate: "2027-03-14" } }), { calendar: { draftDate: "2027-03-14" } }, PRESEASON);
  assert.equal(draft.applied, false);
  assert.equal(draft.settings.calendar.tradeDeadline, "2027-07-15");
});

test("the Helper's rules on a planned league: Fantrax's deadline becomes the plan's date before the season, and nothing moves after it starts", () => {
  const before = { ...league, settings: { ...league.settings, calendar: { ...league.settings.calendar, openingDay: "2027-03-24", tradeDeadline: "2027-08-01" } } };
  const out = planAfterRelayedRules(before, league.settings, { tradeDeadline: "2027-07-15" }, PRESEASON);
  assert.equal(out.schedule.plan.deadlineDate, "2027-07-15");
  assert.equal(out.calendar.tradeDeadline, "2027-07-15");
  assert.equal(out.calendar.openingDay, "2027-03-24");
  assert.deepEqual(out.scoring, league.settings.scoring);
  assert.equal(planAfterRelayedRules(before, league.settings, { tradeDeadline: "2027-07-15" }, IN_SEASON), league.settings);
  const bare = { calendar: { tradeDeadline: "2027-07-15" } };
  assert.equal(planAfterRelayedRules({ ...league, settings: bare }, bare, { tradeDeadline: "2027-07-15" }, PRESEASON), bare);
});
