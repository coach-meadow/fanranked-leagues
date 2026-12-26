/** Waiver claims as a manager makes them: submit, edit and cancel, with the checks a claim passes first. */
import { and, eq, inArray } from "drizzle-orm";
import { tierTransactionBlock } from "@shared/hosted/playoffDraftTiers";
import { hostedWaiverClaims } from "../../shared/models/hostedTransactions";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedLeagues, hostedLeagueAudit, hostedFranchises, type HostedLeague } from "../../shared/models/hostedLeagues";
import {
resolveWaiverSettings,INSTANT_NOTE,DROP_NOTE,FREE_AGENT_NOTE,CLAIM_CANCELLED,queuedMoveWords,
queuedMoveCancelLine,pendingMovesInChat,bidProblem,claimPoolOf,claimRowNote,claimSystemOf,isQueuedNote,
type ClaimPool,WON_NOTE,WON_CLAIM_LOCKED,runsInLockedWeek,PENDING_MOVE_EXISTS,
} from "@shared/hosted/waivers";
import { waiverBidsFromCapRoom } from "@shared/hosted/keeperSalaryCap";
import { longestHoldDays } from "@shared/hosted/guillotine";
import { teamMoveOff, teamMoveOffMessage } from "@shared/hosted/leagueGuards";
import { resolveRules } from "@shared/hosted/rules";
import { resolveCopies, holdState, holdProblemMessage } from "@shared/hosted/playerPool";
import { altDropsOf, pruneClaimSettings, MAX_ALT_DROPS } from "@shared/hosted/claimGroups";
import { fieldAt, spreadOf } from "@shared/hosted/jsonRead";
import { clockNow } from "../lib/clock";
import { leagueById, leagueSettingsOf, lockLeagueSettings, teamPlayerIdsOf } from "./rows";
import { err } from "./core/errors";
import type { HostedDb } from "./core/db";
import { recordTransaction, transitionByRef, updatePayloadByRef, playerNamesFor, findByRef } from "./transactions";
import { assertMoveAllowed, assertReserveSpotsClear, dropAloneProblem } from "./legality";
import { assertInPool } from "./poolGate";
import { ownersOf, draftHoldProblem } from "./playerCopies";
import { milbHoldProblem } from "./draftHolds";
import { mlbTeamMoveProblem } from "./fun/freeAgency";
import { postSystemMessage } from "./fun/onboarding";
import { assertTeamsUnlocked, claimMoveKinds, assertDroppable } from "./moveGates";
import { capRoomForBid, faabInsert, faabRemainingTx } from "./faab";
import { isWeekly, weekLock } from "./weeklyRoster";

/** A claim as a run carries it: the stored row, with the alternate drop it fell back to and the bid its team offered where the run set them. */
export type ClaimRow = typeof hostedWaiverClaims.$inferSelect & { altDropUsed?: boolean; offeredBid?: number };

/** What a claim carries. `note` = INSTANT_NOTE queues an instant add that takes effect the next day: no
 *  bid, no competition, processed in submission order at the day boundary by processInstantAdds.
 *  `altDropPlayerIds`: fallback drops tried in order when the first drop is gone by run time.
 *  `pool`: the claim is on a free agent or on a player on waivers (waivers.claimPoolFor), which picks the
 *  system that decides it in a league on two systems. Left out, the waiver mode decides, as it always did.
 */
export interface ClaimInput { leagueId: string; franchiseId: string; playerId: string; dropPlayerId?: string; altDropPlayerIds?: string[]; bid: number; processAfterMs?: number; note?: string; byCommissioner?: boolean; pool?: ClaimPool }

/**
 * Every rule a claim meets to sit pending. A new claim and an edited one both run it (claims management, Oct 10 2026),
 * so an edited bid or drop is held to exactly what a fresh claim is. Returns the bid to store and the alternate drops.
 */
async function checkClaim(tx: HostedDb, input: ClaimInput): Promise<{ bid: number; alts: string[]; note: string | null }> {
  const dropOnly = input.note === DROP_NOTE;
  const instant = input.note === INSTANT_NOTE || dropOnly;
  if (!Number.isFinite(Number(input.bid)) || input.bid < 0) throw err("bad_bid", "bid must be a number of dollars, zero or more");
  const lg = await leagueById(tx, input.leagueId);
  // Setup tiers: Simple and Medium Playoff Drafts have no adds or drops; Advanced has a toggle. Only a stored tier counts.
  if (!input.byCommissioner) { const tb = tierTransactionBlock(lg?.kind, fieldAt(lg?.settings, "game"), "moves"); if (tb) throw err("not_allowed", tb); }
  const ws = resolveWaiverSettings(lg?.settings, lg?.kind);
  // Alternate drops ride only with a first drop, are distinct from it and each other, and sit on this roster.
  const alts = input.dropPlayerId ? Array.from(new Set((input.altDropPlayerIds ?? []).map(String).filter((id) => id && id !== input.dropPlayerId))).slice(0, MAX_ALT_DROPS) : [];
  if (alts.length) {
    const mineRows = await tx.select({ playerId: hostedRosters.playerId }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, input.leagueId), eq(hostedRosters.franchiseId, input.franchiseId), inArray(hostedRosters.playerId, alts)));
    if (mineRows.length !== alts.length) throw err("not_found", "An alternate drop is not on your roster");
  }
  // A locked team makes no claims; a protected player cannot ride along as the drop.
  if (!input.byCommissioner) {
    await assertTeamsUnlocked(tx, input.leagueId, [input.franchiseId], { dropOnly });
    // Team Permissions: a claim is an add, with its drop a drop; a queued drop is a drop.
    { const off = teamMoveOff(lg?.settings, input.franchiseId, claimMoveKinds({ dropOnly, dropPlayerId: input.dropPlayerId })); if (off) throw err("move_off", teamMoveOffMessage(off)); }
    await assertDroppable(tx, lg?.settings, [input.dropPlayerId ?? (dropOnly ? input.playerId : null), ...alts], input.processAfterMs ?? clockNow());
  }
  // The system that decides this claim: the waiver mode, or the free agent system for a claim on a free agent.
  const system = claimSystemOf(ws, input.pool ?? "waivers");
  if (system === "faab" && !instant) { const low = bidProblem(Number(input.bid), ws.minBid, null); if (low) throw err("bad_bid", low); }
  // Outside a FAAB league a claim carries no bid; the waiver number decides.
  const bid = system === "faab" ? Number(input.bid) : 0;
  // SCV pass 2: first come, first served leagues still take claims on players inside a hold (a drop's, or a guillotine cut's, X05).
  if (ws.mode === "continual" && longestHoldDays(ws, lg?.settings) <= 0 && !instant) throw err("invalid", "This league adds free agents at once; there are no claims");
  // Drops are free of the transaction limits, so a queued drop skips the allowance check. A claim is judged as the
  // team's whoever touched it last, so the claim options hold here for a commissioner's edit too: the run would refuse it.
  // A claim run in a locked week counts on the day its player would join (runsInLockedWeek).
  const runAt = input.processAfterMs ?? clockNow();
  const countsAt = lg && !instant ? (await joinsLaterAt(tx, lg, runAt)) ?? runAt : runAt;
  if (lg && !dropOnly) await assertMoveAllowed(tx, lg, input.franchiseId, { nowMs: countsAt, pickup: { playerId: input.playerId, drop: input.dropPlayerId ?? null, kind: instant ? "free_agent" : "claim" } });
  // Force a Drop with Each Claim: the drop has to be a real one, or any id would pass the rule until the run threw it out.
  if (lg && !dropOnly && ws.requireDrop && input.dropPlayerId) {
    const [held] = await tx.select({ id: hostedRosters.id }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, input.leagueId), eq(hostedRosters.franchiseId, input.franchiseId), eq(hostedRosters.playerId, input.dropPlayerId)));
    if (!held) throw err("not_found", "That player is not on your roster");
  }
  // Reserve spot rule: a queued drop is a fix only when it drops the lapsed player or makes room for him.
  if (lg && dropOnly && !input.byCommissioner) await assertReserveSpotsClear(tx, lg, input.franchiseId, clockNow(), { dropOnly: true, drops: [input.dropPlayerId ?? input.playerId] });
  if (lg && dropOnly && !input.byCommissioner) { const alone = await dropAloneProblem(tx, lg, input.franchiseId); if (alone) throw err("drop_alone", alone); }
  // Bids from cap room (a contract league, or a salary-cap league that chose it) count the claim's own drop (rules v2); every other league bids against FAAB left.
  const byCapRoom = !!lg && waiverBidsFromCapRoom(lg.settings);
  const remaining = byCapRoom ? await capRoomForBid(tx, lg, input.franchiseId, dropOnly ? null : input.dropPlayerId ?? null) : await faabRemainingTx(tx, input.leagueId, input.franchiseId);
  const over = bidProblem(bid, null, remaining, byCapRoom ? "cap_room" : "faab");
  if (over) throw err(byCapRoom ? "insufficient_cap" : "insufficient_faab", over);
  // Copies of each player: the teams holding him, and whether this team may claim a copy.
  // PD1: a player picked in a draft still running is held for the team that picked him; a queued drop reads the roster alone.
  const owners = await ownersOf(tx, input.leagueId, input.playerId, { rosterOnly: dropOnly });
  const copies = resolveCopies(lg?.settings);
  const hold = holdState(owners, input.franchiseId, copies);
  // A queued drop names the player being dropped, who is of course rostered (by this franchise).
  if (hold !== "open" && !dropOnly) throw err("player_owned", (await draftHoldProblem(tx, input.leagueId, input.franchiseId, input.playerId, copies)) ?? (copies > 1 ? holdProblemMessage(hold, (await playerNamesFor(tx, [input.playerId]))[input.playerId], copies)! : "player is already rostered"));
  if (dropOnly && !owners.includes(input.franchiseId)) throw err("not_found", "That player is not on your roster");
  // PD2: while a split league's MiLB draft has not finished, no claim names a player its pool would offer.
  if (!dropOnly) { const milb = await milbHoldProblem(tx, input.leagueId, input.playerId, { byCommissioner: input.byCommissioner }); if (milb) throw err("milb_hold", milb); }
  // Player pool: FAAB bids, rolling claims, instant and next-day adds all enter here.
  if (lg && !dropOnly) await assertInPool(tx, { id: input.leagueId, settings: lg.settings }, input.playerId, { byCommissioner: input.byCommissioner });
  // Max Players From One MLB Team: said at the claim, and asked again when it runs (awardClaim).
  if (lg && !dropOnly) {
    const mine: { playerId: string }[] = await teamPlayerIdsOf(tx, input.leagueId, input.franchiseId);
    const club = await mlbTeamMoveProblem(tx, lg, mine.map((r) => r.playerId), input.playerId, input.dropPlayerId ?? null, resolveRules((lg.settings as { rules?: Parameters<typeof resolveRules>[0] } | null)?.rules));
    if (club) throw err("mlb_team", club);
  }
  return { bid, alts, note: claimRowNote(ws, input.pool ?? "waivers", input.note) };
}

/** When a claim decided at `atMs` puts its player on the roster: the next week's opening in a league that runs claims in a locked week, or null for right then. */
async function joinsLaterAt(tx: HostedDb, lg: HostedLeague, atMs: number): Promise<number | null> {
  if (!isWeekly(lg) || !runsInLockedWeek(resolveWaiverSettings(lg.settings, lg.kind))) return null;
  const wl = await weekLock(tx, lg, atMs);
  return wl.locked && wl.effectiveAt ? wl.effectiveAt : null;
}

/** Write a claim's alternate drops into settings.claimAltDrops; an empty list clears its entry. */
async function saveAltDrops(tx: HostedDb, leagueId: string, claimId: string, alts: string[]) {
  const fresh = await lockLeagueSettings(tx, leagueId);
  const s = { ...spreadOf(fresh?.settings) };
  const next = { ...spreadOf(s.claimAltDrops) };
  if (alts.length) next[claimId] = alts; else delete next[claimId];
  s.claimAltDrops = next;
  await tx.update(hostedLeagues).set({ settings: s }).where(eq(hostedLeagues.id, leagueId));
}

export async function submitWaiverClaim(db: HostedDb, input: ClaimInput) {
  return db.transaction(async (tx: HostedDb) => {
    // One pending claim or queued move per team and player (hosted_waivers_unique_pending_idx): said in words, not as the
    // index's failure, which the website answered as a 500.
    const [already] = await tx.select({ id: hostedWaiverClaims.id }).from(hostedWaiverClaims)
      .where(and(eq(hostedWaiverClaims.leagueId, input.leagueId), eq(hostedWaiverClaims.franchiseId, input.franchiseId), eq(hostedWaiverClaims.playerId, input.playerId), eq(hostedWaiverClaims.status, "pending"))).limit(1);
    if (already) throw err("claim_exists", PENDING_MOVE_EXISTS);
    const { bid, alts, note } = await checkClaim(tx, input);
    const [claim] = await tx.insert(hostedWaiverClaims).values({
      leagueId: input.leagueId,
      franchiseId: input.franchiseId,
      playerId: input.playerId,
      dropPlayerId: input.dropPlayerId ?? null,
      bid: String(bid),
      processAfter: new Date(input.processAfterMs ?? clockNow()),
      note,
    }).returning();
    // Ledger (plan 1.4): the claim waits as `proposed` until the waiver run.
    await recordTransaction(tx, {
      leagueId: input.leagueId, kind: "waiver", status: "proposed", franchiseId: input.franchiseId,
      // `via` tells a queued next-day add from a waiver claim once the run has cleared the claim's note (countAddsOfKind).
      payload: { franchiseId: input.franchiseId, playerId: input.playerId, dropPlayerId: input.dropPlayerId ?? null, bid, names: await playerNamesFor(tx, [input.playerId, input.dropPlayerId]), ...(input.note === INSTANT_NOTE ? { via: "free_agent" } : {}) },
      ref: { claimId: claim.id },
    });
    if (alts.length) await saveAltDrops(tx, input.leagueId, claim.id, alts);
    return claim;
  });
}

/** Who is acting on a pending claim: */
export interface ClaimActor { franchiseIds: string[]; isCommissioner: boolean; userId: string }

/**
 * Lock a pending claim for a change (claims management, Oct 10 2026). A claim stays editable until the run takes it:
 * the run holds its rows `for update skip locked`, so this lock waits for a run in progress and then finds the claim
 * decided. The team's own manager may act, and the commissioner for any team (with the commissioner's usual waivers).
 */
export async function lockPendingClaim(tx: HostedDb, leagueId: string, claimId: string, actor: ClaimActor): Promise<{ claim: ClaimRow; byCommissioner: boolean }> {
  const [claim] = await tx.select().from(hostedWaiverClaims).where(and(eq(hostedWaiverClaims.id, claimId), eq(hostedWaiverClaims.leagueId, leagueId))).for("update");
  if (!claim) throw err("not_found", "Claim not found");
  const own = actor.franchiseIds.includes(claim.franchiseId);
  if (!own && !actor.isCommissioner) throw err("not_allowed", "That claim belongs to another team");
  if (claim.status !== "pending") throw err("bad_state", "That claim has already been decided");
  return { claim, byCommissioner: !own };
}

/**
 * Change a pending claim's bid, drop or alternate drops (claims management, Oct 10 2026). Fields left out keep their
 * value; `dropPlayerId: null` removes the drop (and with it the alternates). The edited claim is checked exactly as a
 * new one is. A queued drop has nothing to edit; it is cancelled instead.
 */
export async function editWaiverClaim(db: HostedDb, input: { leagueId: string; claimId: string; actor: ClaimActor; bid?: number; dropPlayerId?: string | null; altDropPlayerIds?: string[] }) {
  return db.transaction(async (tx: HostedDb) => {
    const { claim, byCommissioner } = await lockPendingClaim(tx, input.leagueId, input.claimId, input.actor);
    if (claim.note === DROP_NOTE) throw err("bad_request", "A queued drop has nothing to edit. Cancel it instead.");
    if (claim.note === WON_NOTE) throw err("bad_state", WON_CLAIM_LOCKED);
    const lg = await leagueSettingsOf(tx, input.leagueId);
    const dropPlayerId = input.dropPlayerId === undefined ? claim.dropPlayerId : (input.dropPlayerId ? String(input.dropPlayerId) : null);
    const { bid, alts } = await checkClaim(tx, {
      leagueId: input.leagueId, franchiseId: claim.franchiseId, playerId: claim.playerId,
      dropPlayerId: dropPlayerId ?? undefined,
      altDropPlayerIds: input.altDropPlayerIds ?? altDropsOf(lg?.settings, claim.id),
      // A queued next-day add carries no bid, as when it was made.
      bid: claim.note === INSTANT_NOTE ? 0 : input.bid ?? Number(claim.bid),
      processAfterMs: new Date(claim.processAfter).getTime(), note: claim.note === FREE_AGENT_NOTE ? undefined : claim.note ?? undefined, byCommissioner,
      pool: claimPoolOf(claim.note),
    });
    const [next] = await tx.update(hostedWaiverClaims).set({ bid: String(bid), dropPlayerId }).where(eq(hostedWaiverClaims.id, claim.id)).returning();
    await updatePayloadByRef(tx, "claimId", claim.id, { dropPlayerId, bid, names: await playerNamesFor(tx, [claim.playerId, dropPlayerId]) });
    if (alts.length || altDropsOf(lg?.settings, claim.id).length) await saveAltDrops(tx, input.leagueId, claim.id, alts);
    await tx.insert(hostedLeagueAudit).values({ leagueId: input.leagueId, actorUserId: input.actor.userId, action: "waiver_claim_edited", payload: {
      claimId: claim.id, franchiseId: claim.franchiseId, playerId: claim.playerId, byCommissioner,
      from: { bid: Number(claim.bid), dropPlayerId: claim.dropPlayerId ?? null }, to: { bid, dropPlayerId, altDropPlayerIds: alts },
    } });
    return next;
  });
}

/** Put back what a won claim charged when it never lands: its FAAB, in the season the run charged it. Returns the dollars returned. */
export async function refundWonClaim(tx: HostedDb, claim: ClaimRow): Promise<number> {
  const payload = (await findByRef(tx, "claimId", claim.id))?.payload;
  const charged = Number(fieldAt(payload, "faabCharged") ?? 0);
  if (charged <= 0) return 0;
  await faabInsert(tx, [{ leagueId: claim.leagueId, franchiseId: claim.franchiseId, amount: charged, entryType: "bid_refund", ref: { claimId: claim.id, playerId: claim.playerId }, season: Number(fieldAt(payload, "season")) || null }]);
  await updatePayloadByRef(tx, "claimId", claim.id, { faabCharged: 0 });
  return charged;
}

/**
 * Take back a pending claim before the run (claims management, Oct 10 2026). The row stays, marked cancelled. A claim a
 * run already awarded is settled: only the commissioner takes it back, for another team, and its FAAB is returned.
 */
export async function cancelWaiverClaim(db: HostedDb, input: { leagueId: string; claimId: string; actor: ClaimActor; nowMs?: number }) {
  const nowMs = input.nowMs ?? clockNow();
  return db.transaction(async (tx: HostedDb) => {
    const { claim, byCommissioner } = await lockPendingClaim(tx, input.leagueId, input.claimId, input.actor);
    if (claim.note === WON_NOTE) { if (!byCommissioner) throw err("bad_state", WON_CLAIM_LOCKED); await refundWonClaim(tx, claim); }
    const [next] = await tx.update(hostedWaiverClaims).set({ status: CLAIM_CANCELLED, resolvedAt: new Date(nowMs), ...(claim.note === FREE_AGENT_NOTE ? { note: null } : {}) }).where(eq(hostedWaiverClaims.id, claim.id)).returning();
    await transitionByRef(tx, "claimId", claim.id, "rejected", { review: { reason: CLAIM_CANCELLED }, actorUserId: input.actor.userId }, nowMs);
    await pruneResolvedClaimSettings(tx, input.leagueId, [claim.id]);
    await tx.insert(hostedLeagueAudit).values({ leagueId: input.leagueId, actorUserId: input.actor.userId, action: "waiver_claim_cancelled", payload: {
      claimId: claim.id, franchiseId: claim.franchiseId, playerId: claim.playerId, dropPlayerId: claim.dropPlayerId ?? null, bid: Number(claim.bid), byCommissioner,
    } });
    // WAIV-11: a queued next-day move posted a chat line when it was made; its cancel says so too. A move the league
    // could not read stays unsaid, so its cancel does not give it away.
    const [lg] = await tx.select({ settings: hostedLeagues.settings, kind: hostedLeagues.kind }).from(hostedLeagues).where(eq(hostedLeagues.id, input.leagueId));
    if (isQueuedNote(claim.note) && pendingMovesInChat(resolveWaiverSettings(lg?.settings, lg?.kind))) {
      const dropId = claim.dropPlayerId ?? (claim.note === DROP_NOTE ? claim.playerId : null);
      const names = await playerNamesFor(tx, [claim.note !== DROP_NOTE ? claim.playerId : null, dropId].filter(Boolean) as string[]);
      const [f] = await tx.select({ name: hostedFranchises.name }).from(hostedFranchises).where(eq(hostedFranchises.id, claim.franchiseId));
      const words = queuedMoveWords(claim.note !== DROP_NOTE ? names[claim.playerId] ?? "a player" : null, dropId ? names[dropId] ?? "a player" : null);
      await postSystemMessage(tx, input.leagueId, queuedMoveCancelLine(f?.name ?? "A team", words));
    }
    return next;
  });
}

/** After a run, drop the resolved claim ids from settings.claimGroups and settings.claimAltDrops. `groupWins`: the adds each group
 *  won this run, keyed "franchiseId:groupId", taken off what its claims still waiting may win (WA5). */
export async function pruneResolvedClaimSettings(tx: HostedDb, leagueId: string, claimIds: string[], groupWins?: Map<string, number>) {
  if (!claimIds.length) return;
  const fresh = await lockLeagueSettings(tx, leagueId);
  const s = spreadOf(fresh?.settings);
  if (!s.claimGroups && !s.claimAltDrops) return;
  await tx.update(hostedLeagues).set({ settings: pruneClaimSettings(s, new Set(claimIds), groupWins ? Object.fromEntries(groupWins) : undefined) }).where(eq(hostedLeagues.id, leagueId));
}
