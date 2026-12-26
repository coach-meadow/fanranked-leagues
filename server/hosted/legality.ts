/**
 * Transaction limits and roster legality (dynasty build plan 2.5). One
 * module every hosted kind uses:
 */
import { seasonAddLimit } from "@shared/hosted/tradedAdds";
import { tradedAddsFor } from "./tradedAdds";
import { and, or, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { bumpLeague, cachedLeagueRead } from "./leagueReadCache";
import { inSeasonLive } from "./leagueScope";
import { isSample } from "./leagueViewer";
import { issuesFor, type LineupViewer } from "@shared/hosted/lineupVisibility";

import { etMidnightMs, shiftIsoDay, daysBetween } from "@shared/hosted/etTime";
import { leagueNoticePath } from "@shared/hosted/funRules";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit, hostedNotifications } from "../../shared/models/hostedLeagues";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { players } from "../../shared/models/players";
import { hostedTransactions } from "../../shared/models/hostedTransactions";
import { resolvePool, teamInLeaguePool, crossLeagueState, poolPhrase, canonicalMlbTeam } from "@shared/hosted/playerPool";
import { adjustedMoveCount, moveCountAdjustment, moveCounterOptions, poolMovesOf, type MoveCounterOption } from "@shared/hosted/commishOverrides";
import { hostedTrades, hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { DROP_ALONE_MESSAGE, claimedPlayerProblem, pickedUpPlayer, requiredDropProblem, resolveWaiverSettings } from "@shared/hosted/waivers";
import { periodOf, thisPeriodPhrase } from "@shared/hosted/scoringPeriods";
import { addKindLimitProblem, minActiveLine, minActiveShortfalls, moveAllowance, moveResetNote, replacementSpotsFor, resolveRules, rookieRuleOn, rosterLimitFor, type AddKind, type LeagueRules, weekWindowOf } from "@shared/hosted/rules";
import { clubOverages, clubOverageLine } from "@shared/hosted/mlbTeamMax";
import { seatRows } from "./dayLineups";
import { resolveCalendar, phaseOn } from "@shared/hosted/calendar";
import { hasSlots, draftableCount, isIl60Slot, normalizeCustomSlots, reserveRosterOf, rowsHeldAgainstLimit, settingsActiveSpots, type ReserveRoster, type RosterSlots } from "@shared/hosted/rosterSlots";
import { hostedCapConfig, type CapSheet } from "@shared/hosted/contracts";
import { type HostedDb } from "./core/db";
import { DraftEngineError, err } from "./core/errors";
import { tableExists } from "./schemaProbe";
import { etDate } from "./scoring/statSync";
import { rosterStatusFor, type RosterStatus } from "./rosterStatus";
import { playerNamesFor } from "./transactions";
import { capSheets, bookLuxuryTax } from "./contracts";
import { resolveEnforcement, luxuryTaxFor, luxuryTaxBookedLine, activeCapOverLine } from "@shared/hosted/capEnforcement";
import { luxuryTaxBookedOf, type LuxuryTaxBooked } from "@shared/hosted/keeperSalaryCap";
import { fieldAt, spreadOf } from "@shared/hosted/jsonRead";
import { postSystemMessage } from "./fun/onboarding";
import { legalityConsequence, notifyTeamUnlocked } from "./notifyEvents";
import { blockingKinds, moveFixes, markDay, enforcementFor, resolveLegalityEnforcement, sweepLockAllows, LEGALITY_LOCK_BY, MOVE_STOPPING_MODES, issueKindOf, ENFORCEMENT_LABELS, type LegalityMarks } from "@shared/hosted/legalityEnforcement";
import { teamLockOf, teamLockMessage, commissionerPassesLock, teamPermissionsOf, teamMovesOfWrite, teamMoveOffMessage } from "@shared/hosted/leagueGuards";
import { isCoCommissioner } from "@shared/hosted/commissioners";
import { cutOf } from "@shared/hosted/guillotine";
import { rosterRulesPaused, assertAddsOpen, seasonModeFor } from "./seasonMode";
import { isReserveKind, reserveKindOfSlot, reserveGraceDays, reserveDropAllowed, reserveBlockMessage, reserveWhy, lapseKey, RESERVE_KINDS, type ReserveLapse } from "@shared/hosted/reserveSpots";
import { leagueById, lockLeagueSettings, requireLeague, rosteredSlotsOf, teamManagersOf, teamNamesOf, teamPlayerIdsOf, savedCalendarOf, savedRulesOf } from "./rows";

type LeagueRow = typeof hostedLeagues.$inferSelect;
type AuditRow = typeof hostedLeagueAudit.$inferSelect;
type TransactionRow = typeof hostedTransactions.$inferSelect;
type TeamRow = { id: string; name: string; userId: string | null };

/** The league fields a calendar is read from. Some callers hold a league read without its season. */
type CalendarLeague = { settings: unknown; seasonYear?: number; mode?: string | null };
/** The league fields the roster limit and the reserve spot rule read. */
type RosterLeague = CalendarLeague & { id: string; kind?: string | null; name?: string; state?: string };
/** The league fields the move limits are counted from. */
type LimitLeague = CalendarLeague & { id: string; seasonYear: number };
/** The league fields the sweep reads; a hosted_leagues row is one. */
type SweepLeague = RosterLeague & { seasonYear: number };

/** What settings.legality holds: the last sweep's result and the days its notices went out. */
interface StoredLegality { at?: string; issues?: Issue[]; notifiedOn?: Record<string, string>; marks?: LegalityMarks; lapses?: Record<string, string>; reportedMonth?: string }

const rulesOf = (settings: unknown): LeagueRules => resolveRules(savedRulesOf(settings));
// A league handed in without its season is passed on as it is: resolveCalendar answers for it as it always has.
const calendarOf = (league: CalendarLeague) => resolveCalendar(savedCalendarOf(league.settings), league.seasonYear as number, league.mode === "postseason" ? "postseason" : "season");
const storedIssues = (settings: unknown): Issue[] => (fieldAt(settings, "legality", "issues") ?? []) as Issue[];
const storedLapses = (settings: unknown): Record<string, string> => (fieldAt(settings, "legality", "lapses") ?? {}) as Record<string, string>;

const COUNTED_KINDS = ["add", "add_drop", "waiver"];
/** A queued drop is a waiver row naming the dropped player twice. It brings nobody in, so no count of adds takes it (pickedUpPlayer). */
const notQueuedDrop = sql`(${hostedTransactions.kind} <> 'waiver' or ${hostedTransactions.payload}->>'playerId' is distinct from ${hostedTransactions.payload}->>'dropPlayerId')`;

/**
 * An add counted between two Eastern days: one that went through on one of them, or a claim already won whose player
 * joins on one (the run stamps `joinsOn` on its row; waivers.ts runsInLockedWeek).
 */
const countedBetween = (fromIso: string, toIso: string) => or(
  and(eq(hostedTransactions.status, "executed"), gte(hostedTransactions.executedAt, new Date(etMidnightMs(fromIso))), lte(hostedTransactions.executedAt, new Date(etMidnightMs(shiftIsoDay(toIso, 1))))),
  and(eq(hostedTransactions.kind, "waiver"), eq(hostedTransactions.status, "proposed"), sql`${hostedTransactions.payload}->>'joinsOn' between ${fromIso} and ${toIso}`),
);

/** Adds (free agent or waiver award) a team made in [fromIso, toIso] Eastern dates. */
export async function countMoves(db: HostedDb, leagueId: string, franchiseId: string, fromIso: string, toIso: string): Promise<number> {
  const from = new Date(etMidnightMs(fromIso));
  const to = new Date(etMidnightMs(shiftIsoDay(toIso, 1)));
  if (await tableExists(db, "hosted_transactions")) {
    const [row]: { n: number }[] = await db.select({ n: sql<number>`count(*)` }).from(hostedTransactions).where(and(
      eq(hostedTransactions.leagueId, leagueId), eq(hostedTransactions.franchiseId, franchiseId),
      inArray(hostedTransactions.kind, COUNTED_KINDS), notQueuedDrop, countedBetween(fromIso, toIso),
    ));
    return Number(row?.n ?? 0);
  }
  const rows: Pick<AuditRow, "action" | "payload">[] = await db.select({ action: hostedLeagueAudit.action, payload: hostedLeagueAudit.payload }).from(hostedLeagueAudit).where(and(
    eq(hostedLeagueAudit.leagueId, leagueId), inArray(hostedLeagueAudit.action, ["roster_move", "waiver_awarded"]), gte(hostedLeagueAudit.createdAt, from), lte(hostedLeagueAudit.createdAt, to),
  ));
  return rows.filter((r) => fieldAt(r.payload, "franchiseId") === franchiseId && (r.action === "waiver_awarded" || fieldAt(r.payload, "add"))).length;
}

/**
 * Adds of one kind a team made in [fromIso, toIso] Eastern dates, for the separate limits. A queued next-day add is a
 * waiver row marked `via: "free_agent"`, since it needed no run. A queued drop is a waiver row naming the dropped player
 * twice, and counts as neither. Without the ledger (before migration 0063) there is nothing to count.
 */
export async function countAddsOfKind(db: HostedDb, leagueId: string, franchiseId: string, kind: AddKind, fromIso: string, toIso: string): Promise<number> {
  if (!(await tableExists(db, "hosted_transactions"))) return 0;
  const via = sql`${hostedTransactions.payload}->>'via'`;
  const claim = sql`${hostedTransactions.kind} = 'waiver' and ${via} is distinct from 'free_agent' and ${notQueuedDrop}`;
  const freeAgent = sql`(${hostedTransactions.kind} in ('add', 'add_drop') or (${hostedTransactions.kind} = 'waiver' and ${via} = 'free_agent'))`;
  const [row]: { n: number }[] = await db.select({ n: sql<number>`count(*)` }).from(hostedTransactions).where(and(
    eq(hostedTransactions.leagueId, leagueId), eq(hostedTransactions.franchiseId, franchiseId), countedBetween(fromIso, toIso),
    kind === "claim" ? claim : freeAgent,
  ));
  return Number(row?.n ?? 0);
}

/** `reason` is the refusal sentence once a limit is used up (moveAllowance), so every screen says it the engine's way. */
export interface MoveBudget {
  weekUsed: number; seasonUsed: number; weekLeft: number | null; seasonLeft: number | null; weeklyLimit: number; seasonLimit: number; reason: string | null;
  /** The scoring period the weekly counts are for, in words (scoringPeriods.ts thisPeriodPhrase): "this week", "today". The website prints it; the app reads the numbers. */
  thisPeriod: string;
}

/** The week and the season a team's limits count over on a day. */
export function limitWindows(league: CalendarLeague & { seasonYear: number }, nowMs: number) {
  const week = weekWindowOf(etDate(nowMs), league);
  const cal = calendarOf(league);
  return { week, cal };
}

/** The refusal once a team has used up its separate free agent or waiver claim limit, or null. The waiver run asks it too. */
export async function addKindProblem(db: HostedDb, league: LimitLeague, franchiseId: string, kind: AddKind, nowMs = clockNow()): Promise<string | null> {
  const rules = rulesOf(league.settings);
  const t = rules.transactions;
  const [weekly, seasonal] = kind === "claim" ? [t.claimWeeklyLimit, t.claimSeasonLimit] : [t.faWeeklyLimit, t.faSeasonLimit];
  if (weekly <= 0 && seasonal <= 0) return null;
  const { week, cal } = limitWindows(league, nowMs);
  const counter = kind === "claim" ? "claims" : "faAdds";
  const [weekUsed, seasonUsed] = await Promise.all([
    weekly > 0 ? countAddsOfKind(db, league.id, franchiseId, kind, week.from, week.to).then((n) => adjustedMoveCount(n, moveCountAdjustment(league.settings, franchiseId, counter, "week", week.from))) : Promise.resolve(0),
    seasonal > 0 ? countAddsOfKind(db, league.id, franchiseId, kind, cal.openingDay, cal.seasonEnd).then((n) => adjustedMoveCount(n, moveCountAdjustment(league.settings, franchiseId, counter, "season", league.seasonYear))) : Promise.resolve(0),
  ]);
  return addKindLimitProblem(rules, kind, weekUsed, seasonUsed, moveResetNote(league.settings), periodOf(league.settings));
}

export async function moveBudget(db: HostedDb, league: LimitLeague, franchiseId: string, nowMs = clockNow()): Promise<MoveBudget> {
  const rules = rulesOf(league.settings);
  const { week, cal } = limitWindows(league, nowMs);
  // Move Counts: the commissioner's plus or minus rides on what the moves made, in every path that asks.
  const limited = rules.transactions.seasonLimit > 0;
  const [weekUsed, seasonUsed, traded] = await Promise.all([
    rules.transactions.weeklyLimit > 0 ? countMoves(db, league.id, franchiseId, week.from, week.to).then((n) => adjustedMoveCount(n, moveCountAdjustment(league.settings, franchiseId, "adds", "week", week.from))) : Promise.resolve(0),
    limited ? countMoves(db, league.id, franchiseId, cal.openingDay, cal.seasonEnd).then((n) => adjustedMoveCount(n, moveCountAdjustment(league.settings, franchiseId, "adds", "season", league.seasonYear))) : Promise.resolve(0),
    limited ? tradedAddsFor(db, league.id, franchiseId, league.seasonYear) : Promise.resolve(0),
  ]);
  const a = moveAllowance(rules, weekUsed, seasonUsed, moveResetNote(league.settings), periodOf(league.settings), traded);
  return { weekUsed, seasonUsed, weekLeft: a.weekLeft, seasonLeft: a.seasonLeft, weeklyLimit: rules.transactions.weeklyLimit, seasonLimit: limited ? rules.transactions.seasonLimit + traded : 0, reason: a.reason, thisPeriod: thisPeriodPhrase(periodOf(league.settings)) };
}

/** The adds a team can still use or trade in this season or the next. Null where the league sets no season limit. */
export async function addsLeft(db: HostedDb, league: LimitLeague, franchiseId: string, season: number, nowMs = clockNow()): Promise<number | null> {
  if (season === Number(league.seasonYear)) return (await moveBudget(db, league, franchiseId, nowMs)).seasonLeft;
  const limit = seasonAddLimit(league.settings);
  return limit > 0 ? Math.max(0, limit + await tradedAddsFor(db, league.id, franchiseId, season)) : null;
}

/** Every team's adds left, this season and next: what the trade table shows beside Adds. */
export async function addsLeftByTeam(db: HostedDb, league: LimitLeague): Promise<{ teams: { franchiseId: string; thisSeason: number | null; nextSeason: number | null }[] }> {
  const season = Number(league.seasonYear);
  const rows: { id: string }[] = await db.select({ id: hostedFranchises.id }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  return { teams: await Promise.all(rows.map(async (f) => ({ franchiseId: String(f.id), thisSeason: await addsLeft(db, league, f.id, season), nextSeason: await addsLeft(db, league, f.id, season + 1) }))) };
}

/** One limited count for one team (Move Counts): what the moves made, the commissioner's change, and what reads. */
export interface MoveCountRow extends MoveCounterOption { made: number; adjustment: number; used: number; left: number; period: string }

/**
 * Every count the league limits for one team, as the limits read it now: the moves this scoring period or season made,
 * the commissioner's plus or minus on that window, and what is left. `period` is the key an adjustment is stored under.
 */
export async function moveCountsFor(db: HostedDb, league: LimitLeague, franchiseId: string, nowMs = clockNow()): Promise<MoveCountRow[]> {
  const { week, cal } = limitWindows(league, nowMs);
  return Promise.all(moveCounterOptions(league.settings).map(async (o) => {
    const [from, to] = o.window === "week" ? [week.from, week.to] : [cal.openingDay, cal.seasonEnd];
    const made = o.counter === "adds" ? await countMoves(db, league.id, franchiseId, from, to) : await countAddsOfKind(db, league.id, franchiseId, o.counter === "claims" ? "claim" : "free_agent", from, to);
    const period = o.window === "week" ? week.from : String(league.seasonYear);
    const adjustment = moveCountAdjustment(league.settings, franchiseId, o.counter, o.window, period);
    const used = adjustedMoveCount(made, adjustment);
    const limit = o.counter === "adds" && o.window === "season" ? o.limit + await tradedAddsFor(db, league.id, franchiseId, league.seasonYear) : o.limit;
    return { ...o, limit, made, adjustment, used, left: Math.max(0, limit - used), period };
  }));
}

/** The player coming in on an add or a claim, and the drop riding with him, for the league's claim options. */
export interface PickupMove { playerId: string; drop?: string | null; /** Which separate limit the add answers to. */ kind: AddKind }

/**
 * Why the league's claim options refuse this add or claim, or null. Engines reach it through
 * assertMoveAllowed; the waiver run calls it again, since a rule added or a player hurt after the claim still holds
 * when it runs. Reads a player's status only when an option needs it, so a league with them off pays nothing.
 */
export async function pickupProblem(db: HostedDb, league: { id: string; settings: unknown; kind?: string | null; name?: string }, franchiseId: string, move: PickupMove): Promise<string | null> {
  const ws = resolveWaiverSettings(league.settings, league.kind);
  if (ws.requireDrop && !move.drop) {
    const mine: { playerId: string }[] = await teamPlayerIdsOf(db, league.id, franchiseId);
    const problem = requiredDropProblem(ws, false, mine.length);
    if (problem) return problem;
  }
  if (ws.blockInjured === "off" && ws.blockMinors === "off") return null;
  const status = (await rosterStatusFor(db, league, [{ playerId: move.playerId, slot: null }], { write: false })).get(move.playerId);
  if (!status) return null;
  const name = (await playerNamesFor(db, [move.playerId]))[move.playerId];
  return claimedPlayerProblem(ws, { name, onIl: status.onIl, onMlbIl: status.onMlbIl, minorLeaguer: status.minorLeaguer, minorsEligible: status.minorsOk });
}

/**
 * Force a Claim for Each Drop: the refusal for a drop with no add, or null. A manager can always swap a
 * player. A drop on its own stays open only where a swap is not possible, so the rule never traps a team: adds are
 * closed (Off-Season Mode), the team is over its roster limit, or the league's legality check has an open issue on it
 * or a reserve player blocks its moves (a team under Block Moves cannot add, so the drop is its only fix). Trade drops,
 * cuts and commissioner moves are not manager drops and never reach this.
 */
export async function dropAloneProblem(db: HostedDb, league: RosterLeague, franchiseId: string, nowMs = clockNow()): Promise<string | null> {
  if (!resolveWaiverSettings(league.settings, league.kind).requireAdd) return null;
  const season = await seasonModeFor(db, league, nowMs);
  if (season && !season.addsOpen) return null;
  if (storedIssues(league.settings).some((i) => i.franchiseId === franchiseId)) return null;
  const rows: { slot: string | null }[] = await db.select({ slot: hostedRosters.slot }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchiseId)));
  const limit = rosterLimitOf(league, nowMs);
  if (limit > 0 && rowsHeldAgainstLimit(rows, reserveRosterOf(league.settings)).length > limit + replacementSpotsFor(rulesOf(league.settings), rows)) return null;
  if (await reserveBlockProblem(db, league, franchiseId, nowMs)) return null;
  return DROP_ALONE_MESSAGE;
}

/**
 * Engines call this before an add or a claim. `pickup` names the move
 * for the league's claim options, which a commissioner moving another team's
 * roster passes too (isCommissioner).
 */
export async function assertMoveAllowed(db: HostedDb, league: LimitLeague & { kind?: string | null }, franchiseId: string, opts: { nowMs?: number; isCommissioner?: boolean; actorUserId?: string; overrideReason?: string | null; netChange?: number; pickup?: PickupMove } = {}) {
  // Off-Season Mode: free agent adds and claims are closed unless the commissioner opened them.
  if (!opts.isCommissioner) await assertAddsOpen(db, league, opts.nowMs);
  // Illegal-roster enforcement: a team under "block_moves" makes no adds or claims until legal.
  if (!opts.isCommissioner) await assertLegalForMove(db, league, franchiseId, opts.netChange ?? 1, opts.nowMs);
  if (opts.pickup && !opts.isCommissioner) { const p = await pickupProblem(db, league, franchiseId, opts.pickup); if (p) throw err("claim_blocked", p); }
  const rules = rulesOf(league.settings);
  const kindLimit = opts.pickup ? await addKindProblem(db, league, franchiseId, opts.pickup.kind, opts.nowMs) : null;
  if (rules.transactions.weeklyLimit <= 0 && rules.transactions.seasonLimit <= 0 && !kindLimit) return;
  const b = await moveBudget(db, league, franchiseId, opts.nowMs);
  if (!b.reason && !kindLimit) return;
  if (opts.isCommissioner) {
    await db.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: opts.actorUserId ?? "commissioner", action: "limit_override", payload: { franchiseId, reason: opts.overrideReason ?? "", weekUsed: b.weekUsed, seasonUsed: b.seasonUsed } });
    return;
  }
  throw err("limit", b.reason ?? kindLimit ?? "Transaction limit reached");
}

/**
 * Illegal-roster enforcement, "block_moves". The stored sweep
 * says whether the team had a blocking issue last night; when it did, the
 * team is swept again now so a roster fixed since then moves freely. A move
 * that sheds players (netChange < 0) still passes when the only blocking
 * issue is the roster limit, since it is the fix.
 */
export async function assertLegalForMove(db: HostedDb, league: { id: string; settings: unknown }, franchiseId: string, netChange: number, nowMs = clockNow(), move: ReserveMove = {}) {
  // WAIV-14: a sweep lock on a team that is legal again comes off now, not at the next nightly sweep.
  if (teamLockOf(league.settings, franchiseId)?.by === LEGALITY_LOCK_BY) await liftLegalityLockIfClean(db, league.id, franchiseId, nowMs);
  // Off-Season Mode: roster rules are paused, so nothing here blocks a move.
  if (await rosterRulesPaused(db, league, nowMs)) return;
  // Reserve spot rule: checked fresh on every move, not only after the nightly sweep.
  await assertReserveSpotsClear(db, league, franchiseId, nowMs, move);
  const stored = storedIssues(league.settings).filter((i) => i.franchiseId === franchiseId && !isReserveKind(issueKindOf(i.code)));
  if (!blockingKinds(league.settings, stored).length) return;
  const full = await leagueById(db, league.id);
  if (!full) return;
  let fresh: Issue[] = [];
  try { fresh = await sweepLeague(db, full, nowMs, undefined, franchiseId); } catch (e) { console.warn("[legality] fresh check failed:", e); fresh = stored; }
  const kinds = blockingKinds(full.settings, fresh.filter((i) => i.franchiseId === franchiseId && !isReserveKind(issueKindOf(i.code))));
  if (moveFixes(kinds, netChange)) return;
  const texts = fresh.filter((i) => kinds.includes(issueKindOf(i.code))).map((i) => i.text);
  throw err("illegal_roster", `This roster is illegal (${texts.join("; ")}). Adds, claims and trades are blocked until it is fixed.`);
}

// ── Reserve spot rule ─────────────────────────────────────

/** What a move does, for the reserve spot gate: a drop-only move naming who leaves can be the fix. */
export interface ReserveMove { dropOnly?: boolean; drops?: string[] }

function issueTextFor(l: ReserveLapse, rules: LeagueRules): string {
  const g = reserveGraceDays(rules, l.kind);
  const who = l.name ?? "A player";
  const past = g > 0 ? ` past the ${g}-day grace period` : "";
  const room = l.room ? "" : "; the roster is full, so drop or move a player to make room, then move him up";
  if (l.kind === "il_healthy" && isIl60Slot(l.slot)) return `${who} is off the 60-day IL and still in a 60-day IL spot${past}${room}`;
  if (l.kind === "il_healthy") return `${who} is healthy and still in an IL spot${past}${room}`;
  if (l.kind === "minors_graduated") return `${who} has graduated and is still in a minors spot${past}${room}`;
  if (l.kind === "na_ineligible") return rules.roster.na.fits === "inactive_list" ? `${who} is off the inactive list and still in an NA spot${past}${room}` : `${who} is back on an active MLB roster and still in a not-active spot${past}${room}`;
  return rules.roster.taxi.fits === "called_up_rookie" ? `${who} is no longer a rookie on the active MLB roster and is still in a taxi spot${past}${room}` : `${who} no longer meets the league's taxi rule and is still in a taxi spot${past}${room}`;
}

/** What the reserve spot rule reads of a parked player's status; a field left out reads as unset. */
type ReserveStatus = Partial<Pick<RosterStatus, "activationDue" | "clearedOn" | "minorsOk" | "notActive" | "taxiOk">>;

/**
 * The parked players on one team who no longer fit their spot, due or still in grace. The IL clock is the
 * IL-cleared date rosterStatus keeps; MiLB, NA and TAXI use the day the sweep first saw the lapse
 * (settings.legality.lapses), else today.
 */
export function reserveLapsesFrom(rules: LeagueRules, franchiseId: string, mine: { playerId: string; slot: string | null; name?: string | null }[], status: Map<string, ReserveStatus>, limit: number, today: string, lapseDates: Record<string, string>, seasonStartedOn: string | null = null, reserve?: ReserveRoster): ReserveLapse[] {
  const out: ReserveLapse[] = [];
  for (const r of mine) {
    const kind = reserveKindOfSlot(r.slot);
    const s = status.get(r.playerId);
    if (!kind || !s) continue;
    let since: string, due: boolean;
    if (kind === "il_healthy") {
      if (!s.activationDue && !(s.clearedOn && rules.roster.il.forceActivation)) continue;
      since = s.clearedOn ?? today;
      due = !!s.activationDue;
      // Season Mode: a player who cleared the IL in the off-season gets his full grace from the day the season starts.
      if (seasonStartedOn && since < seasonStartedOn) { since = seasonStartedOn; due = due && daysBetween(since, today) >= reserveGraceDays(rules, kind); }
    } else {
      const lapsed = kind === "minors_graduated" ? !s.minorsOk && rules.roster.minors.autoGraduate : kind === "na_ineligible" ? !s.notActive : !s.taxiOk;
      if (!lapsed) continue;
      since = lapseDates[lapseKey(franchiseId, r.playerId, kind)] ?? today;
      if (seasonStartedOn && since < seasonStartedOn) since = seasonStartedOn;
      due = daysBetween(since, today) >= reserveGraceDays(rules, kind);
    }
    out.push({ franchiseId, playerId: r.playerId, name: r.name ?? null, kind, slot: String(r.slot), since, deadline: shiftIsoDay(since, reserveGraceDays(rules, kind)), due, room: activationRoom(rules, limit, mine, r.playerId, reserve), why: reserveWhy(kind, rules) });
  }
  return out;
}

/** One team's lapsed reserve players right now, for the move gate and the team-page banner. */
export async function reserveLapsesFor(db: HostedDb, league: { id: string; settings: unknown; seasonYear?: number; mode?: string | null; kind?: string | null }, franchiseId: string, nowMs = clockNow()): Promise<ReserveLapse[]> {
  const rows: { playerId: string; slot: string | null; name: string | null }[] = await db.select({ playerId: hostedRosters.playerId, slot: hostedRosters.slot, name: players.name }).from(hostedRosters)
    .leftJoin(players, eq(players.id, hostedRosters.playerId))
    .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchiseId)));
  const parked = rows.filter((r) => reserveKindOfSlot(r.slot));
  if (!parked.length) return [];
  let full: RosterLeague = league;
  if (league.seasonYear == null) { const row = await leagueById(db, league.id); full = row ?? full; }
  // Off-Season Mode: reserve spots are not checked, so there is nothing to warn about or block.
  const season = await seasonModeFor(db, full, nowMs).catch(() => null);
  if (season && !season.rosterRulesOn) return [];
  const today = etDate(nowMs);
  const status = await rosterStatusFor(db, full, parked, { today, write: false });
  return reserveLapsesFrom(rulesOf(full.settings), franchiseId, rows, status, rosterLimitOf(full, nowMs), today, storedLapses(full.settings), season?.seasonStartedOn ?? null, reserveRosterOf(full.settings));
}

/**
 * The reserve spot gate: the refusal for a move by a team with a lapsed reserve player past grace, under
 * Block Moves (or Lock the Team, whose lock the nightly sweep sets), or null. A drop of the lapsed player, or
 * of anyone when the roster has no room to take him back, passes. A commissioner waiver on the issue passes.
 * The commissioner acting for a team never calls this.
 */
export async function reserveBlockProblem(db: HostedDb, league: { id: string; settings: unknown }, franchiseId: string, nowMs = clockNow(), move: ReserveMove = {}): Promise<string | null> {
  return reserveBlockFor(await reserveBlockingLapses(db, league, franchiseId, nowMs), move);
}

/**
 * The team's lapsed reserve players that stop its moves now (past grace, under Block Moves or Lock the Team, not waived),
 * read once so a caller can ask reserveBlockFor about many moves. Empty when nothing blocks or the check failed.
 */
export async function reserveBlockingLapses(db: HostedDb, league: { id: string; settings: unknown }, franchiseId: string, nowMs = clockNow()): Promise<ReserveLapse[]> {
  const settings = league.settings;
  const stopping: string[] = RESERVE_KINDS.filter((k) => MOVE_STOPPING_MODES.has(enforcementFor(settings, k)));
  if (!stopping.length) return [];
  const today = etDate(nowMs);
  let lapses: ReserveLapse[] = [];
  try { lapses = await reserveLapsesFor(db, league, franchiseId, nowMs); } catch (e) { console.warn("[legality] reserve check failed:", e); return []; }
  return lapses.filter((l) => l.due && stopping.includes(l.kind) && !overridden(league, franchiseId, `${l.kind}:${l.playerId}`, today));
}

/** The reserve spot refusal for one move given the blocking lapses, or null: a drop-only move that is the fix passes. */
export function reserveBlockFor(blocking: ReserveLapse[], move: ReserveMove = {}): string | null {
  if (!blocking.length) return null;
  if (move.dropOnly && reserveDropAllowed(blocking, move.drops ?? [])) return null;
  return reserveBlockMessage(blocking);
}

export async function assertReserveSpotsClear(db: HostedDb, league: { id: string; settings: unknown }, franchiseId: string, nowMs = clockNow(), move: ReserveMove = {}) {
  const problem = await reserveBlockProblem(db, league, franchiseId, nowMs, move);
  if (problem) throw err("reserve_spot", problem);
}

/** The team-page banner: my lapsed reserve players, due or in grace, with what the league does about each. */
export async function reserveNotice(db: HostedDb, league: { id: string; settings: unknown }, franchiseId: string, nowMs = clockNow()): Promise<(ReserveLapse & { enforcement: string; waived: boolean })[]> {
  const today = etDate(nowMs);
  const lapses = await reserveLapsesFor(db, league, franchiseId, nowMs);
  return lapses.map((l) => ({ ...l, enforcement: enforcementFor(league.settings, l.kind), waived: overridden(league, franchiseId, `${l.kind}:${l.playerId}`, today) }));
}

// ── Legality sweep ──────────────────────────────────────────────────────────

export interface Issue { franchiseId: string; code: string; text: string; severity: "warn" | "block" }

/** A commissioner's waiver of one issue for one team, keyed `franchiseId:code`. */
interface LegalityOverride { reason: string; by: string; at: string; until: string | null }

function overridesOf(league: { settings?: unknown }): Record<string, LegalityOverride> {
  return (fieldAt(league, "settings", "legalityOverrides") ?? {}) as Record<string, LegalityOverride>;
}

function overridden(league: { settings?: unknown }, fid: string, code: string, today: string): boolean {
  const o = overridesOf(league)[`${fid}:${code}`];
  return !!o && (!o.until || o.until >= today);
}

/** The active roster limit (starters plus bench, no IL or minors) a league plays under today; 0 when it has none. */
export function rosterLimitOf(league: CalendarLeague & { kind?: string | null }, nowMs = clockNow()): number {
  const rules = rulesOf(league.settings);
  const cal = calendarOf(league);
  const today = etDate(nowMs);
  const phase = phaseOn(cal, today);
  const fun = !!league.kind && league.kind !== "dynasty";
  const game = fieldAt(league.settings, "game") ?? {};
  const rosterSlots = fieldAt(game, "rosterSlots") as RosterSlots | null | undefined;
  // Custom starting slots (#2229) are roster seats too.
  const custom = normalizeCustomSlots(fieldAt(league.settings, "roster", "customSlots") ?? fieldAt(league.settings, "customSlots"));
  const baseLimit = fun
    ? (hasSlots(rosterSlots) ? draftableCount(rosterSlots, custom) : Math.max(1, Number(fieldAt(game, "rounds")) || 10))
    // A reserve spot type the league counts as active (Counts As Reserve Roster, Dec 5 2026) joins the limit.
    : settingsActiveSpots(league.settings);
  return baseLimit > 0 ? rosterLimitFor(baseLimit, phase, rules, !!cal.cutDown && today >= cal.cutDown) : 0;
}

/**
 * Is there room to activate a parked player (P0, Sep 26 2026)? The roster after the move must fit the
 * limit plus the IL replacement spots it still earns; a league with no limit always has room.
 */
export function activationRoom(rules: LeagueRules, limit: number, mine: { playerId: string; slot: string | null }[], playerId: string, reserve?: ReserveRoster): boolean {
  if (!(limit > 0)) return true;
  const after = mine.map((x) => (x.playerId === playerId ? { ...x, slot: "bench" } : x));
  const active = rowsHeldAgainstLimit(after, reserve).length;
  return active <= limit + replacementSpotsFor(rules, after);
}

/** A rostered player first seen outside the league's player pool this sweep. */
export interface PoolExit { playerId: string; franchiseId: string; name: string; team: string | null }
/** What the nightly sweep persists about the pool: the exit day per player still outside, and the players seen for the first time. */
export interface PoolSink { poolExits: Record<string, string> | null; newExits: PoolExit[] }

/** Every team's problems under the league's rules right now. `poolSink`, when given, receives the pool exits to persist. */
export async function sweepLeague(db: HostedDb, league: SweepLeague, nowMs = clockNow(), poolSink?: PoolSink, onlyFranchiseId?: string, lapseSink?: { lapses: Record<string, string> | null }): Promise<Issue[]> {
  const issues: Issue[] = [];
  // Off-Season Mode: roster rules are paused, so no team has a problem. The grace clocks
  // start over when the season does.
  const season = await seasonModeFor(db, league, nowMs).catch(() => null);
  if (season && !season.rosterRulesOn) {
    if (lapseSink && !onlyFranchiseId) lapseSink.lapses = {};
    return issues;
  }
  const rules = rulesOf(league.settings);
  const today = etDate(nowMs);
  const cal = calendarOf(league);
  const phase = phaseOn(cal, today);
  const fun = !!league.kind && league.kind !== "dynasty";
  const everyTeam: { id: string; name: string }[] = await teamNamesOf(db, league.id);
  const franchises = everyTeam
    .filter((f) => !onlyFranchiseId || f.id === onlyFranchiseId)
    // A team cut from a guillotine league has no roster to keep legal.
    .filter((f) => !cutOf(league.settings, f.id));
  // The player's club rides along for the pool check; a missing players row leaves it null.
  const rows: { franchiseId: string; playerId: string; slot: string | null; team: string | null; name: string | null }[] = (await tableExists(db, "players"))
    ? await db.select({ franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId, slot: hostedRosters.slot, team: players.team, name: players.name }).from(hostedRosters).leftJoin(players, eq(players.id, hostedRosters.playerId)).where(eq(hostedRosters.leagueId, league.id))
    : (await rosteredSlotsOf(db, league.id) as { franchiseId: string; playerId: string; slot: string | null }[]).map((r) => ({ ...r, team: null, name: null }));
  const limit = rosterLimitOf(league, nowMs);
  const pastCut = !!cal.cutDown && today >= cal.cutDown && phase !== "offseason";
  let status = new Map<string, RosterStatus>();
  let statusOk = true;
  try { status = await rosterStatusFor(db, league, rows, { today, write: false }); } catch (e) { statusOk = false; console.warn("[legality] status unavailable:", e); }
  // Reserve spot rule: when each MiLB, NA or TAXI lapse began, so its grace can run out.
  const lapseDates = storedLapses(league.settings);
  const nextLapses: Record<string, string> = {};
  let sheets = new Map<string, CapSheet>();
  let draftFlags: Record<string, { over: number; playerIds: string[] }> = {};
  if (!fun && hostedCapConfig(league.settings)) {
    try { const cs = await capSheets(db, league.id, league.seasonYear); sheets = new Map(cs.sheets.map((s) => [s.franchiseId, s])); draftFlags = cs.draftFlags ?? {}; } catch (e) { console.warn("[legality] cap sheets unavailable:", e); }
  }
  const add = (franchiseId: string, code: string, text: string, severity: Issue["severity"] = "warn") => { if (!overridden(league, franchiseId, code, today)) issues.push({ franchiseId, code, text, severity }); };
  for (const f of franchises) {
    const mine = rows.filter((r) => r.franchiseId === f.id);
    const active = rowsHeldAgainstLimit(mine, reserveRosterOf(league.settings));
    if (limit > 0) {
      // Hardening plan 3.3: a team with a player on the IL may carry its replacement spots.
      const allowed = limit + replacementSpotsFor(rules, mine);
      // The limit itself follows cut-down day and Enforce Cut-Down Day (rosterLimitFor), so an
      // over-limit roster is flagged in every phase; before, the toggle off silenced the flag for the whole season.
      const over = Math.max(0, active.length - allowed);
      if (over > 0) add(f.id, "roster_over", `${over} over the roster limit of ${allowed}${pastCut ? " after cut-down day" : ""}`, "block");
    }
    // Reserve spot rule: a parked player who no longer fits his IL, MiLB, NA or TAXI spot is an
    // issue once his grace runs out. P0: when the roster is full the issue says to make room.
    for (const l of reserveLapsesFrom(rules, f.id, mine, status, limit, today, lapseDates, season?.seasonStartedOn ?? null, reserveRosterOf(league.settings))) {
      if (l.kind !== "il_healthy") nextLapses[lapseKey(f.id, l.playerId, l.kind)] = l.since;
      if (l.due) add(f.id, `${l.kind}:${l.playerId}`, issueTextFor(l, rules), "block");
    }
    // Rookie roster rule: every roster row counts, parked spots included.
    if (rookieRuleOn(rules) && status.size > 0) {
      const rookies = mine.filter((r) => status.get(r.playerId)?.rookie).length;
      const rk = rules.roster.rookies;
      if (rk.max > 0 && rookies > rk.max) add(f.id, "rookies_max", `${rookies} rookies on the roster, over the limit of ${rk.max}`, "block");
      if (rk.min > 0 && rookies < rk.min) add(f.id, "rookies_min", `${rookies} rookie${rookies === 1 ? "" : "s"} on the roster, under the minimum of ${rk.min}`, "block");
    }
    // Max Players From One MLB Team: a real MLB trade can do this with no move of the team's own, so it
    // surfaces here like any roster problem and never touches scoring (legalityEnforcement.ts modesFor).
    for (const o of clubOverages(rules, mine.map((r) => r.team))) add(f.id, `mlb_team_over:${o.club}`, clubOverageLine(o), "warn");
    // Minimum starters per slot: the lineup as it seats right now.
    if (Object.keys(rules.roster.minActive).length > 0) {
      try {
        const { seat } = await seatRows(db, league, mine);
        const seated: Record<string, number> = {};
        for (const slot of Object.values(seat)) seated[slot] = (seated[slot] ?? 0) + 1;
        for (const s of minActiveShortfalls(rules, seated)) add(f.id, `min_active:${s.slot}`, minActiveLine(s), "warn");
      } catch (e) { console.warn("[legality] seating unavailable:", e); }
    }
    const sheet = sheets.get(f.id);
    if (sheet) {
      const enf = resolveEnforcement(league.settings);
      const tax = luxuryTaxFor(sheet, enf);
      // A hard cap the draft broke (flagged at draft completion, never blocked mid-pick) says which picks did it.
      const drafted = draftFlags[f.id]?.playerIds?.length ?? 0;
      if (sheet.room < 0) add(f.id, "cap_over", `${sheet.capUnit}${Math.abs(sheet.room)} over the cap${drafted ? ` after the draft (${drafted} pick${drafted === 1 ? "" : "s"} past the cap)` : ""}${tax > 0 ? `, ${sheet.capUnit}${tax} luxury tax due next season` : ""}`, enf.mode === "hard" ? "block" : "warn");
      // The Active Roster Cap: enforced like the team cap, never taxed.
      if (sheet.active && sheet.active.room < 0) add(f.id, "cap_over:active", activeCapOverLine(-sheet.active.room, sheet.active.cap, sheet.capUnit), enf.mode === "hard" ? "block" : "warn");
      if (sheet.floorShortfall > 0) add(f.id, "cap_floor", `${sheet.capUnit}${sheet.floorShortfall} under the cap floor`, "warn");
    }
    if (rules.transactions.weeklyLimit > 0) {
      const week = weekWindowOf(today, league);
      const used = adjustedMoveCount(await countMoves(db, league.id, f.id, week.from, week.to), moveCountAdjustment(league.settings, f.id, "adds", "week", week.from));
      if (used > rules.transactions.weeklyLimit) add(f.id, "moves_week", `${used} moves ${thisPeriodPhrase(periodOf(league.settings))}, limit ${rules.transactions.weeklyLimit}`, "warn");
    }
  }
  // Player pool: a rostered player whose club is outside the pool. The day he is
  // first seen outside is remembered in settings.poolExits (persisted by the nightly run through poolSink); the
  // cross-league rule turns that day into nothing (keep), a warning with days left (grace) or a block.
  const pool = resolvePool(league.settings);
  const poolMoves = poolMovesOf(league.settings);
  if (!fun && pool.mode !== "all") {
    const prevExits = (fieldAt(league.settings, "poolExits") ?? {}) as Record<string, string>;
    const nextExits: Record<string, string> = {};
    for (const r of rows) {
      // A commissioner's move into the pool clears him. A move out only stops adds: it never flags a player already held.
      if (teamInLeaguePool(r.team, pool) || poolMoves?.in.has(r.playerId) || poolMoves?.out.has(r.playerId)) continue;
      if (onlyFranchiseId && r.franchiseId !== onlyFranchiseId) continue;
      const exitDay = prevExits[r.playerId] ?? today;
      nextExits[r.playerId] = exitDay;
      const name = r.name ?? "A player";
      const club = canonicalMlbTeam(r.team) ?? r.team ?? null;
      if (poolSink && !prevExits[r.playerId]) poolSink.newExits.push({ playerId: r.playerId, franchiseId: r.franchiseId, name, team: club });
      const st = crossLeagueState(pool, exitDay, today);
      if (st.level === "block") add(r.franchiseId, `outside_pool:${r.playerId}`, `${name} ${club ? `plays for ${club}` : "is not on a club"}, outside ${poolPhrase(pool)}; drop him`, "block");
      else if (st.level === "warn") add(r.franchiseId, `outside_pool:${r.playerId}`, `${name} moved ${club ? `to ${club}` : "off a club"}, outside ${poolPhrase(pool)}; ${st.daysLeft} day${st.daysLeft === 1 ? "" : "s"} to drop him`, "warn");
    }
    if (poolSink && !onlyFranchiseId) poolSink.poolExits = nextExits;
  } else if (poolSink && fieldAt(league.settings, "poolExits")) {
    poolSink.poolExits = {};
  }
  // A failed status read keeps the stored lapse days rather than restarting every grace clock.
  if (lapseSink && !onlyFranchiseId) lapseSink.lapses = statusOk ? nextLapses : null;
  return issues;
}

/** The chat line for a player first seen outside the pool. */
export function poolExitLine(pool: ReturnType<typeof resolvePool>, exit: PoolExit, teamName: string | null): string {
  const tail = pool.crossLeague === "immediate" ? "Drop him before lock." : pool.crossLeague === "grace" ? `${pool.graceDays} day${pool.graceDays === 1 ? "" : "s"} to drop him.` : "He stays on the roster until dropped.";
  return `${exit.name}${teamName ? ` (${teamName})` : ""} now ${exit.team ? `plays for ${exit.team}` : "is not on a club"}, outside ${poolPhrase(pool)}. ${tail}`;
}

/**
 * Claim a once-a-day (or once-a-season) side effect for a league across every running app instance
 *. Prod runs more than one instance, and each fires the nightly cron at 06:10, so two or
 * three sweeps ran side by side and every notice, chat line and pool note went out two or three times.
 * One conditional UPDATE on the league row decides the winner: the row lock serializes the racers and
 * only the first sees the key unset. Claims live at settings.legality.claims, one value per key.
 */
export async function claimLegality(db: HostedDb, leagueId: string, key: string, value: string): Promise<boolean> {
  const path = sql.raw(`'{legality,claims,${key.replace(/[^A-Za-z0-9:_-]/g, "")}}'`);
  const won: { id: string }[] = await db.update(hostedLeagues)
    .set({ settings: sql`jsonb_set(${hostedLeagues.settings} || jsonb_build_object('legality', coalesce(${hostedLeagues.settings}->'legality', '{}'::jsonb) || jsonb_build_object('claims', coalesce(${hostedLeagues.settings}#>'{legality,claims}', '{}'::jsonb))), ${path}::text[], to_jsonb(${value}::text))` })
    .where(and(eq(hostedLeagues.id, leagueId), sql`coalesce(${hostedLeagues.settings}#>>${path}::text[], '') <> ${value}`))
    .returning({ id: hostedLeagues.id });
  return won.length > 0;
}

/** The sweep's own copy of a league's settings, as far as writeSweepResult reads it. */
interface SweptSettings {
  legality: StoredLegality & { at: string };
  teamLocks?: unknown;
  /** Read only where the sweep booked a season's luxury tax, which sets it. */
  cap?: { luxuryTaxBooked?: LuxuryTaxBooked };
}

/**
 * Store one league's sweep result on the row as it stands now. The sweep reads
 * every live league once, up front, so the copy it holds can be minutes old by the time it writes. Writing that
 * whole copy back erased whatever landed in between: a commissioner's settings save, a can't-drop edit, a team
 * lock, another instance's claims. Under a row lock, only what the sweep owns changes: the legality result
 * (the commissioner's enforcement choices and the claims stay as the row holds them), the pool exits, the
 * team locks the sweep itself set or lifted, and the luxury-tax booking.
 */
async function writeSweepResult(db: HostedDb, league: { id: string; settings?: unknown }, settings: SweptSettings, result: { issues: Issue[]; notifiedOn: Record<string, string>; marks: LegalityMarks; lapses?: Record<string, string> | null }, poolExits: Record<string, string> | null) {
  const before = spreadOf(league.settings);
  await db.transaction(async (tx: HostedDb) => {
    const row = await lockLeagueSettings(tx, league.id);
    if (!row) return;
    const cur: Record<string, unknown> = { ...spreadOf(row.settings) };
    const curLegality = spreadOf(cur.legality);
    cur.legality = {
      ...curLegality,
      at: settings.legality.at, issues: result.issues, marks: result.marks,
      notifiedOn: { ...spreadOf(curLegality.notifiedOn), ...result.notifiedOn },
      ...(settings.legality.reportedMonth ? { reportedMonth: settings.legality.reportedMonth } : {}),
      ...(result.lapses ? { lapses: result.lapses } : {}),
    };
    if (poolExits) cur.poolExits = poolExits;
    // Team locks: carry only the sweep's own changes onto the locks as they stand; a commissioner's lock is never touched.
    if (settings.teamLocks !== before.teamLocks) {
      const locks: Record<string, unknown> = { ...spreadOf(cur.teamLocks) };
      const ids = new Set([...Object.keys(spreadOf(before.teamLocks)), ...Object.keys(spreadOf(settings.teamLocks))]);
      for (const id of Array.from(ids)) {
        const was = fieldAt(before.teamLocks, id), now = fieldAt(settings.teamLocks, id);
        if (was === now) continue;
        if (now && !locks[id]) locks[id] = now;
        else if (!now && fieldAt(locks[id], "by") === LEGALITY_LOCK_BY) delete locks[id];
      }
      cur.teamLocks = locks;
    }
    if (luxuryTaxBookedOf(settings) !== luxuryTaxBookedOf(before)) cur.cap = { ...spreadOf(cur.cap), luxuryTaxBooked: settings.cap!.luxuryTaxBooked };
    await tx.update(hostedLeagues).set({ settings: cur }).where(eq(hostedLeagues.id, league.id));
  });
  // The nightly sweep runs outside any request and may lock or unlock teams: drop the league's shared reads.
  bumpLeague(league.id);
}

/** Nightly: sweep every live league, store the result, tell the managers once a day, post a chat summary. */
export async function runLegalitySweep(db: HostedDb, nowMs = clockNow(), onlyLeagueId?: string): Promise<{ leagues: number; issues: number; notified: number }> {
  // One league on demand (the commissioner's switch to Season Mode, Sep 29 2026) or every live league nightly.
  const leagues: LeagueRow[] = await db.select().from(hostedLeagues).where(onlyLeagueId ? eq(hostedLeagues.id, onlyLeagueId) : inSeasonLive());
  const today = etDate(nowMs);
  let issueCount = 0, notified = 0;
  for (const league of leagues) {
    let issues: Issue[] = [];
    const poolSink: PoolSink = { poolExits: null, newExits: [] };
    const lapseSink: { lapses: Record<string, string> | null } = { lapses: null };
    try { issues = await sweepLeague(db, league, nowMs, poolSink, undefined, lapseSink); } catch (e) { console.error(`[legality] sweep failed for ${league.id}:`, e); continue; }
    issueCount += issues.length;
    const prev = (fieldAt(league.settings, "legality") ?? {}) as StoredLegality;
    const notifiedOn: Record<string, string> = { ...(prev.notifiedOn ?? {}) };
    const byTeam = new Map<string, Issue[]>();
    for (const i of issues) byTeam.set(i.franchiseId, [...(byTeam.get(i.franchiseId) ?? []), i]);
    const franchises: TeamRow[] = await teamManagersOf(db, league.id);
    // Player pool: say it once, the first day a rostered player is seen outside the pool.
    if (poolSink.newExits.length && await claimLegality(db, league.id, "pool", today)) {
      const pool = resolvePool(league.settings);
      for (const x of poolSink.newExits) {
        const f = franchises.find((fr) => fr.id === x.franchiseId);
        const line = poolExitLine(pool, x, f?.name ?? null);
        await postSystemMessage(db, league.id, line).catch(() => {});
        if (f?.userId) await db.insert(hostedNotifications).values({ userId: f.userId, leagueId: league.id, draftId: null, type: "legality_issue", payload: { leagueName: league.name, teamName: f.name, issues: [line], text: line, url: leagueNoticePath(league.id, "team") }, scheduledAt: new Date(nowMs) }).catch(() => {});
      }
    }
    for (const f of franchises) {
      const list = byTeam.get(f.id);
      if (!list?.length || !f.userId || notifiedOn[f.id] === today) continue;
      // Another instance already told this manager today: record it and move on.
      if (!(await claimLegality(db, league.id, `notice:${f.id}`, today))) { notifiedOn[f.id] = today; continue; }
      await db.insert(hostedNotifications).values({ userId: f.userId, leagueId: league.id, draftId: null, type: "legality_issue", payload: { leagueName: league.name, teamName: f.name, issues: list.map((i) => i.text), consequence: legalityConsequence(league.settings, list) || null, url: leagueNoticePath(league.id, "team") }, scheduledAt: new Date(nowMs) });
      notifiedOn[f.id] = today; notified++;
    }
    if (issues.length && prev.at?.slice(0, 10) !== today && await claimLegality(db, league.id, "summary", today)) {
      const names = new Map<string, string>(franchises.map((f) => [f.id, f.name]));
      const teams = Array.from(byTeam.keys()).map((id) => names.get(id) ?? "a team");
      await postSystemMessage(db, league.id, `Roster check: ${teams.join(", ")} ${teams.length === 1 ? "has" : "have"} something to fix. Each manager's My Team shows the fixes; the Rules tab says how rosters are enforced.`).catch(() => {});
    }
    // Illegal-roster enforcement: the commissioner's modes ride along; today's marks feed scoring.
    const marks = markDay(prev.marks, league.settings, today, issues);
    const settings: SweptSettings & Record<string, unknown> = { ...spreadOf(league.settings), legality: { ...prev, at: new Date(nowMs).toISOString(), issues, notifiedOn, marks }, ...(poolSink.poolExits ? { poolExits: poolSink.poolExits } : {}) };
    try { await applyTeamLocks(db, league, settings, byTeam, franchises, nowMs); } catch (e) { console.warn("[legality] team locks:", e); }
    // Luxury tax (plan 3.4): once the season ends, book each soft-cap overage against next season.
    try {
      const capCfg = hostedCapConfig(league.settings);
      const enf = resolveEnforcement(league.settings);
      const cal2 = calendarOf(league);
      const booked = luxuryTaxBookedOf(league.settings) ?? {};
      if (capCfg && enf.mode === "soft" && today >= cal2.seasonEnd && !booked[String(league.seasonYear)] && await claimLegality(db, league.id, "luxuryTax", String(league.seasonYear))) {
        const nowBooked = await bookLuxuryTax(db, league, league.seasonYear);
        if (nowBooked) {
          settings.cap = { ...(settings.cap ?? {}), luxuryTaxBooked: nowBooked };
          await postSystemMessage(db, league.id, luxuryTaxBookedLine(league.seasonYear + 1)).catch(() => {});
        }
      }
    } catch (e) { console.warn("[legality] luxury tax:", e); }
    // Monthly commissioner report (extra): on the first of the month, summarize last month in chat.
    if (today.endsWith("-01") && prev.reportedMonth !== today.slice(0, 7) && await claimLegality(db, league.id, "report", today.slice(0, 7))) {
      const d = new Date(`${today}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1);
      const month = d.toISOString().slice(0, 7);
      try {
        const r = await auditReport(db, league.id, month);
        await postSystemMessage(db, league.id, `Commissioner report for ${month}: ${r.totals.adds} adds, ${r.totals.drops} drops, ${r.totals.waiverAwards} waiver awards, ${r.totals.tradesExecuted} trades executed, ${r.totals.overrides} commissioner overrides.`).catch(() => {});
        settings.legality.reportedMonth = today.slice(0, 7);
      } catch (e) { console.warn("[legality] monthly report failed:", e); }
    }
    await writeSweepResult(db, league, settings, { issues, notifiedOn, marks, lapses: lapseSink.lapses }, poolSink.poolExits);
  }
  return { leagues: leagues.length, issues: issueCount, notified };
}

/** The league row when the sweep's lock on this team no longer applies: nothing the team has calls for "lock_team". Writes nothing. */
async function staleLockLeague(db: HostedDb, leagueId: string, franchiseId: string, nowMs: number): Promise<LeagueRow | null> {
  const full = await leagueById(db, leagueId);
  if (!full || teamLockOf(full.settings, franchiseId)?.by !== LEGALITY_LOCK_BY) return null;
  let fresh: Issue[];
  try { fresh = await sweepLeague(db, full, nowMs, undefined, franchiseId); } catch (e) { console.warn("[legality] lock recheck failed:", e); return null; }
  return fresh.some((i) => i.franchiseId === franchiseId && enforcementFor(full.settings, i.code) === "lock_team") ? null : full;
}

/** WAIV-14's question alone, for a read that may not write: has the sweep's lock on this team gone stale? */
export const legalityLockStale = async (db: HostedDb, leagueId: string, franchiseId: string, nowMs = clockNow()): Promise<boolean> =>
  !!(await staleLockLeague(db, leagueId, franchiseId, nowMs));

/**
 * WAIV-14: sweep one team now and, when nothing it has calls for "lock_team" any more, lift the lock the
 * sweep set, under a row lock, with the same chat line and notice as the nightly sweep. A commissioner's lock is never
 * touched. True when the lock came off.
 */
/**
 * The team a lock-gated write acts on, read as the routes read it: the team a commissioner names in the body
 * (`franchiseId`, or `forFranchiseId` on a trade made as commissioner), else the caller's own. The gate must meet that
 * team's lock: a commissioner whose own team was cut still fixes the others, and a cut team stays closed to them, as
 * the app's gate holds it (bug hunt, Dec 2026).
 */
export function lockGatedTeam<T extends { id: string }>(franchises: readonly T[], mine: T | null, isCommissioner: boolean, body: unknown): T | null {
  if (!isCommissioner) return mine;
  const b = (body ?? {}) as { franchiseId?: unknown; forFranchiseId?: unknown; asCommissioner?: unknown };
  const named = b.franchiseId ?? (b.asCommissioner ? b.forFranchiseId : null);
  if (named == null || named === "") return mine;
  return franchises.find((f) => f.id === String(named)) ?? mine;
}

/**
 * The team-lock gate for one manager write, by the website path it is or stands in for: null lets it
 * through, else the refusal. A commissioner passes only a commissioner's lock they set themselves, or any commissioner's
 * lock when they own the league: never a guillotine cut or a sweep lock, and never a
 * co-commissioner locked by someone else. `actorUserId` is the person writing. A sweep lock lets its fixes through
 * (sweepLockAllows) and comes off a roster fixed since the sweep (WAIV-14). The hosted router runs it in front of every
 * gated write (shared/hosted/leagueGuards.ts lockGatedWrite); the app's writes call it with the path they stand in for,
 * and the add/drop and trade block engines call it through assertTeamLockAllows.
 */
export async function teamLockRefusal(
  db: HostedDb, league: { id: string; settings?: unknown; commissionerUserId?: string | null }, team: { id: string; name: string } | null, isCommissioner: boolean, path: string, body: unknown,
  actorUserId: string | null = null,
): Promise<{ error: string; code: "team_locked" | "move_off" } | null> {
  if (!team) return null;
  const lock = teamLockOf(league.settings, team.id);
  // "Your team" for the manager's own; a commissioner acting for another team reads that team's name.
  const self = !isCommissioner || (!!actorUserId && (team as { userId?: string | null }).userId === actorUserId);
  const lockPasses = !!lock && isCommissioner && commissionerPassesLock(lock, league, actorUserId);
  // A full lock (the commissioner's or a guillotine cut) says so first; a kind of move turned off (Team Permissions,
  // Dec 12 2026) holds even where a sweep lock lets the write through.
  if (lock && !lockPasses && lock.by !== LEGALITY_LOCK_BY) return { error: teamLockMessage(team.name, lock, self), code: "team_locked" };
  const off = teamMoveOffRefusal(league, team, isCommissioner, path, body, actorUserId);
  if (off) return off;
  if (lockPasses) return null;
  // Illegal-roster enforcement: a sweep lock leaves the fixes open (drops, parking, bench moves).
  // An add through fun/roster/move is not a fix, so it stays locked.
  if (lock && lock.by === LEGALITY_LOCK_BY && sweepLockAllows(path, body)) return null;
  if (lock && lock.by === LEGALITY_LOCK_BY && await liftLegalityLockIfClean(db, league.id, team.id)) return null;
  return lock ? { error: teamLockMessage(team.name, lock, self), code: "team_locked" } : null;
}

/**
 * Team Permissions: the kind of move this write makes that the commissioner turned off for the team, as
 * a refusal, or null. A commissioner passes as they pass a lock: when they turned it off themselves or own the league.
 */
function teamMoveOffRefusal(
  league: { settings?: unknown; commissionerUserId?: string | null }, team: { id: string }, isCommissioner: boolean, path: string, body: unknown, actorUserId: string | null,
): { error: string; code: "move_off" } | null {
  const perms = teamPermissionsOf(league.settings, team.id);
  if (!perms) return null;
  if (isCommissioner && commissionerPassesLock({ at: perms.at, by: perms.by, note: null }, league, actorUserId)) return null;
  const kind = teamMovesOfWrite(path, body).find((k) => perms.off.includes(k));
  return kind ? { error: teamMoveOffMessage(kind), code: "move_off" } : null;
}

/**
 * The team-lock gate from inside an engine: the add/drop path and the trade block meet the
 * lock whichever surface reached them (website, app, Discord's /claim and /block, scheduled bots). The league's
 * settings are read fresh, since the router gate may have just lifted a stale sweep lock. Throws team_locked, or
 * move_off for a kind of move the commissioner turned off for the team (Team Permissions).
 */
export async function assertTeamLockAllows(db: HostedDb, leagueId: string, team: { id: string; name: string }, actorUserId: string | null, path: string, body: unknown): Promise<void> {
  const [full]: Pick<LeagueRow, "id" | "settings" | "commissionerUserId">[] = await db.select({ id: hostedLeagues.id, settings: hostedLeagues.settings, commissionerUserId: hostedLeagues.commissionerUserId }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  if (!full || (!teamLockOf(full.settings, team.id) && !teamPermissionsOf(full.settings, team.id))) return;
  const isCommissioner = !!actorUserId && (full.commissionerUserId === actorUserId || isCoCommissioner(full, actorUserId));
  const refused = await teamLockRefusal(db, full, team, isCommissioner, path, body, actorUserId);
  if (refused) throw new DraftEngineError(refused.code, refused.error);
}

export async function liftLegalityLockIfClean(db: HostedDb, leagueId: string, franchiseId: string, nowMs = clockNow()): Promise<boolean> {
  const full = await staleLockLeague(db, leagueId, franchiseId, nowMs);
  if (!full) return false;
  const lifted = await db.transaction(async (tx: HostedDb) => {
    const row = await lockLeagueSettings(tx, leagueId);
    const cur = { ...spreadOf(row?.settings) };
    if (fieldAt(cur.teamLocks, franchiseId, "by") !== LEGALITY_LOCK_BY) return false;
    const locks = { ...spreadOf(cur.teamLocks) };
    delete locks[franchiseId];
    await tx.update(hostedLeagues).set({ settings: { ...cur, teamLocks: locks } }).where(eq(hostedLeagues.id, leagueId));
    return true;
  });
  if (!lifted) return false;
  bumpLeague(leagueId);
  const [f]: TeamRow[] = await db.select({ id: hostedFranchises.id, name: hostedFranchises.name, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.id, franchiseId));
  if (f) await announceLegalityUnlock(db, full, f, nowMs);
  return true;
}

/** The sweep lock came off: the league chat line and the manager's notice (nightly sweep and WAIV-14 alike). */
async function announceLegalityUnlock(db: HostedDb, league: { id: string; name?: string | null }, f: { id: string; name: string; userId?: string | null }, nowMs: number) {
  await postSystemMessage(db, league.id, `${f.name}'s roster is legal again, so the lock is lifted.`).catch(() => {});
  await notifyTeamUnlocked(db, league.id, { id: f.id, name: f.name, userId: f.userId ?? null }, league.name ?? null, nowMs);
}

/**
 * "lock_team" enforcement: lock a team whose issues call for it, and lift a
 * lock the sweep set once the team is legal. A commissioner's own lock is
 * never touched. Mutates `settings.teamLocks`.
 */
async function applyTeamLocks(db: HostedDb, league: { id: string; settings: unknown; name?: string | null }, settings: { teamLocks?: unknown }, byTeam: Map<string, Issue[]>, franchises: { id: string; name: string; userId?: string | null }[], nowMs: number) {
  const locks: Record<string, unknown> = { ...spreadOf(settings.teamLocks) };
  let changed = false;
  for (const f of franchises) {
    const lockers = (byTeam.get(f.id) ?? []).filter((i) => enforcementFor(league.settings, i.code) === "lock_team");
    const current = teamLockOf(settings, f.id);
    if (lockers.length && !current) {
      locks[f.id] = { at: new Date(nowMs).toISOString(), by: LEGALITY_LOCK_BY, note: "Illegal roster" };
      changed = true;
      await postSystemMessage(db, league.id, `${f.name} is locked until its roster is legal: ${lockers.map((i) => i.text).join("; ")}. Drops and bench moves still work.`).catch(() => {});
    } else if (!lockers.length && current?.by === LEGALITY_LOCK_BY) {
      delete locks[f.id];
      changed = true;
      await announceLegalityUnlock(db, league, f, nowMs);
    }
  }
  if (changed) settings.teamLocks = locks;
}

/**
 * The league's legality as a member reads it (plan 2.5): every team's open issues with what the league does about each
 * (the stored nightly sweep, or a fresh one when it is old or `fresh` asks), my move budget, my lapsed reserve players
 * for the banner, and the season mode. The website's GET .../legality and the app's GET /legality both answer from it.
 * Off-Season Mode: roster rules are paused, so the stored sweep from the season is not shown.
 */
export async function legalityRead(db: HostedDb, league: SweepLeague & { visibility?: string | null }, who: { franchiseId: string | null; viewer: LineupViewer; fresh?: boolean }) {
  const stored = (fieldAt(league.settings, "legality") ?? null) as StoredLegality | null;
  const season = await seasonModeFor(db, league, clockNow()).catch(() => null);
  const paused = !!season && !season.rosterRulesOn;
  const fresh = !paused && (who.fresh === true || !stored?.at || Date.now() - Date.parse(stored.at) > 6 * 3_600_000);
  // Speed pass: a fresh sweep is shared by every viewer for a minute (hours in a sample league,
  // whose stored sweep is never refreshed by the nightly job) and dropped by any write to the league.
  const issues = fresh
    ? await cachedLeagueRead("legality", league.id, [etDate(clockNow())], { ttlMs: 60_000, sample: isSample(league), force: who.fresh === true }, () => sweepLeague(db, league, clockNow()))
    : paused ? [] : stored?.issues ?? [];
  const budget = who.franchiseId ? await moveBudget(db, league, who.franchiseId) : null;
  // Reserve spot rule: my players left in a reserve spot they no longer fit, with the grace deadline, for the banner.
  const reserve = who.franchiseId ? await reserveNotice(db, league, who.franchiseId).catch(() => []) : [];
  // Illegal-roster enforcement: each issue carries what the league does about it.
  const enforcement = enforcementSummary(league.settings);
  const withMode = issuesFor(rulesOf(league.settings), issues, who.viewer).map((i) => ({ ...i, enforcement: enforcementFor(league.settings, i.code) }));
  return { issues: withMode, at: fresh ? new Date().toISOString() : stored?.at ?? null, overrides: overridesOf(league), budget, enforcement, reserve, season };
}

/** One line per issue kind a league enforces beyond a notice, for the legality payload. */
export function enforcementSummary(settings: unknown): { allowIllegal: boolean; penaltyPoints: number; modes: Record<string, string>; labels: Record<string, string> } {
  const e = resolveLegalityEnforcement(settings);
  return { allowIllegal: e.allowIllegal, penaltyPoints: e.penaltyPoints, modes: e.modes, labels: ENFORCEMENT_LABELS };
}

/** Commissioner waives an issue for a team, with a reason, optionally until a date. */
export async function setOverride(db: HostedDb, leagueId: string, franchiseId: string, code: string, reason: string, actorUserId: string, untilIso: string | null, remove = false) {
  const clean = String(reason ?? "").trim();
  if (!remove && !clean) throw err("bad_request", "an override needs a reason");
  const league = await requireLeague(db, leagueId);
  const overrides = { ...overridesOf(league) };
  const key = `${franchiseId}:${code}`;
  if (remove) delete overrides[key];
  else overrides[key] = { reason: clean, by: actorUserId, at: new Date(clockNow()).toISOString(), until: untilIso ?? null };
  await db.update(hostedLeagues).set({ settings: { ...spreadOf(league.settings), legalityOverrides: overrides } }).where(eq(hostedLeagues.id, leagueId));
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: remove ? "legality_override_removed" : "legality_override", payload: { franchiseId, code, reason: clean, until: untilIso ?? null } });
  return { ok: true, overrides };
}


export interface AuditReport {
  month: string;
  totals: { adds: number; drops: number; waiverAwards: number; waiverClaims: number; tradesProposed: number; tradesExecuted: number; tradesVetoed: number; overrides: number; commissionerEdits: number };
  byTeam: { franchiseId: string; adds: number; drops: number; trades: number }[];
  actions: { action: string; n: number }[];
  overrides: { franchiseId: string | null; reason: string; at: string; action: string }[];
}

export async function auditReport(db: HostedDb, leagueId: string, month: string): Promise<AuditReport> {
  if (!/^\d{4}-\d{2}$/.test(month)) throw err("bad_request", "month must be YYYY-MM");
  const from = new Date(`${month}-01T00:00:00Z`);
  const to = new Date(from); to.setUTCMonth(to.getUTCMonth() + 1);
  const audit: AuditRow[] = await db.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, leagueId), gte(hostedLeagueAudit.createdAt, from), lte(hostedLeagueAudit.createdAt, to))).orderBy(desc(hostedLeagueAudit.createdAt));
  const trades: (typeof hostedTrades.$inferSelect)[] = await db.select().from(hostedTrades).where(and(eq(hostedTrades.leagueId, leagueId), gte(hostedTrades.createdAt, from), lte(hostedTrades.createdAt, to)));
  const claims: (typeof hostedWaiverClaims.$inferSelect)[] = await db.select().from(hostedWaiverClaims).where(and(eq(hostedWaiverClaims.leagueId, leagueId), gte(hostedWaiverClaims.createdAt, from), lte(hostedWaiverClaims.createdAt, to)));
  const byTeam = new Map<string, { adds: number; drops: number; trades: number }>();
  const bump = (fid: string | null | undefined, k: "adds" | "drops" | "trades") => { if (!fid) return; const t = byTeam.get(fid) ?? { adds: 0, drops: 0, trades: 0 }; t[k]++; byTeam.set(fid, t); };
  const actions = new Map<string, number>();
  const totals = { adds: 0, drops: 0, waiverAwards: 0, waiverClaims: claims.length, tradesProposed: trades.length, tradesExecuted: 0, tradesVetoed: 0, overrides: 0, commissionerEdits: 0 };
  const overrides: AuditReport["overrides"] = [];
  // Adds, drops and awards come from the transaction ledger once it exists (every kind writes
  // it).
  const ledgerOn = await tableExists(db, "hosted_transactions");
  if (ledgerOn) {
    const rows: TransactionRow[] = await db.select().from(hostedTransactions).where(and(eq(hostedTransactions.leagueId, leagueId), eq(hostedTransactions.status, "executed"), gte(hostedTransactions.executedAt, from), lte(hostedTransactions.executedAt, to)));
    for (const r of rows) {
      const p = spreadOf(r.payload);
      if (r.kind === "add" || r.kind === "add_drop" || r.kind === "commissioner") {
        if (p.add) { totals.adds++; bump(r.franchiseId, "adds"); }
        if (p.drop) { totals.drops++; bump(r.franchiseId, "drops"); }
        if (r.kind === "commissioner") totals.commissionerEdits++;
      } else if (r.kind === "drop") { totals.drops++; bump(r.franchiseId, "drops"); }
      else if (r.kind === "waiver") {
        if (pickedUpPlayer(r.kind, p)) { totals.waiverAwards++; totals.adds++; bump(r.franchiseId, "adds"); }
        else { totals.drops++; bump(r.franchiseId, "drops"); } // a queued drop brings nobody in
      }
    }
  }
  for (const a of audit) {
    actions.set(a.action, (actions.get(a.action) ?? 0) + 1);
    const p = spreadOf(a.payload);
    const team = p.franchiseId as string | null | undefined;
    if (a.action === "roster_move" || a.action === "roster_edit") {
      if (ledgerOn) continue;
      if (p.add) { totals.adds++; bump(team, "adds"); }
      if (p.drop) { totals.drops++; bump(team, "drops"); }
      if (a.action === "roster_edit") totals.commissionerEdits++;
    } else if (a.action === "roster_drop") { if (!ledgerOn) { totals.drops++; bump(team, "drops"); } }
    else if (a.action === "waiver_awarded") { if (!ledgerOn) { totals.waiverAwards++; totals.adds++; bump(team, "adds"); } }
    else if (a.action === "trade_executed") { totals.tradesExecuted++; for (const f of new Set<string>(((p.assets ?? []) as { from: string; to: string }[]).flatMap((x) => [x.from, x.to]))) bump(f, "trades"); }
    else if (a.action === "limit_override" || a.action === "legality_override" || a.action === "transaction_reversed" || a.action === "trade_reversed") { totals.overrides++; overrides.push({ franchiseId: team ?? null, reason: (p.reason ?? (p.notes as { join?: (by: string) => string } | null | undefined)?.join?.("; ") ?? "") as string, at: new Date(a.createdAt).toISOString(), action: a.action }); }
  }
  totals.tradesVetoed = trades.filter((t) => t.status === "vetoed").length;
  return {
    month, totals,
    byTeam: Array.from(byTeam.entries()).map(([franchiseId, t]) => ({ franchiseId, ...t })).sort((a, b) => b.adds + b.drops + b.trades - (a.adds + a.drops + a.trades)),
    actions: Array.from(actions.entries()).map(([action, n]) => ({ action, n })).sort((a, b) => b.n - a.n),
    overrides,
  };
}
