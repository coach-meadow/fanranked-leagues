/**
 * Manager roster moves for Playoff Draft: add a free agent,
 * drop a player, or both in one move, with a roster-size gate and a
 * lineup lock. Pure rules live in `rosterLimit` / `moveProblem`; the db
 * work is in `managerRosterMove`.
 *
 * Lock: a player whose team's game TODAY has started (first pitch passed,
 * or the schedule says in progress / final) cannot be moved between slots
 * or dropped until tomorrow.
 */
import { tierTransactionBlock } from "@shared/hosted/playoffDraftTiers";
import { and, eq, inArray } from "drizzle-orm";
import { clockNow } from "../../lib/clock";
import { hostedFranchises, hostedLeagueAudit, hostedRosters } from "@shared/schema";
import { players } from "../../../shared/models/players";
import { draftableCount, hasSlots, type RosterSlots } from "@shared/hosted/rosterSlots";
import { type HostedDb } from "../core/db";
import { DraftEngineError } from "../core/errors";
import { etDate } from "../scoring/statSync";
import { gamesOn, isCalledOffStatus, type ScheduleGame, lockTimeFor } from "./daySchedule";
import { teamIdFor } from "./mlbTeams";
import { postSystemMessage } from "./onboarding";
import { positionLimitViolation } from "./commish";
import { recordAcquire, recordRelease } from "../rosterHistory";
import { clearCutPenaltyOnPickup } from "../deadCapPickup";
import { recordPickupLedger } from "../keeperLedger";
import { lockAtMs, dayLockMode, dayLockModeAt, fixedLockWords, resolveRules, rosterFullMessage, type LeagueRules, rosterLimitFor, rookieRuleOn, rookieMoveCountProblem } from "@shared/hosted/rules";
import { addLockedLine, dropLockedLine } from "@shared/hosted/lineupLock";
import { recordTransaction } from "../transactions";
import { resolveCalendar, phaseOn } from "@shared/hosted/calendar";
import { resolveWaiverSettings, claimRunsAt, claimPoolFor, claimSystemOf, moveTiming, nextDayAddAt, pickupWaitProblem, INSTANT_NOTE, DROP_NOTE, queuedMoveWords, pendingMovesInChat } from "@shared/hosted/waivers";
import { etDate as etDay } from "@shared/hosted/etTime";
import { submitWaiverClaim, closeOffersNaming } from "../transactionEngine";
import { pendingClaimPools, pickupClock, playersOnWaivers } from "../waiverEngine";
import { lockPlayerForAdd } from "../playerCopies";
import { draftHoldersOf, draftHeldMessage } from "../draftHolds";
import { assertMoveAllowed, dropAloneProblem } from "../legality";
import { rookieIds } from "../rosterStatus";
import { mlbTeamCountProblem, mlbTeamRuleOn } from "@shared/hosted/mlbTeamMax";
import { resolveLegalityEnforcement } from "@shared/hosted/legalityEnforcement";
import { rosterRulesPaused } from "../seasonMode";

const err = (code: string, msg: string) => new DraftEngineError(code, msg);

/** Roster ceiling: the commissioner's draftable spots, else the draft rounds. With league
 *  rules and a calendar phase, the offseason may expand it (plan 2.1). */
export function rosterLimit(game: any, rules?: LeagueRules, phase?: string | null, pastCutDown = false): number {
  const slots: RosterSlots | undefined = game?.rosterSlots;
  // Custom starting slots (#2229) are roster seats too.
  const base = hasSlots(slots) ? draftableCount(slots, Array.isArray(game?.customSlots) ? game.customSlots : []) : Math.max(1, Number(game?.rounds) || 10);
  return rules ? rosterLimitFor(base, phase, rules, pastCutDown) : base;
}

/** Is today on or after the league's cut-down day, where an expanded offseason roster ends? */
export function pastCutDownOn(league: { settings: any; seasonYear: number; mode?: string | null }, nowMs = clockNow()): boolean {
  const cal = resolveCalendar(league.settings?.calendar, league.seasonYear, (league.mode as any) === "postseason" ? "postseason" : "season");
  return !!cal.cutDown && etDate(nowMs) >= cal.cutDown;
}

/** Calendar phase for a league today. */
export function leaguePhase(league: { settings: any; seasonYear: number; mode?: string | null }, nowMs = clockNow()): string {
  const cal = resolveCalendar(league.settings?.calendar, league.seasonYear, (league.mode as any) === "postseason" ? "postseason" : "season");
  return phaseOn(cal, etDate(nowMs));
}

/** In-season adds/drops on (default) or off for this league. */
export function movesOpen(game: any): boolean {
  return (game?.moves ?? "open") !== "none";
}

const STARTED_RE = /in progress|final|game over|completed|suspended|manager challenge|umpire review|instant replay/i;

/**
 * Teams whose game on the day has begun: its start time passed, or the feed says it started. A game MLB has not
 * timed yet (start_utc null, e.g. the Division Series before times post) locks at noon ET on its date, the same
 * fallback One and Done picks use (dailyPicks.lockTimeFor), so it never stays open all day.
 */
export function startedTeams(games: (Pick<ScheduleGame, "startUtc" | "gameDate" | "homeTeamId" | "awayTeamId"> & { status?: string | null })[], nowMs: number): Map<number, boolean> {
  const started = new Map<number, boolean>();
  for (const g of games) {
    // A postponed or cancelled game never begins.
    if (isCalledOffStatus(g.status)) continue;
    if (gameBegun(g, nowMs)) { started.set(g.homeTeamId, true); started.set(g.awayTeamId, true); }
  }
  return started;
}

/** Has this game begun: its start time passed (noon ET for a game MLB has not timed), or the feed says it started. */
export function gameBegun(g: Pick<ScheduleGame, "startUtc" | "gameDate"> & { status?: string | null }, nowMs: number): boolean {
  return lockTimeFor(g).getTime() <= nowMs || STARTED_RE.test(String(g.status ?? ""));
}

/**
 * Which of these players are locked right now, by today's own lock (rules.ts dayLockMode). First pitch by default: a
 * player whose team's game today has begun. With a fixed lock hour in the
 * league rules (plan 1.3), every slot locks at that Eastern time, and a player whose game begins sooner at his first
 * pitch (RS-07). In a daily league whose First Pitch Locks is
 * everyone at the day's first game, every player locks once any game today has begun.
 *
 * This is the day's lock, the one every add, drop, claim, trade and day snapshot asks ("is his game under way?"). A
 * lineup move asks server/hosted/weeklyRoster.ts lineupLockRead, which adds the week's lock on top of it.
 */
export async function lockedPlayerIds(db: HostedDb, playerIds: string[], nowMs = clockNow(), rules?: LeagueRules): Promise<Set<string>> {
  const out = new Set<string>();
  if (playerIds.length === 0) return out;
  const today = etDate(nowMs);
  const mode = rules ? dayLockMode(rules, today) : "player";
  // Per-day lock times: today's own lock when the league sets one for this weekday. Before that hour a
  // player whose game has begun is locked already (RS-07), so it reads on as a first pitch lock.
  if (rules && mode === "time") {
    const at = lockAtMs(rules, today, null);
    if (at != null && nowMs >= at) { for (const id of playerIds) out.add(id); return out; }
  }
  const started = startedTeams(await gamesOn(db, today), nowMs);
  if (started.size === 0) return out;
  if (mode === "first_game") { for (const id of playerIds) out.add(id); return out; }
  const rows = await (db as any).select({ id: players.id, team: players.team }).from(players).where(inArray(players.id, playerIds));
  for (const r of rows) { const tid = teamIdFor(r.team ?? ""); if (tid != null && started.get(tid)) out.add(r.id); }
  return out;
}

export interface MoveCheck {
  count: number;      // roster size now
  max: number;        // ceiling
  after: number;      // roster size if the move goes through
  problem: string | null;
}

/** Pure gate: does this add/drop fit the roster ceiling? */
export function moveProblem(count: number, max: number, add: boolean, drop: boolean): MoveCheck {
  const after = count + (add ? 1 : 0) - (drop ? 1 : 0);
  let problem: string | null = null;
  if (add && after > max) problem = rosterFullMessage(count, max);
  return { count, max, after, problem };
}

/**
 * Rookie roster rule: the refusal for an add and/or drop
 * against the league's rookie min and max, or null. Counts every roster row.
 */
export async function rookieMoveProblem(db: HostedDb, league: { id: string; settings: any; name?: string }, rosterIds: string[], add: string | null, drop: string | null, rules: LeagueRules): Promise<string | null> {
  if (!rookieRuleOn(rules)) return null;
  const rookies = await rookieIds(db, league, Array.from(new Set([...rosterIds, ...(add ? [add] : [])])));
  return rookieMoveCountProblem(rules, rosterIds, rookies, add, drop);
}

/** Each player's MLB club as the players table stores it. */
export async function clubsOf(db: HostedDb, ids: string[]): Promise<Map<string, string | null>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (!unique.length) return new Map();
  const rows: { id: string; team: string | null }[] = await (db as any).select({ id: players.id, team: players.team }).from(players).where(inArray(players.id, unique));
  return new Map(rows.map((r) => [r.id, r.team]));
}

/** Does Max Players From One MLB Team stop a move right now? Not when the league allows illegal moves, and not while Off-Season Mode pauses roster rules. */
export async function mlbTeamGateOn(db: HostedDb, league: { settings: any }, rules: LeagueRules, nowMs = clockNow()): Promise<boolean> {
  if (!mlbTeamRuleOn(rules) || resolveLegalityEnforcement(league.settings).allowIllegal) return false;
  return !(await rosterRulesPaused(db, league as any, nowMs));
}

/**
 * Max Players From One MLB Team: the refusal for an add and/or drop, or null. Every roster row counts. A
 * move that adds nobody never trips it, so a team a real MLB trade put over can always drop its way back.
 */
export async function mlbTeamMoveProblem(db: HostedDb, league: { settings: any }, rosterIds: string[], add: string | null, drop: string | null, rules: LeagueRules, nowMs = clockNow()): Promise<string | null> {
  if (!add || rosterIds.includes(add) || !(await mlbTeamGateOn(db, league, rules, nowMs))) return null;
  const clubs = await clubsOf(db, [...rosterIds, add]);
  const clubOf = (id: string) => clubs.get(id) ?? null;
  return mlbTeamCountProblem(rules, rosterIds.filter((id) => id !== drop).concat(add).map(clubOf), rosterIds.map(clubOf));
}

export const ROSTER_CHANGED = "Your roster changed while this move was going through. Try it again.";

/** Did the team's roster rows change between the read the move's checks ran on and the read under the team's lock? */
export function rosterChanged(checkedRowIds: string[], nowRowIds: string[]): boolean {
  if (checkedRowIds.length !== nowRowIds.length) return true;
  const now = new Set(nowRowIds.map(String));
  return checkedRowIds.some((id) => !now.has(String(id)));
}

/** `effective: "tomorrow"` queues the move for the day boundary, which lets a player whose game has started be dropped today. */
export interface ManagerMove { add?: string | null; drop?: string | null; bid?: number | null; effective?: "now" | "tomorrow" | null }

export async function managerRosterMove(
  db: HostedDb,
  league: { id: string; name: string; state: string; kind?: string | null; settings: any; seasonYear?: number; mode?: string | null },
  franchise: { id: string; name: string },
  actorUserId: string,
  move: ManagerMove,
  opts: { nowMs?: number; isCommissioner?: boolean; overrideReason?: string | null } = {},
) {
  const game = league.settings?.game ?? {};
  if (league.kind !== "playoff_draft") throw err("invalid", "This format has no roster moves");
  if (league.state !== "in_season") throw err("bad_state", "Roster moves open once the draft is complete");
  const tierBlock = tierTransactionBlock(league.kind, game, "moves");
  if (tierBlock) throw err("invalid", tierBlock);
  if (!movesOpen(game)) throw err("invalid", "The commissioner has turned in-season moves off");
  const add = move.add ? String(move.add) : null;
  const drop = move.drop ? String(move.drop) : null;
  if (!add && !drop) throw err("invalid", "Nothing to do");
  if (add && drop && add === drop) throw err("invalid", "That is the same player");

  const roster = await (db as any).select({ id: hostedRosters.id, playerId: hostedRosters.playerId }).from(hostedRosters)
    .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchise.id)));
  const rosterIds: string[] = roster.map((r: any) => r.playerId);
  const nowMs = opts.nowMs ?? clockNow();
  const rules = resolveRules(league.settings?.rules);
  // When does this move happen? See moveTiming. Only a move that happens now needs
  // today's lineup lock; a drop that runs later is always allowed.
  const ws = resolveWaiverSettings(league.settings, league.kind);
  const held = add ? await playersOnWaivers(db, league, nowMs) : new Map<string, number>();
  // Open pickups after the run: the clock that says whether free agents are first come right now.
  const clock = add && !opts.isCommissioner ? await pickupClock(db, league, nowMs) : null;
  if (add && clock) { const wait = pickupWaitProblem(ws, { heldUntilMs: held.get(add) }, clock); if (wait) throw err("run_pending", wait); }
  // WA1: a player with claims a run has still to decide stays a claim until that run, though his hold has cleared.
  const pendingPool = add && !opts.isCommissioner && !held.has(add) ? (await pendingClaimPools(db, league, [add], franchise.id)).get(add) ?? null : null;
  const timing = moveTiming(ws, { add, held: !!add && (held.has(add) || !!pendingPool), effective: move.effective, isCommissioner: opts.isCommissioner, clock });
  const isClaim = timing === "claim";
  const deferred = timing === "deferred";
  const immediate = timing === "now";

  if (drop) {
    if (!rosterIds.includes(drop)) throw err("not_found", "That player is not on your roster");
    if (!add && !opts.isCommissioner) { const alone = await dropAloneProblem(db, league, franchise.id, nowMs); if (alone) throw err("drop_alone", alone); }
    if (immediate) {
      const locked = await lockedPlayerIds(db, [drop], nowMs, rules);
      if (locked.has(drop)) throw err("locked", dropLockedLine(dayLockModeAt(rules, etDate(nowMs), nowMs), null, { at: fixedLockWords(rules, etDate(nowMs)) }));
    }
  }
  const facts = await (db as any).select({ id: players.id, name: players.name, team: players.team, positions: players.positions }).from(players)
    .where(inArray(players.id, [...rosterIds, add, drop].filter(Boolean) as string[]));
  const byId = new Map<string, any>(facts.map((f: any) => [f.id, f]));
  if (add) {
    const p = byId.get(add);
    if (!p) throw err("not_found", "Player not found");
    const field = new Set<number>((game.teamIds ?? []).map(Number));
    if (field.size && !field.has(teamIdFor(p.team ?? "") ?? -1)) throw err("invalid", `${p.name} is not on a playoff team`);
    const taken = await (db as any).select({ franchiseId: hostedRosters.franchiseId }).from(hostedRosters)
      .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, add)));
    if (taken.length) throw err("conflict", `${p.name} is already on a roster in this league`);
    // Same lock as moves and drops: once today's game has begun, the player
    // stays in the pool until tomorrow. A move that runs later does not care.
    if (immediate) {
      const addLocked = await lockedPlayerIds(db, [add], nowMs, rules);
      if (addLocked.has(add)) throw err("locked", addLockedLine(dayLockModeAt(rules, etDate(nowMs), nowMs), p.name, { at: fixedLockWords(rules, etDate(nowMs)) }));
    }
    const limits = game.positionLimits;
    if (limits) {
      const rest = rosterIds.filter((id) => id !== drop).map((id) => byId.get(id)?.positions ?? []);
      const v = positionLimitViolation(rest, p.positions ?? [], limits);
      if (v) throw err("invalid", v);
    }
  }
  const check = moveProblem(rosterIds.length, rosterLimit(game, rules, leaguePhase(league as any, nowMs), pastCutDownOn(league as any, nowMs)), !!add, !!drop);
  // Illegal-roster enforcement: a league that allows illegal rosters lets the move through and enforces later.
  const allowIllegal = resolveLegalityEnforcement(league.settings).allowIllegal;
  if (check.problem && !allowIllegal) throw err("full", check.problem);
  // Rookie roster rule: the roster after the move must fit the min and max.
  if (!allowIllegal) {
    const p = await rookieMoveProblem(db, league, rosterIds, add, drop, rules);
    if (p) throw err("rookies", p);
    const club = await mlbTeamMoveProblem(db, league, rosterIds, add, drop, rules, nowMs);
    if (club) throw err("mlb_team", club);
  }
  // Transaction limits (plan 2.5): adds count; drops are free.
  if (add) await assertMoveAllowed(db, { id: league.id, settings: league.settings, seasonYear: league.seasonYear ?? new Date(nowMs).getUTCFullYear(), mode: league.mode, kind: league.kind }, franchise.id, { nowMs, isCommissioner: opts.isCommissioner, actorUserId, overrideReason: opts.overrideReason ?? null, pickup: { playerId: add, drop, kind: isClaim ? "claim" : "free_agent" } });

  // Deferred: the move is real now but runs after midnight Eastern, queued in submission
  // order with no bid and no competition (processInstantAdds). The drop goes at that time too, so a player
  // whose game has started can be dropped today. A drop with no add queues on its own row.
  if (deferred) {
    const at = nextDayAddAt(nowMs);
    const claim = add
      ? await submitWaiverClaim(db, { leagueId: league.id, franchiseId: franchise.id, playerId: add, dropPlayerId: drop ?? undefined, bid: 0, processAfterMs: at, note: INSTANT_NOTE })
      : await submitWaiverClaim(db, { leagueId: league.id, franchiseId: franchise.id, playerId: drop!, dropPlayerId: drop!, bid: 0, processAfterMs: at, note: DROP_NOTE });
    const what = queuedMoveWords(add ? byId.get(add)?.name ?? "a player" : null, drop ? byId.get(drop)?.name ?? "a player" : null);
    if (pendingMovesInChat(ws)) await postSystemMessage(db, league.id, `${franchise.name} ${what}; the move takes effect ${etDay(at)}.`).catch(() => {});
    return { claimed: true, instant: true, joinsOn: etDay(at), claimId: claim.id, processAt: new Date(at).toISOString(), added: null, dropped: null, count: check.count, max: check.max };
  }
  // Waivers (plan 2.2): with a claim mode, or a player still on post-drop
  // waivers, an add becomes a claim that the scheduled run decides.
  if (add && !opts.isCommissioner) {
    const onWaivers = isClaim;
    if (onWaivers) {
      // SCV pass 2: scheduled modes process at their run; first come, first served processes when the hold clears.
      // A held player waits for the hold in a scheduled mode too: the first run after it clears.
      // WA8: the claim stores that run, as a season league's does; a run due since a quiet run day must not take it early.
      const at = claimRunsAt(ws, nowMs, held.get(add));
      const pool = pendingPool ?? claimPoolFor(held.get(add), nowMs);
      const claim = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: franchise.id, playerId: add, dropPlayerId: drop ?? undefined, bid: claimSystemOf(ws, pool) === "faab" ? Number(move.bid ?? 0) : 0, processAfterMs: at ?? nowMs, pool });
      if (pendingMovesInChat(ws)) await postSystemMessage(db, league.id, `${franchise.name} put in a claim for ${byId.get(add)?.name ?? "a player"}.`).catch(() => {});
      return { claimed: true, claimId: claim.id, processAt: at ? new Date(at).toISOString() : null, added: null, dropped: null, count: check.count, max: check.max };
    }
  }

  await (db as any).transaction(async (tx: any) => {
    // One move per team at a time: under the team's row lock the roster is read again, and a roster that changed
    // since the checks above ran (a second move sent at the same moment) refuses this one, so no limit is passed
    // on a stale read. The lock comes before the player's add lock.
    await tx.select({ id: hostedFranchises.id }).from(hostedFranchises).where(eq(hostedFranchises.id, franchise.id)).for("update");
    const rosterNow = await tx.select({ id: hostedRosters.id }).from(hostedRosters)
      .where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchise.id)));
    if (rosterChanged(roster.map((r: any) => r.id), rosterNow.map((r: any) => r.id))) throw err("conflict", ROSTER_CHANGED);
    if (drop) {
      const dropped = await tx.delete(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchise.id), eq(hostedRosters.playerId, drop))).returning({ id: hostedRosters.id });
      if (!dropped.length) throw err("conflict", ROSTER_CHANGED);
      await recordRelease(tx, { leagueId: league.id, playerId: drop, nowMs });
      // Trade engine plan 1.5: open offers that named him close.
      await closeOffersNaming(tx, league.id, { playerId: drop, franchiseId: franchise.id }, null, nowMs);
    }
    if (add) {
      // WA7: asked again under the player's add lock, so two teams adding him at the same moment cannot both get him.
      await lockPlayerForAdd(tx, league.id, add);
      const takenNow = await tx.select({ id: hostedRosters.id }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.playerId, add)));
      if (takenNow.length) throw err("conflict", `${byId.get(add)?.name ?? "That player"} is already on a roster in this league`);
      // PD1: a player picked in a draft still running (a Long Ball supplemental draft) is that team's once it ends.
      const drafted = await draftHoldersOf(tx, league.id, add);
      if (drafted.length) throw err("conflict", draftHeldMessage(byId.get(add)?.name, drafted.includes(franchise.id)));
      await tx.insert(hostedRosters).values({ leagueId: league.id, franchiseId: franchise.id, playerId: add, slot: "auto", acquiredVia: opts.isCommissioner ? "commissioner" : "free_agent", acquiredAt: new Date(nowMs) });
      await recordAcquire(tx, { leagueId: league.id, franchiseId: franchise.id, playerId: add, via: opts.isCommissioner ? "commissioner" : "free_agent", nowMs });
      await clearCutPenaltyOnPickup(tx, league, franchise.id, add, nowMs);
      await recordPickupLedger(tx, league, { franchiseId: franchise.id, playerId: add, via: "fa" }, nowMs);
    }
    const names = { ...(add ? { [add]: byId.get(add)?.name } : {}), ...(drop ? { [drop]: byId.get(drop)?.name } : {}) };
    await tx.insert(hostedLeagueAudit).values({
      leagueId: league.id, actorUserId, action: "roster_move",
      payload: { franchiseId: franchise.id, franchiseName: franchise.name, add, drop, names },
      createdAt: new Date(nowMs),
    });
    await recordTransaction(tx, {
      leagueId: league.id, kind: opts.isCommissioner ? "commissioner" : add && drop ? "add_drop" : add ? "add" : "drop",
      franchiseId: franchise.id, actorUserId, payload: { franchiseId: franchise.id, add, drop, slot: "auto", names }, nowMs,
    });
  });
  const parts = [add ? `added ${byId.get(add)?.name ?? add}` : null, drop ? `dropped ${byId.get(drop)?.name ?? drop}` : null].filter(Boolean);
  await postSystemMessage(db, league.id, `${franchise.name} ${parts.join(" and ")}.`).catch(() => {});
  return { added: add, dropped: drop, count: check.after, max: check.max };
}
