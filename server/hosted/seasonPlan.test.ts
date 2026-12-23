import { test } from "node:test";
import assert from "node:assert/strict";
import { plannedWindows, scheduleWindowsFor, planOnSave } from "./seasonPlan";
import { DEFAULT_SEASON_PLAN } from "../../shared/hosted/seasonPlan";

const PRESEASON = Date.parse("2026-12-01T17:00:00Z");
const IN_SEASON = Date.parse("2027-05-01T17:00:00Z");
const planned = { id: "L1", seasonYear: 2027, settings: { schedule: { plan: DEFAULT_SEASON_PLAN }, scoring: { format: "h2h_categories" }, playoffs: { teams: 6, weeksPerRound: 1 }, calendar: { openingDay: "2027-03-25" } } };

test("a planned league builds its schedule from the plan; any other league from the windows it sends", () => {
  const w = plannedWindows(planned, PRESEASON)!;
  assert.equal(w.length, 22);
  assert.deepEqual(w[0], { week: 1, startsOn: "2027-03-25", endsOn: "2027-04-04" });
  const sent = [{ week: 1, startsOn: "2027-03-29", endsOn: "2027-04-04" }];
  assert.equal(plannedWindows({ id: "L2", seasonYear: 2027, settings: {} }), null);
  assert.deepEqual(scheduleWindowsFor({ id: "L2", seasonYear: 2027, settings: {} }, sent), sent);
  assert.equal(scheduleWindowsFor(planned, sent).length, 22);
  assert.throws(() => plannedWindows({ ...planned, settings: { ...planned.settings, schedule: { plan: { ...DEFAULT_SEASON_PLAN, start: "custom", startDate: "2027-01-01" } } } }), /season start has to fall inside/);
});

test("once the season starts the plan is frozen: a changed plan is refused, an unchanged one passes and the calendar stays", async () => {
  const db = {} as any; // Opening Day has passed, so no matchup read is needed.
  const changed = { ...planned.settings, schedule: { plan: { ...DEFAULT_SEASON_PLAN, allStar: "skip" } } };
  await assert.rejects(() => planOnSave(db, planned, changed, { schedule: changed.schedule }, IN_SEASON), /season has started/);
  const same = await planOnSave(db, planned, { ...planned.settings }, { schedule: planned.settings.schedule, playoffs: { teams: 4 } }, IN_SEASON);
  assert.equal(same.applied, false);
  assert.deepEqual(same.settings.calendar, { openingDay: "2027-03-25" });
  // A league without a plan never comes through.
  const none = await planOnSave(db, { id: "L2", seasonYear: 2027, settings: {} }, { calendar: {} }, { schedule: { divisionWeeks: 2 } }, IN_SEASON);
  assert.equal(none.applied, false);
});

// ── The scoring period ─────────────────────────────────────────

const SEMI = { kind: "semiweekly", startDay: 1, splitDay: 5, ranges: [] };
const withPeriod = (period: unknown) => ({ ...planned, settings: { ...planned.settings, schedule: { ...planned.settings.schedule, period } } });
/** A database with no scored matchup: the season has not started until Opening Day. */
const noFinals = { select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }) } as any;

test("a planned league's schedule is cut into the scoring period it stores", () => {
  assert.equal(plannedWindows(withPeriod(SEMI), PRESEASON)!.length, 46);
  assert.deepEqual(plannedWindows(withPeriod(SEMI), PRESEASON)![1], { week: 2, startsOn: "2027-03-29", endsOn: "2027-04-01" });
  assert.equal(plannedWindows(withPeriod({ kind: "daily" }), PRESEASON)!.length, 161);
  assert.deepEqual(plannedWindows(withPeriod({ kind: "weekly", startDay: 4 }), PRESEASON)![0], { week: 1, startsOn: "2027-03-25", endsOn: "2027-03-31" });
  // The Monday week written out, and custom ranges (which a plan cannot build), are the weeks it always built.
  assert.deepEqual(plannedWindows(withPeriod({ kind: "weekly", startDay: 1 }), PRESEASON), plannedWindows(planned, PRESEASON));
  assert.deepEqual(plannedWindows(withPeriod({ kind: "custom", ranges: [{ startsOn: "2027-04-01", endsOn: "2027-04-09" }] }), PRESEASON), plannedWindows(planned, PRESEASON));
  // The build routes take the plan's periods over whatever the request sent.
  assert.equal(scheduleWindowsFor(withPeriod(SEMI), [{ week: 1, startsOn: "2027-03-29", endsOn: "2027-04-04" }]).length, 46);
});

test("before the season a saved scoring period re-applies the plan: the calendar follows the new periods", async () => {
  // Only the period is sent (League Settings sends what changed): the plan is still re-applied.
  const merged = { ...planned.settings, schedule: { ...planned.settings.schedule, period: { kind: "weekly", startDay: 4, splitDay: 5, ranges: [] } } };
  const out = await planOnSave(noFinals, planned, merged, { schedule: { period: merged.schedule.period } }, PRESEASON);
  assert.equal(out.applied, true);
  assert.deepEqual(out.settings.calendar, { openingDay: "2027-03-25", tradeDeadline: "2027-08-11", playoffsStart: "2027-09-02", seasonEnd: "2027-09-22" });
  assert.deepEqual(out.settings.schedule.period, merged.schedule.period);
  // A save that touches neither the plan, the period, the playoffs nor the scoring leaves the plan alone.
  const other = await planOnSave(noFinals, planned, { ...planned.settings }, { schedule: { divisionWeeks: 2 } }, PRESEASON);
  assert.equal(other.applied, false);
});

test("once the season starts the scoring period is frozen with the plan: another period is refused, the same one passes", async () => {
  const db = {} as any;
  const merged = { ...planned.settings, schedule: { ...planned.settings.schedule, period: SEMI } };
  await assert.rejects(() => planOnSave(db, planned, merged, { schedule: { period: SEMI } }, IN_SEASON), /season has started; its scoring periods/);
  // A week already scored freezes it before Opening Day too.
  const scored = { select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ id: "m1" }] }) }) }) } as any;
  await assert.rejects(() => planOnSave(scored, planned, merged, { schedule: { period: SEMI } }, PRESEASON), /season has started; its scoring periods/);
  // The period the league already plays, sent again or written out as the default, is not a change.
  const same = await planOnSave(db, withPeriod(SEMI), merged, { schedule: { period: { ...SEMI } } }, IN_SEASON);
  assert.equal(same.applied, false);
  const monday = await planOnSave(db, planned, { ...planned.settings, schedule: { ...planned.settings.schedule, period: { kind: "weekly", startDay: 1, splitDay: 5, ranges: [] } } }, { schedule: { period: { kind: "weekly", startDay: 1, splitDay: 5, ranges: [] } } }, IN_SEASON);
  assert.equal(monday.applied, false);
  assert.deepEqual(monday.settings.calendar, { openingDay: "2027-03-25" });
});

test("SP11: a league without a plan builds weekly matchups that start on its Week Starts On day", () => {
  const thursday = [{ week: 1, startsOn: "2027-04-01", endsOn: "2027-04-07" }];
  assert.throws(() => scheduleWindowsFor({ id: "L3", seasonYear: 2027, settings: {} }, thursday), /Weeks start on Monday in this league/);
  assert.deepEqual(scheduleWindowsFor({ id: "L3", seasonYear: 2027, settings: { schedule: { period: { kind: "weekly", startDay: 4 } } } }, thursday), thursday);
  assert.deepEqual(scheduleWindowsFor({ id: "L3", seasonYear: 2027, settings: { schedule: { period: { kind: "daily" } } } }, thursday), thursday);
});
