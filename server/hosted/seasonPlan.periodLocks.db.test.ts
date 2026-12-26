/**
 * The lineup lock of a planned league on another scoring period, under both First Pitch Locks choices
 * (rules.ts lockScopeOf). The lock reads its windows from the league's matchup rows (weeklyRoster.ts lockWindows), and
 * a planned league's rows are built from the plan, so a lineup set once per scoring period locks on the plan's own
 * periods. On the pglite test database, a semi-weekly league (Monday to Thursday, Friday to Sunday) in the week of
 * Mon May 10 2027:
 *
 *   Mon May 10  BOS at home to TB, 1:05 pm ET
 *   Tue May 11  NYY at home to TOR, 7:05 pm ET
 *   Fri May 14  LAD at home to SF, 7:10 pm ET
 *   Sat May 15  BOS at home to TB, 1:05 pm ET
 *
 * SEA has no game all week.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedDaySchedule } from "../../shared/models/hostedFun";
import { etDate } from "../../shared/hosted/etTime";
import { lockScopeLabel, lockScopeOf, playerWindowLock, resolveRules } from "../../shared/hosted/rules";
import { DEFAULT_SEASON_PLAN } from "../../shared/hosted/seasonPlan";
import { generateSchedule } from "./seasonEngine";
import { plannedWindows } from "./seasonPlan";
import { lockedIdsFor, lockWindows, weekLock } from "./weeklyRoster";

const T = (iso: string) => Date.parse(iso);
const PRESEASON = T("2026-12-01T17:00:00Z");
const SEMI = { kind: "semiweekly", startDay: 1, splitDay: 5, ranges: [] };
const GAMES = [
  { gamePk: 820001, gameDate: "2027-05-10", homeTeamId: 111, awayTeamId: 139, startUtc: new Date("2027-05-10T17:05:00Z"), status: "Scheduled" },
  { gamePk: 820002, gameDate: "2027-05-11", homeTeamId: 147, awayTeamId: 141, startUtc: new Date("2027-05-11T23:05:00Z"), status: "Scheduled" },
  { gamePk: 820003, gameDate: "2027-05-14", homeTeamId: 119, awayTeamId: 137, startUtc: new Date("2027-05-14T23:10:00Z"), status: "Scheduled" },
  { gamePk: 820004, gameDate: "2027-05-15", homeTeamId: 111, awayTeamId: 139, startUtc: new Date("2027-05-15T17:05:00Z"), status: "Scheduled" },
];
const ROSTER: [string, string][] = [["dodger", "C"], ["redsox", "OF"], ["yankee", "BN"], ["mariner", "OF"]];
const IDS = ROSTER.map(([id]) => id);
const settingsOf = (lineups: Record<string, unknown>, period: unknown) => ({
  scoring: { format: "h2h_categories", categories: ["HR", "R", "AVG", "ERA", "W", "K_P"] }, roster: { slots: { C: 1, OF: 2, UTIL: 1, SP: 2, BN: 4 } },
  playoffs: { teams: 2, weeksPerRound: 1 }, schedule: { plan: DEFAULT_SEASON_PLAN, ...(period ? { period } : {}) }, rules: { lineups },
});

let seq = 0;
/** A two-team planned league whose schedule is built from its plan, the way the build route builds it. */
async function seed(lineups: Record<string, unknown>, period: unknown = SEMI) {
  resetSchemaProbe();
  const { db, client } = await createTestDb({ projections: true, copies: true });
  const d: any = db;
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('dodger','Dodger','LAD','{C}'), ('redsox','Red Sox','BOS','{OF}'), ('yankee','Yankee','NYY','{1B}'), ('mariner','Mariner','SEA','{OF}')`);
  const [league] = await d.insert(hostedLeagues).values({ name: "Period Locks", kind: "dynasty", commissionerUserId: "u-c", teamCount: 2, seasonYear: 2027, inviteCode: `pl-${++seq}`, state: "in_season", settings: settingsOf(lineups, period) }).returning();
  const [A] = await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "A", userId: "u-a", claimToken: `pla-${seq}`, draftPosition: 1 }, { leagueId: league.id, name: "B", userId: "u-b", claimToken: `plb-${seq}`, draftPosition: 2 }]).returning();
  await generateSchedule(d, league.id, plannedWindows(league, PRESEASON)!);
  await d.insert(hostedRosters).values(ROSTER.map(([playerId, slot]) => ({ leagueId: league.id, franchiseId: A.id, playerId, slot, acquiredVia: "draft" })));
  await d.insert(hostedDaySchedule).values(GAMES);
  return { d, league };
}
const sorted = (s: Set<string>) => [...s].sort();

test("once per scoring period, everyone at the period's first game: the whole lineup locks at the half-week's first game and reopens for the next", async () => {
  const { d, league } = await seed({ cadence: "period", lock: "first_pitch" });
  assert.equal(lockScopeOf(resolveRules(league.settings.rules)), "first_game");
  const at = async (iso: string) => { const wl = await weekLock(d, league, T(iso)); return { window: `${wl.startsOn}..${wl.endsOn}`, locked: wl.locked, unit: wl.unit, reopensOn: wl.reopensOn, ids: sorted(await lockedIdsFor(d, league, IDS, { nowMs: T(iso), date: etDate(T(iso)) })) }; };
  // Monday morning: the Monday-to-Thursday period, nothing has started.
  assert.deepEqual(await at("2027-05-10T12:00:00Z"), { window: "2027-05-10..2027-05-13", locked: false, unit: "period", reopensOn: "2027-05-14", ids: [] });
  // Monday 2 pm: Boston has started, so every spot is locked for the period, the Mariner with no game included.
  assert.deepEqual(await at("2027-05-10T18:00:00Z"), { window: "2027-05-10..2027-05-13", locked: true, unit: "period", reopensOn: "2027-05-14", ids: IDS.slice().sort() });
  assert.deepEqual((await at("2027-05-13T15:00:00Z")).ids, IDS.slice().sort(), "Thursday: still locked, to the end of the period");
  // Friday morning: the Friday-to-Sunday period is open until its own first game (the Dodgers, 7:10 pm).
  assert.deepEqual(await at("2027-05-14T15:00:00Z"), { window: "2027-05-14..2027-05-16", locked: false, unit: "period", reopensOn: "2027-05-17", ids: [] });
  assert.deepEqual(await at("2027-05-15T00:00:00Z"), { window: "2027-05-14..2027-05-16", locked: true, unit: "period", reopensOn: "2027-05-17", ids: IDS.slice().sort() });
});

test("once per scoring period, each player at his first game of the period: a player locks at his club's first game of the half-week and is open again in the next", async () => {
  const { d, league } = await seed({ cadence: "period", lock: "first_pitch", lockScope: "player" });
  const rules = resolveRules(league.settings.rules);
  assert.ok(playerWindowLock(rules));
  assert.equal(lockScopeLabel(lockScopeOf(rules), rules.lineups.cadence), "Each player at his first game of the period");
  const at = async (iso: string, date?: string) => sorted(await lockedIdsFor(d, league, IDS, { nowMs: T(iso), date: date ?? etDate(T(iso)) }));
  assert.deepEqual(await at("2027-05-10T12:00:00Z"), [], "Monday morning: nobody has played");
  assert.deepEqual(await at("2027-05-10T18:00:00Z"), ["redsox"], "Monday 2 pm: Boston has started; only its player locks");
  assert.deepEqual(await at("2027-05-11T23:30:00Z"), ["redsox", "yankee"], "Tuesday night: the Yankees have started");
  assert.deepEqual(await at("2027-05-13T15:00:00Z"), ["redsox", "yankee"], "Thursday: both stay locked to the end of the period; the Dodger and the Mariner had no game in it");
  // The days ahead in the period read as now; the next period is open.
  assert.deepEqual(await at("2027-05-11T23:30:00Z", "2027-05-13"), ["redsox", "yankee"]);
  assert.deepEqual(await at("2027-05-11T23:30:00Z", "2027-05-14"), []);
  // Friday morning: a new period, so Monday's players are open again until their clubs play in it.
  assert.deepEqual(await at("2027-05-14T15:00:00Z"), []);
  assert.deepEqual(await at("2027-05-15T00:00:00Z"), ["dodger"], "Friday 8 pm: the Dodgers have started");
  assert.deepEqual(await at("2027-05-15T18:00:00Z"), ["dodger", "redsox"], "Saturday 2 pm: Boston plays again, in this period");
  assert.deepEqual(await at("2027-05-16T15:00:00Z"), ["dodger", "redsox"], "Sunday: the Yankees and the Mariners have no game in the period and never lock");
});

test("the lock windows of a planned league are the plan's periods for a lineup set once per period, and the league's weeks for a weekly lineup", () => {
  const league = (lineups: Record<string, unknown>, period: unknown) => ({ id: "L", seasonYear: 2027, settings: settingsOf(lineups, period) });
  const windows = (lineups: Record<string, unknown>, period: unknown) => { const l = league(lineups, period); return lockWindows(l, plannedWindows(l, PRESEASON)!); };
  const holding = (list: { startsOn: string; endsOn: string }[], day: string) => { const w = list.find((x) => x.startsOn <= day && day <= x.endsOn)!; return `${w.startsOn}..${w.endsOn}`; };
  const PERIOD = { cadence: "period", lock: "first_pitch", lockScope: "player" }, WEEKLY = { cadence: "weekly", lock: "first_pitch", lockScope: "player" };
  // Once per scoring period: the plan's own periods, whatever they are.
  assert.equal(holding(windows(PERIOD, SEMI), "2027-05-12"), "2027-05-10..2027-05-13");
  assert.equal(holding(windows(PERIOD, SEMI), "2027-05-15"), "2027-05-14..2027-05-16");
  assert.equal(holding(windows(PERIOD, { kind: "daily" }), "2027-05-12"), "2027-05-12..2027-05-12");
  assert.equal(holding(windows(PERIOD, { kind: "biweekly", startDay: 1 }), "2027-05-12"), "2027-05-10..2027-05-23");
  assert.equal(holding(windows(PERIOD, { kind: "monthly" }), "2027-05-12"), "2027-05-01..2027-05-31");
  assert.equal(holding(windows(PERIOD, { kind: "weekly", startDay: 4 }), "2027-05-12"), "2027-05-06..2027-05-12");
  // A weekly lineup in a league that scores another period: calendar weeks on the league's start day, the opening days included.
  assert.equal(holding(windows(WEEKLY, SEMI), "2027-05-12"), "2027-05-10..2027-05-16");
  assert.equal(holding(windows(WEEKLY, { kind: "daily" }), "2027-05-12"), "2027-05-10..2027-05-16");
  assert.equal(holding(windows(WEEKLY, { kind: "daily" }), "2027-03-24"), "2027-03-22..2027-03-28");
  assert.equal(holding(windows(WEEKLY, { kind: "biweekly", startDay: 0 }), "2027-05-12"), "2027-05-09..2027-05-15");
  // A weekly lineup in a weekly league keeps the plan's weeks, on whatever day they start, the joined opening week included.
  assert.equal(holding(windows(WEEKLY, { kind: "weekly", startDay: 4 }), "2027-05-12"), "2027-05-06..2027-05-12");
  assert.equal(holding(windows(WEEKLY, null), "2027-03-27"), "2027-03-24..2027-04-04");
});
