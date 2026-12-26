/**
 * Day lineups for dynasty leagues (SCV acceptance run, Sep 3 2026).
 *
 * A dynasty roster's lineup is the seat each player holds in hosted_rosters.slot
 * (an active slot, or bench / il / minors), resolved through assignSlots exactly
 * as the My Team day view shows it. Head-to-head scoring used to read a weekly
 * lineup key that nothing on the dynasty shell writes, so it fell back to the
 * whole active roster. Now each game day scores from that day's seated starters:
 *
 *  - today and later: the live seat, read from the roster;
 *  - closed days: the snapshot the worker wrote while the day was live
 *    (hosted_lineups, periodKey D<date>), so lineup moves after the fact never
 *    rewrite a finished day;
 *  - a closed day with no snapshot (leagues that started before this shipped):
 *    the roster the team held that day per the history ledger, seated as it
 *    sits now.
 */
import { and, eq, inArray, like, gte, lte, sql, type SQL } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { inSeasonLive } from "./leagueScope";
import type { JobScope } from "./jobScope";
import { bumpLeague } from "./leagueReadCache";

import { everyMs, workerTick } from "./tick";
import { hostedLeagues, hostedFranchises, type HostedLeague } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedLineups } from "../../shared/models/hostedRosters";
import { capMoveMatters, reserveRosterOf, assignSlotsKeeping, hasSlots, inSeatOrder, isScoringSlot, isCustomSlotKey, isReserveSlot, isMinorsSlot, isPitcherSeat, activeCount, capacityOf, ineligibleReason, type CustomSlot } from "../../shared/hosted/rosterSlots";
import { reserveFamily, reserveRoomProblem } from "../../shared/hosted/reserveSpots";
import { outsideContest } from "./outsideContest";
import { eligiblePositionsFor } from "./eligibility";
import { startersOnly } from "../../shared/hosted/playoffDraftTiers";
import { rosterStatusFor, type RosterStatus } from "./rosterStatus";
import { rosteredOn, rosterIntervals, heldOn, type Stint } from "./rosterHistory";
import { isDynasty, gameFor, toFunSlot, fromFunSlot, customSlotsFor } from "./fun/dynastyShell";
import { resolveRules, bestBallLineup, seatedLine } from "../../shared/hosted/rules";
import { fieldAt } from "../../shared/hosted/jsonRead";
import { pointsScore, sumStatLines, scoringContext, DEFAULT_POINTS_WEIGHTS, isPointsFormat, type StatLine } from "../../shared/hosted/scoringFormats";
import { playerDailyTotals, withSingles, type playerDailyLines } from "./fun/roundTotals";
import { twoWayRule, expandForScoring } from "./twoWay";
import { etDate } from "./scoring/statSync";
import { shiftIsoDay } from "../../shared/hosted/etTime";
import type { HostedDb } from "./core/db";
import { leagueScoringRead, type GameExclusion } from "../../shared/hosted/scoringExtras";
import { bestBallPeriodOf, bestBallPeriods, type BestBallPeriod } from "../../shared/hosted/bestBallLeague";
import { resolveCalendar, type LeagueCalendar } from "../../shared/hosted/calendar";
import type { WeekWindow } from "@shared/hosted/scoringPeriods";
import { lockedPlayerIds } from "./fun/freeAgency";
import { plannedSeatLockedIds } from "./weeklyRoster";
import { minorsLockedIds } from "./minorsLock";
import { teamSlotsOf, savedRulesOf } from "./rows";

export const dayKey = (date: string) => `D${date}`;

/** What a day's seating reads of a league: the row itself, or the part of it a caller holds. */
type DayLeague = { id: string; kind?: string | null; mode?: string | null; state?: string | null; visibility?: string | null; seasonYear: number; settings: unknown; name?: string };
/** A roster row as a seating reads it. */
type SeatRow = { playerId: string; slot: string | null };
/** A hosted_lineups row's seats: slot key to player ids (a D or P row), or player id to positions (an E row). */
type Assignments = Record<string, string[]>;
/** What a write answers with: node-postgres reports rowCount, pglite affectedRows. */
type WriteResult = { rowCount?: number | null; affectedRows?: number | null } | null | undefined;

/** A seat that scores: a built-in starting slot, or a custom one (a snapshot's X key was a live custom seat that day). NA, TAXI, IR, MiLB and the bench never do. */
const scores = (slot: string) => isScoringSlot(slot) || isCustomSlotKey(slot);

/** Dynasty leagues with a roster shape score by day. A weekly league scores by day
 *  too: its lineups cannot move inside a locked week, so each day's snapshot is the week's lineup.
 */
export function scoresByDay(league: { kind?: string | null; settings: unknown }): boolean {
  const game = gameFor(league);
  // Playoff readiness B1: a Playoff Draft league scoring starters only snapshots its days too.
  if (league.kind === "playoff_draft") return startersOnly(game);
  return isDynasty(league) && hasSlots(game.rosterSlots);
}

/**
 * Starters per franchise per day for a window (playoff readiness B1): the day's snapshot when one exists; else,
 * on a closed day, the roster held that day per the history ledger seated as it sits now; else the roster seated as it sits now. One query for the snapshots,
 * one ledger read for every team, and one seating per distinct roster.
 */
export async function startersByDay(db: HostedDb, league: DayLeague, franchiseIds: string[], fromDate: string, toDate: string, today = etDate(clockNow())): Promise<(franchiseId: string, date: string) => Set<string>> {
  const snaps: Map<string, Map<string, Set<string>>> = new Map();
  if (franchiseIds.length) {
    const rows: { franchiseId: string; periodKey: string; assignments: unknown }[] = await db.select({ franchiseId: hostedLineups.franchiseId, periodKey: hostedLineups.periodKey, assignments: hostedLineups.assignments }).from(hostedLineups)
      .where(and(eq(hostedLineups.leagueId, league.id), inArray(hostedLineups.franchiseId, franchiseIds), gte(hostedLineups.periodKey, dayKey(fromDate)), lte(hostedLineups.periodKey, dayKey(toDate))));
    for (const r of rows) {
      if (!String(r.periodKey).startsWith("D")) continue;
      const byDate = snaps.get(r.franchiseId) ?? new Map<string, Set<string>>();
      byDate.set(String(r.periodKey).slice(1), new Set(startersOf(r.assignments as Assignments)));
      snaps.set(r.franchiseId, byDate);
    }
  }
  const rowsNow = new Map<string, SeatRow[]>();
  for (const fid of franchiseIds) rowsNow.set(fid, await currentRows(db, league.id, fid));
  // Closed days without a snapshot: the roster held that day (one ledger read for the window).
  const heldSets = new Map<string, Map<string, SeatRow[]>>();
  const lastClosed = toDate < today ? toDate : shiftIsoDay(today, -1);
  const closed = fromDate <= lastClosed ? daysBetween(fromDate, lastClosed) : [];
  const missing = (fid: string) => closed.filter((d) => !snaps.get(fid)?.has(d));
  if (franchiseIds.some((fid) => missing(fid).length)) {
    const intervals = await rosterIntervals(db, league.id, fromDate, lastClosed).catch(() => null);
    for (const fid of franchiseIds) {
      const stints = intervals?.get(fid);
      if (!stints) continue;
      const byDate = new Map<string, SeatRow[]>();
      const bySet = new Map<string, SeatRow[]>();
      for (const d of missing(fid)) {
        const held = Array.from(heldOn(stints, d)).sort();
        if (held.length === 0) continue;
        const k = held.join(",");
        const rows = bySet.get(k) ?? heldRows(held, rowsNow.get(fid) ?? []);
        bySet.set(k, rows);
        byDate.set(d, rows);
      }
      heldSets.set(fid, byDate);
    }
  }
  // One read of every player for all the seatings; if it fails, each set is seated on its own, and a failed one is empty.
  const sets = Array.from(new Set([...Array.from(rowsNow.values()), ...Array.from(heldSets.values()).flatMap((m) => Array.from(m.values()))]));
  const seater = await rowSeater(db, league, sets).catch(() => null);
  const startersOfSet = new Map<SeatRow[], Set<string>>();
  for (const rows of sets) startersOfSet.set(rows, new Set((seater ? seater(rows) : await seatRows(db, league, rows).catch(() => ({ starters: [] as string[] }))).starters));
  const current = new Map(Array.from(rowsNow.entries()).map(([fid, rows]) => [fid, startersOfSet.get(rows)!]));
  const heldDays = new Map(Array.from(heldSets.entries()).map(([fid, m]) => [fid, new Map(Array.from(m.entries()).map(([d, rows]) => [d, startersOfSet.get(rows)!]))]));
  return (franchiseId, date) => snaps.get(franchiseId)?.get(date) ?? heldDays.get(franchiseId)?.get(date) ?? current.get(franchiseId) ?? new Set<string>();
}

/** Seat every roster row the way the day view does and return the starters. */
export async function seatRows(
  db: HostedDb,
  league: DayLeague,
  rows: SeatRow[],
): Promise<{ seat: Record<string, string>; starters: string[] }> {
  const slots = gameFor(league).rosterSlots;
  const ids = rows.map((r) => r.playerId);
  if (ids.length === 0 || !hasSlots(slots)) return { seat: {}, starters: [] };
  const [elig, status, budgets] = await Promise.all([
    eligiblePositionsFor(db, league, ids),
    rosterStatusFor(db, league, rows, { write: false }),
    seatBudgets(db, league),
  ]);
  return seatWith(league, rows, elig, status, {}, budgets);
}

/**
 * seatRows for many sets of rows from one read of every player in them. A window of days with no
 * snapshots seats a team once per roster it held, and each seating read the same players again: a sample league's
 * season was 380 queries. Eligibility and status are per player and the slot he sits in, so a player who shows up in two
 * slots (on one team now, on another team's bench that day) gets a status for each.
 */
async function rowSeater(db: HostedDb, league: DayLeague, sets: SeatRow[][]): Promise<(rows: SeatRow[]) => { seat: Record<string, string>; starters: string[] }> {
  const slotKey = (r: SeatRow) => `${r.playerId}|${r.slot}`;
  const distinct = Array.from(new Map(sets.flat().map((r) => [slotKey(r), r])).values());
  if (distinct.length === 0 || !hasSlots(gameFor(league).rosterSlots)) return () => ({ seat: {}, starters: [] });
  // Each pass holds a player once: rosterStatusFor answers by player.
  const passes: Map<string, SeatRow>[] = [];
  for (const r of distinct) {
    const pass = passes.find((p) => !p.has(r.playerId)) ?? (passes[passes.length] = new Map());
    pass.set(r.playerId, r);
  }
  const [elig, budgets, ...statuses] = await Promise.all([
    eligiblePositionsFor(db, league, Array.from(new Set(distinct.map((r) => r.playerId)))),
    seatBudgets(db, league),
    ...passes.map((p) => rosterStatusFor(db, league, Array.from(p.values()), { write: false })),
  ]);
  const statusOf = new Map<string, RosterStatus>();
  passes.forEach((p, i) => { for (const [id, r] of Array.from(p.entries())) { const s = statuses[i].get(id); if (s) statusOf.set(slotKey(r), s); } });
  return (rows) => {
    const status = new Map<string, RosterStatus>();
    for (const r of rows) { const s = statusOf.get(slotKey(r)); if (s) status.set(r.playerId, s); }
    const { seat, starters } = seatWith(league, rows, elig, status, {}, budgets);
    return { seat, starters };
  };
}

/**
 * The Active Roster Cap the seating holds (capMoves.seatBudgetsFor), or null where it is free: only a league that counts
 * the Bench as reserve with a hard Active Roster Cap reads anything. A failed read seats as before.
 */
async function seatBudgets(db: HostedDb, league: DayLeague): Promise<import("./capMoves").SeatBudgets | null> {
  const { seatBudgetsFor } = await import("./capMoves");
  return seatBudgetsFor(db, league).catch((e) => { console.warn("[day-lineups] seat budget unavailable:", e); return null; });
}

/** A seating: each player's seat, the starters, and the starters on MLB's injured list (the Grand Prize's Lineup Health). */
interface Seating { seat: Record<string, string>; starters: string[]; ilStarters: string[] }

function seatWith(league: { kind?: string | null; settings: unknown }, rows: SeatRow[], elig: Map<string, string[]>, status: Map<string, RosterStatus>, keep: Record<string, string> = {}, budgets: import("./capMoves").SeatBudgets | null = null, franchiseId?: string): Seating {
  const slots = gameFor(league).rosterSlots;
  const ids = rows.map((r) => r.playerId);
  if (!hasSlots(slots)) return { seat: {}, starters: [], ilStarters: [] };
  if (ids.length === 0) return { seat: { ...keep }, starters: [], ilStarters: [] };
  // F10: seat order, whatever order the rows came in (a held-that-day list, the league's batched read).
  const players = inSeatOrder(rows).map((r) => {
    const s = status.get(r.playerId);
    return { id: r.playerId, positions: elig.get(r.playerId) ?? [], parked: toFunSlot(r.slot), onIl: !!s?.ilOk, onIl60: !!s?.il60Ok, prospect: !!s?.minorsOk, notActive: !!s?.notActive, taxiOk: !!s?.taxiOk };
  });
  const custom = customSlotsFor(league);
  const seat = assignSlotsKeeping(players, slots, custom, keep, budgets ? budgets(franchiseId) : null).slotOf;
  const starters = ids.filter((id) => isScoringSlot(seat[id] ?? "", custom));
  return { seat, starters, ilStarters: starters.filter((id) => !!status.get(id)?.onIl) };
}

/**
 * seatRows for every team of a league from one eligibility read and one status read. Both are per player, so each team seats exactly as seatRows would seat it alone.
 * A player listed on two teams (never in a healthy league) falls back to one read per team.
 * `keepBy` fixes seats per team (see assignSlotsKeeping): snapshotDay keeps a locked player where he played.
 */
export async function seatRowsForTeams(
  db: HostedDb,
  league: DayLeague,
  byTeam: Map<string, SeatRow[]>,
  keepBy: Map<string, Record<string, string>> = new Map(),
): Promise<Map<string, Seating>> {
  const out = new Map<string, Seating>();
  const all = Array.from(byTeam.values()).flat();
  const ids = all.map((r) => r.playerId);
  const budgets = ids.length ? await seatBudgets(db, league) : null;
  if (new Set(ids).size !== ids.length) {
    for (const [fid, rows] of Array.from(byTeam.entries())) {
      const pids = rows.map((r) => r.playerId);
      const [elig, status] = pids.length && hasSlots(gameFor(league).rosterSlots)
        ? await Promise.all([eligiblePositionsFor(db, league, pids), rosterStatusFor(db, league, rows, { write: false })])
        : [new Map<string, string[]>(), new Map<string, RosterStatus>()];
      out.set(fid, seatWith(league, rows, elig, status, keepBy.get(fid), budgets, fid));
    }
    return out;
  }
  const empty = ids.length === 0 || !hasSlots(gameFor(league).rosterSlots);
  const [elig, status] = empty ? [new Map<string, string[]>(), new Map<string, RosterStatus>()] : await Promise.all([
    eligiblePositionsFor(db, league, ids),
    rosterStatusFor(db, league, all, { write: false }),
  ]);
  for (const [fid, rows] of Array.from(byTeam.entries())) out.set(fid, seatWith(league, rows, elig, status, keepBy.get(fid), budgets, fid));
  return out;
}

/** A team's roster rows as they sit now, in seat order (inSeatOrder: the fill and every seating read them alike). */
export async function currentRows(db: HostedDb, leagueId: string, franchiseId: string): Promise<SeatRow[]> {
  const rows: SeatRow[] = await teamSlotsOf(db, leagueId, franchiseId);
  return inSeatOrder(rows);
}

function startersOf(assignments: Record<string, string[]> | null | undefined): string[] {
  if (!assignments) return [];
  return Object.entries(assignments).filter(([slot]) => scores(slot)).flatMap(([, ids]) => ids ?? []);
}

function groupBySlot(seat: Record<string, string>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [id, slot] of Object.entries(seat)) (out[slot ?? "BN"] ??= []).push(id);
  return out;
}

/**
 * Write (or refresh) the day's seat for every franchise in the league. Batched per league: one read each for the day's planned seats, the rosters, and the day's snapshots,
 * one seating pass for the whole league, and one update that rewrites only the rows whose seat changed. It used to run
 * about ten reads per team every five minutes plus an update per team even when nothing moved.
 *
 * A locked player keeps his day: once his game has started
 * (lockedPlayerIds: first pitch, or the league's fixed lock hour) he holds the seat and the team the day's
 * snapshot already gave him for the rest of the day, so a later add, drop, claim, trade or planned seat never
 * benches a starter whose game is over or starts a bench bat whose game is over. See lockedDayKeeps.
 *
 * `onlyFranchiseId` refreshes that one team (refreshTeamDay: right after its manager's lineup write).
 */
export async function snapshotDay(db: HostedDb, league: DayLeague, date: string, nowMs = clockNow(), onlyFranchiseId?: string): Promise<number> {
  const franchises: { id: string }[] = await db.select({ id: hostedFranchises.id }).from(hostedFranchises)
    .where(onlyFranchiseId ? and(eq(hostedFranchises.leagueId, league.id), eq(hostedFranchises.id, onlyFranchiseId)) : eq(hostedFranchises.leagueId, league.id));
  if (franchises.length === 0) return 0;
  const fids = franchises.map((f) => f.id);
  const key = dayKey(date);
  const live = date === etDate(nowMs);
  // Hardening plan 4.3: a seat planned for this day becomes the roster's seating before the first snapshot.
  const plans: { franchiseId: string }[] = await db.select({ franchiseId: hostedLineups.franchiseId }).from(hostedLineups)
    .where(and(inArray(hostedLineups.franchiseId, fids), eq(hostedLineups.periodKey, planKey(date))));
  // Speed pass: a planned seat moves the live seating and a new or changed snapshot is what a
  // closed day scores from, so either drops the league's shared cached reads (the scoreboard).
  let changed = false;
  for (const p of plans) {
    if (await applyPlannedSeat(db, league, p.franchiseId, date, nowMs).catch((e) => { console.warn("[day-lineups] planned seat not applied:", e); return false; })) changed = true;
  }
  const rosterRows: { franchiseId: string; playerId: string; slot: string | null }[] = await db
    .select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId, slot: hostedRosters.slot }).from(hostedRosters)
    .where(onlyFranchiseId ? and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, onlyFranchiseId)) : eq(hostedRosters.leagueId, league.id));
  const byTeam = new Map<string, SeatRow[]>(fids.map((id) => [id, []]));
  for (const r of rosterRows) byTeam.get(r.franchiseId)?.push({ playerId: r.playerId, slot: r.slot });
  const existing = (await db
    .select({ id: hostedLineups.id, franchiseId: hostedLineups.franchiseId, assignments: hostedLineups.assignments }).from(hostedLineups)
    .where(and(inArray(hostedLineups.franchiseId, fids), eq(hostedLineups.periodKey, key)))) as { id: string; franchiseId: string; assignments: Assignments | null }[];
  const existingBy = new Map(existing.map((e) => [e.franchiseId, e.id]));
  let keepBy = new Map<string, Record<string, string>>();
  if (live && existing.length) {
    const prevBy = new Map(existing.map((e) => [e.franchiseId, seatOfAssignments(e.assignments)]));
    const ids = Array.from(new Set([...rosterRows.map((r) => r.playerId), ...existing.flatMap((e) => Object.keys(seatOfAssignments(e.assignments)))]));
    const locked = await lockedPlayerIds(db, ids, nowMs, resolveRules(savedRulesOf(league.settings)));
    if (locked.size) keepBy = lockedDayKeeps(prevBy, byTeam, locked);
  }
  const seated = await seatRowsForTeams(db, league, byTeam, keepBy);
  const refresh: SQL[] = [];
  let wrote = 0;
  for (const fid of fids) {
    const assignments = groupBySlot(seated.get(fid)?.seat ?? {});
    const id = existingBy.get(fid);
    if (id) refresh.push(sql`(${id}::uuid, ${JSON.stringify(assignments)}::jsonb)`);
    else { await db.insert(hostedLineups).values({ leagueId: league.id, franchiseId: fid, periodKey: key, assignments, updatedAt: new Date(nowMs) }); changed = true; }
    wrote++;
  }
  // One statement refreshes every existing row, and only a row whose seat changed is rewritten (jsonb equality
  // ignores key order), so a quiet five-minute tick leaves the table alone.
  if (refresh.length) {
    const res = (await db.execute(sql`update hosted_lineups as l set assignments = v.a, updated_at = ${new Date(nowMs).toISOString()}::timestamptz
      from (values ${sql.join(refresh, sql`, `)}) as v(id, a) where l.id = v.id and l.assignments is distinct from v.a`)) as WriteResult;
    // node-postgres reports rowCount, pglite affectedRows; unknown counts as changed.
    const n = res?.rowCount ?? res?.affectedRows;
    if (n == null || Number(n) > 0) changed = true;
  }
  // Grand Prize Lineup Health (spec 2.3): today's seats and IL status, read here with no extra feed read. The last
  // snapshot of the day wins, which is close to the final lock. A past day is never re-recorded with today's IL list.
  if (live && outsideContest().records(league)) {
    const slots = gameFor(league).rosterSlots;
    const starterSlots = activeCount(slots, customSlotsFor(league));
    for (const fid of fids) {
      const s = seated.get(fid);
      outsideContest().noteLineupHealth(league.id, fid, date, { starterSlots, emptySlots: Math.max(0, starterSlots - (s?.starters.length ?? 0)), ilStarters: s?.ilStarters.length ?? 0 });
    }
  }
  if (bestBallOn(league)) {
    const pidsBy = new Map(fids.map((fid) => [fid, Array.from(new Set([...(byTeam.get(fid) ?? []).map((r) => r.playerId), ...Object.keys(seated.get(fid)?.seat ?? {})]))]));
    if (await recordDayEligibility(db, league, date, pidsBy, nowMs)) changed = true;
  }
  if (changed) bumpLeague(league.id);
  return wrote;
}

/**
 * Refresh one team's snapshot for today right after a live lineup write. The worker only
 * snapshots every five minutes, and once a player locks the refresh keeps him in the seat the last snapshot gave him,
 * so a move made after the last tick but before his game started was lost from the closed day's score. Refreshing at
 * once records the move while the moved players are still unlocked. A failed refresh never fails the move: the next
 * tick still runs.
 */
export async function refreshTeamDay(db: HostedDb, league: DayLeague, franchiseId: string, nowMs = clockNow()): Promise<void> {
  if (!scoresByDay(league) || league.state !== "in_season" || league.visibility === "sample") return;
  await snapshotDay(db, league, etDate(nowMs), nowMs, franchiseId).catch((e) => { console.warn("[day-lineups] team refresh failed:", league.id, franchiseId, e); });
}

// ── Best ball eligibility as of each day (FINDINGS F16, Oct 17 2026) ────────
// Eligibility has no history (players.positions and the season's position games are rewritten in place), so a best
// ball pick made at read time used to seat every past day by today's positions: a mid-season eligibility change moved
// finished days and the season standings after the fact. The day-seat worker now records, under E<date>, the positions
// each player a team could seat held that day (refreshed with the day's snapshot, so a closed day keeps the last
// positions it saw), and a finished day (or a weekly league's finished week) picks with them. A live day or week picks
// with today's positions, and a player a finished day never recorded (a day before this shipped, a retro add) falls
// back to them too.

export const eligKey = (date: string) => `E${date}`;

/** Write each team's E<date> row (player id -> positions), rewriting only the rows whose positions changed. */
async function recordDayEligibility(db: HostedDb, league: DayLeague, date: string, pidsBy: Map<string, string[]>, nowMs: number): Promise<boolean> {
  const ids = Array.from(new Set(Array.from(pidsBy.values()).flat()));
  const elig = ids.length ? await eligiblePositionsFor(db, league, ids) : new Map<string, string[]>();
  let changed = false;
  for (const [fid, pids] of Array.from(pidsBy.entries())) {
    const assignments = Object.fromEntries(pids.slice().sort().map((id) => [id, elig.get(id) ?? []]));
    const res = (await db.insert(hostedLineups).values({ leagueId: league.id, franchiseId: fid, periodKey: eligKey(date), assignments, updatedAt: new Date(nowMs) })
      .onConflictDoUpdate({ target: [hostedLineups.franchiseId, hostedLineups.periodKey], set: { assignments, updatedAt: new Date(nowMs) }, setWhere: sql`${hostedLineups.assignments} is distinct from ${JSON.stringify(assignments)}::jsonb` })) as WriteResult;
    const n = res?.rowCount ?? res?.affectedRows;
    if (n == null || Number(n) > 0) changed = true;
  }
  return changed;
}

/** A team's recorded eligibility for each of these days that has a record (eligKey rows). */
export async function eligibilityByDay(db: HostedDb, franchiseId: string, days: string[]): Promise<Map<string, Map<string, string[]>>> {
  const out = new Map<string, Map<string, string[]>>();
  if (days.length === 0) return out;
  const rows: { periodKey: string; assignments: unknown }[] = await db.select({ periodKey: hostedLineups.periodKey, assignments: hostedLineups.assignments }).from(hostedLineups)
    .where(and(eq(hostedLineups.franchiseId, franchiseId), inArray(hostedLineups.periodKey, days.map(eligKey))));
  for (const r of rows) out.set(String(r.periodKey).slice(1), new Map(Object.entries((r.assignments as Assignments | null) ?? {})));
  return out;
}

/** Pure: the positions a finished period picks with: its days' records in date order, a later day's winning (the positions it ended on). */
export function frozenEligibility(recorded: Map<string, Map<string, string[]>>, periodDays: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const d of periodDays.slice().sort()) for (const [id, pos] of Array.from(recorded.get(d)?.entries() ?? [])) out.set(id, pos);
  return out;
}

/**
 * Pure: the seats each team's refreshed snapshot must keep today.
 * The rule: a player whose game has started keeps the seat and the team he held in the day's snapshot for the
 * whole day, and his stats that day stay with that team.
 *  - a locked player in a team's snapshot keeps that slot there, still on the roster or not (traded, dropped or
 *    claimed away after his game began: the seat he played from stays filled with him);
 *  - a locked player who reached a team after its snapshot was taken (a trade or an add after his game began)
 *    sits on that team's bench today, so his day is never counted twice or moved; he can start tomorrow.
 * A team with no snapshot yet today keeps nothing (there is no seat to keep).
 */
export function lockedDayKeeps(
  prevBy: Map<string, Record<string, string>>,
  byTeam: Map<string, { playerId: string }[]>,
  locked: ReadonlySet<string>,
): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>();
  for (const [fid, prev] of Array.from(prevBy.entries())) {
    const keep: Record<string, string> = {};
    for (const [pid, slot] of Object.entries(prev)) if (locked.has(pid)) keep[pid] = slot;
    for (const r of byTeam.get(fid) ?? []) if (locked.has(r.playerId) && !(r.playerId in keep)) keep[r.playerId] = "BN";
    if (Object.keys(keep).length) out.set(fid, keep);
  }
  return out;
}

/** A seating's starters and the slot each one sat in. */
const fromSeat = (s: { seat: Record<string, string>; starters: string[] }): DaySeats => ({ starters: s.starters, slotOf: Object.fromEntries(s.starters.filter((id) => s.seat[id]).map((id) => [id, s.seat[id]])) });

/** The players who count for a franchise on one game day. */
export async function startersOn(db: HostedDb, league: DayLeague, franchiseId: string, date: string, today = etDate(clockNow())): Promise<string[]> {
  return (await starterSeatsOn(db, league, franchiseId, date, today)).starters;
}

/**
 * The players who count for a franchise on one game day (startersOn, same players in the same order) and the slot
 * each one sat in that day: the day's snapshot, else the roster held that day seated as it sits now, else today's
 * seat. The matchup screen pairs a player under the slot he scored from.
 */
export async function starterSeatsOn(db: HostedDb, league: DayLeague, franchiseId: string, date: string, today = etDate(clockNow())): Promise<DaySeats> {
  if (date < today) {
    const [snap]: { assignments: unknown }[] = await db.select({ assignments: hostedLineups.assignments }).from(hostedLineups)
      .where(and(eq(hostedLineups.franchiseId, franchiseId), eq(hostedLineups.periodKey, dayKey(date))));
    if (snap) return snapSeats(snap.assignments as Assignments | null);
    const held = Array.from((await rosteredOn(db, league.id, date, [franchiseId]).catch(() => new Map<string, string>())).keys());
    return fromSeat(await seatRows(db, league, heldRows(held, await currentRows(db, league.id, franchiseId))));
  }
  return fromSeat(await seatRows(db, league, await currentRows(db, league.id, franchiseId)));
}

/**
 * A closed day with no snapshot: the roster held that day at its slots now, to be seated as it sits now. A player
 * who has left the team since sits on the bench (BN, an explicit bench seat) and is never auto-started from a seat
 * he no longer has. An empty ledger day falls back to the roster now.
 */
function heldRows(held: string[], current: SeatRow[]) {
  return held.length > 0
    ? held.map((pid) => current.find((r) => r.playerId === pid) ?? { playerId: pid, slot: "BN" })
    : current;
}


/**
 * rosteredOn(league, day, [franchise]) for many days from one read of the history ledger: each rosteredOn call reads the league's whole ledger and roster, so a window of
 * days without snapshots read it once per day. Same players, same order, per day. A failed read gives
 * every day an empty list, as a failed rosteredOn did.
 */
export async function heldByDay(db: HostedDb, leagueId: string, franchiseId: string, days: string[]): Promise<Map<string, string[]>> {
  return readHeldByDay(db, leagueId, franchiseId, days).catch(() => new Map(days.map((d) => [d, []] as [string, string[]])));
}

/** heldByDay's read, which throws when the ledger cannot be read. */
async function readHeldByDay(db: HostedDb, leagueId: string, franchiseId: string, days: string[]): Promise<Map<string, string[]>> {
  if (days.length === 0) return new Map();
  const sorted = Array.from(new Set(days)).sort();
  const stints: Stint[] = (await rosterIntervals(db, leagueId, sorted[0], sorted[sorted.length - 1])).get(franchiseId) ?? [];
  return new Map(sorted.map((d) => [d, Array.from(heldOn(stints, d))] as [string, string[]]));
}

/**
 * One team's seatings for many days: the roster as it sits now is read once, and a seating is computed once per
 * distinct set of rows (seatRows reads no date, so two days holding the same players seat the same way). A failed
 * seating is not kept. `prepare` reads the players of several days at once; a day it was not given, or any day after a
 * failed read, is read on its own.
 */
function teamSeater(db: HostedDb, league: DayLeague, franchiseId: string) {
  let current: Promise<SeatRow[]> | null = null;
  const seated = new Map<string, ReturnType<typeof seatRows>>();
  const keyOf = (rows: SeatRow[]) => JSON.stringify(rows.map((r) => [r.playerId, r.slot]));
  const prepare = async (sets: SeatRow[][]) => {
    const wanted = new Map(sets.map((rows) => [keyOf(rows), rows]));
    if (wanted.size < 2) return;
    const seater = await rowSeater(db, league, Array.from(wanted.values())).catch(() => null);
    if (seater) for (const [key, rows] of Array.from(wanted.entries())) seated.set(key, Promise.resolve(seater(rows)));
  };
  const seat = (rows: SeatRow[]) => {
    const key = keyOf(rows);
    let p = seated.get(key);
    if (!p) { p = seatRows(db, league, rows); seated.set(key, p); p.catch(() => seated.delete(key)); }
    return p;
  };
  return { rowsNow: () => (current ??= currentRows(db, league.id, franchiseId)), seat, prepare };
}

/**
 * startersOn for every day of a list, per day identical to it: one
 * snapshot read covers the closed days, and today and later share one seating. A day whose lookup fails
 * is left out of the map, so the caller's per day fallback still applies to it alone.
 */
export async function startersOnDays(db: HostedDb, league: DayLeague, franchiseId: string, days: string[], today = etDate(clockNow())): Promise<Map<string, string[]>> {
  return new Map(Array.from(await starterSeatsOnDays(db, league, franchiseId, days, today), ([d, s]) => [d, s.starters] as [string, string[]]));
}

/** A snapshot's starters and the slot each sat in (starterSeatsOn's snapshot read). */
function snapSeats(a: Record<string, string[]> | null | undefined): DaySeats {
  const slotOf: Record<string, string> = {};
  for (const [slot, ids] of Object.entries(a ?? {})) if (scores(slot)) for (const id of ids ?? []) slotOf[id] ??= slot;
  return { starters: startersOf(a), slotOf };
}

/** A day's counted players and the seat each counted from. */
export interface DaySeats { starters: string[]; slotOf: Record<string, string> }

/**
 * starterSeatsOn for every day of a list, per day identical to it (startersOnDays with the seats, R8: a pitcher
 * seat counts no hitting, so scoring needs the seat): one snapshot read covers the closed days, and today and later
 * share one seating. A day whose lookup fails is left out of the map, so the caller's per day fallback still applies.
 */
export async function starterSeatsOnDays(db: HostedDb, league: DayLeague, franchiseId: string, days: string[], today = etDate(clockNow())): Promise<Map<string, DaySeats>> {
  const out = new Map<string, DaySeats>();
  const closed = Array.from(new Set(days.filter((d) => d < today))).sort();
  let snaps: Map<string, Record<string, string[]>> | null = null;
  if (closed.length) {
    try {
      const rows: { periodKey: string; assignments: unknown }[] = await db.select({ periodKey: hostedLineups.periodKey, assignments: hostedLineups.assignments }).from(hostedLineups)
        .where(and(eq(hostedLineups.franchiseId, franchiseId), inArray(hostedLineups.periodKey, closed.map(dayKey))));
      snaps = new Map(rows.map((r) => [String(r.periodKey).slice(1), r.assignments as Assignments]));
    } catch { snaps = null; }
  }
  const held = snaps ? await heldByDay(db, league.id, franchiseId, closed.filter((d) => !snaps!.has(d))) : new Map<string, string[]>();
  const { rowsNow, seat, prepare } = teamSeater(db, league, franchiseId);
  const unsaved = snaps ? closed.filter((d) => !snaps!.has(d)) : [];
  if (unsaved.length > 1) { try { const now = await rowsNow(); await prepare([now, ...unsaved.map((d) => heldRows(held.get(d) ?? [], now))]); } catch { /* each day reads its own */ } }
  for (const d of days) {
    if (out.has(d)) continue;
    try {
      if (d < today) {
        if (snaps == null) out.set(d, await starterSeatsOn(db, league, franchiseId, d, today));
        else if (snaps.has(d)) out.set(d, snapSeats(snaps.get(d)));
        else out.set(d, fromSeat(await seat(heldRows(held.get(d) ?? [], await rowsNow()))));
      } else {
        out.set(d, fromSeat(await seat(await rowsNow())));
      }
    } catch { /* this day falls back in the caller */ }
  }
  return out;
}

/** The seat map for one game day, slot key to player ids: seatsOnDays for that day alone. */
export async function seatsOn(db: HostedDb, league: DayLeague, franchiseId: string, date: string, today = etDate(clockNow())): Promise<Record<string, string[]>> {
  return (await seatsOnDays(db, league, franchiseId, [date], today)).get(date) ?? {};
}

/**
 * The seat map for each game day of a list, slot key to player ids: the day's snapshot when one exists, else the
 * roster held that day seated as it sits now (hardening plan 3.3), and today and later the roster now. The snapshots
 * are read inside `league` only, so a team id from another league finds none. One read covers the snapshots and one
 * the history ledger. A failed read throws, except the ledger's: each day then reads it alone, and a day that still
 * cannot be read seats the roster now.
 */
export async function seatsOnDays(db: HostedDb, league: DayLeague, franchiseId: string, days: string[], today = etDate(clockNow())): Promise<Map<string, Record<string, string[]>>> {
  const out = new Map<string, Record<string, string[]>>();
  const closed = Array.from(new Set(days.filter((d) => d < today)));
  if (closed.length) {
    const snaps: { periodKey: string; assignments: unknown }[] = await db.select({ periodKey: hostedLineups.periodKey, assignments: hostedLineups.assignments }).from(hostedLineups)
      .where(and(eq(hostedLineups.leagueId, league.id), eq(hostedLineups.franchiseId, franchiseId), inArray(hostedLineups.periodKey, closed.map(dayKey))));
    for (const s of snaps) out.set(String(s.periodKey).slice(1), (s.assignments as Assignments | null) ?? {});
  }
  const held = await readHeldByDay(db, league.id, franchiseId, closed.filter((d) => !out.has(d))).catch(() => null);
  const { rowsNow, seat, prepare } = teamSeater(db, league, franchiseId);
  const unsaved = held ? closed.filter((d) => !out.has(d)) : [];
  if (unsaved.length > 1) { const now = await rowsNow(); await prepare([now, ...unsaved.map((d) => heldRows(held!.get(d) ?? [], now))]); }
  for (const d of days) {
    if (out.has(d)) continue;
    const heldIds = d < today ? (held ?? await heldByDay(db, league.id, franchiseId, [d])).get(d) ?? [] : [];
    out.set(d, groupBySlot((await seat(heldRows(heldIds, await rowsNow()))).seat));
  }
  return out;
}

// ── Best ball (P0, Sep 26 2026) ────────────────────────────────────────────
// The rules engine has carried a best ball flag since plan 1.3, but only the
// Playoff Draft standings read it. In a dynasty league that scores by day the
// flag now means: each game day counts the best legal lineup from everyone not
// parked on the IL or in the minors, seated by that day's stat lines, instead
// of the seat the manager set. A closed day picks from its snapshot's roster,
// so a re-score after a stat correction re-picks from the roster that played.
// Roto has no per-player value to seat by, so the flag is ignored there.

const BEST_BALL_FORMATS = new Set(["h2h_categories", "h2h_points", "points"]);

/** Best ball is on and applies: a dynasty league that scores by day under a head-to-head or season points format. */
export function bestBallOn(league: { kind?: string | null; settings: unknown }): boolean {
  if (!isDynasty(league) || !scoresByDay(league)) return false;
  if (!resolveRules(savedRulesOf(league.settings)).bestBall) return false;
  return BEST_BALL_FORMATS.has(String(fieldAt(league.settings, "scoring", "format") ?? "roto_5x5"));
}

/**
 * The value a best ball day seats by. Points formats use the league's weights. A categories
 * league has no single score, so it seats by production under the default points weights: a
 * homer outranks an 0-for-4, a quality start outranks a night off, a blown outing sits.
 */
export function bestBallValuer(league: { settings: unknown }): (line: StatLine) => number {
  const format = String(fieldAt(league.settings, "scoring", "format") ?? "");
  const saved = fieldAt(league.settings, "scoring", "weights");
  const weights = isPointsFormat(format) && saved ? saved as Record<string, number> : DEFAULT_POINTS_WEIGHTS;
  return (line) => pointsScore(withSingles(line), weights, scoringContext(league.settings));
}

const poolOf = (rows: SeatRow[]) => rows.filter((r) => !isReserveSlot(r.slot)).map((r) => r.playerId);

/**
 * Everyone a franchise could seat on each day of a window: the day's snapshot minus its IL and
 * minors rows (closed days), the roster held that day per the history ledger when no snapshot
 * exists, else the roster as it sits now. One query for the snapshots.
 */
export async function poolsByDay(db: HostedDb, league: DayLeague, franchiseId: string, days: string[], today = etDate(clockNow())): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (days.length === 0) return out;
  const closed = days.filter((d) => d < today);
  const snaps = new Map<string, string[]>();
  if (closed.length) {
    const rows: { periodKey: string; assignments: unknown }[] = await db.select({ periodKey: hostedLineups.periodKey, assignments: hostedLineups.assignments }).from(hostedLineups)
      .where(and(eq(hostedLineups.franchiseId, franchiseId), gte(hostedLineups.periodKey, dayKey(closed[0])), lte(hostedLineups.periodKey, dayKey(closed[closed.length - 1]))));
    for (const r of rows) {
      if (!String(r.periodKey).startsWith("D")) continue;
      const a = (r.assignments as Assignments | null) ?? {};
      snaps.set(String(r.periodKey).slice(1), Object.entries(a).filter(([slot]) => !isReserveSlot(slot)).flatMap(([, ids]) => ids ?? []));
    }
  }
  const current = await currentRows(db, league.id, franchiseId);
  // Closed days without a snapshot read the history ledger once for all of them.
  const heldDays = await heldByDay(db, league.id, franchiseId, days.filter((d) => d < today && !snaps.has(d)));
  for (const day of days) {
    const snap = snaps.get(day);
    if (snap) { out.set(day, snap); continue; }
    if (day < today) {
      const held = heldDays.get(day) ?? [];
      if (held.length > 0) { out.set(day, poolOf(heldRows(held, current))); continue; }
    }
    out.set(day, poolOf(current));
  }
  return out;
}

// Weekly best ball (FINDINGS R2, Oct 17 2026): a weekly league (bestBallLeague.period "week", the Best Ball 40 rooms)
// picks each team's best legal lineup once per Monday-to-Sunday week (bestBallPeriods) from each player's week totals,
// and that lineup counts on every day of the week. The pick is always made from the whole week, so a reader asking for
// one day, part of a week or the whole season counts the same lineup.

/** The weekly best ball week a day falls in: a function of the day, null for a daily league or a day outside every week. */
export function bestBallWeekFinder(league: { settings: unknown; seasonYear?: number | null; mode?: string | null }, period: BestBallPeriod = bestBallPeriodOf(league.settings)): (day: string) => WeekWindow | null {
  if (period !== "week") return () => null;
  const weeks = bestBallPeriods(resolveCalendar(fieldAt(league.settings, "calendar") as LeagueCalendar | null | undefined, Number(league.seasonYear), league.mode === "postseason" ? "postseason" : "season"));
  return (day) => weeks.find((w) => w.startsOn <= day && day <= w.endsOn) ?? null;
}

/**
 * Whether the players a day counts are settled (a result cache may keep them): the day is over and, in a weekly best
 * ball league, so is its week, since a later day of the week can still change the lineup held all week.
 */
export function countedDaySettled(league: { kind?: string | null; settings: unknown; seasonYear?: number | null; mode?: string | null }, today: string): (day: string) => boolean {
  const weekOf = bestBallOn(league) ? bestBallWeekFinder(league) : () => null;
  return (day) => day < today && (weekOf(day)?.endsOn ?? day) < today;
}

export interface BestBallDayPick {
  starters: string[];
  totals: StatLine;
  bySlot: Record<string, string[]>;
  /**
   * What each player the pick chose from was worth (the value it ranked him by): his line over the pick's period (the
   * day, or a weekly league's week), from the seat he took (a pitcher seat counts only pitching), else as a bench bat.
   * The best ball lineup view (bestBallLineupView.ts) prints it; scoring never reads it.
   */
  points?: Record<string, number>;
}

/**
 * Best ball picks for one franchise on each of these days: the best legal lineup under the league's slot shape, with
 * the day's ledger line its starters add up to. A daily league picks from each day's pool by each day's lines. A
 * weekly league picks once per week from everyone in the week's pools, each valued by his line over the days he was in
 * the pool, and holds that lineup every day of the week (a held starter out of the day's pool, on the IL say, counts
 * nothing that day). `period` overrides the league's (the optimal-lineup column always picks per day). Same ledger,
 * same pick, so re-scores match. `daily` stands in for the ledger read, for a caller that shares one between teams.
 */
export async function bestBallStartersByDay(db: HostedDb, league: DayLeague, franchiseId: string, days: string[], today = etDate(clockNow()), opts: { value?: (line: StatLine) => number; exclude?: GameExclusion | null; period?: BestBallPeriod; daily?: typeof playerDailyLines } = {}): Promise<Map<string, BestBallDayPick>> {
  const out = new Map<string, BestBallDayPick>();
  const slots = gameFor(league).rosterSlots as Record<string, number> | undefined;
  if (days.length === 0 || !hasSlots(slots)) return out;
  const weekOf = bestBallWeekFinder(league, opts.period ?? bestBallPeriodOf(league.settings));
  // A weekly pick reads its whole week, whichever of its days were asked for.
  const weeks = new Map<string, string[]>();
  const span = new Set(days);
  for (const d of days) {
    const w = weekOf(d);
    if (!w || weeks.has(w.startsOn)) continue;
    const all = daysBetween(w.startsOn, w.endsOn);
    weeks.set(w.startsOn, all);
    for (const x of all) span.add(x);
  }
  const spanDays = Array.from(span).sort();
  const pools = await poolsByDay(db, league, franchiseId, spanDays, today);
  const all = Array.from(new Set(Array.from(pools.values()).flat()));
  if (all.length === 0) { for (const d of days) out.set(d, { starters: [], totals: {}, bySlot: {} }); return out; }
  const tw = twoWayRule(league.settings);
  const [daily, elig, recorded] = await Promise.all([
    (opts.daily ?? playerDailyTotals)(db, expandForScoring(all, tw), spanDays[0], spanDays[spanDays.length - 1], opts.exclude),
    eligiblePositionsFor(db, league, all),
    eligibilityByDay(db, franchiseId, spanDays.filter((d) => d < today)),
  ]);
  const value = opts.value ?? bestBallValuer(league);
  const custom = customSlotsFor(league);
  const lineOf = (id: string, day: string): StatLine => sumStatLines(expandForScoring([id], tw).map((rid) => daily.get(rid)?.get(day)?.line ?? {}));
  // F16: a finished day or week seats by the positions it recorded; a live one (or an unrecorded player) by today's.
  const positionsIn = (periodDays: string[]) => {
    const frozen = periodDays[periodDays.length - 1] < today ? frozenEligibility(recorded, periodDays) : null;
    return (id: string) => frozen?.get(id) ?? elig.get(id) ?? [];
  };
  // R8: a pitcher seat counts only pitching (seatedLine), so each player also carries his worth there.
  const pick = (ids: string[], lineFor: (id: string) => StatLine, positionsOf: (id: string) => string[]) => {
    const players = ids.map((id) => {
      const line = lineFor(id);
      return { id, positions: positionsOf(id), value: value(line), pitcherSeatValue: value(seatedLine(line, true)) };
    });
    const picked = bestBallLineup(players, slots!, custom);
    const slotOf = slotOfSeats(picked.bySlot);
    const points = Object.fromEntries(players.map((p) => [p.id, slotOf[p.id] && isPitcherSeat(slotOf[p.id], custom) ? p.pitcherSeatValue : p.value]));
    return { ...picked, points };
  };
  // The day's total: each starter's line as his seat counts it.
  const totalOf = (starters: string[], bySlot: Record<string, string[]>, day: string) => {
    const slotOf = slotOfSeats(bySlot);
    return sumStatLines(starters.map((id) => seatedLine(lineOf(id, day), isPitcherSeat(slotOf[id], custom))));
  };
  const held = new Map<string, ReturnType<typeof pick>>();
  for (const [start, weekDays] of Array.from(weeks.entries())) {
    const inPool = weekDays.map((d) => new Set(pools.get(d) ?? []));
    const ids = Array.from(new Set(inPool.flatMap((p) => Array.from(p))));
    held.set(start, pick(ids, (id) => sumStatLines(weekDays.filter((_, i) => inPool[i].has(id)).map((d) => lineOf(id, d))), positionsIn(weekDays)));
  }
  for (const day of days) {
    const pool = pools.get(day) ?? [];
    const week = weekOf(day);
    if (!week) {
      const picked = pick(pool, (id) => lineOf(id, day), positionsIn([day]));
      out.set(day, { starters: picked.starters, totals: totalOf(picked.starters, picked.bySlot, day), bySlot: picked.bySlot, points: picked.points });
      continue;
    }
    const inPool = new Set(pool);
    const lineup = held.get(week.startsOn)!;
    const starters = lineup.starters.filter((id) => inPool.has(id));
    const bySlot: Record<string, string[]> = {};
    for (const [slot, ids] of Object.entries(lineup.bySlot)) { const kept = ids.filter((id) => inPool.has(id)); if (kept.length) bySlot[slot] = kept; }
    out.set(day, { starters, totals: totalOf(starters, bySlot, day), bySlot, points: lineup.points });
  }
  return out;
}

/** The best ball starters for one game day. Same signature as startersOn, so scoring swaps one for the other. */
export async function bestBallStartersOn(db: HostedDb, league: DayLeague, franchiseId: string, date: string, today = etDate(clockNow()), exclude?: GameExclusion | null): Promise<string[]> {
  return (await bestBallStartersByDay(db, league, franchiseId, [date], today, { exclude })).get(date)?.starters ?? [];
}

/**
 * The players whose lines count for one team on each of these days, before two-way partners: best ball's pick where
 * best ball applies (bestBallOn), else the seated starters (startersOnDays). Week scoring, season standings, the
 * team-day totals, the matchup day view and the daily recap read this, so they never count different players.
 */
export async function countedStartersByDay(db: HostedDb, league: DayLeague, franchiseId: string, days: string[], today = etDate(clockNow()), exclude: GameExclusion | null = leagueScoringRead(league)): Promise<Map<string, string[]>> {
  if (!bestBallOn(league)) return startersOnDays(db, league, franchiseId, days, today);
  const picks = await bestBallStartersByDay(db, league, franchiseId, days, today, { exclude });
  return new Map(days.map((d) => [d, picks.get(d)?.starters ?? []] as [string, string[]]));
}

/** countedStartersByDay with the seat each starter counted from (the matchup recap's box score). */
export async function countedSeatsByDay(db: HostedDb, league: DayLeague, franchiseId: string, days: string[], today = etDate(clockNow()), exclude: GameExclusion | null = leagueScoringRead(league)): Promise<Map<string, DaySeats>> {
  const out = new Map<string, DaySeats>();
  if (!bestBallOn(league)) {
    // One batched read; a day it could not seat reads alone (starterSeatsOnDays is per day identical to starterSeatsOn).
    const batched = await starterSeatsOnDays(db, league, franchiseId, days, today).catch(() => new Map<string, DaySeats>());
    for (const d of days) out.set(d, batched.get(d) ?? await starterSeatsOn(db, league, franchiseId, d, today));
    return out;
  }
  const picks = await bestBallStartersByDay(db, league, franchiseId, days, today, { exclude });
  for (const d of days) {
    const p = picks.get(d);
    out.set(d, { starters: p?.starters ?? [], slotOf: slotOfSeats(p?.bySlot) });
  }
  return out;
}

/** Slot key to player ids, turned round: player id to the slot he sits in. */
function slotOfSeats(bySlot: Record<string, string[]> | null | undefined): Record<string, string> {
  const slotOf: Record<string, string> = {};
  for (const [slot, ids] of Object.entries(bySlot ?? {})) for (const id of ids ?? []) slotOf[id] = slot;
  return slotOf;
}

/**
 * The ids whose lines count from a day's seats (expandForScoring adds each two-way partner under "one") and which of
 * them count from a pitcher seat (rosterSlots.isPitcherSeat), where only pitching counts (rules.seatedLine, R8). A
 * two-way partner counts from his hitter record's seat.
 */
export function countedFromSeats(seats: DaySeats, tw: ReturnType<typeof twoWayRule>, custom: readonly CustomSlot[]): { ids: string[]; pitcherSeat: Set<string> } {
  const pitcherSeat = new Set<string>();
  for (const id of seats.starters) if (isPitcherSeat(seats.slotOf[id], custom)) for (const rid of expandForScoring([id], tw)) pitcherSeat.add(rid);
  return { ids: expandForScoring(seats.starters, tw), pitcherSeat };
}

// ── Seats planned ahead (hardening plan 4.3) ───────────────────────────────
// A move on a day that has not come saves under P<date> instead of touching the
// roster. The day view reads it, the snapshot sweep applies it when the day
// arrives, and "Copy today forward" clears every planned day so they follow
// today's lineup again.

export const planKey = (date: string) => `P${date}`;

function seatOfAssignments(a: Record<string, string[]> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [slot, ids] of Object.entries(a ?? {})) for (const id of ids ?? []) out[id] = slot;
  return out;
}

/** The seat a manager planned for a day ahead, player id to slot key, or null when the day follows today's lineup. */
export async function plannedSeat(db: HostedDb, franchiseId: string, date: string): Promise<Record<string, string> | null> {
  const [row]: { assignments: unknown }[] = await db.select({ assignments: hostedLineups.assignments }).from(hostedLineups)
    .where(and(eq(hostedLineups.franchiseId, franchiseId), eq(hostedLineups.periodKey, planKey(date))));
  return row ? seatOfAssignments(row.assignments as Assignments | null) : null;
}

export async function savePlannedSeat(db: HostedDb, leagueId: string, franchiseId: string, date: string, seat: Record<string, string>, nowMs = clockNow()): Promise<void> {
  const assignments = groupBySlot(seat);
  const key = planKey(date);
  const [existing]: { id: string }[] = await db.select({ id: hostedLineups.id }).from(hostedLineups)
    .where(and(eq(hostedLineups.franchiseId, franchiseId), eq(hostedLineups.periodKey, key)));
  if (existing) await db.update(hostedLineups).set({ assignments, updatedAt: new Date(nowMs) }).where(eq(hostedLineups.id, existing.id));
  else await db.insert(hostedLineups).values({ leagueId, franchiseId, periodKey: key, assignments, updatedAt: new Date(nowMs) });
}

/**
 * Take these players out of every plan saved for a day from `fromDate` on, so each plan leaves them where they are. A plan stores every player's seat, so a plan saved before a player was parked on the IL or
 * activated used to move him back when its day arrived. Called when a player moves into or out of a reserve spot now.
 */
export async function dropFromPlans(db: HostedDb, franchiseId: string, playerIds: readonly string[], fromDate: string): Promise<number> {
  if (playerIds.length === 0) return 0;
  const gone = new Set(playerIds);
  const rows = (await db
    .select({ id: hostedLineups.id, periodKey: hostedLineups.periodKey, assignments: hostedLineups.assignments }).from(hostedLineups)
    .where(and(eq(hostedLineups.franchiseId, franchiseId), like(hostedLineups.periodKey, "P%")))) as { id: string; periodKey: string; assignments: Assignments | null }[];
  let changed = 0;
  for (const r of rows) {
    if (r.periodKey.slice(1) < fromDate) continue;
    const seat = seatOfAssignments(r.assignments);
    if (!Object.keys(seat).some((id) => gone.has(id))) continue;
    for (const id of playerIds) delete seat[id];
    await db.update(hostedLineups).set({ assignments: groupBySlot(seat) }).where(eq(hostedLineups.id, r.id));
    changed++;
  }
  return changed;
}

/** Drop every planned day from `fromDate` on: those days follow today's lineup again. */
export async function clearPlannedSeats(db: HostedDb, franchiseId: string, fromDate: string): Promise<number> {
  const rows: { id: string; periodKey: string }[] = await db.select({ id: hostedLineups.id, periodKey: hostedLineups.periodKey }).from(hostedLineups)
    .where(and(eq(hostedLineups.franchiseId, franchiseId), like(hostedLineups.periodKey, "P%")));
  const gone = rows.filter((r) => r.periodKey.slice(1) >= fromDate).map((r) => r.id);
  if (gone.length) await db.delete(hostedLineups).where(inArray(hostedLineups.id, gone));
  return gone.length;
}

/**
 * When a planned day arrives, the plan becomes the roster's seating and the plan row goes. Applied after a game has
 * started that day (the worker was down at midnight), a locked player stays where he is: the plan never moves him, as a manager's own move could not. In a league that locks player by player
 * for the week, that covers a player whose first game of the week has started.
 */
export async function applyPlannedSeat(db: HostedDb, league: DayLeague, franchiseId: string, date: string, nowMs = clockNow()): Promise<boolean> {
  const plan = await plannedSeat(db, franchiseId, date);
  if (!plan) return false;
  const rows = await currentRows(db, league.id, franchiseId);
  const dyn = isDynasty(league);
  const moving = rows.filter((r) => plan[r.playerId]).map((r) => r.playerId);
  // Today's own lock, and each player's lock for the week where a league locks them one by one (weeklyRoster.plannedSeatLockedIds).
  const locked = date === etDate(nowMs) && moving.length ? await plannedSeatLockedIds(db, league, moving, nowMs) : new Set<string>();
  const minorsHeld = moving.length ? await minorsLockedIds(db, league, franchiseId, rows, nowMs) : new Set<string>();
  // A move into or out of a reserve spot is re-checked as the lineup move checks it, on the rows as they
  // stand when the plan lands: he must fit the spot and one must be open, and a return needs an open active spot.
  const intoReserve = (r: { slot: string | null }, slot: string) => isReserveSlot(slot) && !reserveFamily(slot).includes(String(r.slot ?? ""));
  const touchesReserve = rows.some((r) => plan[r.playerId] && (intoReserve(r, plan[r.playerId]) || (isReserveSlot(r.slot) && !isReserveSlot(plan[r.playerId]))));
  const status = touchesReserve ? await rosterStatusFor(db, league, rows, { write: false }).catch(() => new Map<string, RosterStatus>()) : new Map<string, RosterStatus>();
  const elig = touchesReserve ? await eligiblePositionsFor(db, league, rows.map((r) => r.playerId)).catch(() => new Map<string, string[]>()) : new Map<string, string[]>();
  const slots = gameFor(league).rosterSlots, custom = customSlotsFor(league);
  const now = rows.map((r) => ({ ...r }));
  const storedOf = (slot: string) => (dyn ? fromFunSlot(slot) : slot);
  // Lock Players in Minors Slots: a plan saved before he was parked never moves him out.
  const planMoves = (r: { playerId: string }) => { const slot = plan[r.playerId]; return !!slot && !locked.has(r.playerId) && !(minorsHeld.has(r.playerId) && !isMinorsSlot(storedOf(slot))); };
  // RS-04: a planned swap (one player into a reserve spot, the one holding it back to the active roster, as the lineup
  // move saves it) lands whole. The moves into reserve spots go first, each counting the spot a planned leaver gives up,
  // so the leaver's return then finds the active spot the other one left.
  const leavers = new Set(rows.filter((r) => planMoves(r) && isReserveSlot(r.slot) && !reserveFamily(storedOf(plan[r.playerId])).includes(String(r.slot ?? ""))).map((r) => r.playerId));
  const order = [...rows].sort((a, b) => Number(!intoReserve(a, plan[a.playerId] ?? "")) - Number(!intoReserve(b, plan[b.playerId] ?? "")));
  for (const r of order) {
    if (!planMoves(r)) continue;
    const slot = plan[r.playerId];
    const stored = storedOf(slot);
    if (stored !== r.slot) {
      if (intoReserve(r, slot)) {
        const s = status.get(r.playerId);
        const p = { id: r.playerId, positions: elig.get(r.playerId) ?? [], onIl: !!s?.ilOk, onIl60: !!s?.il60Ok, prospect: !!s?.minorsOk, notActive: !!s?.notActive, taxiOk: !!s?.taxiOk };
        if (!s || reserveRoomProblem(slot, capacityOf(slots, slot, custom), now.filter((x) => !leavers.has(x.playerId)), r.playerId) || ineligibleReason(p, slot, custom)) continue;
      } else if (isReserveSlot(r.slot) && !isReserveSlot(stored)) {
        const { activationRoomProblem } = await import("./fun/dynastyMoves");
        if (await activationRoomProblem(db, league, franchiseId, nowMs, r.playerId)) continue;
      }
      // A planned move that puts more of his salary on a hard cap and leaves the team over it stays unmade, as the lineup move refuses it.
      // With the Bench counted as reserve, a bench player planned into the lineup joins the active roster.
      if (capMoveMatters(r.slot, stored, reserveRosterOf(league.settings))) {
        const { rosterMoveCapProblem } = await import("./capMoves");
        if (await rosterMoveCapProblem(db, league, franchiseId, { [r.playerId]: stored }, nowMs)) continue;
      }
      await db.update(hostedRosters).set({ slot: stored })
        .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchiseId), eq(hostedRosters.playerId, r.playerId)));
      const mine = now.find((x) => x.playerId === r.playerId);
      if (mine) mine.slot = stored;
    }
  }
  await db.delete(hostedLineups).where(and(eq(hostedLineups.franchiseId, franchiseId), eq(hostedLineups.periodKey, planKey(date))));
  return true;
}

/** Every calendar day from `from` through `to` (ISO, inclusive). */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let d = from;
  while (d <= to && out.length < 400) {
    out.push(d);
    const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + 1);
    d = t.toISOString().slice(0, 10);
  }
  return out;
}

/** One worker tick: refresh today's seat for every in-season dynasty league. */
export async function sweepDaySnapshots(db: HostedDb, nowMs = clockNow(), scope: JobScope = {}): Promise<{ leagues: number; teams: number }> {
  const today = etDate(nowMs);
  const live: HostedLeague[] = await db.select().from(hostedLeagues).where(inSeasonLive(scope));
  const leagues = live.filter(scoresByDay);
  let teams = 0;
  for (const league of leagues) {
    // Auto-start: opted-in teams fill their lineups once each morning, before the day's seat is taken.
    try { const { runAutoStart } = await import("./fun/startActive"); await runAutoStart(db, league, nowMs); } catch (err) { console.warn("[hosted] auto-start failed", league.id, err); }
    try { teams += await snapshotDay(db, league, today, nowMs); } catch (err) { console.error("[hosted] day snapshot failed", league.id, err); }
  }
  return { leagues: leagues.length, teams };
}

const TICK_MS = 5 * 60_000;

/** Wire the worker: a boot pass 20 seconds in, then every 5 minutes. Returns the tick and a stop. */
export function registerDaySnapshots(db: HostedDb) {
  const run = workerTick("daySnapshots", TICK_MS, () => sweepDaySnapshots(db), { label: "hosted-day" });
  const boot = setTimeout(run, 20_000);
  const timer = everyMs(TICK_MS, run, "dayLineups");
  return { tick: run, stop: () => { clearTimeout(boot); timer.stop(); } };
}
