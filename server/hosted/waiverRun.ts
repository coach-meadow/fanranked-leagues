/** Running the waivers: which claims are due, who wins each player, the award and its drop, and instant adds. */
import { and, eq, lte, inArray } from "drizzle-orm";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { hostedRosters, hostedContracts } from "../../shared/models/hostedRosters";
import { hostedLeagueAudit, type HostedLeague } from "../../shared/models/hostedLeagues";
import { waiversUrl } from "@shared/hosted/transactions";
import {
resolveWaiverSettings,waiverPrice,INSTANT_NOTE,DROP_NOTE,bidProblem,nextDayAddAt,dayBoundaryRunAt,
claimPoolOf,claimSystemOf,splitSystems,rollPriority,rollsInRun,type ClaimPool,type WaiverMode,WON_NOTE,runsInLockedWeek,isQueuedNote,CLAIM_REFUSAL,
} from "@shared/hosted/waivers";
import { waiverBidsFromCapRoom } from "@shared/hosted/keeperSalaryCap";
import { teamLockOf, teamLockMessage, cantDropEntry, teamMoveOff, teamMoveOffMessage } from "@shared/hosted/leagueGuards";
import { hostedCapConfig } from "@shared/hosted/contracts";
import { addsClosedMessage } from "@shared/hosted/seasonMode";
import { resolveLegalityEnforcement, LEGALITY_LOCK_BY } from "@shared/hosted/legalityEnforcement";
import { rookieRuleOn } from "@shared/hosted/rules";
import { resolveCopies, holdState } from "@shared/hosted/playerPool";
import { resolveEnforcement, addAllowed, sheetAfterRelease, roomUnderCaps } from "@shared/hosted/capEnforcement";
import { type AddLanding, type RosterSlots, hasSlots, addLandingSlot, countsAsReserve, reserveRosterOf } from "@shared/hosted/rosterSlots";
import { groupsOf, groupOfClaim, altDropsOf, nextHonoringGroupOrder, type ClaimGroup } from "@shared/hosted/claimGroups";
import { fieldAt } from "@shared/hosted/jsonRead";
import { clearCutPenaltyOnPickup } from "./deadCapPickup";
import { recordPickupLedger } from "./keeperLedger";
import { leagueById } from "./rows";
import { activeCountOf, landingAtLimit } from "./fun/dynastyMoves";
import { DraftEngineError, err } from "./core/errors";
import { capBooksWithWins, settledPrice } from "./wonClaims";
import type { HostedDb } from "./core/db";
import { recordAcquire } from "./rosterHistory";
import { transitionByRef, updatePayloadByRef, playerNamesFor } from "./transactions";
import { etDate } from "./scoring/statSync";
import { markPickupDeal } from "./contracts";
import { recordContractEvents } from "./contractHistory";
import { assertLegalForMove, reserveBlockProblem, pickupProblem, dropAloneProblem, addKindProblem, moveBudget } from "./legality";
import { seasonModeFor } from "./seasonMode";
import { checkPool } from "./poolGate";
import { fitsOpenMinorsSpot, warmMinorsFit } from "./rosterStatus";
import { ownersOf, lockPlayerForAdd, draftHoldProblem } from "./playerCopies";
import { milbHoldProblem } from "./draftHolds";
import { rosterLimit as funRosterLimit, lockedPlayerIds, leaguePhase, rookieMoveProblem, mlbTeamMoveProblem } from "./fun/freeAgency";
import { isWeekly, weekLock } from "./weeklyRoster";
import { releasePlayer, releaseCapEffect, endedContractPayload, pickupCost, type ReleaseResult } from "./rosterEngine";
import { leagueRules } from "./eligibility";
import { isDynasty, gameFor } from "./fun/dynastyShell";
import { type ClaimRow, pruneResolvedClaimSettings, refundWonClaim } from "./waiverClaims";
import { notifyFranchise } from "./moveNotices";
import { claimMoveKinds } from "./moveGates";
import { faabInsert, bidLeftTx } from "./faab";
import { closeOffersNaming } from "./offerClosing";

/** Leagues whose waivers are being processed right now (hardening plan 1.2). */
const waiverRuns = new Set<string>();

export interface WaiverProcessResult {
  processed: number;
  /** `system`: the system that decided the claim, in a league whose free agents and waived players run on two. */
  awarded: { playerId: string; franchiseId: string; bid: number; system?: WaiverMode }[];
  invalid: number;
  /** Claims passed over because their group had already won its adds, or the team had used up its adds. */
  skipped: number;
  /** Players whose claims this run left pending until the next day boundary because a game was under way (A5, Oct 12 2026). */
  deferred?: string[];
  /** WA5: the claims themselves that wait, still pending with their group and alternate drops. */
  deferredClaimIds?: string[];
  /** LU3: claims and queued moves a locked week held for the next week's start, not decided by this run. */
  heldForWeek?: number;
  /** When the players won join their rosters, for a run in a locked week (runsInLockedWeek). Unset: they joined at the run. */
  joinsAt?: number;
  /** WA4: the priority order each pool ended the run on, after every in-run roll. runLeagueWaivers saves the rolling one. */
  priorityAfter?: Partial<Record<ClaimPool, string[]>>;
}

/**
 * A claim whose add or drop is locked when it comes up (his game today has started, or the league's fixed lock hour
 * has passed) is not awarded mid-game: it stays pending and runs again
 * after the next day boundary, the time a next-day add runs (nextDayAddAt). Once one claim on a player waits, every
 * later claim on him in the same run waits too, so a lower claim never wins him because the top one had to wait.
 */
async function deferIfLocked(tx: HostedDb, lg: HostedLeague, claim: ClaimRow, ids: (string | null | undefined)[], nowMs: number, result: WaiverProcessResult): Promise<boolean> {
  const playerId = String(claim.playerId);
  const waiting = result.deferred?.includes(playerId) ?? false;
  if (!waiting) {
    const list = ids.filter((x): x is string => !!x);
    if (!lg || list.length === 0) return false;
    const locked = await lockedPlayerIds(tx, list, nowMs, leagueRules(lg));
    if (locked.size === 0) return false;
  }
  await tx.update(hostedWaiverClaims).set({ processAfter: new Date(nextDayAddAt(nowMs)) }).where(eq(hostedWaiverClaims.id, claim.id));
  (result.deferred ??= []).push(playerId);
  (result.deferredClaimIds ??= []).push(String(claim.id));
  return true;
}

/**
 * Resolve due pending claims. In a FAAB league the winner per player is the
 * highest bid; ties break to more FAAB remaining, then earlier position in
 * `priorityOrder`. In every other mode the waiver number alone decides: the
 * team earlier in `priorityOrder` wins; FAAB left never counts. Losing claims for the same player are marked
 * lost; claims that fail at execution (player got owned, FAAB shortfall,
 * drop no longer rostered) are marked invalid with a note.
 */

async function resolve(tx: HostedDb, claim: ClaimRow, status: string, note: string | null, now: number, opts: { limit?: boolean; payload?: Record<string, unknown> } = {}) {
  await tx.update(hostedWaiverClaims)
    .set({ status, note, resolvedAt: new Date(now) })
    .where(eq(hostedWaiverClaims.id, claim.id));
  // Claim results beyond won and lost: a claim that could not run, or that its group passed on, tells its manager why.
  // A contract league whose bids come from cap room says so where the notice speaks of the bid (bidUntouchedLine).
  if (status === "invalid" || status === "skipped") await notifyFranchise(tx, claim.leagueId, claim.franchiseId, status === "invalid" ? "waiver_invalid" : "waiver_skipped",
    { playerId: claim.note === DROP_NOTE ? (claim.dropPlayerId ?? claim.playerId) : claim.playerId, dropPlayerId: claim.dropPlayerId ?? null, bid: Number(claim.bid ?? 0), reason: note, ...(opts.limit ? { limit: true } : {}), move: claim.note === DROP_NOTE ? "drop" : claim.note === INSTANT_NOTE ? "add" : "claim", url: waiversUrl(claim.leagueId),
      ...(Number(claim.bid) > 0 && waiverBidsFromCapRoom((await leagueById(tx, claim.leagueId))?.settings) ? { bidFrom: "cap_room" } : {}) }, now);
  await transitionByRef(tx, "claimId", claim.id, status === "won" ? "executed" : "rejected", {
    review: { reason: note ?? (status === "lost" ? "outbid" : null) },
    ...(opts.payload ? { payload: opts.payload } : {}),
    fallback: { leagueId: claim.leagueId, kind: "waiver", franchiseId: claim.franchiseId, payload: { franchiseId: claim.franchiseId, playerId: claim.playerId, dropPlayerId: claim.dropPlayerId ?? null, bid: Number(claim.bid), ...(opts.payload ?? {}) } },
  }, now);
}

/**
 * Alternate drops: the claim's first drop, else the first fallback in settings.claimAltDrops that is
 * still on this roster and not on the can't-drop list (nor, in `leaving`, already spoken for by a move waiting on the
 * new week). When nothing qualifies the claim keeps its first drop and the
 * checks below mark it invalid with the usual note.
 */
async function withEffectiveDrop(tx: HostedDb, lg: HostedLeague, leagueId: string, claim: ClaimRow, nowMs: number, leaving: ReadonlySet<string>): Promise<ClaimRow> {
  if (!claim.dropPlayerId) return claim;
  const alts = altDropsOf(lg?.settings, claim.id);
  if (!alts.length) return claim;
  const today = etDate(nowMs);
  for (const candidate of [String(claim.dropPlayerId), ...alts]) {
    if (cantDropEntry(lg?.settings, candidate, today) || leaving.has(candidate)) continue;
    const [row] = await tx.select({ id: hostedRosters.id }).from(hostedRosters)
      .where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.franchiseId, claim.franchiseId), eq(hostedRosters.playerId, candidate)));
    if (row) return candidate === claim.dropPlayerId ? claim : { ...claim, dropPlayerId: candidate, altDropUsed: true };
  }
  return claim;
}

/** A claim priced under the bid (Winning Bid Pays, next_bid) keeps what its team offered beside the price it paid. */
const offeredOf = (claim: ClaimRow): { offered?: number } => (claim.offeredBid != null && Number(claim.offeredBid) !== Number(claim.bid) ? { offered: Number(claim.offeredBid) } : {});

/**
 * A team's roster as it will stand at `atMs`: its rows now, less the drops and plus the adds of every move already
 * waiting for then (queued adds and drops, won claims); null reads it as it is now. `leaving`: the players those moves drop.
 */
async function rosterAt(tx: HostedDb, lg: HostedLeague, claim: ClaimRow, atMs: number | null): Promise<{ rows: { playerId: string; slot: string | null }[]; leaving: Set<string> }> {
  const now: { playerId: string; slot: string | null }[] = await tx.select({ playerId: hostedRosters.playerId, slot: hostedRosters.slot }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, claim.leagueId), eq(hostedRosters.franchiseId, claim.franchiseId)));
  if (atMs == null) return { rows: now, leaving: new Set() };
  const waiting: ClaimRow[] = ((await tx.select().from(hostedWaiverClaims).where(and(eq(hostedWaiverClaims.leagueId, claim.leagueId), eq(hostedWaiverClaims.franchiseId, claim.franchiseId), eq(hostedWaiverClaims.status, "pending"), lte(hostedWaiverClaims.processAfter, new Date(atMs))))) as ClaimRow[])
    .filter((c) => c.id !== claim.id && isQueuedNote(c.note));
  const leaving = new Set<string>(waiting.map((c) => (c.note === DROP_NOTE ? c.dropPlayerId ?? c.playerId : c.dropPlayerId)).filter((x): x is string => !!x));
  const rows = now.filter((r) => !leaving.has(r.playerId));
  // Each lands where its own award will put him, so a prospect bound for the Minors takes no active spot from the next claim.
  for (const c of waiting) if (c.note !== DROP_NOTE && !rows.some((r) => r.playerId === c.playerId)) rows.push({ playerId: c.playerId, slot: (isDynasty(lg) ? await landingAtLimit(tx, lg, rows, c.playerId, atMs) : null) ?? "bench" });
  return { rows, leaving };
}

/**
 * Award one claim inside a run's transaction: validate at processing time (player free, FAAB, roster
 * ceiling, the drop still rostered, the cap), then move the player. False when it went invalid. Shared
 * by the competitive run and by processInstantAdds.
 * `joinsAt` (runsInLockedWeek): the run is inside a locked week, so every check is made on the roster as it will stand
 * when the next week opens, the winner is settled and charged, and the claim waits as WON_NOTE for processInstantAdds to
 * move the players then. That second pass skips what the run already decided: the limits, the claim options and the bid.
 */
async function awardClaim(tx: HostedDb, lg: HostedLeague, leagueId: string, claimIn: ClaimRow, remaining: number, ceiling: number | null, nowMs: number, result: WaiverProcessResult, joinsAt: number | null = null): Promise<boolean> {
  const settled = claimIn.note === WON_NOTE;
  const waiting = joinsAt != null ? await rosterAt(tx, lg, claimIn, joinsAt) : null;
  let withDrop = await withEffectiveDrop(tx, lg, leagueId, claimIn, nowMs, waiting?.leaving ?? new Set());
  if (settled) {
    const price = await settledPrice(tx, claimIn);
    if (price !== Number(claimIn.bid)) withDrop = { ...withDrop, bid: String(price), offeredBid: Number(claimIn.bid) };
    // His drop left another way since the run (a trade): the player still joins, if there is room for him.
    if (withDrop.dropPlayerId && !(await rosterAt(tx, lg, claimIn, null)).rows.some((r) => r.playerId === withDrop.dropPlayerId)) withDrop = { ...withDrop, dropPlayerId: null };
  }
  const instant = withDrop.note === INSTANT_NOTE;
  // WA6: the bid counts only where FAAB decides the claim now; a league switched to another system since charges none.
  const ws = resolveWaiverSettings(lg?.settings, lg?.kind);
  const faab = !instant && !settled && claimSystemOf(ws, claimPoolOf(withDrop.note)) === "faab";
  const claim = faab || settled || !Number(withDrop.bid) ? withDrop : { ...withDrop, bid: "0" };
  const playerId: string = claim.playerId;
  // A game under way holds a move, not a decision whose players move next week.
  if (joinsAt == null && await deferIfLocked(tx, lg, claim, [playerId, claim.dropPlayerId], nowMs, result)) return false;
    // WA7: one add of this player at a time in this league, so two teams cannot both pass the owner check below.
    await lockPlayerForAdd(tx, leagueId, playerId);
    // Execute: validate at processing time.
    // Copies of each player: "owned" means no copy is left for this team (or it has him already).
    const owned = holdState(await ownersOf(tx, leagueId, playerId, { exceptClaimId: claim.id }), claim.franchiseId, resolveCopies(lg?.settings)) !== "open";
    // Rules added after the claim was made still hold when it runs.
    // WAIV-15: the refusal names the lock's kind (a guillotine cut, the legality sweep, the commissioner).
    { const lock = teamLockOf(lg?.settings, claim.franchiseId); if (lock) { await resolve(tx, claim, "invalid", teamLockMessage(null, lock, true), nowMs); result.invalid++; return false; } }
    // Team Permissions: a team whose adds and claims (or, for a claim with a drop, drops) the commissioner
    // turned off has the claim skipped, and the reason says so.
    { const off = teamMoveOff(lg?.settings, claim.franchiseId, claimMoveKinds({ dropPlayerId: claim.dropPlayerId })); if (off) { await resolve(tx, claim, "invalid", teamMoveOffMessage(off), nowMs); result.invalid++; return false; } }
    // Off-Season Mode: a claim made before the season ended does not run while adds are closed.
    if (lg) { const season = await seasonModeFor(tx, lg, nowMs); if (season && !season.addsOpen) { await resolve(tx, claim, "invalid", addsClosedMessage(season), nowMs); result.invalid++; return false; } }
    if (claim.dropPlayerId && cantDropEntry(lg?.settings, claim.dropPlayerId, etDate(nowMs))) { await resolve(tx, claim, "invalid", CLAIM_REFUSAL.dropCantDrop, nowMs); result.invalid++; return false; }
    // Reserve spot rule: a team with a player left in a reserve spot he no longer fits wins no claims.
    if (lg) { const rb = await reserveBlockProblem(tx, lg, claim.franchiseId, nowMs); if (rb) { await resolve(tx, claim, "invalid", rb, nowMs); result.invalid++; return false; } }
    // RO7: Block Moves on any other roster problem holds at the run too, read fresh as it is when the claim is made.
    if (lg) {
      try { await assertLegalForMove(tx, lg, claim.franchiseId, claim.dropPlayerId ? 0 : 1, nowMs); }
      catch (e) { if (!(e instanceof DraftEngineError)) throw e; await resolve(tx, claim, "invalid", e.message, nowMs); result.invalid++; return false; }
    }
    // Player pool: a pool change or a trade to the other league between claim and run.
    if (!(await checkPool(tx, lg?.settings, playerId)).ok) { await resolve(tx, claim, "invalid", CLAIM_REFUSAL.outsidePool, nowMs); result.invalid++; return false; }
    // PD2: a split league's MiLB draft still to finish holds every player its pool would offer, at the run too.
    { const milb = await milbHoldProblem(tx, leagueId, playerId); if (milb) { await resolve(tx, claim, "invalid", milb, nowMs); result.invalid++; return false; } }
    // Claim options: a player hurt since the claim, or a rule added since, is refused here. No FAAB moves.
    if (lg && !settled) { const blocked = await pickupProblem(tx, lg, claim.franchiseId, { playerId, drop: claim.dropPlayerId ?? null, kind: instant ? "free_agent" : "claim" }); if (blocked) { await resolve(tx, claim, "invalid", blocked, nowMs); result.invalid++; return false; } }
    // Every add limit, the separate free agent and claim limits and then Adds per Week and Adds per Season: a team may put
    // in more claims than it has adds left, so the run asks again, on the count this run's earlier awards have moved.
    // Skipped, as a group's extra claims are: nothing moves, so no FAAB or waiver priority is spent and the next team's
    // claim on the player is decided in its turn.
    // A player who joins next week counts against next week's limits.
    const countsAt = joinsAt ?? nowMs;
    if (lg && !settled) { const reason = await addKindProblem(tx, lg, claim.franchiseId, instant ? "free_agent" : "claim", countsAt) ?? (await moveBudget(tx, lg, claim.franchiseId, countsAt)).reason; if (reason) { await resolve(tx, claim, "skipped", reason, nowMs, { limit: true }); result.skipped++; return false; } }
    // WA6: a minimum bid raised since the claim holds at the run, as it does for a new claim.
    if (faab && !owned) { const low = bidProblem(Number(claim.bid), ws.minBid, null); if (low) { await resolve(tx, claim, "invalid", low, nowMs); result.invalid++; return false; } }
    // Bids from cap room have no waiver budget (rules v2): the bid is checked against cap room below, on the sheet after the drop.
    const byCapRoom = !!lg && waiverBidsFromCapRoom(lg.settings);
    // Winning Bid Pays (next_bid): the team must cover the bid it made, not only the lower price it pays, or a bid it
    // could never pay would beat a runner-up that can (#4252 review). The price is what is charged below.
    const offered = Number(claim.offeredBid ?? claim.bid);
    // WA6: a $0 claim always fits, even on a balance a lowered budget has put below zero.
    if (owned || (!settled && !byCapRoom && offered > 0 && offered > remaining)) {
      // PD1: a player a running draft holds says so, as the claim refusal does.
      await resolve(tx, claim, "invalid", owned ? (await draftHoldProblem(tx, leagueId, claim.franchiseId, playerId, resolveCopies(lg?.settings))) ?? CLAIM_REFUSAL.taken : CLAIM_REFUSAL.noFaab, nowMs);
      result.invalid++;
      return false;
    }
    const allowIllegal = resolveLegalityEnforcement(lg?.settings).allowIllegal;
    // The roster every check below reads: as it stands, or as it will when the new week opens.
    const mine = (waiting ?? await rosterAt(tx, lg, claim, null)).rows;
    if (ceiling != null && !claim.dropPlayerId && !allowIllegal) {
      if (mine.length >= ceiling) { await resolve(tx, claim, "invalid", CLAIM_REFUSAL.rosterFull, nowMs); result.invalid++; return false; }
    }
    // Dynasty leagues with a roster shape: the same active-roster ceiling a trade checks, so two claims
    // without a drop cannot both land on a team one spot under the limit.
    // RO2: a drop opens an active spot only when he is active; a reserve player's drop (IL, minors, taxi) opens none and
    // may take an IL replacement spot with him, so the ceiling is asked on the roster as it stands after the drop.
    // Where he lands (landingAtLimit): an open Minors spot he fits first, then the bench, then an open
    // Reserve spot, so a full active roster still takes the award into the Minors or Reserve.
    const reserve = reserveRosterOf(lg?.settings);
    const landingSlots = lg ? gameFor(lg).rosterSlots : null;
    const landingRows = mine.filter((r) => r.playerId !== claim.dropPlayerId);
    let landing: AddLanding = "bench";
    if (ceiling == null && lg && isDynasty(lg) && hasSlots(landingSlots)) {
      const dropRowNow = claim.dropPlayerId ? mine.find((r) => r.playerId === claim.dropPlayerId) : null;
      const at = await landingAtLimit(tx, lg, landingRows, playerId, nowMs);
      if (!at && !allowIllegal && (!claim.dropPlayerId || (dropRowNow && activeCountOf([dropRowNow], reserve) === 0))) { await resolve(tx, claim, "invalid", CLAIM_REFUSAL.rosterFull, nowMs); result.invalid++; return false; }
      landing = at ?? "bench";
    }
    // Rookie roster rule: an award that breaks the rookie min or max is invalid at processing time.
    if (lg && !allowIllegal && rookieRuleOn(leagueRules(lg))) {
      const problem = await rookieMoveProblem(tx, lg, mine.map((r) => r.playerId), playerId, claim.dropPlayerId ?? null, leagueRules(lg));
      if (problem) { await resolve(tx, claim, "invalid", problem, nowMs); result.invalid++; return false; }
    }
    // Max Players From One MLB Team: rosters and clubs can change between the claim and the run.
    if (lg && !allowIllegal) {
      const problem = await mlbTeamMoveProblem(tx, lg, mine.map((r) => r.playerId), playerId, claim.dropPlayerId ?? null, leagueRules(lg), nowMs);
      if (problem) { await resolve(tx, claim, "invalid", problem, nowMs); result.invalid++; return false; }
    }
    let dropRow: typeof hostedRosters.$inferSelect | null = null;
    if (claim.dropPlayerId) {
      [dropRow] = await tx
        .select()
        .from(hostedRosters)
        .where(and(
          eq(hostedRosters.leagueId, leagueId),
          eq(hostedRosters.franchiseId, claim.franchiseId),
          eq(hostedRosters.playerId, claim.dropPlayerId),
        ));
      if (!dropRow) {
        await resolve(tx, claim, "invalid", CLAIM_REFUSAL.dropGone, nowMs);
        result.invalid++;
        return false;
      }
      if (waiting?.leaving.has(claim.dropPlayerId)) { await resolve(tx, claim, "invalid", CLAIM_REFUSAL.dropLeaving, nowMs); result.invalid++; return false; }
    }
    // Cost source (plan 3.1): a cap league signs the award at the bid (FAAB source) or the undrafted default, or under
    // Salary Stays All Season at the salary he had earlier this season (rosterEngine.pickupCost).
    const capCfg = hostedCapConfig(lg?.settings);
    const cost = capCfg ? await pickupCost(tx, lg, capCfg, playerId, Number(claim.bid)) : null;
    // Hard cap (plan 3.4): an award the team cannot fit is invalid. Decided before anything moves (replay finding F7,
    // Oct 16 2026), on the sheet as it stands once the drop's contract ends and his dead money books, so a refused
    // claim leaves the roster, the contracts and the ledger exactly as they were.
    if (capCfg && cost) {
      const { contracts: contractsNow, ledger: ledgerNow } = await capBooksWithWins(tx, lg, claim.franchiseId, claim.id);
      const release = dropRow ? { playerId: String(claim.dropPlayerId), deadMoney: (await releaseCapEffect(tx, lg, dropRow, Number(lg.seasonYear))).schedule } : null;
      const sheet = sheetAfterRelease(claim.franchiseId, contractsNow, ledgerNow, capCfg, lg.seasonYear, release);
      // A salary the Active Roster Cap cannot take lands in an open Minors spot he fits, or an open Reserve spot, instead.
      const e = resolveEnforcement(lg.settings);
      if (landing === "bench" && e.mode === "hard" && sheet.active && sheet.active.room < cost.salary) {
        const minorsOk = isDynasty(lg) && await fitsOpenMinorsSpot(tx, lg, playerId, landingRows, false);
        landing = addLandingSlot({ slots: landingSlots, rows: landingRows, reserve, limitFull: false, activeFits: false, minorsOk });
      }
      const landsActive = !countsAsReserve(landing, reserve);
      // A contract league's bid is limited by cap room whatever the league does over the cap (a hard cap also refuses the salary).
      const bidOver = byCapRoom && offered > Math.max(0, landsActive ? roomUnderCaps(e, sheet, reserve) : sheet.room);
      if (bidOver || !addAllowed(e, sheet.room, cost.salary, "$", landsActive ? sheet.active : null).ok) { await resolve(tx, claim, "invalid", CLAIM_REFUSAL.overCap, nowMs); result.invalid++; return false; }
    }
    const charged = Number(claim.bid) > 0 && !byCapRoom ? Number(claim.bid) : 0;
    const season = Number(lg?.seasonYear ?? new Date(nowMs).getUTCFullYear());
    // The winning bid comes off the team's FAAB; a contract league charges none (the bid is his salary).
    const charge = async () => { if (charged > 0) await faabInsert(tx, [{ leagueId, franchiseId: claim.franchiseId, amount: -charged, entryType: "bid_win", ref: { playerId, claimId: claim.id }, season: lg?.seasonYear ?? null }]); };
    const tellWinner = (more: Record<string, unknown> = {}) => notifyFranchise(tx, leagueId, claim.franchiseId, "waiver_won",
      { playerId, bid: Number(claim.bid), ...offeredOf(claim), ...(byCapRoom ? { limit: "cap_room" } : {}), dropPlayerId: claim.dropPlayerId ?? null, altDropUsed: !!claim.altDropUsed, url: waiversUrl(leagueId), ...more }, nowMs);
    if (joinsAt != null) {
      await charge();
      await tx.update(hostedWaiverClaims).set({ note: WON_NOTE, dropPlayerId: claim.dropPlayerId ?? null, processAfter: new Date(joinsAt) }).where(eq(hostedWaiverClaims.id, claim.id));
      await updatePayloadByRef(tx, "claimId", claim.id, { dropPlayerId: claim.dropPlayerId ?? null, season, faabCharged: charged, paid: Number(claim.bid), joinsOn: etDate(joinsAt), names: await playerNamesFor(tx, [playerId, claim.dropPlayerId]) }, nowMs);
      await tellWinner({ joinsOn: etDate(joinsAt) });
      result.awarded.push({ playerId, franchiseId: claim.franchiseId, bid: Number(claim.bid) });
      result.joinsAt = joinsAt;
      return true;
    }
    // Every gate is behind us: from here the claim acts. The release's own floor gate runs before it writes.
    const released = dropRow ? await releaseForClaim(tx, lg, claim, claim.dropPlayerId!, nowMs, result) : null;
    if (dropRow && !released) return false;
    await tx.insert(hostedRosters).values({
      leagueId, franchiseId: claim.franchiseId, playerId, slot: landing, acquiredVia: instant ? "free_agent" : "waiver", acquiredAt: new Date(nowMs),
    });
    await recordAcquire(tx, { leagueId, franchiseId: claim.franchiseId, playerId, via: instant ? "free_agent" : "waiver", nowMs });
    const cleared = lg ? await clearCutPenaltyOnPickup(tx, lg, claim.franchiseId, playerId, nowMs) : [];
    if (lg) await recordPickupLedger(tx, lg, { franchiseId: claim.franchiseId, playerId, via: instant ? "fa" : "waiver", bid: Number(claim.bid), salary: cost?.salary ?? null }, nowMs);
    if (capCfg && cost) {
      await tx.insert(hostedContracts).values({ leagueId, franchiseId: claim.franchiseId, playerId, salary: String(cost.salary), years: cost.years, startSeason: lg?.seasonYear ?? new Date(nowMs).getUTCFullYear(), escalatorPct: "0" }).onConflictDoNothing();
      // Contract mode: a claim signs the 1-year in-season deal that cuts free, and the history keeps it.
      if (lg) {
        await markPickupDeal(tx, lg, claim.franchiseId, playerId);
        await recordContractEvents(tx, lg, [{ playerId, franchiseId: claim.franchiseId, event: "claimed", season: Number(lg.seasonYear), salary: cost.salary, years: cost.years, startSeason: Number(lg.seasonYear), actorUserId: "system",
          detail: { bid: Number(claim.bid), ...offeredOf(claim), ...(cleared.length ? { cleared: Math.round(cleared.reduce((n: number, x) => n + x.amount, 0) * 100) / 100 } : {}) } }], nowMs);
      }
    }
    if (!settled) await charge();
    // The ledger row keeps what a reversal needs: the drop that ran, the contract it ended and what FAAB was charged.
    // `paid`: the price itself, under the bid where Winning Bid Pays is next_bid, and in cap room too, where
    // nothing is charged to FAAB; only where a bid decided the claim. The apps print it as what the claim paid.
    await resolve(tx, claim, "won", claim.altDropUsed ? "alternate drop used" : null, nowMs, { payload: {
      dropPlayerId: claim.dropPlayerId ?? null, ...(settled ? {} : { season, faabCharged: charged }),
      ...(faab ? { paid: Number(claim.bid) } : {}),
      ...(released && released.contract ? { dropContract: endedContractPayload(released.contract, released.terms) } : {}),
    } });
    await tx.insert(hostedLeagueAudit).values({
      leagueId, actorUserId: "system", action: "waiver_awarded",
      payload: { franchiseId: claim.franchiseId, playerId, bid: Number(claim.bid), ...offeredOf(claim), dropPlayerId: claim.dropPlayerId ?? null },
      createdAt: new Date(nowMs),
    });
    if (!instant && !settled) await tellWinner();
  result.awarded.push({ playerId, franchiseId: claim.franchiseId, bid: Number(claim.bid) });
  return true;
}

/**
 * Instant adds that take effect the next day: every queued instant add whose
 * day boundary has passed, in the order the managers clicked, no bids, no competition. Runs on
 * the waiver tick for every in-season league whatever its waiver mode.
 */
/**
 * A drop inside a waiver run goes through the one release path, so it books dead money and
 * respects the floor like a manager's drop. A floor refusal marks the claim invalid with a note instead of
 * failing the whole run; the gate runs before any write, so nothing needs rolling back.
 */
async function releaseForClaim(tx: HostedDb, lg: HostedLeague, claim: ClaimRow, playerId: string, nowMs: number, result: WaiverProcessResult): Promise<ReleaseResult | false> {
  try {
    const released = await releasePlayer(tx, lg, claim.franchiseId, playerId, Number(lg.seasonYear), { nowMs });
    // The drop half of a claim (or a queued drop) closes every open offer that counted on him being here.
    await closeOffersNaming(tx, lg.id, { playerId, franchiseId: claim.franchiseId }, null, nowMs);
    return released;
  } catch (e) {
    if (!(e instanceof DraftEngineError) || e.code !== "under_floor") throw e;
    await resolve(tx, claim, "invalid", CLAIM_REFUSAL.underFloor, nowMs);
    result.invalid++;
    return false;
  }
}

/** A queued drop with no add: the player leaves at the day boundary if he is still there. */
async function runQueuedDrop(tx: HostedDb, lg: HostedLeague, claim: ClaimRow, nowMs: number, result: WaiverProcessResult): Promise<boolean> {
  const leagueId: string = lg.id;
  const playerId: string = claim.dropPlayerId ?? claim.playerId;
  const [dropRow] = await tx.select().from(hostedRosters)
    .where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.franchiseId, claim.franchiseId), eq(hostedRosters.playerId, playerId)));
  if (!dropRow) { await resolve(tx, claim, "invalid", CLAIM_REFUSAL.dropGone, nowMs); result.invalid++; return false; }
  if (await deferIfLocked(tx, lg, claim, [playerId], nowMs, result)) return false;
  // A sweep lock leaves drops open (sweepLockAllows), so a queued drop still runs under it; any other lock stops it.
  { const lock = teamLockOf(lg?.settings, claim.franchiseId); if (lock && lock.by !== LEGALITY_LOCK_BY) { await resolve(tx, claim, "invalid", teamLockMessage(null, lock, true), nowMs); result.invalid++; return false; } }
  if (teamMoveOff(lg?.settings, claim.franchiseId, ["drops"])) { await resolve(tx, claim, "invalid", teamMoveOffMessage("drops"), nowMs); result.invalid++; return false; }
  if (cantDropEntry(lg?.settings, playerId, etDate(nowMs))) { await resolve(tx, claim, "invalid", CLAIM_REFUSAL.cantDrop, nowMs); result.invalid++; return false; }
  { const rb = await reserveBlockProblem(tx, lg, claim.franchiseId, nowMs, { dropOnly: true, drops: [playerId] }); if (rb) { await resolve(tx, claim, "invalid", rb, nowMs); result.invalid++; return false; } }
  // Force a Claim for Each Drop: a rule added after the drop was queued still holds when it runs.
  { const alone = await dropAloneProblem(tx, lg, claim.franchiseId, nowMs); if (alone) { await resolve(tx, claim, "invalid", alone, nowMs); result.invalid++; return false; } }
  if (!(await releaseForClaim(tx, lg, claim, playerId, nowMs, result))) return false;
  await resolve(tx, claim, "won", "dropped", nowMs);
  await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId: "system", action: "queued_drop_run", payload: { franchiseId: claim.franchiseId, playerId }, createdAt: new Date(nowMs) });
  result.awarded.push({ playerId, franchiseId: claim.franchiseId, bid: 0 });
  return true;
}

/** Before a run opens its transaction: the MLB facts that say which of its players fit a Minors spot, so no award waits on the feed. */
async function warmDueClaims(db: HostedDb, leagueId: string, nowMs: number): Promise<void> {
  const due: { playerId: string }[] = await db.select({ playerId: hostedWaiverClaims.playerId }).from(hostedWaiverClaims)
    .where(and(eq(hostedWaiverClaims.leagueId, leagueId), eq(hostedWaiverClaims.status, "pending"), lte(hostedWaiverClaims.processAfter, new Date(nowMs))));
  if (due.length) await warmMinorsFit(db, await leagueById(db, leagueId), due.map((c) => c.playerId), 20_000);
}

export async function processInstantAdds(db: HostedDb, leagueId: string, nowMs: number): Promise<{ processed: number; awarded: number; invalid: number }> {
  await warmDueClaims(db, leagueId, nowMs);
  return await db.transaction(async (tx: HostedDb) => {
    const dueRows: ClaimRow[] = (await tx.select().from(hostedWaiverClaims)
      .where(and(eq(hostedWaiverClaims.leagueId, leagueId), eq(hostedWaiverClaims.status, "pending"), inArray(hostedWaiverClaims.note, [INSTANT_NOTE, DROP_NOTE, WON_NOTE]), lte(hostedWaiverClaims.processAfter, new Date(nowMs))))
      .for("update", { skipLocked: true }));
    if (dueRows.length === 0) return { processed: 0, awarded: 0, invalid: 0 };
    const lg = (await leagueById(tx, leagueId))!;
    // LU3: a locked week holds queued adds and drops for the next week, as it holds claims and trades.
    const { due } = await splitByWeekHold(tx, lg, dueRows, nowMs, { hold: true });
    const result: WaiverProcessResult = { processed: due.length, awarded: [], invalid: 0, skipped: 0 };
    if (due.length === 0) return { processed: 0, awarded: 0, invalid: 0 };
    // Where a won claim lands: queued drops first, for the room they make, then the won claims, whose players are paid for.
    const anyWon = due.some((c) => c.note === WON_NOTE);
    const turn = (c: ClaimRow) => (!anyWon ? 0 : c.note === DROP_NOTE ? 0 : c.note === WON_NOTE ? 1 : 2);
    due.sort((a, b) => turn(a) - turn(b) || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    const funGame = lg?.kind && lg.kind !== "dynasty" ? fieldAt(lg.settings, "game") : null;
    // The ceiling follows the calendar phase: an offseason expanded roster admits offseason claims.
    const ceiling = funGame && hasSlots(fieldAt(funGame, "rosterSlots") as RosterSlots | null | undefined) ? funRosterLimit(funGame, leagueRules(lg), leaguePhase(lg, nowMs)) : null;
    for (const claim of due) {
      if (claim.note === DROP_NOTE) { await runQueuedDrop(tx, lg, claim, nowMs, result); continue; }
      const remaining = await bidLeftTx(tx, lg, leagueId, claim.franchiseId);
      const landed = await awardClaim(tx, lg, leagueId, claim, remaining, ceiling, nowMs, result);
      if (!landed && claim.note === WON_NOTE && !result.deferredClaimIds?.includes(String(claim.id))) await refundWonClaim(tx, claim);
    }
    await pruneResolvedClaimSettings(tx, leagueId, decidedIds(due, result));
    return { processed: due.length, awarded: result.awarded.length, invalid: result.invalid };
  });
}

/** WA5: the run's claims it decided. One a live game put off is still pending and keeps its group and alternate drops. */
function decidedIds(due: ClaimRow[], result: WaiverProcessResult): string[] {
  const waiting = new Set(result.deferredClaimIds ?? []);
  return due.map((c) => String(c.id)).filter((id) => !waiting.has(id));
}

/**
 * LU3: a weekly league's rules say adds, drops and trades land the next week. While the week is locked, every due
 * claim or queued move that would land after the lock is moved to the next week's start (the first run from then
 * decides a claim), as holdForWeek parks a trade; the rest are returned to run. One already dated at the week's
 * opening (the lock, or five past midnight on its first day, whichever is later) runs, so a week that locks at
 * midnight still takes the moves it held. `hold: false` (a claim run in a league that decides claims on its Run Days,
 * runsInLockedWeek): nothing is moved; `joinsAt` says when each claim that would have been held puts its player on the
 * roster, and the run decides it now.
 */
async function splitByWeekHold(tx: HostedDb, lg: HostedLeague, due: ClaimRow[], nowMs: number, opts: { hold: boolean }): Promise<{ due: ClaimRow[]; joinsAt: Map<string, number> }> {
  const joinsAt = new Map<string, number>();
  if (!lg || !due.length || !isWeekly(lg)) return { due, joinsAt };
  const wl = await weekLock(tx, lg, nowMs);
  if (!wl.locked || !wl.effectiveAt || wl.lockAt == null || !wl.startsOn) return { due, joinsAt };
  const opensAt = Math.max(wl.lockAt, dayBoundaryRunAt(wl.startsOn));
  const held = due.filter((c) => new Date(c.processAfter).getTime() > opensAt);
  if (!held.length) return { due, joinsAt };
  if (!opts.hold) {
    for (const c of held) joinsAt.set(c.id, wl.effectiveAt);
    return { due, joinsAt };
  }
  await tx.update(hostedWaiverClaims).set({ processAfter: new Date(wl.effectiveAt) }).where(inArray(hostedWaiverClaims.id, held.map((c) => c.id)));
  return { due: due.filter((c) => !held.includes(c)), joinsAt };
}

/**
 * `priorityOrder`: one order for every claim, or one for each pool in a league whose free agents and waived players
 * run on two systems.
 */
/** The claim at its next_bid price: $1 over the best bid on the same player from another team among `rest`. */
function pricedClaim(claim: ClaimRow, rest: readonly ClaimRow[], minBid: number): ClaimRow {
  const others = rest.filter((o) => o.playerId === claim.playerId && o.franchiseId !== claim.franchiseId).map((o) => Number(o.bid) || 0);
  const price = waiverPrice(Number(claim.bid) || 0, others.length ? Math.max(...others) : null, minBid, "next_bid");
  return price === Number(claim.bid) ? claim : { ...claim, bid: String(price), offeredBid: Number(claim.bid) };
}

export async function processWaivers(
  db: HostedDb,
  leagueId: string,
  priorityOrder: string[] | Record<ClaimPool, string[]>,
  nowMs: number,
): Promise<WaiverProcessResult> {
  if (waiverRuns.has(leagueId)) throw err("busy", "Waivers are already being processed for this league");
  waiverRuns.add(leagueId);
  try {
  await warmDueClaims(db, leagueId, nowMs);
  return await db.transaction(async (tx: HostedDb) => {
    const dueRows = ((await tx
      .select()
      .from(hostedWaiverClaims)
      .where(and(
        eq(hostedWaiverClaims.leagueId, leagueId),
        eq(hostedWaiverClaims.status, "pending"),
        lte(hostedWaiverClaims.processAfter, new Date(nowMs)),
      ))
      // Hardening plan 1.2: a second run (the cron beside the commissioner's click) skips rows this one holds.
      .for("update", { skipLocked: true })) as ClaimRow[])
      // Queued instant adds belong to processInstantAdds, not to the competitive run.
      .filter((c) => !isQueuedNote(c.note));
    if (dueRows.length === 0) return { processed: 0, awarded: [], invalid: 0, skipped: 0 };
    const lg = (await leagueById(tx, leagueId))!;
    // LU3: a weekly league's locked week holds its claims for the next week, unless the league decides them on its Run Days.
    const { due, joinsAt } = await splitByWeekHold(tx, lg, dueRows, nowMs, { hold: !runsInLockedWeek(resolveWaiverSettings(lg?.settings, lg?.kind)) });
    const result: WaiverProcessResult = { processed: due.length, awarded: [], invalid: 0, skipped: 0, ...(due.length < dueRows.length ? { heldForWeek: dueRows.length - due.length } : {}) };
    if (due.length === 0) return result;
    // Fun kinds carry a roster ceiling (plan 2.2): a claim without a drop on a full roster is invalid.
    const funGame = lg?.kind && lg.kind !== "dynasty" ? fieldAt(lg.settings, "game") : null;
    // The ceiling follows the calendar phase: an offseason expanded roster admits offseason claims.
    const ceiling = funGame && hasSlots(fieldAt(funGame, "rosterSlots") as RosterSlots | null | undefined) ? funRosterLimit(funGame, leagueRules(lg), leaguePhase(lg, nowMs)) : null;
    // Hardening plan 4.5: a manager's own claims are decided in the order they set, then by age.
    const claimOrder = (fieldAt(lg?.settings, "claimOrder") ?? {}) as Record<string, string[]>;
    const rank = (c: ClaimRow) => { const i = (claimOrder[c.franchiseId] ?? []).indexOf(c.id); return i < 0 ? 999 : i; };
    const ageOf = (c: ClaimRow) => new Date(c.createdAt).getTime();
    const ws = resolveWaiverSettings(lg?.settings, lg?.kind);
    // The pools this run decides, in order. A league on one system has one pool, every claim in it,
    // decided by the waiver mode exactly as before. A league on two decides claims on waived players first, by the
    // waiver mode, then claims on free agents by the free agent system, each with its own priority order. A win in the
    // first pool is on the roster, in the FAAB balance and in the claim group's count before the second pool starts.
    const orderFor = (pool: ClaimPool): string[] => (Array.isArray(priorityOrder) ? priorityOrder : priorityOrder[pool] ?? []);
    const pools: { pool: ClaimPool; claims: ClaimRow[]; system: WaiverMode; order: string[] }[] = splitSystems(ws)
      ? (["waivers", "free_agents"] as const).map((pool) => ({ pool, claims: due.filter((c) => claimPoolOf(c.note) === pool), system: claimSystemOf(ws, pool), order: orderFor(pool) }))
      : [{ pool: "waivers", claims: due, system: ws.mode, order: orderFor("waivers") }];
    // Contingency groups: how many adds each group has won so far this run.
    const groupOf = (c: ClaimRow): ClaimGroup | null => groupOfClaim(groupsOf(lg?.settings, c.franchiseId), c.id);
    const groupWins = new Map<string, number>();
    const groupCap = (g: ClaimGroup) => Math.max(1, Math.floor(Number(g.maxAdds)) || 1);

    /**
     * The order claims are decided in. Two rules, by waiver mode.
     *
     * FAAB (the standard Fantrax, Yahoo and ESPN rule: the highest bid gets the player):
     *  1. Every due claim goes into one league-wide list: bid high to low, then FAAB left high to low (as of the
     *     run's start), then waiver priority, then the manager's own claimOrder, then age.
     *  2. Walk the list once, skipping claims already resolved. Each claim is checked at the moment it comes up,
     *     with FAAB left read fresh (earlier wins in this run have spent budget) and the roster read fresh, and is
     *     awarded if it still validates (player free, FAAB, roster room, drop or alternate drop, cap); else invalid.
     *  So a $50 bid that is a team's second choice beats another team's $5 first choice on the same player.
     *  Equal bids go by the league's Bid Tie-Breaker: more left to bid (the standard), the first claim
     *  in, or the order the run was handed (the rolling list, reverse standings or the run's random draw).
     *  Claim Groups Decide By: My Order: a claim in a group waits until the claims its manager ranked
     *  above it there are decided, and a smaller bid on the same player waits with it (nextHonoringGroupOrder).
     *
     * First come, first served: every claim in the order it was made, across the league, so a newer
     * claim never beats an older one on the same player. A team's own claim order does not count here.
     *
     * Rolling and reverse standings: priority rounds.
     *  1. Each manager's pending claims form a queue: their claimOrder first, then any unranked claims oldest first.
     *  2. A round gives every manager one turn, so a manager wins at most one player per round.
     *  3. The turns are walked by waiver priority alone, then age. A turn runs down the manager's queue until
     *     a claim wins: a claim that fails validation, waits on a live game or names a player just taken passes the turn
     *     to the next one.
     *  4. Repeat until no claim is pending.
     *
     * The order moves during the run. In a rolling pool each win drops the team to the bottom at once,
     * so its next claim in the same run is decided on the new order. A FAAB pool does the same to the priority that
     * breaks its ties (rollsInRun). Reverse standings and first come keep one order for the whole run. The order each
     * pool ends on is result.priorityAfter, which runLeagueWaivers saves as the rolling list.
     *
     * All three: on a win every other pending claim on that player is resolved "lost"; and if the claim's group
     * has now won its maxAdds, the manager's other pending claims in that group are resolved "skipped" with a note.
     * A claim from a team out of adds is "skipped" with a note when it comes up (awardClaim).
     */
    const done = new Set<string>();
    const afterWin = async (claim: ClaimRow, runMode: WaiverMode) => {
      // Everyone else who wanted this player lost him, once every copy is taken (copies of each player, Sep 26 2026).
      const copies = resolveCopies(lg?.settings);
      if (copies > 1 && (await ownersOf(tx, leagueId, claim.playerId)).length < copies) { /* a copy is left: the others are decided in their turn */ }
      else for (const other of due) {
        if (done.has(other.id) || other.playerId !== claim.playerId) continue;
        done.add(other.id);
        await resolve(tx, other, "lost", null, nowMs);
        await notifyFranchise(tx, leagueId, other.franchiseId, "waiver_lost",
          { playerId: other.playerId, bid: Number(other.bid), winningBid: Number(claim.bid), mode: runMode, url: waiversUrl(leagueId) }, nowMs);
      }
      const group = groupOf(claim);
      if (!group) return;
      // Group ids are only unique within one team's list, so the count is kept per team.
      const winKey = `${claim.franchiseId}:${group.id}`;
      const won = (groupWins.get(winKey) ?? 0) + 1;
      groupWins.set(winKey, won);
      if (won < groupCap(group)) return;
      // The group got what the manager allowed: pass on the rest of it (skipped, not lost).
      // WA5: a claim of the group a live game put off is passed on too, or it would win at a later run past the group's limit.
      const waiting = new Set(result.deferredClaimIds ?? []);
      for (const other of due) {
        if ((done.has(other.id) && !waiting.has(String(other.id))) || other.franchiseId !== claim.franchiseId || !group.claimIds.includes(other.id)) continue;
        done.add(other.id);
        if (waiting.has(String(other.id))) result.deferredClaimIds = result.deferredClaimIds!.filter((id) => id !== String(other.id));
        await resolve(tx, other, "skipped", `group${group.name ? ` ${group.name}` : ""} already won ${won} add${won === 1 ? "" : "s"}`, nowMs);
        result.skipped++;
      }
    };

    // The league keeps one stored list (settings.waiverOrder). Where both pools roll it, a rolling pool and a FAAB pool
    // whose ties go by priority, the second pool starts from the list as the first left it, and the run ends on one list.
    const rollsStoredList = (system: WaiverMode) => system === "rolling" || (system === "faab" && ws.bidTieBreak === "priority");
    let storedList: string[] | null = null;
    for (const { pool, claims, system, order } of pools) {
      // WA4: the order as it stands in the run; a win in a pool that rolls moves the team to the bottom of it.
      let live: string[] = storedList && rollsStoredList(system) ? [...storedList] : [...order];
      let prio = new Map(live.map((id, i) => [id, i]));
      const prioOf = (c: ClaimRow) => prio.get(c.franchiseId) ?? 999;
      const rolls = rollsInRun(system, ws.bidTieBreak);
      const won = async (claim: ClaimRow) => {
        if (pools.length > 1) result.awarded[result.awarded.length - 1].system = system;
        if (rolls) { live = rollPriority(live, claim.franchiseId); prio = new Map(live.map((id, i) => [id, i])); }
        await afterWin(claim, system);
      };
      if (system === "faab") {
        const startLeft = new Map<string, number>();
        // Equal bids go to the team with more left to bid as the run starts: FAAB, or a contract league's cap room.
        for (const fid of Array.from(new Set<string>(claims.map((c) => String(c.franchiseId))))) startLeft.set(fid, await bidLeftTx(tx, lg, leagueId, fid));
        // Bid Tie-Breaker: more left to bid (the standard), the claim made first, or the order the run was
        // handed (the rolling list, reverse standings or the run's random draw, waiverEngine.priorityOrderFor).
        const tieOf = (a: ClaimRow, b: ClaimRow) => ws.bidTieBreak === "budget_left" ? (startLeft.get(b.franchiseId) ?? 0) - (startLeft.get(a.franchiseId) ?? 0)
          : ws.bidTieBreak === "first_bid" ? ageOf(a) - ageOf(b) : 0;
        const byBid = (a: ClaimRow, b: ClaimRow) => Number(b.bid) - Number(a.bid)
          || tieOf(a, b)
          || prioOf(a) - prioOf(b) || rank(a) - rank(b) || ageOf(a) - ageOf(b);
        const ordered = [...claims].sort(byBid);
        // Claim Groups Decide By: My Order. A claim waits until the claims its manager ranked above it in its group are decided.
        const byRank = ws.groupOrder === "rank";
        while (ordered.length) {
          if (byRank) for (let i = ordered.length - 1; i >= 0; i--) if (done.has(ordered[i].id)) ordered.splice(i, 1);
          if (!ordered.length) break;
          const claim = byRank ? ordered.splice(nextHonoringGroupOrder(ordered, (fid) => groupsOf(lg?.settings, fid), (fid) => claimOrder[fid] ?? []), 1)[0] : ordered.shift()!;
          if (done.has(claim.id)) continue;
          done.add(claim.id);
          const leftNow = await bidLeftTx(tx, lg, leagueId, claim.franchiseId);
          // Winning Bid Pays: $1 over the next-highest bid from another team still in for this player,
          // never more than its own bid. The priced claim is what is charged, signed and told (waiverPrice).
          const priced = ws.winnerPays === "next_bid" ? pricedClaim(claim, ordered.filter((o) => !done.has(o.id)), ws.minBid) : claim;
          // WA4: a win moved the tie-break order, so the claims still to come are put back in order (the sort is stable).
          if (await awardClaim(tx, lg, leagueId, priced, leftNow, ceiling, nowMs, result, joinsAt.get(priced.id) ?? null)) { await won(priced); if (rolls) ordered.sort(byBid); }
        }
      } else if (system === "continual") {
        // First come, first served: the claim made first is decided first, whoever made it.
        for (const claim of [...claims].sort((a, b) => ageOf(a) - ageOf(b) || rank(a) - rank(b))) {
          if (done.has(claim.id)) continue;
          done.add(claim.id);
          const left = await bidLeftTx(tx, lg, leagueId, claim.franchiseId);
          if (await awardClaim(tx, lg, leagueId, claim, left, ceiling, nowMs, result, joinsAt.get(claim.id) ?? null)) await won(claim);
        }
      } else {
        const queues = new Map<string, ClaimRow[]>();
        for (const c of [...claims].sort((a, b) => rank(a) - rank(b) || ageOf(a) - ageOf(b))) {
          const q = queues.get(c.franchiseId) ?? [];
          q.push(c);
          queues.set(c.franchiseId, q);
        }
        for (let round = 0; round < claims.length; round++) {
          const heads: ClaimRow[] = [];
          for (const q of Array.from(queues.values())) {
            const h = q.find((c) => !done.has(c.id));
            if (h) heads.push(h);
          }
          if (!heads.length) break;
          // WA4: each round reads the order as earlier wins left it. A win inside the round moves only the winner, whose
          // turn this round is spent, so the rest of the round keeps its order.
          heads.sort((a, b) => prioOf(a) - prioOf(b) || ageOf(a) - ageOf(b));
          // Dec 26 2026: in a priority order (rolling, reverse standings) a team's turn is spent only by a win. A claim that
          // fails its checks, waits on a live game or names a player just taken passes the turn to the team's next claim,
          // as Yahoo and Fantrax do.
          for (const head of heads) {
            const queue = queues.get(head.franchiseId) ?? [];
            for (let claim: ClaimRow | undefined = head; claim; claim = queue.find((c) => !done.has(c.id))) {
              if (done.has(claim.id)) continue;
              done.add(claim.id);
              const left = await bidLeftTx(tx, lg, leagueId, claim.franchiseId);
              if (await awardClaim(tx, lg, leagueId, claim, left, ceiling, nowMs, result, joinsAt.get(claim.id) ?? null)) { await won(claim); break; }
            }
          }
        }
      }
      (result.priorityAfter ??= {})[pool] = live;
      if (rollsStoredList(system)) storedList = live;
    }
    await pruneResolvedClaimSettings(tx, leagueId, decidedIds(due, result), groupWins);
    return result;
  });
  } finally { waiverRuns.delete(leagueId); }

}
