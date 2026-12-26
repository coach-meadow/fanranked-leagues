/**
 * First Pitch Locks: the two lock choices a league did not always have, and the proof that a league which
 * stores neither reads exactly as it did. On the pglite test database, with a week of MLB games:
 *
 *   Mon Sep 21  BOS at home to TB, 1:05 pm ET; LAD at home to SF, 7:10 pm ET
 *   Tue Sep 22  NYY at home to TOR, 7:05 pm ET
 *   Wed Sep 23  LAD at home to SF, 7:10 pm ET
 *
 * SEA has no game all week. Weeks run Mon Sep 21 to Sun Sep 27 and Mon Sep 28 to Sun Oct 4.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, inArray } from "drizzle-orm";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { runWithClock } from "../lib/clock";
import { hostedLeagues, hostedFranchises } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { hostedRosters, hostedLineups } from "../../shared/models/hostedRosters";
import { hostedDaySchedule } from "../../shared/models/hostedFun";
import { players } from "../../shared/models/players";
import { etDate } from "../../shared/hosted/etTime";
import { resolveRules, lockAtMs, lockFor } from "../../shared/hosted/rules";
import { weekLockAt, weekLock, lockedIdsFor, lineupLockRead, lockLines, playerUpcomingLockAt, weekLockView, lineupWriteFor, dayWriteNote, plannedSeatLockedIds, parkLockRefusal, wholeLineupLocked, windowLocks, NOT_WEEKLY, type WeekLock } from "./weeklyRoster";
import { bestBallOn, applyPlannedSeat, savePlannedSeat, planKey } from "./dayLineups";
import { startedTeams, lockedPlayerIds } from "./fun/freeAgency";
import { gamesOn } from "./fun/daySchedule";
import { teamIdFor } from "./fun/mlbTeams";
import { checkDynastyMove } from "./fun/dynastyMoves";
import { rosterSlotMove } from "./fun/slotMove";
import { startActivePlayers } from "./fun/startActive";
import { nextLineupLockAfter } from "./weeklyRoster";
import { loadMembership } from "./membership";
import { teamDropPreview } from "./dropRules";

const T = (iso: string) => Date.parse(iso);
const SLOTS = { C: 1, "1B": 1, OF: 2, UTIL: 1, SP: 2, BN: 4 };
const GAMES = [
  { gamePk: 810001, gameDate: "2026-09-21", homeTeamId: 111, awayTeamId: 139, startUtc: new Date("2026-09-21T17:05:00Z"), status: "Scheduled" },
  { gamePk: 810002, gameDate: "2026-09-21", homeTeamId: 119, awayTeamId: 137, startUtc: new Date("2026-09-21T23:10:00Z"), status: "Scheduled" },
  { gamePk: 810003, gameDate: "2026-09-22", homeTeamId: 147, awayTeamId: 141, startUtc: new Date("2026-09-22T23:05:00Z"), status: "Scheduled" },
  { gamePk: 810004, gameDate: "2026-09-23", homeTeamId: 119, awayTeamId: 137, startUtc: new Date("2026-09-23T23:10:00Z"), status: "Scheduled" },
];
/** Team A: a Dodger at C, a Red Sox bat in OF, a Yankee on the bench, a second Yankee on the bench, a Mariner in OF, a man with no club on the bench. */
const ROSTER: [string, string][] = [["dodger", "C"], ["redsox", "OF"], ["yankee", "BN"], ["yankee2", "BN"], ["mariner", "OF"], ["noclub", "BN"]];
const IDS = ROSTER.map(([id]) => id);

let seq = 0;
async function seed(lineups: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  resetSchemaProbe();
  const { db, client } = await createTestDb({ projections: true, copies: true });
  const d: any = db;
  await client.exec(`INSERT INTO players (id, name, team, positions) VALUES ('dodger','Dodger','LAD','{C}'), ('redsox','Red Sox','BOS','{OF}'), ('yankee','Yankee','NYY','{1B}'), ('yankee2','Yankee Two','NYY','{OF}'), ('mariner','Mariner','SEA','{OF}'), ('noclub','No Club','','{OF}')`);
  const [league] = await d.insert(hostedLeagues).values({ name: "Locks", kind: "dynasty", commissionerUserId: "u-c", teamCount: 2, seasonYear: 2026, inviteCode: `lk-${++seq}`, state: "in_season", settings: { scoring: { format: "h2h_categories", categories: ["HR", "R", "AVG", "ERA", "W", "K_P"] }, roster: { slots: SLOTS }, rules: { lineups }, ...extra } }).returning();
  const [A, B] = await d.insert(hostedFranchises).values([{ leagueId: league.id, name: "A", userId: "u-a", claimToken: `lka-${seq}`, draftPosition: 1 }, { leagueId: league.id, name: "B", userId: "u-b", claimToken: `lkb-${seq}`, draftPosition: 2 }]).returning();
  await d.insert(hostedMatchups).values([
    { leagueId: league.id, week: 1, startsOn: "2026-09-21", endsOn: "2026-09-27", franchiseA: A.id, franchiseB: B.id, status: "scheduled", seasonYear: 2026 },
    { leagueId: league.id, week: 2, startsOn: "2026-09-28", endsOn: "2026-10-04", franchiseA: B.id, franchiseB: A.id, status: "scheduled", seasonYear: 2026 },
  ]);
  await d.insert(hostedRosters).values(ROSTER.map(([playerId, slot]) => ({ leagueId: league.id, franchiseId: A.id, playerId, slot, acquiredVia: "draft" })));
  await d.insert(hostedDaySchedule).values(GAMES);
  return { d, league, A, B };
}

// ── A league that stores neither choice reads exactly as it did ─────────────────────────────────────────────────────

/** lockedPlayerIds as it read before Nov 17 2026, word for word, on the exported pieces it was built from. */
async function oldLockedPlayerIds(d: any, playerIds: string[], nowMs: number, rules: ReturnType<typeof resolveRules>): Promise<Set<string>> {
  const out = new Set<string>();
  if (playerIds.length === 0) return out;
  const today = etDate(nowMs);
  if (rules && lockFor(rules, today) !== "first_pitch") {
    const at = lockAtMs(rules, today, null);
    if (at != null && nowMs >= at) for (const id of playerIds) out.add(id);
    return out;
  }
  const started = startedTeams(await gamesOn(d, today), nowMs);
  if (started.size === 0) return out;
  const rows = await d.select({ id: players.id, team: players.team }).from(players).where(inArray(players.id, playerIds));
  for (const r of rows) { const tid = teamIdFor(r.team ?? ""); if (tid != null && started.get(tid)) out.add(r.id); }
  return out;
}

/** lockedIdsFor as it read before Nov 17 2026: the old day rule, then the old per-player lock. */
async function oldLockedIdsFor(d: any, league: any, playerIds: string[], o: { date: string; nowMs: number; wl: WeekLock }): Promise<Set<string>> {
  const today = etDate(o.nowMs);
  const bestBall = bestBallOn(league);
  const wl = bestBall ? NOT_WEEKLY : o.wl;
  const scope = bestBall ? "none" : o.date < today ? "all" : wl.weekly ? (wl.locked && wl.endsOn != null && o.date <= wl.endsOn ? "all" : "none") : o.date > today ? "none" : "per_player";
  if (scope === "none") return new Set();
  if (scope === "all") return new Set(playerIds);
  return oldLockedPlayerIds(d, playerIds, o.nowMs, resolveRules(league.settings?.rules));
}

const sorted = (s: Set<string>) => [...s].sort();
const NOWS = ["2026-09-20T15:00:00Z", "2026-09-21T12:00:00Z", "2026-09-21T18:00:00Z", "2026-09-22T03:30:00Z", "2026-09-22T23:30:00Z", "2026-09-23T15:00:00Z", "2026-09-28T12:00:00Z"].map(T);
const DATES = ["2026-09-20", "2026-09-21", "2026-09-22", "2026-09-23", "2026-09-24", "2026-09-27", "2026-09-28", "2026-09-30"];

test("no new keys: a daily and a weekly league lock exactly as before, on every day and at every hour of the week", async () => {
  const old: Record<string, Record<string, unknown>> = {
    "daily, first pitch": { cadence: "daily", lock: "first_pitch" },
    "daily, fixed time": { cadence: "daily", lock: "13:00" },
    "daily, a fixed time on Tuesdays": { cadence: "daily", lock: "first_pitch", lockByDay: { "2": "13:00" } },
    "weekly, first pitch": { cadence: "weekly", lock: "first_pitch" },
    "weekly, fixed time": { cadence: "weekly", lock: "13:00" },
    "once per scoring period": { cadence: "period", lock: "first_pitch" },
    "nothing stored at all": {},
  };
  for (const [name, lineups] of Object.entries(old)) {
    const { d, league } = await seed(lineups);
    assert.equal("lockScope" in resolveRules(league.settings.rules).lineups, false, `${name}: no choice is read into a league that stores none`);
    let answers = 0, locks = 0;
    for (const nowMs of NOWS) {
      const wl = await weekLock(d, league, nowMs);
      for (const date of DATES) {
        const now = sorted(await lockedIdsFor(d, league, IDS, { date, nowMs, wl }));
        const before = sorted(await oldLockedIdsFor(d, league, IDS, { date, nowMs, wl }));
        assert.deepEqual(now, before, `${name}: ${date} at ${new Date(nowMs).toISOString()}`);
        // The day's own lock, which every add, drop, claim and trade reads.
        assert.deepEqual(sorted(await lockedPlayerIds(d, IDS, nowMs, resolveRules(league.settings.rules))), sorted(await oldLockedPlayerIds(d, IDS, nowMs, resolveRules(league.settings.rules))), `${name}: the day's lock at ${new Date(nowMs).toISOString()}`);
        answers++; locks += now.length;
      }
    }
    assert.equal(answers, NOWS.length * DATES.length);
    assert.ok(locks > 0, `${name}: the week had locks to compare`);
  }
});

test("no new keys: a choice equal to what the Roster Deadline always did is not stored, and a fixed time has no choice", () => {
  assert.equal("lockScope" in resolveRules({ lineups: { cadence: "daily", lock: "first_pitch", lockScope: "player" } }).lineups, false);
  assert.equal("lockScope" in resolveRules({ lineups: { cadence: "weekly", lock: "first_pitch", lockScope: "first_game" } }).lineups, false);
  assert.equal("lockScope" in resolveRules({ lineups: { cadence: "weekly", lock: "13:00", lockScope: "player" } }).lineups, false);
  assert.equal(resolveRules({ lineups: { cadence: "weekly", lock: "first_pitch", lockScope: "player" } }).lineups.lockScope, "player");
  assert.equal(resolveRules({ lineups: { cadence: "daily", lock: "first_pitch", lockScope: "first_game" } }).lineups.lockScope, "first_game");
});

// ── Weekly league, each player at his first game of the week ────────────────────────────────────────────────────────

const WEEKLY_BY_PLAYER = { cadence: "weekly", lock: "first_pitch", lockScope: "player" };

test("weekly, player by player: a player locks at his club's first game of the week and stays locked to its end", async () => {
  const { d, league } = await seed(WEEKLY_BY_PLAYER);
  const at = async (iso: string, date?: string) => sorted(await lockedIdsFor(d, league, IDS, { nowMs: T(iso), date: date ?? etDate(T(iso)) }));
  assert.deepEqual(await at("2026-09-21T12:00:00Z"), [], "Monday morning: nobody has played");
  assert.deepEqual(await at("2026-09-21T18:00:00Z"), ["redsox"], "Monday 2 pm: Boston has started; the week's first game locks only its own players");
  assert.deepEqual(await at("2026-09-22T00:00:00Z"), ["dodger", "redsox"], "Monday 8 pm: the Dodgers have started too");
  assert.deepEqual(await at("2026-09-22T15:00:00Z"), ["dodger", "redsox"], "Tuesday morning: Monday's players stay locked, though they have no game under way");
  assert.deepEqual(await at("2026-09-22T23:30:00Z"), ["dodger", "redsox", "yankee", "yankee2"], "Tuesday night: the Yankees have started");
  assert.deepEqual(await at("2026-09-26T15:00:00Z"), ["dodger", "redsox", "yankee", "yankee2"], "Saturday: a club with no game all week and a man with no club never lock");
  // The days ahead in the week read as now; next week is open; a finished day is over.
  assert.deepEqual(await at("2026-09-22T00:00:00Z", "2026-09-25"), ["dodger", "redsox"]);
  assert.deepEqual(await at("2026-09-22T00:00:00Z", "2026-09-28"), []);
  assert.deepEqual(await at("2026-09-22T15:00:00Z", "2026-09-21"), IDS.slice().sort());
  // Monday of week 2, before anyone plays: everyone is open again.
  assert.deepEqual(await at("2026-09-28T12:00:00Z"), []);
});

test("weekly, player by player: the screen's values, when each row locks, what a locked row says and when it unlocks", async () => {
  const { d, league } = await seed(WEEKLY_BY_PLAYER);
  const now = T("2026-09-22T00:00:00Z"); // Monday 8 pm ET
  const wl = await weekLock(d, league, now);
  assert.equal(wl.locked, true, "the week's own lock (adds, drops and trades) closed at Monday's first pitch");
  const read = await lineupLockRead(d, league, IDS, { nowMs: now, wl });
  assert.deepEqual([read.scope, read.kind], ["window_player", "window_player"]);
  // Each open row's lock: the Yankees on Tuesday at 7:05 pm; the Mariner and the man with no club never.
  const lockAtOf = (id: string) => playerUpcomingLockAt(league, wl, "2026-09-21", now, [], { windowLockAt: read.clubOf.get(id) != null ? read.window?.get(read.clubOf.get(id)!) ?? null : null });
  assert.equal(lockAtOf("yankee"), T("2026-09-22T23:05:00Z"));
  assert.equal(lockAtOf("mariner"), null);
  assert.equal(lockAtOf("noclub"), null);
  assert.equal(lockAtOf("dodger"), null, "locked already");
  const words = lockLines(read, "Dodger");
  assert.equal(words.row, "Locked: his first game of the week has started. Unlocks Mon, Sep 28.");
  assert.equal(words.move, "Dodger's first game of the week has started. He stays where he is until Mon, Sep 28.");
  assert.equal(words.spot, "Dodger's first game of the week has started, so that spot is locked until Mon, Sep 28.");
  assert.equal(words.help, "A lock means the player's first game of the week has started; he stays put until the next week.");
  // The week view: the week has locked for moves, the whole lineup has not.
  const view = weekLockView(league, wl);
  assert.deepEqual([view.locked, view.lineupLocked], [true, false]);
  assert.deepEqual(view.banner, { title: "Week 1 has started.", body: "Each player locks at his first game of the week. Adds, drops and trades you make now take effect Mon, Sep 28." });
  assert.equal(wholeLineupLocked(league, wl, "2026-09-21", now), false);
});

test("weekly, player by player: the lineup move takes an open player, refuses a locked one and his spot, and writes the week's one lineup", async () => {
  const { d, league, A } = await seed(WEEKLY_BY_PLAYER);
  const now = T("2026-09-22T00:00:00Z"); // Monday 8 pm ET: Boston and the Dodgers have played, the Yankees have not
  const m = await loadMembership(d, league.id, "u-a");
  const move = (body: Record<string, unknown>) => runWithClock(now, () => rosterSlotMove(d, m, body, { actor: "u-a" }));
  const slotOf = async (playerId: string) => (await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, playerId))))[0].slot;
  const plans = async () => (await d.select().from(hostedLineups).where(eq(hostedLineups.franchiseId, A.id))).filter((r: any) => String(r.periodKey).startsWith("P")).map((r: any) => r.periodKey).sort();

  const locked = await move({ playerId: "redsox", slot: "BN" });
  assert.deepEqual([locked.status, locked.code, locked.body.error], [409, "locked", "Red Sox's first game of the week has started. He stays where he is until Mon, Sep 28."]);
  const spot = await move({ playerId: "yankee2", slot: "OF", displace: "redsox" });
  assert.deepEqual([spot.status, spot.code, spot.body.error], [409, "locked", "Red Sox's first game of the week has started, so that spot is locked until Mon, Sep 28."]);
  // An open player into an open spot, and an open player for an open one: both go through.
  const open = await move({ playerId: "yankee", slot: "1B" });
  assert.equal(open.status, 200, JSON.stringify(open.body));
  assert.equal(await slotOf("yankee"), "1B");
  const swap = await move({ playerId: "yankee2", slot: "OF", displace: "mariner" });
  assert.equal(swap.status, 200, JSON.stringify(swap.body));
  assert.deepEqual([await slotOf("yankee2"), await slotOf("redsox"), await slotOf("dodger")], ["OF", "OF", "C"], "the locked players kept their spots");

  // A day ahead in this week is the same lineup: the move lands now, with no plan saved for the day.
  const thursday = await move({ playerId: "yankee", slot: "BN", date: "2026-09-24" });
  assert.equal(thursday.status, 200, JSON.stringify(thursday.body));
  assert.equal(thursday.body.date, undefined);
  assert.equal(await slotOf("yankee"), "BN");
  assert.deepEqual(await plans(), []);
  // Next week's lineup is set on its first day; any other day ahead is refused in plain words.
  const nextMonday = await move({ playerId: "yankee", slot: "1B", date: "2026-09-28" });
  assert.deepEqual([nextMonday.status, nextMonday.body.date], [200, "2026-09-28"]);
  assert.deepEqual(await plans(), [planKey("2026-09-28")]);
  assert.equal(await slotOf("yankee"), "BN", "today's lineup is untouched by next week's plan");
  const nextTuesday = await move({ playerId: "yankee", slot: "1B", date: "2026-09-29" });
  assert.deepEqual([nextTuesday.status, nextTuesday.code, nextTuesday.body.error], [409, "one_lineup", "This league sets one lineup for the whole week. Set the next week's lineup on Mon, Sep 28, its first day."]);

  const wl = await weekLock(d, league, now);
  assert.deepEqual(lineupWriteFor(league, wl, "2026-09-24", now), { ahead: false, refusal: null });
  assert.equal(dayWriteNote(league, wl, "2026-09-24", now), "This league sets one lineup for the whole week. Moves here change it now.");
  assert.equal(dayWriteNote(league, wl, "2026-09-21", now), null);
  assert.equal(dayWriteNote(league, wl, "2026-09-28", now), null);
});

test("weekly, player by player: Start Active and a plan that lands late leave a locked player where he is", async () => {
  const { d, league, A } = await seed(WEEKLY_BY_PLAYER);
  // Tuesday 3 pm ET: Boston and the Dodgers locked on Monday; the Yankees play tonight.
  const now = T("2026-09-22T19:00:00Z");
  const filled = await runWithClock(now, () => startActivePlayers(d, league, A.id, "2026-09-22", now));
  assert.deepEqual(filled.seated.map((s) => s.playerId).sort(), ["yankee", "yankee2"], "the bench Yankees have a game tonight and are still open");
  // A plan for today that would bench the locked Dodger and seat the open Mariner on the bench: only the open player moves.
  await savePlannedSeat(d, league.id, A.id, "2026-09-22", { dodger: "BN", mariner: "BN" }, now);
  assert.deepEqual(sorted(await plannedSeatLockedIds(d, league, IDS, now)), ["dodger", "redsox"]);
  await applyPlannedSeat(d, league, A.id, "2026-09-22", now);
  const rows: { playerId: string; slot: string }[] = await d.select({ playerId: hostedRosters.playerId, slot: hostedRosters.slot }).from(hostedRosters).where(eq(hostedRosters.franchiseId, A.id));
  const slot = (id: string) => rows.find((r) => r.playerId === id)?.slot;
  assert.equal(slot("dodger"), "C", "locked for the week on Monday");
  assert.notEqual(slot("mariner"), "OF", "the open player moved");
});

test("LU2: weekly, whole lineup: a day ahead inside the week changes the week's lineup now, and a plan saved before the lock never lands mid-week", async () => {
  const { d, league, A } = await seed({ cadence: "weekly", lock: "first_pitch" });
  const m = await loadMembership(d, league.id, "u-a");
  const plans = async () => (await d.select().from(hostedLineups).where(eq(hostedLineups.franchiseId, A.id))).filter((r: any) => String(r.periodKey).startsWith("P")).map((r: any) => r.periodKey).sort();
  const slotOf = async (playerId: string) => (await d.select().from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, playerId))))[0].slot;
  // Monday 8 am ET, before the week's first pitch at 1:05 pm.
  const monday = T("2026-09-21T12:00:00Z");
  const move = (body: Record<string, unknown>) => runWithClock(monday, () => rosterSlotMove(d, m, body, { actor: "u-a" }));
  const thursday = await move({ playerId: "yankee", slot: "1B", date: "2026-09-24" });
  assert.equal(thursday.status, 200, JSON.stringify(thursday.body));
  assert.deepEqual([await slotOf("yankee"), await plans()], ["1B", []], "Thursday is this week's one lineup: it changes now, no plan");
  const nextTuesday = await move({ playerId: "yankee2", slot: "OF", displace: "mariner", date: "2026-09-29" });
  assert.deepEqual([nextTuesday.status, nextTuesday.code], [409, "one_lineup"]);
  const nextMonday = await move({ playerId: "yankee2", slot: "OF", displace: "mariner", date: "2026-09-28" });
  assert.equal(nextMonday.status, 200, JSON.stringify(nextMonday.body));
  assert.deepEqual(await plans(), ["P2026-09-28"], "next week's opening lineup is a plan");
  // A plan saved before this fix for a day inside the week: when Thursday arrives the week is locked, so it never lands.
  await savePlannedSeat(d, league.id, A.id, "2026-09-24", { dodger: "BN", noclub: "C" }, monday);
  const thursdayMidnight = T("2026-09-24T04:05:00Z");
  assert.deepEqual(sorted(await plannedSeatLockedIds(d, league, IDS, thursdayMidnight)), [...IDS].sort());
  await applyPlannedSeat(d, league, A.id, "2026-09-24", thursdayMidnight);
  assert.equal(await slotOf("dodger"), "C", "the locked week's lineup holds");
  assert.deepEqual(await plans(), ["P2026-09-28"], "the stale plan is gone");
});

test("weekly, player by player: adds, drops and trades keep the weekly rule, and the park route holds a locked player", async () => {
  const { d, league } = await seed(WEEKLY_BY_PLAYER);
  const now = T("2026-09-22T15:00:00Z"); // Tuesday morning
  const wl = await weekLock(d, league, now);
  assert.deepEqual([wl.locked, wl.nextStartsOn], [true, "2026-09-28"], "a move made now lands next Monday, as in every weekly league");
  assert.equal(await parkLockRefusal(d, league, "dodger", now), "That player's first game of the week has started. Roster moves reopen Mon, Sep 28.");
  assert.equal(await parkLockRefusal(d, league, "yankee", now), null, "his club has not played this week");
  // The same league without the choice: the whole week is locked, in the words it always used.
  const old = await seed({ cadence: "weekly", lock: "first_pitch" });
  assert.equal(await parkLockRefusal(old.d, old.league, "yankee", now), "Lineups are locked for the week. Roster moves reopen Mon, Sep 28.");
  const m = await loadMembership(old.d, old.league.id, "u-a");
  const refused = await runWithClock(now, () => rosterSlotMove(old.d, m, { playerId: "yankee", slot: "1B" }, { actor: "u-a" }));
  assert.deepEqual([refused.status, refused.code, refused.body.error], [409, "week_locked", "Lineups are locked for the week. They reopen Mon, Sep 28; a lineup for Mon, Sep 28 on can be set now."]);
  assert.deepEqual(weekLockView(old.league, await weekLock(old.d, old.league, now)).banner, { title: "Week 1 is locked.", body: "Lineups are locked for the week. Moves you make now take effect Mon, Sep 28. Lineups reopen Mon, Sep 28." });
});

test("weekly, player by player: a weekday with its own fixed lock time locks that day's first games at that time", async () => {
  const { d, league } = await seed({ ...WEEKLY_BY_PLAYER, lockByDay: { "1": "12:00" } }); // Mondays at noon Eastern
  const rules = resolveRules(league.settings.rules);
  const locks = await windowLocks(d, rules, "2026-09-21", "2026-09-27", T("2026-09-21T10:00:00Z"));
  assert.equal(locks.get(111), T("2026-09-21T16:00:00Z"), "Boston plays Monday: noon Eastern, not its 1:05 first pitch");
  assert.equal(locks.get(119), T("2026-09-21T16:00:00Z"), "the Dodgers' first game is Monday too");
  assert.equal(locks.get(147), T("2026-09-22T23:05:00Z"), "the Yankees open on Tuesday, at first pitch");
  assert.equal(locks.get(136), undefined, "no game, no lock");
});

// ── Daily league, everyone at the day's first game ──────────────────────────────────────────────────────────────────

const DAILY_FIRST_GAME = { cadence: "daily", lock: "first_pitch", lockScope: "first_game" };

test("LU8: a postponed game locks nobody, sets no first-game or week lock, and is no game for Start Active", async () => {
  const { d, league, A } = await seed(DAILY_FIRST_GAME);
  // Boston's 1:05 game Monday is postponed; the Dodgers still play at 7:10.
  await d.update(hostedDaySchedule).set({ status: "Postponed" }).where(eq(hostedDaySchedule.gamePk, 810001));
  const at = async (iso: string) => sorted(await lockedIdsFor(d, league, IDS, { nowMs: T(iso), date: etDate(T(iso)) }));
  assert.deepEqual(await at("2026-09-21T17:06:00Z"), [], "1:06 pm: the postponed game never began, so the day's first game is still ahead");
  assert.deepEqual(await at("2026-09-21T23:11:00Z"), IDS.slice().sort(), "7:11 pm: the Dodgers have started");
  // The week's lock is the first game actually played: Monday at 7:10, not the postponed 1:05.
  assert.equal(await weekLockAt(d, resolveRules(league.settings.rules), "2026-09-21", "2026-09-27"), T("2026-09-21T23:10:00Z"));
  // Start Active Monday morning: the Red Sox bat on the bench has no game, so nobody is seated for him.
  await d.update(hostedRosters).set({ slot: "BN" }).where(and(eq(hostedRosters.franchiseId, A.id), eq(hostedRosters.playerId, "redsox")));
  const filled = await runWithClock(T("2026-09-21T12:00:00Z"), () => startActivePlayers(d, league, A.id, "2026-09-21", T("2026-09-21T12:00:00Z")));
  assert.ok(!filled.seated.some((s) => s.playerId === "redsox"), JSON.stringify(filled.seated));
  // The same day with the game on: he is seated.
  await d.update(hostedDaySchedule).set({ status: "Scheduled" }).where(eq(hostedDaySchedule.gamePk, 810001));
  const played = await runWithClock(T("2026-09-21T12:00:00Z"), () => startActivePlayers(d, league, A.id, "2026-09-21", T("2026-09-21T12:00:00Z")));
  assert.ok(played.seated.some((s) => s.playerId === "redsox"), JSON.stringify(played.seated));
});

test("daily, everyone at the first game: every spot locks when the day's first game starts", async () => {
  const { d, league, A } = await seed(DAILY_FIRST_GAME);
  const at = async (iso: string, date?: string) => sorted(await lockedIdsFor(d, league, IDS, { nowMs: T(iso), date: date ?? etDate(T(iso)) }));
  assert.deepEqual(await at("2026-09-21T16:00:00Z"), [], "Monday noon: the first game is at 1:05");
  assert.deepEqual(await at("2026-09-21T17:06:00Z"), IDS.slice().sort(), "1:06 pm: Boston has started, so the Dodger with a 7:10 game, the Mariner with none and the man with no club are locked too");
  assert.deepEqual(await at("2026-09-21T17:06:00Z", "2026-09-22"), [], "tomorrow is open");
  assert.deepEqual(await at("2026-09-22T15:00:00Z"), [], "Tuesday morning: open again until the Yankees start at 7:05");
  assert.deepEqual(await at("2026-09-24T22:00:00Z"), [], "a day with no games never locks");
  // The page's values: every open row locks at the day's first game, whichever club the player is on.
  const noon = T("2026-09-21T16:00:00Z");
  const dayGames = GAMES.filter((g) => g.gameDate === "2026-09-21");
  assert.equal(playerUpcomingLockAt(league, NOT_WEEKLY, "2026-09-21", noon, [dayGames[1]], { dayGames }), T("2026-09-21T17:05:00Z"), "the Dodger: 1:05, not his own 7:10");
  assert.equal(playerUpcomingLockAt(league, NOT_WEEKLY, "2026-09-21", noon, [], { dayGames }), T("2026-09-21T17:05:00Z"), "a player with no game");
  const read = await lineupLockRead(d, league, IDS, { nowMs: T("2026-09-21T17:06:00Z") });
  assert.deepEqual([read.scope, read.kind], ["per_player", "first_game"]);
  assert.equal(lockLines(read, "Dodger").row, "Locked: today's first game has started. Unlocks tomorrow.");
  assert.equal(lockLines(read, "Dodger").help, "A lock means the day's first game has started; every player stays put until tomorrow.");
  // The move, an add and a drop all read the same lock, in its own words.
  const now = T("2026-09-21T17:06:00Z");
  const m = await loadMembership(d, league.id, "u-a");
  const move = await runWithClock(now, () => rosterSlotMove(d, m, { playerId: "yankee", slot: "1B" }, { actor: "u-a" }));
  assert.deepEqual([move.status, move.code, move.body.error], [409, "locked", "Today's first game has started, so every spot is locked. Lineup changes reopen tomorrow."]);
  const names = async () => ({ yankee: "Yankee" });
  const drop = await checkDynastyMove(d, league, A.id, { drop: "yankee", nowMs: now }, { names });
  assert.deepEqual([drop.code, drop.problem], ["locked", "Today's first game has started. Drop him effective tomorrow, or wait for tomorrow."]);
  const early = await checkDynastyMove(d, league, A.id, { drop: "yankee", nowMs: noon }, { names });
  assert.equal(early.problem, null, "before the first game a drop goes through");
  assert.equal(await parkLockRefusal(d, league, "yankee", now), "Today's first game has started. Roster moves reopen tomorrow.");
});

test("daily, own game: the words a daily league always had are unchanged", async () => {
  const { d, league, A } = await seed({ cadence: "daily", lock: "first_pitch" });
  const now = T("2026-09-21T17:06:00Z");
  const m = await loadMembership(d, league.id, "u-a");
  const move = await runWithClock(now, () => rosterSlotMove(d, m, { playerId: "redsox", slot: "BN" }, { actor: "u-a" }));
  assert.deepEqual([move.status, move.code, move.body.error], [409, "locked", "Red Sox's game has started. Lineup changes reopen tomorrow."]);
  const spot = await runWithClock(now, () => rosterSlotMove(d, m, { playerId: "yankee2", slot: "OF", displace: "redsox" }, { actor: "u-a" }));
  assert.equal(spot.body.error, "Red Sox's game has started, so that spot is locked for today.");
  const drop = await checkDynastyMove(d, league, A.id, { drop: "redsox", nowMs: now }, { names: async () => ({ redsox: "Red Sox" }) });
  assert.equal(drop.problem, "Red Sox's game has started. Drop him effective tomorrow, or wait for tomorrow.");
  assert.equal(await parkLockRefusal(d, league, "redsox", now), "That player's game has started. Roster moves reopen tomorrow.");
  const open = await runWithClock(now, () => rosterSlotMove(d, m, { playerId: "yankee", slot: "1B" }, { actor: "u-a" }));
  assert.equal(open.status, 200, "a player whose own game has not started still moves");
});

test("daily, a fixed lock time: the move, the spot, a drop and the park say the lock time passed, with the hour", async () => {
  const { d, league, A } = await seed({ cadence: "daily", lock: "13:00" });
  // Monday 1:30 PM ET: the 1:00 PM lock has passed; the Yankee's own game is not until the evening.
  const now = T("2026-09-21T17:30:00Z");
  const m = await loadMembership(d, league.id, "u-a");
  const move = await runWithClock(now, () => rosterSlotMove(d, m, { playerId: "yankee", slot: "1B" }, { actor: "u-a" }));
  assert.deepEqual([move.status, move.code, move.body.error], [409, "locked", "Today's lock time has passed (1:00 PM ET), so every spot is locked. Lineup changes reopen tomorrow."]);
  const read = await lineupLockRead(d, league, IDS, { nowMs: now });
  assert.equal(read.kind, "time");
  assert.equal(lockLines(read, "Yankee").spot, "Today's lock time has passed (1:00 PM ET), so that spot is locked for today.");
  const drop = await checkDynastyMove(d, league, A.id, { drop: "yankee", nowMs: now }, { names: async () => ({ yankee: "Yankee" }) });
  assert.deepEqual([drop.code, drop.problem], ["locked", "Today's lock time has passed (1:00 PM ET). Drop him effective tomorrow, or wait for tomorrow."]);
  assert.equal(await parkLockRefusal(d, league, "yankee", now), "Today's lock time has passed (1:00 PM ET). Roster moves reopen tomorrow.");
});

test("RS-07: a fixed lock time later than a player's game locks him at his first pitch, and the words say his game started", async () => {
  const { d, league, A } = await seed({ cadence: "daily", lock: "19:30" });
  const rules = resolveRules(league.settings.rules);
  // Monday 2:00 PM ET: the Red Sox's 1:05 PM game is under way, the 7:30 PM lock and the Dodger's 7:10 PM game are ahead.
  const now = T("2026-09-21T18:00:00Z");
  assert.deepEqual(sorted(await lockedPlayerIds(d, IDS, now, rules)), ["redsox"]);
  const m = await loadMembership(d, league.id, "u-a");
  const move = await runWithClock(now, () => rosterSlotMove(d, m, { playerId: "redsox", slot: "BN" }, { actor: "u-a" }));
  assert.deepEqual([move.status, move.body.error], [409, "Red Sox's game has started. Lineup changes reopen tomorrow."]);
  const drop = await checkDynastyMove(d, league, A.id, { drop: "redsox", nowMs: now }, { names: async () => ({ redsox: "Red Sox" }) });
  assert.equal(drop.problem, "Red Sox's game has started. Drop him effective tomorrow, or wait for tomorrow.");
  assert.equal(await parkLockRefusal(d, league, "redsox", now), "That player's game has started. Roster moves reopen tomorrow.");
  const open = await runWithClock(now, () => rosterSlotMove(d, m, { playerId: "yankee", slot: "1B" }, { actor: "u-a" }));
  assert.equal(open.status, 200, "a player whose game has not started still moves before the lock time");
  // His row's lock: the Dodger's 7:10 PM game comes before the 7:30 PM lock.
  const wl = await weekLock(d, league, T("2026-09-21T12:00:00Z"));
  const dodgerGames = GAMES.filter((g) => g.gameDate === "2026-09-21" && (g.homeTeamId === 119 || g.awayTeamId === 119));
  assert.equal(playerUpcomingLockAt(league, wl, "2026-09-21", T("2026-09-21T12:00:00Z"), dodgerGames), T("2026-09-21T23:10:00Z"));
  // 7:30 PM ET: the lock time has passed, so everyone is locked and the words say so.
  const late = T("2026-09-21T23:31:00Z");
  assert.deepEqual(sorted(await lockedPlayerIds(d, IDS, late, rules)), sorted(new Set(IDS)));
  assert.equal(await parkLockRefusal(d, league, "yankee", late), "Today's lock time has passed (7:30 PM ET). Roster moves reopen tomorrow.");
});

// ── Daily Lineup Changes: weekly moves, a lineup set by the day ─────────────────────────────────────────────────────

const WEEKLY_DAILY_CHANGES = { cadence: "weekly", lock: "first_pitch", dailyChanges: true };

test("daily lineup changes: the lineup locks by the day like a daily league's, while the week still holds adds, drops and trades", async () => {
  const { d, league, A } = await seed(WEEKLY_DAILY_CHANGES);
  const daily = await seed({ cadence: "daily", lock: "first_pitch" });
  // The lineup's lock is a daily league's, at every hour of the week and on every day.
  for (const nowMs of NOWS) for (const date of DATES) {
    assert.deepEqual(sorted(await lockedIdsFor(d, league, IDS, { date, nowMs })), sorted(await lockedIdsFor(daily.d, daily.league, IDS, { date, nowMs })), `${date} at ${new Date(nowMs).toISOString()}`);
  }
  const tuesdayMorning = T("2026-09-22T15:00:00Z");
  assert.deepEqual(sorted(await lockedIdsFor(d, league, IDS, { nowMs: tuesdayMorning })), [], "Monday's players are free again on Tuesday");
  const wl = await weekLock(d, league, tuesdayMorning);
  assert.deepEqual([wl.weekly, wl.locked, wl.nextStartsOn], [true, true, "2026-09-28"], "the week locked at Monday's first pitch, for moves");
  assert.equal(wholeLineupLocked(league, wl, "2026-09-22", tuesdayMorning), false);
  const view = weekLockView(league, wl);
  assert.deepEqual([view.locked, view.lineupLocked], [true, false]);
  assert.deepEqual(view.banner, { title: "Week 1 has started.", body: "Adds, drops and trades you make now take effect Mon, Sep 28. The lineup can still change each day." });
  const read = await lineupLockRead(d, league, IDS, { nowMs: tuesdayMorning, wl });
  assert.deepEqual([read.scope, read.kind], ["per_player", "player"]);

  // A lineup move in the middle of the week goes through, and a day ahead is a plan for that day, as in a daily league.
  const m = await loadMembership(d, league.id, "u-a");
  const move = (body: Record<string, unknown>, now = tuesdayMorning) => runWithClock(now, () => rosterSlotMove(d, m, body, { actor: "u-a" }));
  const bench = await move({ playerId: "dodger", slot: "BN" });
  assert.equal(bench.status, 200, JSON.stringify(bench.body));
  const plan = await move({ playerId: "dodger", slot: "C", date: "2026-09-24" });
  assert.deepEqual([plan.status, plan.body.date], [200, "2026-09-24"]);
  assert.deepEqual(lineupWriteFor(league, wl, "2026-09-24", tuesdayMorning), { ahead: true, refusal: null });
  assert.equal(dayWriteNote(league, wl, "2026-09-24", tuesdayMorning), null);
  // Tuesday night the Yankees are under way: only they are locked, in a daily league's words.
  const night = T("2026-09-22T23:30:00Z");
  const locked = await move({ playerId: "yankee", slot: "1B" }, night);
  assert.deepEqual([locked.status, locked.code, locked.body.error], [409, "locked", "Yankee's game has started. Lineup changes reopen tomorrow."]);
  assert.equal(await parkLockRefusal(d, league, "yankee", night), "That player's game has started. Roster moves reopen tomorrow.");
  assert.equal(await parkLockRefusal(d, league, "redsox", night), null, "the week does not hold a reserve spot move");

  // Adds and drops keep the weekly rule: a drop made now lands when the next week starts.
  const preview = await teamDropPreview(d, league, A.id, [{ playerId: "mariner", name: "Mariner" }], tuesdayMorning);
  assert.deepEqual(preview.get("mariner"), { drop: true, effectiveOn: "2026-09-28" });
  const dailyPreview = await teamDropPreview(daily.d, daily.league, daily.A.id, [{ playerId: "mariner", name: "Mariner" }], tuesdayMorning);
  assert.deepEqual(dailyPreview.get("mariner"), { drop: true, effectiveOn: null }, "a daily league drops him now");
});

test("daily lineup changes: with everyone at the day's first game, each day locks whole and reopens the next", async () => {
  const { d, league } = await seed({ ...WEEKLY_DAILY_CHANGES, lockScope: "first_game" });
  const at = async (iso: string) => sorted(await lockedIdsFor(d, league, IDS, { nowMs: T(iso) }));
  assert.deepEqual(await at("2026-09-21T17:06:00Z"), IDS.slice().sort(), "Monday after the first game");
  assert.deepEqual(await at("2026-09-22T15:00:00Z"), [], "Tuesday morning");
  assert.deepEqual(await at("2026-09-22T23:30:00Z"), IDS.slice().sort(), "Tuesday after the Yankees start");
});

// ── Open pickups end at the next lineup lock (waiverEngine.pickupClock reads nextLineupLockAfter) ───────────────────

test("open pickups: the next lineup lock is the moment the first player locks, under both new choices", async () => {
  const sundayRun = T("2026-09-20T07:00:00Z"); // 3 am Eastern on Sunday, the day before week 1
  // Weekly, player by player: the week's first game, which is when the first player locks and when moves stop landing this week.
  const byPlayer = await seed(WEEKLY_BY_PLAYER);
  const weekAt = await nextLineupLockAfter(byPlayer.d, byPlayer.league, sundayRun);
  assert.equal(weekAt, T("2026-09-21T17:05:00Z"));
  const locks = await windowLocks(byPlayer.d, resolveRules(byPlayer.league.settings.rules), "2026-09-21", "2026-09-27", sundayRun);
  assert.equal(weekAt, Math.min(...Array.from(locks.values())), "no player locks before open pickups end");
  assert.deepEqual(sorted(await lockedIdsFor(byPlayer.d, byPlayer.league, IDS, { nowMs: weekAt! - 1 })), [], "a minute before, every lineup spot is still open");
  assert.equal((await weekLock(byPlayer.d, byPlayer.league, weekAt!)).locked, true, "and from then on a pickup lands next week");
  assert.equal(await nextLineupLockAfter(byPlayer.d, byPlayer.league, weekAt!), T("2026-09-28T04:00:00Z"), "then week 2's lock: its first Eastern midnight, with no game on the schedule yet");
  // The same league without the choice ends its open pickups at the same moment.
  const whole = await seed({ cadence: "weekly", lock: "first_pitch" });
  assert.equal(await nextLineupLockAfter(whole.d, whole.league, sundayRun), weekAt);
  // Daily, everyone at the first game: the day's first game, which is when every spot locks; then the next game day's.
  const firstGame = await seed(DAILY_FIRST_GAME);
  const dayAt = await nextLineupLockAfter(firstGame.d, firstGame.league, sundayRun);
  assert.equal(dayAt, T("2026-09-21T17:05:00Z"));
  assert.deepEqual(sorted(await lockedIdsFor(firstGame.d, firstGame.league, IDS, { nowMs: dayAt! - 1 })), []);
  assert.deepEqual(sorted(await lockedIdsFor(firstGame.d, firstGame.league, IDS, { nowMs: dayAt! })), IDS.slice().sort(), "every spot locks at the moment open pickups end");
  assert.equal(await nextLineupLockAfter(firstGame.d, firstGame.league, dayAt!), T("2026-09-22T23:05:00Z"), "Tuesday's first game");
  // A daily league that never chose reads the same lock time, as before.
  const daily = await seed({ cadence: "daily", lock: "first_pitch" });
  assert.equal(await nextLineupLockAfter(daily.d, daily.league, sundayRun), dayAt);
});

test("open pickups with daily lineup changes: they end at the week's lock, the moment a pickup stops landing this week", async () => {
  const { d, league } = await seed(WEEKLY_DAILY_CHANGES);
  const sundayRun = T("2026-09-20T07:00:00Z");
  const at = await nextLineupLockAfter(d, league, sundayRun);
  assert.equal(at, T("2026-09-21T17:05:00Z"), "Monday's first pitch: the week's lock for moves, and the first lineup lock of the week too");
  assert.deepEqual([(await weekLock(d, league, at! - 1)).locked, (await weekLock(d, league, at!)).locked], [false, true]);
  // The lineup keeps locking by the day after that; pickups do not reopen with it.
  assert.equal(await nextLineupLockAfter(d, league, at!), T("2026-09-28T04:00:00Z"), "the next one is week 2's lock, not Tuesday's first pitch");
});
