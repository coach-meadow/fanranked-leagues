/**
 * Custom scoring and lineup periods (Fantrax parity, Sep 26 2026): schedules built
 * from any period kind, the per-period lineup lock and queue, per-day lock times,
 * the move limit over the league's period, and playoff rounds of different lengths.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, isNotNull } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedTransactions } from "../../shared/models/hostedTransactions";
import { hostedDaySchedule } from "../../shared/models/hostedFun";
import { weekLock, weekLockAt, weekLockNote, lockedIdsFor, isWeekly, lockWindows } from "./weeklyRoster";
import { generateSchedule, rebuildSchedule, setCustomSchedule, scoreWeek } from "./seasonEngine";
import { startPlayoffs, advancePlayoffs, playoffBracket } from "./playoffEngine";
import { moveBudget, assertMoveAllowed } from "./legality";
import { addPlayer } from "./rosterEngine";
import { appendStatEvents } from "./scoring/ledger";
import { DraftEngineError } from "./core/errors";
import { etMidnightMs } from "../../shared/hosted/etTime";
import { resolveRules } from "../../shared/hosted/rules";
import { seasonPeriods } from "@shared/hosted/scoringPeriods";
import { defaultCalendar } from "../../shared/hosted/calendar";

const T = (iso: string) => Date.parse(iso);
let uniq = 0;

async function league(d: any, settings: any, teams = 2) {
  const n = ++uniq;
  const [lg] = await d.insert(hostedLeagues).values({ name: `Periods ${n}`, kind: "dynasty", commissionerUserId: "u-c", teamCount: teams, seasonYear: 2027, inviteCode: `cp-${n}`, state: "in_season", settings: { scoring: { format: "h2h_categories", categories: ["HR"] }, roster: { slots: { C: 1, OF: 2, BN: 3 } }, ...settings } }).returning();
  const fr: any[] = [];
  for (let i = 0; i < teams; i++) {
    const [f] = await d.insert(hostedFranchises).values({ leagueId: lg.id, name: `T${i + 1}`, userId: `u-${n}-${i}`, claimToken: `cp-${n}-${i}`, draftPosition: i + 1 }).returning();
    fr.push(f);
  }
  return { league: lg, fr };
}

test("custom periods: a schedule builds from any period kind and rejects bad windows", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league: lg } = await league(d, { schedule: { period: { kind: "biweekly" } } }, 4);
  const windows = seasonPeriods(defaultCalendar(2027), { kind: "biweekly" });
  const r = await generateSchedule(d, lg.id, windows);
  assert.equal(r.weeks, 11);
  const rows = await d.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, lg.id));
  assert.equal(rows.length, 22, "two matchups per period, four teams");
  assert.deepEqual([...new Set(rows.filter((m: any) => m.week === 1).map((m: any) => `${m.startsOn}/${m.endsOn}`))], ["2027-03-29/2027-04-11"]);

  const { league: lg2 } = await league(d, {}, 2);
  await assert.rejects(generateSchedule(d, lg2.id, [{ week: 1, startsOn: "2027-04-01", endsOn: "2027-04-07" }, { week: 2, startsOn: "2027-04-06", endsOn: "2027-04-12" }]), (e: DraftEngineError) => e.code === "bad_request" && /overlaps/.test(e.message));
  // A daily schedule is well past the old 30-week size.
  const daily = seasonPeriods(defaultCalendar(2027), { kind: "daily" });
  // Opening Day 2027 is Mar 25 (MLB_SEASON_DATES), through the day before the default Sep 1 playoff start.
  assert.equal((await generateSchedule(d, lg2.id, daily)).weeks, 160);

  // Moving one period's dates onto its neighbor is refused; moving into a gap is fine.
  const { league: lg3, fr } = await league(d, { schedule: { period: { kind: "custom", ranges: [] } } }, 2);
  await generateSchedule(d, lg3.id, [{ week: 1, startsOn: "2027-04-01", endsOn: "2027-04-10" }, { week: 2, startsOn: "2027-04-15", endsOn: "2027-04-30" }]);
  await assert.rejects(setCustomSchedule(d, lg3.id, [{ week: 1, a: fr[0].id, b: fr[1].id }], { 1: { startsOn: "2027-04-01", endsOn: "2027-04-16" } }), /overlap period 2/);
  await setCustomSchedule(d, lg3.id, [{ week: 1, a: fr[0].id, b: fr[1].id }], { 1: { startsOn: "2027-04-01", endsOn: "2027-04-14" } });
  const [w1] = await d.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, lg3.id), eq(hostedMatchups.week, 1)));
  assert.equal(w1.endsOn, "2027-04-14");
});

test("lineup periods: a bi-weekly league locks once per period and queues moves to the next period", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league: lg, fr } = await league(d, { schedule: { period: { kind: "biweekly" } }, rules: { lineups: { cadence: "period", lock: "first_pitch" } } });
  await d.insert(hostedMatchups).values([
    { leagueId: lg.id, week: 1, startsOn: "2027-06-07", endsOn: "2027-06-20", franchiseA: fr[0].id, franchiseB: fr[1].id, status: "scheduled", seasonYear: 2027 },
    { leagueId: lg.id, week: 2, startsOn: "2027-06-21", endsOn: "2027-07-04", franchiseA: fr[1].id, franchiseB: fr[0].id, status: "scheduled", seasonYear: 2027 },
  ]);
  assert.equal(isWeekly(lg), true, "a per-period league goes through the window lock");
  const deps = { lockAt: async (_r: any, s: string) => T(`${s}T17:05:00Z`) };
  // Monday of period 1, before first pitch: open.
  const open = await weekLock(d, lg, T("2027-06-07T14:00:00Z"), deps);
  assert.deepEqual([open.locked, open.week, open.startsOn, open.endsOn], [false, 1, "2027-06-07", "2027-06-20"]);
  // The second Wednesday of the period is still inside the same lock (a weekly lock would have reopened Monday).
  const mid = await weekLock(d, lg, T("2027-06-16T20:00:00Z"), deps);
  assert.deepEqual([mid.locked, mid.week, mid.reopensOn, mid.nextStartsOn, mid.unit], [true, 1, "2027-06-21", "2027-06-21", "period"]);
  assert.equal(mid.effectiveAt, etMidnightMs("2027-06-21") + 5 * 60_000, "a move made now lands when period 2 starts");
  assert.equal(weekLockNote(mid), "Lineups are locked for the period. Moves you make now take effect Mon, Jun 21.");
  assert.equal((await lockedIdsFor(d, lg, ["a", "b"], { nowMs: T("2027-06-16T20:00:00Z"), wl: mid })).size, 2);
  // Period 2 opens at ET midnight on Jun 21 and locks at its own first pitch.
  const next = await weekLock(d, lg, T("2027-06-21T05:00:00Z"), deps);
  assert.deepEqual([next.locked, next.week, next.nextStartsOn], [false, 2, "2027-07-05"]);
});

test("lineup periods: weekly lineups in a monthly league still lock by the calendar week", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league: lg, fr } = await league(d, { schedule: { period: { kind: "monthly" } }, rules: { lineups: { cadence: "weekly", lock: "first_pitch" } } });
  await d.insert(hostedMatchups).values([
    { leagueId: lg.id, week: 1, startsOn: "2027-06-01", endsOn: "2027-06-30", franchiseA: fr[0].id, franchiseB: fr[1].id, status: "scheduled", seasonYear: 2027 },
    { leagueId: lg.id, week: 2, startsOn: "2027-07-01", endsOn: "2027-07-31", franchiseA: fr[1].id, franchiseB: fr[0].id, status: "scheduled", seasonYear: 2027 },
  ]);
  const windows = lockWindows(lg, [{ week: 1, startsOn: "2027-06-01", endsOn: "2027-06-30" }, { week: 2, startsOn: "2027-07-01", endsOn: "2027-07-31" }]);
  assert.deepEqual([windows[0].startsOn, windows[0].endsOn], ["2027-05-31", "2027-06-06"], "the week holding the first scheduled day");
  assert.equal(windows[windows.length - 1].endsOn, "2027-08-01");
  const deps = { lockAt: async (_r: any, s: string) => T(`${s}T17:05:00Z`) };
  const wed = await weekLock(d, lg, T("2027-06-16T20:00:00Z"), deps);
  assert.deepEqual([wed.locked, wed.startsOn, wed.endsOn, wed.nextStartsOn, wed.unit], [true, "2027-06-14", "2027-06-20", "2027-06-21", "week"]);
  // The same league on cadence "period" locks for the whole month.
  const monthly = { ...lg, settings: { ...lg.settings, rules: { lineups: { cadence: "period", lock: "first_pitch" } } } };
  const m = await weekLock(d, monthly, T("2027-06-16T20:00:00Z"), deps);
  assert.deepEqual([m.locked, m.startsOn, m.endsOn, m.nextStartsOn, m.unit], [true, "2027-06-01", "2027-06-30", "2027-07-01", "month"]);
});

test("lineup periods: the lock finds the first game past a week and honors the day's own lock time", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  // A monthly period whose first game is on day ten (Thu Jun 10), then a Sunday game.
  await d.insert(hostedDaySchedule).values([
    { gamePk: 990001, gameDate: "2027-06-10", homeTeamId: 147, awayTeamId: 111, startUtc: new Date("2027-06-10T23:05:00Z"), gameType: "R", status: "Scheduled" },
    { gamePk: 990002, gameDate: "2027-06-13", homeTeamId: 147, awayTeamId: 111, startUtc: new Date("2027-06-13T17:35:00Z"), gameType: "R", status: "Scheduled" },
  ]);
  const plain = resolveRules({ lineups: { cadence: "period", lock: "first_pitch" } });
  assert.equal(await weekLockAt(d, plain, "2027-06-01", "2027-06-30"), T("2027-06-10T23:05:00Z"), "the old seven-day look would have missed it");
  // Thursday locks at 5:00 pm ET by its own rule.
  const thu = resolveRules({ lineups: { cadence: "period", lock: "first_pitch", lockByDay: { "4": "17:00" } } });
  assert.equal(await weekLockAt(d, thu, "2027-06-01", "2027-06-30"), T("2027-06-10T21:00:00Z"));
  // A period starting Sunday locks at noon ET on Sunday, not at the 1:35 first pitch.
  const sun = resolveRules({ lineups: { cadence: "period", lock: "first_pitch", lockByDay: { "0": "12:00" } } });
  assert.equal(await weekLockAt(d, sun, "2027-06-13", "2027-06-26"), T("2027-06-13T16:00:00Z"));
  assert.equal(await weekLockAt(d, plain, "2027-06-13", "2027-06-26"), T("2027-06-13T17:35:00Z"));
});

test("custom periods: the move limit counts over the league's period", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league: lg, fr } = await league(d, { schedule: { period: { kind: "biweekly" } }, rules: { transactions: { weeklyLimit: 2, seasonLimit: 0 } } });
  // Adds on the first Monday and the second Tuesday of the Jun 7-20 period.
  await d.insert(hostedTransactions).values([
    { leagueId: lg.id, kind: "add", status: "executed", franchiseId: fr[0].id, executedAt: new Date("2027-06-07T18:00:00Z") },
    { leagueId: lg.id, kind: "add", status: "executed", franchiseId: fr[0].id, executedAt: new Date("2027-06-15T18:00:00Z") },
  ]);
  const b = await moveBudget(d, lg, fr[0].id, T("2027-06-17T18:00:00Z"));
  assert.deepEqual([b.weekUsed, b.weekLeft], [2, 0], "both adds sit in the same two-week period");
  await assert.rejects(assertMoveAllowed(d, lg, fr[0].id, { nowMs: T("2027-06-17T18:00:00Z") }), (e: DraftEngineError) => e.code === "limit" && /next scoring period starts/.test(e.message));
  // A weekly league counts Monday to Sunday, so the second week starts fresh.
  const weekly = { ...lg, settings: { ...lg.settings, schedule: {} } };
  const w = await moveBudget(d, weekly, fr[0].id, T("2027-06-17T18:00:00Z"));
  assert.deepEqual([w.weekUsed, w.weekLeft], [1, 1]);
  // The next period resets.
  const next = await moveBudget(d, lg, fr[0].id, T("2027-06-22T18:00:00Z"));
  assert.equal(next.weekUsed, 0);
});

test("custom periods: playoff rounds can run different lengths", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league: lg, fr } = await league(d, { playoffs: { teams: 4, weeksPerRound: 1, roundWeeks: [1, 2], reseed: true } }, 4);
  for (let i = 0; i < 4; i++) await addPlayer(d, lg.id, fr[i].id, `cp-bat-${uniq}-${i}`, { season: 2027 });
  const hr = async (tag: string, i: number, v: number, date: string) => appendStatEvents(d, [{ sourceEventKey: `${tag}:${uniq}:${i}`, gameDate: date, playerId: `cp-bat-${uniq}-${i}`, stat: "HR", value: v }]);
  await generateSchedule(d, lg.id, [{ week: 1, startsOn: "2027-08-02", endsOn: "2027-08-08" }]);
  for (let i = 0; i < 4; i++) await hr("reg", i, 10 - i, "2027-08-03");
  await scoreWeek(d, lg.id, 1);
  const started = await startPlayoffs(d, lg.id, "u-c");
  assert.deepEqual([started.startsOn, started.endsOn], ["2027-08-09", "2027-08-15"], "round 1 is one week");
  const seeds: Record<string, number> = started.seeds;
  const idx = (seed: number) => fr.findIndex((f: any) => seeds[f.id] === seed);
  await hr("r1", idx(1), 5, "2027-08-10"); await hr("r1", idx(2), 5, "2027-08-10");
  await scoreWeek(d, lg.id, 2);
  const adv = await advancePlayoffs(d, lg.id, "u-c");
  assert.deepEqual([adv.round, adv.startsOn, adv.endsOn], [2, "2027-08-16", "2027-08-29"], "the final runs two weeks");
  const final = await d.select().from(hostedMatchups).where(and(eq(hostedMatchups.leagueId, lg.id), isNotNull(hostedMatchups.playoffRound), eq(hostedMatchups.playoffRound, 2)));
  assert.equal(final[0].endsOn, "2027-08-29");
  const bracket = await playoffBracket(d, lg.id);
  assert.deepEqual(bracket.config.roundWeeks, [1, 2]);
});

test("custom periods: rebuilding with bad windows keeps the existing schedule", async () => {
  resetSchemaProbe();
  const { db } = await createTestDb();
  const d: any = db;
  const { league: lg } = await league(d, {}, 2);
  await generateSchedule(d, lg.id, [{ week: 1, startsOn: "2027-04-01", endsOn: "2027-04-07" }, { week: 2, startsOn: "2027-04-08", endsOn: "2027-04-14" }]);
  await assert.rejects(rebuildSchedule(d, lg.id, [{ week: 1, startsOn: "2027-04-01", endsOn: "2027-04-07" }, { week: 2, startsOn: "2027-04-06", endsOn: "2027-04-12" }]), (e: DraftEngineError) => e.code === "bad_request");
  const rows = await d.select().from(hostedMatchups).where(eq(hostedMatchups.leagueId, lg.id));
  assert.equal(rows.length, 2, "the refused rebuild did not delete the schedule");
});
