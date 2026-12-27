/**
 * One dynasty add/drop path for the roster route and the Discord
 * /claim flow. The rules the route grew over September all live here: the
 * can't-drop list, post-drop waivers, claim modes, the weekly lock, the move
 * guard, and the paired drop-then-add write. Throws DraftEngineError with a
 * readable message; callers turn that into a 409 or a Discord line.
 */
import { resolveWaiverSettings, claimRunsAt, claimDecidesAt, claimWeekFloor, claimPoolFor, claimSystemOf, deferredMoveAt, pickupWaitProblem, weekMoveTiming } from "../../../shared/hosted/waivers";
import { clockNow } from "../../lib/clock";
import { type HostedDb } from "../core/db";
import { DraftEngineError } from "../core/errors";
import { pendingClaimPools, pickupClock, playersOnWaivers } from "../waiverEngine";
import { closeOffersNaming, submitWaiverClaim } from "../transactionEngine";
import { checkDynastyMove, queueDynastyMove } from "./dynastyMoves";
import { weekLock } from "../weeklyRoster";
import { warmMinorsFit } from "../rosterStatus";
import { addPlayer as addDynastyPlayer, dropPlayer as dropDynastyPlayer, lockTeamRoster } from "../rosterEngine";
import { assertReserveSpotsClear, assertTeamLockAllows } from "../legality";
import { assertDropAllowed } from "../dropRules";

export type MoveResult =
  | { ok: true; claimed: true; claimId: string; processAt: string | null }
  | { ok: true; queued: true; body: any }
  | { ok: true; added: string | null; dropped: string | null; deadCap: number; /** Where the added player landed ("bench"), for the receipt. */ addedSlot: string | null };

export interface MoveInput { add: string | null; drop: string | null; bid?: number | null; effective?: any; /** Fallback drops for a claim (the Waivers claim sheet), tried in order when the first drop is gone by the run. */ altDrops?: string[] }

/**
 * When a season league's move would happen (waivers.ts weekMoveTiming), with what that read on: the league's waiver
 * settings, who is on waivers, the pool of claims already waiting on the add (WA1), the week's lock and the open pickups
 * clock. The move itself and every surface that describes one before it is made (Discord's /claim card) read it here.
 */
export async function moveTimingRead(db: HostedDb, league: any, franchiseId: string, m: { add: string | null; effective?: any; byCommissioner: boolean }) {
  const { add, byCommissioner } = m;
  const ws = resolveWaiverSettings(league.settings, "dynasty");
  const held = add && !byCommissioner ? await playersOnWaivers(db, league, clockNow()) : new Map<string, number>();
  // WA1: a player with claims a run has still to decide stays a claim until that run, though his hold has cleared.
  const pendingPool = add && !byCommissioner && !held.has(add) ? (await pendingClaimPools(db, league, [add], franchiseId)).get(add) ?? null : null;
  const wlMove = await weekLock(db, league, clockNow());
  // Open pickups after the run: the clock that says whether free agents are first come right now.
  const clock = add && !byCommissioner ? await pickupClock(db, league, clockNow()) : null;
  const timing = weekMoveTiming(ws, wlMove, { add, held: !!add && (held.has(add) || !!pendingPool), effective: m.effective, isCommissioner: byCommissioner, clock });
  // A claim's run: the first after his hold clears. LU5: a claim made in a locked week waits for the next week's start; a
  // league that names its Run Days decides it at its own run, and the winner joins when the next week opens (claimWeekFloor).
  let claimAt: number | null = null;
  if (add && timing === "claim") {
    claimAt = claimRunsAt(ws, clockNow(), held.get(add));
    const floor = claimWeekFloor(ws, wlMove);
    if (floor != null) claimAt = Math.max(claimAt ?? clockNow(), floor);
  }
  return { ws, held, pendingPool, wlMove, clock, timing, claimAt };
}

export async function dynastyRosterMove(db: HostedDb, league: any, fr: { id: string; name: string }, actorUserId: string, input: MoveInput, opts: { byCommissioner: boolean }): Promise<MoveResult> {
  const add = input.add ? String(input.add) : null;
  const drop = input.drop ? String(input.drop) : null;
  const byCommissioner = !!opts.byCommissioner;
  // Team locks: checked here as well as at the router, so Discord's /claim meets them too.
  // The commissioner working on another team's roster is not held by that team's lock.
  if (!byCommissioner && (add || drop)) await assertTeamLockAllows(db, league.id, fr, actorUserId, `/api/hosted/leagues/${league.id}/fun/roster/move`, { add, drop });
  // A manager's drop meets the drop gates (server/hosted/dropRules.ts): best ball, the can't-drop list, the reserve spot
  // rule and, for a drop on its own, the drop-alone rule. Adds close through assertMoveAllowed.
  // Reserve spot rule: a player left in a reserve spot he no longer fits pauses adds, drops and claims;
  // dropping him, or dropping to make room for him, still works. Every timing path (now, claim, next day) starts here.
  if (drop && !byCommissioner) await assertDropAllowed(db, league, fr.id, drop, { reserve: { dropOnly: !add, drops: [drop] }, skip: { alone: !!add } });
  else if (add && !byCommissioner) await assertReserveSpotsClear(db, league, fr.id, clockNow(), { dropOnly: false, drops: [] });
  const { ws, held, pendingPool, wlMove, clock, timing, claimAt: at } = await moveTimingRead(db, league, fr.id, { add, effective: input.effective, byCommissioner });
  if (add && clock) { const wait = pickupWaitProblem(ws, { heldUntilMs: held.get(add) }, clock); if (wait) throw new DraftEngineError("run_pending", wait); }
  if (add && timing === "claim") {
    // A claim on a free agent goes by the free agent system, one on a player on waivers by the waiver mode, one beside
    // claims still waiting on him by theirs.
    const pool = pendingPool ?? claimPoolFor(held.get(add), clockNow());
    const claim = await submitWaiverClaim(db, { leagueId: league.id, franchiseId: fr.id, playerId: add, dropPlayerId: drop ?? undefined, altDropPlayerIds: drop ? input.altDrops : undefined, bid: claimSystemOf(ws, pool) === "faab" ? Number(input.bid ?? 0) : 0, processAfterMs: at ?? undefined, byCommissioner, pool });
    const decides = at != null ? claimDecidesAt(ws, { processAfterMs: at }) : null;
    return { ok: true, claimed: true, claimId: claim.id, processAt: decides ? new Date(decides).toISOString() : null };
  }
  if (!add && !drop) throw new DraftEngineError("bad_request", "Nothing to do");
  if (timing === "deferred") {
    const nowMs = clockNow();
    const q = await queueDynastyMove(db, league, { id: fr.id, name: fr.name }, { add, drop }, nowMs, { processAfterMs: deferredMoveAt(wlMove, nowMs) });
    if (q.problem) throw new DraftEngineError("bad_state", q.problem);
    return { ok: true, queued: true, body: q.body };
  }
  let dropped: any = null;
  let added: any = null;
  if (add) await warmMinorsFit(db, league, [add]);
  await (db as any).transaction(async (tx: any) => {
    // One move per team at a time: the move guard (the roster limit among it) reads the
    // roster under the team's lock, so two moves sent together cannot both pass it on the same roster.
    await lockTeamRoster(tx, league.id, fr.id);
    const guard = await checkDynastyMove(tx, league, fr.id, { add, drop, nowMs: clockNow() });
    if (guard.problem) throw new DraftEngineError(guard.code ?? "bad_state", guard.problem);
    if (drop) {
      dropped = await dropDynastyPlayer(tx, league.id, fr.id, drop, league.seasonYear, actorUserId);
      // Open offers that counted on him close with the drop, as the direct drop route always did (WA9 sends it here).
      await closeOffersNaming(tx, league.id, { playerId: drop, franchiseId: fr.id }, null, clockNow());
    }
    // A manager's add at once has no bid (no run decided it), so a bid the request carries never prices his contract; a
    // commissioner seating a player for a team may name one.
    if (add) added = await addDynastyPlayer(tx, league.id, fr.id, add, { season: league.seasonYear, via: "free_agent", bid: byCommissioner && input.bid != null ? Number(input.bid) : null, byCommissioner, drop });
  });
  return { ok: true, added: add, dropped: drop, deadCap: dropped?.deadCap ?? 0, addedSlot: added?.slot ?? null };
}
