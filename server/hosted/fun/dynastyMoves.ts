/**
 * Guards for a dynasty add or drop (hardening plan 0.8). The Playoff Draft
 * path refused a move once a player's game had started and once the roster
 * was full; the dynasty path skipped both, so a manager could drop a 0-for-4
 * hitter at dinner time and add one who went 3-for-4, and could add past the
 * ceiling. Every check runs before anything is written.
 */
import { and, eq } from "drizzle-orm";
import { clockNow } from "../../lib/clock";

import { replacementSpotsFor, rookieMoveCountProblem, rookieRuleOn, dayLockModeAt, fixedLockWords } from "@shared/hosted/rules";
import { addLockedLine, dropLockedLine } from "@shared/hosted/lineupLock";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import type { HostedDb } from "../core/db";
import { addLandingSlot, hasSlots, openMinorsSpots, isReserveSlot, type AddLanding, reserveRosterOf, rowsHeldAgainstLimit, reserveSpotsLeftActive, type ReserveRoster } from "../../../shared/hosted/rosterSlots";
import { hostedLeagues } from "../../../shared/models/hostedLeagues";
import { leagueRules } from "../eligibility";
import { gameFor } from "./dynastyShell";
import { lockedPlayerIds, rosterLimit, leaguePhase, pastCutDownOn, moveProblem, rookieMoveProblem, mlbTeamMoveProblem } from "./freeAgency";
import { resolveLegalityEnforcement } from "@shared/hosted/legalityEnforcement";
import { playerNamesFor } from "../transactions";
import { submitWaiverClaim } from "../transactionEngine";
import { postSystemMessage } from "./onboarding";
import { nextDayAddAt, INSTANT_NOTE, DROP_NOTE, queuedMoveWords, pendingMovesInChat, resolveWaiverSettings } from "@shared/hosted/waivers";
import { etDate } from "@shared/hosted/etTime";
import { checkPool } from "../poolGate";
import { fitsOpenMinorsSpot, minorsEligibleIds, warmMinorsFit } from "../rosterStatus";

export interface MoveGuardDeps {
  /** Test seam: which of these players have a game under way. */
  locked?: (ids: string[]) => Promise<Set<string>>;
  /** Test seam: display names. */
  names?: (ids: string[]) => Promise<Record<string, string>>;
  /** Test seam: which players are rookies (the rookie roster rule). */
  rookies?: Set<string>;
}

/** `code` "locked" = the drop's game has started; the manager can still drop him effective tomorrow. */
export interface MoveGuard { problem: string | null; active: number; max: number; code?: "locked" }

/** Active roster count for a team: every row that is not parked on IR or in the minors. */
export async function activeRosterCount(db: HostedDb, leagueId: string, franchiseId: string): Promise<number> {
  const rows: { slot: string | null }[] = await (db as any).select({ slot: hostedRosters.slot }).from(hostedRosters)
    .where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.franchiseId, franchiseId)));
  const [league] = await (db as any).select({ settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  return activeCountOf(rows, reserveRosterOf(league?.settings));
}

/**
 * Players held against the roster limit among roster rows: every row not parked in a spot the league counts as reserve
 * (rosterSlots.rowsHeldAgainstLimit, the one rule; `reserve` the league's reserveRosterOf, today's rule when left out).
 */
export function activeCountOf(rows: { slot: string | null }[], reserve?: ReserveRoster): number {
  return rowsHeldAgainstLimit(rows, reserve).length;
}

/**
 * Why a parked player cannot come back to the active roster now: every active spot is taken (hardening plan 0.8). Null
 * with room. With `playerId` it is counted on the rows after his move, so a player leaving the
 * IL also gives up the IL replacement spot he was earning; without it, on the rows as they are.
 */
export async function activationRoomProblem(db: HostedDb, league: any, franchiseId: string, nowMs = clockNow(), playerId?: string): Promise<string | null> {
  if (playerId) {
    const rows: { playerId: string; slot: string | null }[] = await (db as any).select({ playerId: hostedRosters.playerId, slot: hostedRosters.slot }).from(hostedRosters)
      .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchiseId)));
    const after = rows.map((r) => (r.playerId === playerId && isReserveSlot(r.slot) ? { ...r, slot: "bench" } : r));
    return activationRoomProblemForRows(league, rows, after, nowMs);
  }
  const active = await activeRosterCount(db, league.id, franchiseId);
  const max = await ceilingFor(db, league, franchiseId, nowMs);
  return active >= max ? `Every active spot is taken (${active} of ${max}). Drop a player first.` : null;
}

/**
 * The same refusal for a move given as the team's rows before and after it: a move that adds to the active
 * count needs it to fit the ceiling counted on the rows after the move. A swap that keeps the count (a parked player
 * for an active one) always fits.
 */
export function activationRoomProblemForRows(league: any, before: { slot: string | null }[], after: { slot: string | null }[], nowMs = clockNow()): string | null {
  const reserve = reserveRosterOf(league?.settings);
  const was = activeCountOf(before, reserve), now = activeCountOf(after, reserve);
  if (now <= was) return null;
  const max = ceilingForRows(league, after, nowMs);
  return now > max ? `Every active spot is taken (${was} of ${max}). Drop a player first.` : null;
}

/** The roster ceiling the league is playing under right now. */
export function rosterCeiling(league: any, nowMs = clockNow()): number {
  return rosterLimit(gameFor(league), leagueRules(league), leaguePhase(league, nowMs), pastCutDownOn(league, nowMs));
}

/** The ceiling for one team right now: the league's limit plus its IL replacement spots (hardening plan 3.3). */
export async function ceilingFor(db: HostedDb, league: any, franchiseId: string, nowMs = clockNow()): Promise<number> {
  const rows: { slot: string | null }[] = await (db as any).select({ slot: hostedRosters.slot }).from(hostedRosters)
    .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchiseId)));
  return ceilingForRows(league, rows, nowMs);
}

/**
 * The ceiling for a roster given as rows, so a deal can be checked before it moves anyone. The spots of any reserve spot
 * type the league counts as active (Counts As Reserve Roster, Dec 5 2026) join it, since their players count against it.
 */
export function ceilingForRows(league: any, rows: { slot: string | null }[], nowMs = clockNow()): number {
  return rosterCeiling(league, nowMs) + replacementSpotsFor(leagueRules(league), rows) + reserveSpotsLeftActive(gameFor(league).rosterSlots, reserveRosterOf(league?.settings));
}

/**
 * Where an add lands by the roster limit, on the team's rows as they will stand without the move's drop: an open
 * Minors spot he fits, else the bench with an active spot open, else an open Reserve spot (addLandingSlot). Null: no room.
 */
export async function landingAtLimit(db: HostedDb, league: any, rows: { slot: string | null }[], playerId: string, nowMs = clockNow(), minorsEligible?: ReadonlySet<string>): Promise<AddLanding | null> {
  const slots = gameFor(league).rosterSlots;
  const reserve = reserveRosterOf(league?.settings);
  const limitFull = activeCountOf(rows, reserve) >= ceilingForRows(league, rows, nowMs);
  if (!hasSlots(slots)) return limitFull ? null : "bench";
  const minorsOk = await fitsOpenMinorsSpot(db, league, playerId, rows, !limitFull, minorsEligible);
  const slot = addLandingSlot({ slots, rows, reserve, limitFull, activeFits: true, minorsOk });
  return slot === "bench" && limitFull ? null : slot;
}

/** Where this player would land on the team right now with no drop, for the add and claim screens; null when a drop is
 * needed. A league that allows illegal rosters lets the bench go over its limit (checkDynastyMove), so it never needs one. */
export async function addLandingRead(db: HostedDb, league: any, franchiseId: string, playerId: string): Promise<{ slot: AddLanding | null }> {
  await warmMinorsFit(db, league, [playerId]);
  const rows: { slot: string | null }[] = await db.select({ slot: hostedRosters.slot }).from(hostedRosters)
    .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchiseId)));
  const slot = await landingAtLimit(db, league, rows, playerId);
  return { slot: slot ?? (resolveLegalityEnforcement(league.settings).allowIllegal ? "bench" : null) };
}

/**
 * Where each add still waiting to run will land, by player: the moves in the order they run, each on the roster the ones
 * before it leave, so two prospects never share one open Minors spot. A player with no room is left out.
 */
export async function landingsAhead(db: HostedDb, league: any, held: readonly { playerId: string; slot: string | null }[], moves: readonly { add: string | null; drop: string | null; atMs: number }[]): Promise<Map<string, AddLanding>> {
  const out = new Map<string, AddLanding>();
  const adds = moves.map((m) => m.add).filter((id): id is string => !!id);
  if (!adds.length) return out;
  const spots = openMinorsSpots(gameFor(league).rosterSlots, [], reserveRosterOf(league?.settings));
  const eligible = new Set(spots > 0 ? await minorsEligibleIds(db, league, adds) : []);
  let rows = [...held];
  for (const m of moves) {
    if (m.drop) rows = rows.filter((r) => r.playerId !== m.drop);
    if (!m.add || rows.some((r) => r.playerId === m.add)) continue;
    const slot = await landingAtLimit(db, league, rows, m.add, m.atMs, eligible);
    if (!slot) continue;
    rows.push({ playerId: m.add, slot });
    out.set(m.add, slot);
  }
  return out;
}

export async function checkDynastyMove(
  db: HostedDb,
  league: any,
  franchiseId: string,
  move: { add?: string | null; drop?: string | null; nowMs?: number },
  deps: MoveGuardDeps = {},
): Promise<MoveGuard> {
  const add = move.add || null;
  const drop = move.drop || null;
  const nowMs = move.nowMs ?? clockNow();
  const rules = leagueRules(league);
  const rows: { playerId: string; slot: string | null }[] = await (db as any).select({ playerId: hostedRosters.playerId, slot: hostedRosters.slot }).from(hostedRosters)
    .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchiseId)));
  const reserve = reserveRosterOf(league.settings);
  const active = activeCountOf(rows, reserve);
  const max = ceilingForRows(league, rows, nowMs);
  if (add && drop && add === drop) return { problem: "That is the same player", active, max };
  if (drop && !rows.some((r) => r.playerId === drop)) return { problem: "That player is not on your roster", active, max };
  // Player pool: say so before anything else about the move.
  if (add) { const pc = await checkPool(db, league.settings, add); if (!pc.ok) return { problem: pc.message ?? "That player is outside this league's pool.", active, max }; }
  const ids = [add, drop].filter(Boolean) as string[];
  const names = deps.names ? await deps.names(ids) : await playerNamesFor(db, ids);
  const nameOf = (id: string) => names[id] ?? "That player";
  const locked = await (deps.locked ?? ((list: string[]) => lockedPlayerIds(db, list, nowMs, rules)))(ids);
  // The words follow today's lock (a daily league may lock everyone at the day's first game).
  const lockKind = dayLockModeAt(rules, etDate(nowMs), nowMs);
  const lockWords = { at: fixedLockWords(rules, etDate(nowMs)) };
  if (drop && locked.has(drop)) return { problem: dropLockedLine(lockKind, nameOf(drop), lockWords), active, max, code: "locked" };
  if (add && locked.has(add)) return { problem: addLockedLine(lockKind, nameOf(add), lockWords), active, max };
  // A dropped reserve player does not open an active spot; the ceiling counts active rows only.
  const dropActive = !!drop && activeCountOf(rows.filter((r) => r.playerId === drop), reserve) > 0;
  // With the roster limit reached, an add still fits when a Minors spot he qualifies for or a Reserve
  // spot is open once the drop has left, and lands there (addLandingSlot).
  const check = moveProblem(active, max, !!add, dropActive);
  if (check.problem && add && await landingAtLimit(db, league, rows.filter((r) => r.playerId !== drop), add, nowMs)) check.problem = null;
  // Illegal-roster enforcement: a league that allows illegal rosters lets the move through and enforces later.
  const allowIllegal = resolveLegalityEnforcement(league.settings).allowIllegal;
  if (check.problem && !allowIllegal) return { problem: check.problem, active, max };
  // Rookie roster rule. Test seam: `deps.rookies` stands in for the career lookup.
  const rosterIds = rows.map((r) => r.playerId);
  const rookieProblem = !rookieRuleOn(rules) || allowIllegal ? null
    : deps.rookies ? rookieMoveCountProblem(rules, rosterIds, deps.rookies, add, drop)
    : await rookieMoveProblem(db, league, rosterIds, add, drop, rules);
  if (rookieProblem || allowIllegal) return { problem: rookieProblem, active, max };
  // Max Players From One MLB Team, through the same gate as the roster limit and the rookie rule.
  return { problem: await mlbTeamMoveProblem(db, league, rosterIds, add, drop, rules, nowMs), active, max };
}

/**
 * A dynasty move that runs after the next Eastern midnight: a next-day league, or
 * "effective tomorrow" on a player whose game has started. The Playoff Draft engine queues the same
 * way; the dynasty route skipped it until Sep 19. Everything but the lineup lock is checked now; the
 * row is a queued instant claim that processInstantAdds runs in click order at the boundary.
 */
export async function queueDynastyMove(
  db: HostedDb,
  league: any,
  franchise: { id: string; name: string },
  move: { add?: string | null; drop?: string | null },
  nowMs = clockNow(),
  deps: MoveGuardDeps & { /** Weekly leagues: the move runs at the next week's start instead of tomorrow. */ processAfterMs?: number } = {},
): Promise<{ problem: string; body?: undefined } | { problem: null; body: { claimed: true; instant: true; claimId: string; joinsOn: string; processAt: string; added: null; dropped: null } }> {
  const add = move.add || null;
  const drop = move.drop || null;
  if (!add && !drop) return { problem: "Nothing to do" };
  if (add) await warmMinorsFit(db, league, [add]);
  const guard = await checkDynastyMove(db, league, franchise.id, { add, drop, nowMs }, { ...deps, locked: async () => new Set<string>() });
  if (guard.problem) return { problem: guard.problem };
  const at = deps.processAfterMs ?? nextDayAddAt(nowMs);
  const claim = add
    ? await submitWaiverClaim(db, { leagueId: league.id, franchiseId: franchise.id, playerId: add, dropPlayerId: drop ?? undefined, bid: 0, processAfterMs: at, note: INSTANT_NOTE })
    : await submitWaiverClaim(db, { leagueId: league.id, franchiseId: franchise.id, playerId: drop!, dropPlayerId: drop!, bid: 0, processAfterMs: at, note: DROP_NOTE });
  const ids = [add, drop].filter(Boolean) as string[];
  const names = deps.names ? await deps.names(ids) : await playerNamesFor(db, ids);
  const nameOf = (id: string) => names[id] ?? "a player";
  const what = queuedMoveWords(add ? nameOf(add) : null, drop ? nameOf(drop) : null);
  if (pendingMovesInChat(resolveWaiverSettings(league.settings, league.kind))) await postSystemMessage(db, league.id, `${franchise.name} ${what}; the move takes effect ${etDate(at)}.`).catch(() => {});
  return { problem: null, body: { claimed: true, instant: true, claimId: claim.id, joinsOn: etDate(at), processAt: new Date(at).toISOString(), added: null, dropped: null } };
}
