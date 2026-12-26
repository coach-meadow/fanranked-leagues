/**
 * A season plan's chosen trade deadline date. The league came from
 * Fantrax with a Jul 15 deadline; its plan could only say "4 weeks before the playoffs", so the Settings page
 * showed Aug 1 while trades stopped on Jul 15, and the next scoring save would have moved the stored date to Aug 1.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEADLINE_ON_DATE, applySeasonPlan, buildSeasonPlan, calendarAfterReset, deadlineField, planAfterImport, planForSeason, planInForce, resolveSeasonPlan,
  seasonPlanProblem, seasonPlanSentences, validateSeasonPlan, withDeadlineChoice, type SeasonPlanOptions,
} from "./seasonPlan";

/** The league's stored plan and bracket. */
const PLAN: SeasonPlanOptions = { start: "opening", openingDays: "combine", allStar: "after", end: "skip", deadlineWeeks: 4 };
const PLAYOFFS = { teams: 6, weeksPerRound: 1 };
const sections = (plan: unknown, calendar: Record<string, string> = {}) => ({ schedule: { plan }, scoring: { format: "h2h_points" }, playoffs: PLAYOFFS, calendar });

test("a plan's weeks choice gives Aug 1 for this league; a chosen date inside the regular season is the deadline", () => {
  const weeks = buildSeasonPlan(PLAN, PLAYOFFS, 2027);
  assert.equal(weeks.tradeDeadline, "2027-08-01");
  assert.deepEqual(weeks.calendar, { openingDay: "2027-03-24", tradeDeadline: "2027-08-01", playoffsStart: "2027-08-30", seasonEnd: "2027-09-19" });
  const dated = buildSeasonPlan({ ...PLAN, deadlineDate: "2027-07-15" }, PLAYOFFS, 2027);
  assert.equal(dated.tradeDeadline, "2027-07-15");
  assert.equal(dated.calendar.tradeDeadline, "2027-07-15");
  // Nothing else moves: the weeks, the playoffs and the season's ends are the plan's.
  assert.deepEqual(dated.windows, weeks.windows);
  assert.equal(dated.calendar.playoffsStart, "2027-08-30");
});

test("a chosen date outside the regular season is refused on save, and a plan built with one keeps the weeks choice", () => {
  assert.match(seasonPlanProblem({ ...PLAN, deadlineDate: "2027-09-05" }, PLAYOFFS, 2027) ?? "", /trade deadline has to fall in the regular season \(Mar 24 to Aug 29\)/);
  assert.equal(seasonPlanProblem({ ...PLAN, deadlineDate: "2027-07-15" }, PLAYOFFS, 2027), null);
  assert.equal(buildSeasonPlan({ ...PLAN, deadlineDate: "2027-09-05" }, PLAYOFFS, 2027).tradeDeadline, "2027-08-01");
  assert.match(validateSeasonPlan({ ...PLAN, deadlineDate: "July 15" }) ?? "", /deadlineDate must be YYYY-MM-DD/);
  assert.equal(validateSeasonPlan({ ...PLAN, deadlineDate: null }), null);
  // A blank or malformed stored date reads as no date.
  assert.equal(resolveSeasonPlan({ ...PLAN, deadlineDate: "" }).deadlineDate, undefined);
});

test("the plan in force: a deadline the calendar stores apart from the plan's weeks choice is the plan's chosen date", () => {
  const stored = sections(PLAN, { openingDay: "2027-03-24", tradeDeadline: "2027-07-15", playoffsStart: "2027-08-30", seasonEnd: "2027-09-19" });
  assert.deepEqual(planInForce(stored, 2027), { ...PLAN, deadlineDate: "2027-07-15" });
  // The calendar agrees with the plan: the plan as stored.
  assert.deepEqual(planInForce(sections(PLAN, { tradeDeadline: "2027-08-01" }), 2027), PLAN);
  // No stored deadline, or one the plan cannot hold: the plan as stored.
  assert.deepEqual(planInForce(sections(PLAN), 2027), PLAN);
  assert.deepEqual(planInForce(sections(PLAN, { tradeDeadline: "2027-09-10" }), 2027), PLAN);
  // A league with no plan yet starts from the standard plan and keeps the deadline it stored.
  assert.equal(planInForce({ scoring: { format: "h2h_points" }, playoffs: PLAYOFFS, calendar: { tradeDeadline: "2027-07-15" } }, 2027).deadlineDate, "2027-07-15");
});

test("an import's deadline on a planned league goes into the plan, and the plan writes the calendar", () => {
  // The Helper merged Fantrax's calendar (opening day Mar 23, a day before the plan's, deadline Jul 15) over the plan's dates.
  const merged = sections(PLAN, { draftDate: "2027-03-13", openingDay: "2027-03-23", tradeDeadline: "2027-07-15", playoffsStart: "2027-08-30", seasonEnd: "2027-09-19" });
  const out = planAfterImport(merged, { tradeDeadline: "2027-07-15" }, 2027);
  assert.equal(out.schedule.plan.deadlineDate, "2027-07-15");
  // The season starts on the plan's first scored day, MLB's Opening Day, not a day before it (SE5).
  assert.deepEqual(out.calendar, { draftDate: "2027-03-13", openingDay: "2027-03-24", tradeDeadline: "2027-07-15", playoffsStart: "2027-08-30", seasonEnd: "2027-09-19" });
  // Applying the saved plan again (any later settings save) keeps the date.
  const again = applySeasonPlan(out, 2027);
  assert.ok(again && !("problem" in again));
  assert.equal(again.sections.calendar.tradeDeadline, "2027-07-15");
  // A deadline the plan cannot hold is left out; the plan keeps its weeks choice and still writes the calendar.
  const late = planAfterImport(sections(PLAN, { tradeDeadline: "2027-09-10" }), { tradeDeadline: "2027-09-10" }, 2027);
  assert.equal(late.schedule.plan.deadlineDate, undefined);
  assert.equal(late.calendar.tradeDeadline, "2027-08-01");
  // A league with no plan is left as the import wrote it.
  const bare = { calendar: { tradeDeadline: "2027-07-15" } };
  assert.equal(planAfterImport(bare, { tradeDeadline: "2027-07-15" }, 2027), bare);
});

test("the Trade Deadline field offers a chosen date, and a weeks choice clears it", () => {
  const built = buildSeasonPlan(PLAN, PLAYOFFS, 2027);
  const field = deadlineField(built, { playoffs: true });
  assert.equal(field.value, "4");
  assert.deepEqual(field.options.map((o) => o.label), ["1 week before the playoffs (Aug 22)", "2 weeks before the playoffs (Aug 15)", "3 weeks before the playoffs (Aug 8)", "4 weeks before the playoffs (Aug 1)", "On a chosen date"]);
  assert.deepEqual([field.min, field.max], ["2027-03-24", "2027-08-29"]);
  // Picking On a Chosen Date starts from the date in force, so nothing moves until a day is typed.
  const picked = withDeadlineChoice(PLAN, DEADLINE_ON_DATE, built);
  assert.equal(picked.deadlineDate, "2027-08-01");
  const dated = buildSeasonPlan({ ...PLAN, deadlineDate: "2027-07-15" }, PLAYOFFS, 2027);
  const datedField = deadlineField(dated, { playoffs: true });
  assert.equal(datedField.value, DEADLINE_ON_DATE);
  assert.equal(datedField.date, "2027-07-15");
  assert.equal(datedField.options[4].label, "On a chosen date (Jul 15)");
  const back = withDeadlineChoice({ ...PLAN, deadlineDate: "2027-07-15" }, "2", dated);
  assert.deepEqual(back, { ...PLAN, deadlineWeeks: 2 });
});

test("the rule sentence names the date, and a rollover moves it to the new season", () => {
  assert.ok(seasonPlanSentences({ ...PLAN, deadlineDate: "2027-07-15" }, { h2h: true, playoffs: true }).includes("The trade deadline is Jul 15"));
  assert.ok(seasonPlanSentences(PLAN, { h2h: true, playoffs: true }).includes("The trade deadline is 4 weeks before the playoffs"));
  assert.equal(planForSeason({ ...PLAN, deadlineDate: "2027-07-15" }, 2028).deadlineDate, "2028-07-15");
});

test("Reset to Defaults on a planned league keeps the four dates the plan owns", () => {
  const calendar = { draftDate: "2027-03-13", keeperDeadline: "2027-03-01", openingDay: "2027-03-25", tradeDeadline: "2027-07-15", playoffsStart: "2027-08-30", seasonEnd: "2027-09-19" };
  assert.deepEqual(calendarAfterReset(calendar, true), { openingDay: "2027-03-25", tradeDeadline: "2027-07-15", playoffsStart: "2027-08-30", seasonEnd: "2027-09-19" });
  assert.deepEqual(calendarAfterReset(calendar, false), {});
  assert.deepEqual(calendarAfterReset(null, true), {});
});
