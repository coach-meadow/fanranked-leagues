/**
 * Picks made in the room: a manager's or the commissioner's, a phone's held pick, and the pick the clock makes when
 * it runs out.
 */
import { and, eq } from "drizzle-orm";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { hostedDrafts, hostedDraftSelections, type HostedDraft, hostedLeagues as hostedLeaguesForRules } from "../../shared/models/hostedLeagues";
import { COMMISH_ONLY_MESSAGE, pendingPickOf, phonePickLanding, type PendingPhonePick } from "../../shared/hosted/draftRoomSettings";
import { spotProblem, type SpotFit } from "@shared/hosted/draftRun";
import { totalPicks, draftOptionsOf, isOfflineDraft, owedPicksOf } from "./draftMath";
import { twoWayRule, canonicalPlayerId } from "./twoWay";
import { saveDraftOptions } from "./draftOptions";
import { openSpotsNow } from "./draftRun";
import type { HostedDb } from "./core/db";
import { err } from "./core/errors";
import { takenTracker } from "./draftTaken";
import { loadDraft, appendEvent } from "./draftEvents";
import { ownerForPick } from "./draftPickOwners";
import { recordSelection, managerPicked, moveToPick, skipsOnExpiry, skipCurrentPick, passNoLegalPick, countMiss } from "./draftMoves";
import { type DraftLegality, autopickFor, legalityHook } from "./draftChoices";

export interface ApplyPickInput {
  draftId: string;
  /** The pick number the caller believes is current (optimistic concurrency). */
  pickNo: number;
  playerId: string;
  franchiseId?: string; // required for madeBy=user; god-mode may omit
  madeBy: "user" | "autopick" | "commissioner";
  madeByUserId?: string;
  /** Route layer's pool membership check (FR-DFT-6). */
  isInPool?: (playerId: string) => boolean;
  /**
   * The manager sent it from the website's draft room on his phone (sendPhonePick): an offline draft takes it unless the
   * commissioner enters every pick. Other callers (the app, Discord) leave it unset, so an offline draft refuses them.
   */
  fromPhone?: boolean;
  /** Into a Roster Spot (Draft Setup): the open spot the player goes to (C, OF, BN, MiLB, ...). Left out, the server places him (draftRun.bestSpot); no screen sends one now. */
  slot?: string | null;
}

/**
 * The spot a hand-made pick names, checked (Into a Roster Spot): null when the draft does not place picks in spots or
 * none was named; else the spot, once it is open on the team's roster and the player fits it. `fit` is read before the
 * transaction (rosterEngine.draftSpotFit), so the check never waits on a player read.
 */
export async function checkedSpot(tx: HostedDb, draft: HostedDraft, franchiseId: string, slot: string | null | undefined, fit: SpotFit | null): Promise<string | null> {
  if (!slot || !draftOptionsOf(draft).placeInSlot) return null;
  const problem = spotProblem(fit ?? { positions: [], minorsOk: false }, String(slot), await openSpotsNow(tx, draft, franchiseId));
  if (problem) throw err("bad_spot", problem);
  return String(slot);
}

/** The player facts a named spot is checked against, read before the pick's transaction; null when no spot is named. */
export async function spotFitBefore(db: HostedDb, draftId: string, playerId: string, slot: string | null | undefined): Promise<SpotFit | null> {
  if (!slot) return null;
  const { draftSpotFit } = await import("./rosterEngine");
  return draftSpotFit(db, draftId, playerId, String(slot));
}

/**
 * The checks every hand-made pick runs (the manager's pick, the commissioner's pick on the clock, and an offline
 * pick into any slot): the player is in the pool and still draftable by the team that owns the pick. Returns the id
 * to store, the hitter record when the league counts a two-way player once (plan 7.9).
 */
export async function draftablePlayer(tx: HostedDb, draft: HostedDraft, franchiseId: string, rawPlayerId: string, isInPool?: (playerId: string) => boolean): Promise<string> {
  if (isInPool && !isInPool(rawPlayerId)) {
    throw err("not_in_pool", "player is not in this draft's pool");
  }
  // Two-way rule (plan 7.9): a pick of the pitcher record lands as the hitter record.
  const [lgRules] = await tx.select({ settings: hostedLeaguesForRules.settings }).from(hostedLeaguesForRules).where(eq(hostedLeaguesForRules.id, draft.leagueId));
  const playerId = canonicalPlayerId(rawPlayerId, twoWayRule(lgRules?.settings));
  const tracker = await takenTracker(tx, draft);
  if (tracker.forTeam(franchiseId).has(playerId)) {
    if (tracker.copies <= 1) throw err("player_taken", "player already drafted");
    const mineAlready = (await tx.select({ id: hostedDraftSelections.id }).from(hostedDraftSelections).where(and(eq(hostedDraftSelections.draftId, draft.id), eq(hostedDraftSelections.franchiseId, franchiseId), eq(hostedDraftSelections.playerId, playerId)))).length > 0
      || (await tx.select({ id: hostedRosters.id }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, draft.leagueId), eq(hostedRosters.franchiseId, franchiseId), eq(hostedRosters.playerId, playerId)))).length > 0;
    throw err("player_taken", mineAlready ? "that team already has this player" : `every copy of this player is taken (${tracker.copies})`);
  }
  return playerId;
}

/**
 * Whether the pick already stored at this number is the caller's own, so the same request again is a retry and not
 * another team's try at a pick the clock has moved past. A manager's request is a retry when the pick went to his team
 * (whoever entered it: he, a co-manager, the clock or the commissioner), or when he entered it himself (a manager with
 * two teams picking back to back retries the first with the second on the clock). Another team's manager who named
 * the same player lost the race: his request falls through to stale_pick, never a success. The commissioner's Force
 * Pick names no team and makes the pick for whoever owns it, so the same player already there is his retry as before.
 */
function pickIsCallersOwn(existing: { franchiseId: string; madeByUserId: string | null }, input: ApplyPickInput): boolean {
  if (input.madeBy !== "user") return true;
  return existing.franchiseId === input.franchiseId || (!!input.madeByUserId && existing.madeByUserId === input.madeByUserId);
}

export async function applyPick(db: HostedDb, input: ApplyPickInput, nowMs: number) {
  // The facts the pick's Minors spot reads, loaded before the transaction so the fill inside it never waits on statsapi.
  const { warmDraftPickFacts } = await import("./rosterEngine");
  await warmDraftPickFacts(db, input.draftId, input.playerId);
  const fit = await spotFitBefore(db, input.draftId, input.playerId, input.slot);
  return db.transaction(async (tx) => {
    const draft = await loadDraft(tx, input.draftId);
    if (draft.status !== "active" || draft.currentPickNo !== input.pickNo) {
      // Retry of an already-applied pick? Treat identical (pickNo, playerId) as success. Checked before the draft's state
      // (SD7), so a retried final pick (the draft is complete since) or a retry after a pause replays as well.
      const [existing] = await tx
        .select()
        .from(hostedDraftSelections)
        .where(and(
          eq(hostedDraftSelections.draftId, input.draftId),
          eq(hostedDraftSelections.pickNo, input.pickNo),
        ));
      if (existing && existing.playerId === input.playerId && pickIsCallersOwn(existing, input)) return { replayed: true as const, selection: existing };
      if (draft.status !== "active") throw err("bad_state", `draft is ${draft.status}`);
      throw err("stale_pick", `pick ${input.pickNo} is not on the clock (current: ${draft.currentPickNo})`);
    }
    const owner = await ownerForPick(tx, draft, input.pickNo);
    const onClock = owner.franchiseId;
    // Offline draft: the commissioner enters the picks. A draft held in a room also takes a
    // manager's own pick from his phone, unless its Draft Room Settings say the commissioner enters every pick.
    if (input.madeBy === "user" && isOfflineDraft(draft)) {
      if (!input.fromPhone) throw err("offline_draft", "The commissioner enters the picks in an offline draft.");
      if (!phonePickLanding(draftOptionsOf(draft).room)) throw err("commish_only", COMMISH_ONLY_MESSAGE);
    }
    if (input.madeBy === "user" && input.franchiseId !== onClock) {
      throw err("not_your_pick", "franchise is not on the clock");
    }
    input = { ...input, playerId: await draftablePlayer(tx, draft, onClock, input.playerId, input.isInPool) };
    const slot = await checkedSpot(tx, draft, onClock, input.slot, fit);
    const selection = await recordSelection(tx, draft, owner, input.pickNo, input.playerId, input.madeBy, input.madeByUserId ?? null, slot);
    const fresh = input.madeBy === "user" ? await managerPicked(tx, draft, onClock) : draft;
    const advance = await moveToPick(tx, fresh, input.pickNo + 1, nowMs);
    return { replayed: false as const, selection, advance };
  });
}

// ── Picks from phones in a draft held in a room ──────────────────────────

/**
 * A manager's pick from the website's draft room. In a live or slow draft it is the pick on the clock as ever. In an
 * offline draft it follows the Draft Room Settings: Go Straight In makes it; Commissioner OKs Each keeps it waiting
 * (one at a time, the latest send replacing the team's earlier one) until the commissioner puts it in or sends it back.
 */
export async function sendPhonePick(db: HostedDb, input: ApplyPickInput, nowMs: number): Promise<Awaited<ReturnType<typeof applyPick>> | { pending: PendingPhonePick }> {
  const [pre] = await db.select({ mode: hostedDrafts.mode, poolFilter: hostedDrafts.poolFilter }).from(hostedDrafts).where(eq(hostedDrafts.id, input.draftId));
  if (!pre || input.madeBy !== "user" || !isOfflineDraft(pre) || phonePickLanding(draftOptionsOf(pre).room) !== "approve") return applyPick(db, { ...input, fromPhone: true }, nowMs);
  return db.transaction(async (tx) => {
    const draft = await loadDraft(tx, input.draftId);
    if (draft.status !== "active") throw err("bad_state", `draft is ${draft.status}`);
    if (draft.currentPickNo !== input.pickNo) throw err("stale_pick", `pick ${input.pickNo} is not on the clock (current: ${draft.currentPickNo})`);
    const room = draftOptionsOf(draft).room;
    if (!phonePickLanding(room)) throw err("commish_only", COMMISH_ONLY_MESSAGE);
    const owner = await ownerForPick(tx, draft, input.pickNo);
    if (input.franchiseId !== owner.franchiseId) throw err("not_your_pick", "franchise is not on the clock");
    const playerId = await draftablePlayer(tx, draft, owner.franchiseId, input.playerId, input.isInPool);
    const pending: PendingPhonePick = { pickNo: input.pickNo, franchiseId: owner.franchiseId, playerId, userId: input.madeByUserId ?? "", at: nowMs };
    await saveDraftOptions(tx, draft.id, { room: { ...(room ?? {}), pending } });
    await appendEvent(tx, draft.id, "pick_pending", { pickNo: input.pickNo, franchiseId: owner.franchiseId });
    return { pending };
  });
}

/** The commissioner's answer to the phone pick waiting for an OK: Put It In makes the pick as the manager sent it. */
export async function answerPhonePick(db: HostedDb, input: { draftId: string; put: boolean; actorUserId: string; isInPool?: (playerId: string) => boolean }, nowMs: number) {
  const [pre] = await db.select({ poolFilter: hostedDrafts.poolFilter }).from(hostedDrafts).where(eq(hostedDrafts.id, input.draftId));
  if (!pre) throw err("not_found", "draft not found");
  // The pick's Minors spot facts, loaded before the transaction as applyPick does.
  const sent = draftOptionsOf(pre).room?.pending;
  if (input.put && sent) await (await import("./rosterEngine")).warmDraftPickFacts(db, input.draftId, sent.playerId);
  return db.transaction(async (tx) => {
    const draft = await loadDraft(tx, input.draftId);
    const room = draftOptionsOf(draft).room;
    const pending = pendingPickOf(room, draft);
    const { pending: _gone, ...rest } = room ?? {};
    if (room?.pending) await saveDraftOptions(tx, draft.id, { room: rest });
    if (!pending) throw err("no_pending", "No phone pick is waiting. The draft may have moved on.");
    await appendEvent(tx, draft.id, input.put ? "pick_approved" : "pick_sent_back", { pickNo: pending.pickNo, franchiseId: pending.franchiseId, by: input.actorUserId });
    if (!input.put) return { sentBack: true as const, pickNo: pending.pickNo };
    const owner = await ownerForPick(tx, draft, pending.pickNo);
    if (owner.franchiseId !== pending.franchiseId) throw err("not_your_pick", "That pick changed hands since it was sent.");
    const playerId = await draftablePlayer(tx, draft, owner.franchiseId, pending.playerId, input.isInPool);
    const selection = await recordSelection(tx, draft, owner, pending.pickNo, playerId, "user", pending.userId || null);
    const fresh = await managerPicked(tx, await loadDraft(tx, draft.id), owner.franchiseId);
    const advance = await moveToPick(tx, fresh, pending.pickNo + 1, nowMs);
    return { put: true as const, selection, advance };
  });
}

/** Clock expiry: the team's top queued player still on the board, else the best available. */
export async function expireCurrentPick(
  db: HostedDb,
  draftId: string,
  rankedPool: string[],
  nowMs: number,
  opts: { legal?: DraftLegality | null } = {},
) {
  return db.transaction(async (tx) => {
    const draft = await loadDraft(tx, draftId);
    if (draft.status !== "active" || draft.currentPickNo == null) return { skipped: true as const };
    // An offline draft never autopicks, whatever its row says.
    if (isOfflineDraft(draft)) return { skipped: true as const };
    if (draft.currentPickDeadline && new Date(draft.currentPickDeadline).getTime() > nowMs) {
      return { skipped: true as const }; // clock not actually expired (race with a made pick)
    }
    const order = draft.draftOrder as string[];
    const owner = await ownerForPick(tx, draft, draft.currentPickNo);
    const onClock = owner.franchiseId;
    if (await skipsOnExpiry(tx, draft, onClock)) return skipCurrentPick(tx, draft, onClock, nowMs);
    const { choice, supplemental, football } = await autopickFor(tx, draft, onClock, rankedPool, opts.legal !== undefined ? opts.legal : legalityHook);
    if (!choice && (supplemental || football)) {
      await passNoLegalPick(tx, draft, draft.currentPickNo, onClock, !supplemental, nowMs);
      return applyAdvance(tx, draft, nowMs);
    }
    if (!choice) {
      // Pool exhausted: complete the draft early rather than spinning. No player is left for a pick still owed either.
      if (owedPicksOf(draft).length) await saveDraftOptions(tx, draftId, { owedPicks: undefined });
      return moveToPick(tx, draft, totalPicks(draft.rounds, order.length) + 1, nowMs, { finish: true });
    }
    await recordSelection(tx, draft, owner, draft.currentPickNo, choice, "autopick");
    // A pick made at once for a team with nobody in the room ran no clock for its manager to miss: it counts no miss.
    const absent = draftOptionsOf(draft).absentPickNo === draft.currentPickNo;
    return applyAdvance(tx, absent ? draft : await countMiss(tx, draft, onClock), nowMs);
  });

  async function applyAdvance(tx: HostedDb, draft: HostedDraft, now: number) {
    return moveToPick(tx, draft, (draft.currentPickNo as number) + 1, now);
  }
}
