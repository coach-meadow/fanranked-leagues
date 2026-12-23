/**
 * A planned league changes its scoring period, over the pglite test database: before the season a save
 * rebuilds the unscored schedule into the new periods and moves the calendar; once a week is scored the save is
 * refused and no matchup row changes. Nothing here touches the real database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { DEFAULT_SEASON_PLAN, buildSeasonPlan } from "../../shared/hosted/seasonPlan";
import { runWithClock } from "../lib/clock";
import { shiftIsoDay } from "../../shared/hosted/etTime";
import { updateLeagueSettings } from "./leagueSettings";
import { generateSchedule } from "./seasonEngine";
import { defaultScheduleWindows, plannedWindows, scheduleWindowsFor } from "./seasonPlan";

const PRESEASON = Date.parse("2026-12-01T17:00:00Z");
const PLAYOFFS = { teams: 2, weeksPerRound: 1 };
let uniq = 0;

async function seed(db: any) {
  const [league] = await db.insert(hostedLeagues).values({
    name: "Period League", commissionerUserId: "commish", teamCount: 4, leagueType: "redraft", seasonYear: 2027, inviteCode: `per-${uniq++}`, state: "predraft",
    settings: { scoring: { format: "h2h_categories", categories: ["HR", "SB"] }, playoffs: PLAYOFFS, schedule: { plan: DEFAULT_SEASON_PLAN, divisionWeeks: 0 } },
  }).returning();
  await db.insert(hostedFranchises).values(["A", "B", "C", "D"].map((name, i) => ({ leagueId: league.id, name, userId: `pu${uniq}-${i}`, claimToken: `per-ct-${uniq}-${i}`, draftPosition: i + 1 })));
  await generateSchedule(db, league.id, plannedWindows(league, PRESEASON)!);
  return league;
}
const reload = async (db: any, id: string) => (await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, id)))[0];
/** The stored regular-season windows, one per week number, in order. */
async function storedWindows(db: any, id: string) {
  const rows = await db.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, id));
  const by = new Map<number, string>();
  for (const r of rows) by.set(r.week, `${r.startsOn}..${r.endsOn}`);
  return { rows: rows.length, windows: Array.from(by.entries()).sort((a, b) => a[0] - b[0]).map(([, w]) => w) };
}
const planWindows = (period: unknown) => buildSeasonPlan(DEFAULT_SEASON_PLAN, PLAYOFFS, 2027, { h2h: true, period }).windows.map((w) => `${w.startsOn}..${w.endsOn}`);

test("before the season a new scoring period rebuilds the schedule nothing has scored and moves the calendar", async () => {
  const { db } = await createTestDb();
  const league = await seed(db);
  const weekly = await storedWindows(db, league.id);
  assert.deepEqual(weekly.windows, planWindows(null));
  assert.equal(weekly.windows.length, 24);

  const semi = { kind: "semiweekly", startDay: 1, splitDay: 5, ranges: [] };
  const out: any = await runWithClock(PRESEASON, () => updateLeagueSettings(db, league.id, { schedule: { period: semi } } as any, "commish"));
  assert.equal(out.scheduleRebuilt, 50);
  const after = await storedWindows(db, league.id);
  assert.deepEqual(after.windows, planWindows(semi));
  assert.equal(after.rows, 50 * 2);
  const saved = (await reload(db, league.id)).settings;
  assert.deepEqual(saved.schedule.period, semi);
  assert.deepEqual(saved.schedule.plan, DEFAULT_SEASON_PLAN);
  assert.deepEqual(saved.calendar, { openingDay: "2027-03-25", tradeDeadline: "2027-08-29", playoffsStart: "2027-09-20", seasonEnd: "2027-09-26" });

  // A week that starts Thursday: the season ends with its last full week.
  await runWithClock(PRESEASON, () => updateLeagueSettings(db, league.id, { schedule: { period: { kind: "weekly", startDay: 4, splitDay: 5, ranges: [] } } } as any, "commish"));
  const thu = await storedWindows(db, league.id);
  assert.deepEqual(thu.windows, planWindows({ kind: "weekly", startDay: 4 }));
  assert.equal((await reload(db, league.id)).settings.calendar.seasonEnd, "2027-09-22");

  // Back to the Monday week: the schedule the league started with.
  await runWithClock(PRESEASON, () => updateLeagueSettings(db, league.id, { schedule: { period: { kind: "weekly", startDay: 1, splitDay: 5, ranges: [] } } } as any, "commish"));
  assert.deepEqual((await storedWindows(db, league.id)).windows, weekly.windows);
});

test("a league that stores no scoring period keeps its Monday weeks through a playoff save", async () => {
  const { db } = await createTestDb();
  const league = await seed(db);
  const out: any = await runWithClock(PRESEASON, () => updateLeagueSettings(db, league.id, { playoffs: { teams: 4, weeksPerRound: 1 } } as any, "commish"));
  assert.equal(out.scheduleRebuilt, 23);
  const after = await storedWindows(db, league.id);
  assert.deepEqual(after.windows, buildSeasonPlan(DEFAULT_SEASON_PLAN, { teams: 4, weeksPerRound: 1 }, 2027, { h2h: true }).windows.map((w) => `${w.startsOn}..${w.endsOn}`));
  assert.ok(!("period" in (await reload(db, league.id)).settings.schedule));
});

test("once a week is scored the scoring period cannot change and no matchup is rewritten", async () => {
  const { db } = await createTestDb();
  const league = await seed(db);
  const [first] = await db.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id)).limit(1);
  await db.update(hostedMatchups).set({ status: "final", result: { wins: 1, losses: 1, ties: 0 } }).where(eq(hostedMatchups.id, first.id));
  const before = await db.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id));
  await assert.rejects(runWithClock(PRESEASON, () => updateLeagueSettings(db, league.id, { schedule: { period: { kind: "daily", startDay: 1, splitDay: 5, ranges: [] } } } as any, "commish")), /season has started; its scoring periods/);
  const after = await db.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id));
  const key = (rows: any[]) => rows.map((r) => `${r.id}|${r.week}|${r.startsOn}|${r.endsOn}|${r.status}`).sort();
  assert.deepEqual(key(after), key(before));
  assert.ok(!("period" in (await reload(db, league.id)).settings.schedule));
});

test("SP6: a scoring save that leaves the plan's weeks as they were keeps a week whose dates were moved by hand", async () => {
  const { db } = await createTestDb();
  const league = await seed(db);
  const { setCustomSchedule } = await import("./seasonEngine");
  const rows = await db.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, league.id));
  const w14 = rows.filter((r: any) => r.week === 14);
  await setCustomSchedule(db, league.id, w14.map((r: any) => ({ week: 14, a: r.franchiseA, b: r.franchiseB })), { 14: { startsOn: String(w14[0].startsOn), endsOn: shiftIsoDay(String(w14[0].endsOn), -1) } });
  const before = (await storedWindows(db, league.id)).windows;
  const out: any = await runWithClock(PRESEASON, () => updateLeagueSettings(db, league.id, { scoring: { categories: ["HR", "SB", "RBI"] } } as any, "commish"));
  assert.equal(out.scheduleRebuilt, undefined, "the schedule was not thrown away");
  assert.deepEqual((await storedWindows(db, league.id)).windows, before);
  // A save that changes the plan's weeks still rebuilds.
  const changed: any = await runWithClock(PRESEASON, () => updateLeagueSettings(db, league.id, { playoffs: { teams: 4, weeksPerRound: 1 } } as any, "commish"));
  assert.equal(changed.scheduleRebuilt, 23);
});

test("SP6: rebuilding during week 1 keeps the week under way", async () => {
  const { db } = await createTestDb();
  const league = await seed(db);
  const settled = await reload(db, league.id);
  const MAR_30 = Date.parse("2027-03-30T17:00:00Z");
  assert.deepEqual(plannedWindows(settled, MAR_30, { keepStarted: true })![0], { week: 1, startsOn: "2027-03-25", endsOn: "2027-04-04" });
  assert.equal(plannedWindows(settled, MAR_30)![0].startsOn, "2027-04-05", "without keepStarted the plan starts at the next week (every build passes it now, SE1)");
});

test("SE1: a first build after Opening Day (the checklist's Build, Settings' Build) still starts Week 1 on Opening Day", async () => {
  const { db } = await createTestDb();
  const league = await seed(db);
  const settled = await reload(db, league.id);
  const MAR_30 = Date.parse("2027-03-30T17:00:00Z");
  assert.deepEqual(defaultScheduleWindows(settled, MAR_30)[0], { week: 1, startsOn: "2027-03-25", endsOn: "2027-04-04" });
  assert.deepEqual(defaultScheduleWindows(settled, MAR_30), plannedWindows(settled, PRESEASON), "the same weeks a build before Opening Day makes");
  assert.deepEqual(runWithClock(MAR_30, () => scheduleWindowsFor(settled, []))[0], { week: 1, startsOn: "2027-03-25", endsOn: "2027-04-04" });
});
