/**
 * Running a draft (FR-DFT-4): the commissioner's pause, clock, undo, seats and TV tools, offline entry, passes, owed
 * picks, the order tools and the auction's lots.
 */
import { Router } from "express";
import { isFootballKind } from "@shared/hosted/funRules";
import { clockNow } from "../lib/clock";
import { outsideContest } from "../hosted/outsideContest";
import { mlbTeamPickProblem, pickViolationFor } from "../hosted/draftLegality";
import { commissionerRemove } from "../hosted/chatSafety";
import { lookupPlayerFacts, lookupPlayerFactsIn } from "../hosted/fun/playerFacts";
import { draftTvLink } from "../hosted/draftTvBoard";
import { replayLastPick, saveRoomSettings } from "../hosted/draftRoomSettings";
import { draftPhoneRead } from "../hosted/draftPhone";
import { projectedRankedIds } from "../hosted/fun/projectedOrder";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { isAuctionDraft, launchIfScheduled, prepareDraftStart } from "../hosted/draftLaunch";
import { holdForKeeperCut } from "../hosted/draftStartGuard";
import { cancelLeagueDraft, forceDraftPick, setDraftClock, undoDraftPick } from "../hosted/draftCommish";
import { auditAdminDraftWrite } from "../hosted/draftAccess";
import {
  pauseDraft, resumeDraft, swapDraftSeats, passPick, makeOwedPick, autoFillOwedPick, forfeitOwedPick, ownerForPick,
  runAutomatedDraft, legalRanked, enterPickAt, clearPickAt, answerPhonePick, passEndsDraft, putTeamBackIn,
} from "../hosted/draftEngine";
import { DraftEngineError } from "../hosted/core/errors";
import { resolveDraftPool, type PoolFilter } from "../hosted/pool";
import { nominate, placeBid, currentLotOf, ensureRoomLot, inRoomAuction, sellRoomLot } from "../hosted/auctionEngine";
import { setDraftOrder, randomizeDraftOrder, standingsDraftOrder, bracketsDraftOrder, lotteryDraftOrder, updateDraftSetup } from "../hosted/draftOrder";
import { enterOfflineResults, finishDraft } from "../hosted/offlineDraft";
import { isAdminEmail } from "./middleware";
import { replyFailed } from "./hostedMember";
import { engineErrors, loadDraftMembership, commissionerAction } from "./hostedRequest";

const router = Router();

/** A commissioner takes a line out of the room: every open room drops it and a replay never brings it back. */
router.delete("/api/hosted/drafts/:id/chat/:msgId", isAuthenticated, commissionerAction((dm, req) =>
  commissionerRemove(db as any, { leagueId: dm.league.id, kind: "draft_chat", contentId: String(req.params.msgId), actorUserId: req.user.id })));

/**
 * Cancel a scheduled draft (WP4 4.7): Refused once it started or has a pick.
 */
router.delete("/api/hosted/drafts/:id", isAuthenticated, commissionerAction(
  (dm, req) => cancelLeagueDraft(db as any, dm.league, dm.draft.id, req.user.id, clockNow()),
));

router.post("/api/hosted/drafts/:id/pause", isAuthenticated, commissionerAction(
  (dm, req) => pauseDraft(db as any, dm.draft.id, req.user.id, clockNow()),
));
router.post("/api/hosted/drafts/:id/resume", isAuthenticated, commissionerAction(
  (dm, req) => resumeDraft(db as any, dm.draft.id, req.user.id, clockNow()),
));
/** Set Clock (draft room overhaul, Nov 2026): a running draft's pick clock from the next pick on; `restart` starts the pick on the clock over on it. */
router.post("/api/hosted/drafts/:id/clock", isAuthenticated, commissionerAction(
  (dm, req) => setDraftClock(db as any, dm, req.user.id, { seconds: req.body?.seconds, restart: req.body?.restart === true }, clockNow()),
));
/** Undo: `pickNo` names the pick the commissioner saw as the last one; 409 stale_undo when it no longer is (DC7). */
router.post("/api/hosted/drafts/:id/undo", isAuthenticated, commissionerAction(
  (dm, req) => undoDraftPick(db as any, dm, req.user.id, clockNow(), { pickNo: req.body?.pickNo }),
));
router.post("/api/hosted/drafts/:id/swap-seats", isAuthenticated, commissionerAction(
  (dm, req) => swapDraftSeats(db as any, dm.draft.id, String(req.body?.franchiseA), String(req.body?.franchiseB), req.user.id, clockNow()),
));
/** TV draft board: the commissioner's private read-only link for a TV with no login (routes/draftTv.routes.ts). */
router.get("/api/hosted/drafts/:id/tv-link", isAuthenticated, commissionerAction(
  async (dm) => ({ path: draftTvLink(dm.draft.id) }),
));
/** Draft Room Settings: The Pick Is In, what the TV shows, where picks come from. */
router.post("/api/hosted/drafts/:id/room-settings", isAuthenticated, commissionerAction(
  async (dm, req) => ({ room: await saveRoomSettings(db as any, dm.draft.id, req.body) }),
));
/** A manager's phone in a draft held in a room: the TV's feed and his own facts (hosted/draftPhone.ts). */
router.get("/api/hosted/drafts/:id/phone", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await loadDraftMembership(req.params.id, req.user.id);
    if (!dm) return res.status(404).json({ error: "Draft not found" });
    if (!dm.isMember && !dm.isCommissioner) return res.status(403).json({ error: "Not a member" });
    const out = await draftPhoneRead(db as any, dm, clockNow());
    if (!out) return res.status(404).json({ error: "This draft has no phone screen" });
    res.json(out);
  } catch (err) { replyFailed(res, err, "[hosted] phone read error:", "Failed to load the draft"); }
});
/** Commissioner OKs Each: put the waiting phone pick in, or send it back to the manager. */
router.post("/api/hosted/drafts/:id/phone-pick", isAuthenticated, commissionerAction(async (dm, req) => {
  const pool = await resolveDraftPool(dm.draft.poolFilter as PoolFilter, { leagueId: dm.draft.leagueId });
  return answerPhonePick(db as any, { draftId: dm.draft.id, put: req.body?.put === true, actorUserId: req.user.id, isInPool: (id) => pool.has(id) }, clockNow());
}));
/** Show Last Pick Again: the TV shows the newest pick full screen once more. */
router.post("/api/hosted/drafts/:id/room-replay", isAuthenticated, commissionerAction(
  (dm) => replayLastPick(db as any, dm.draft.id, clockNow()),
));
router.post("/api/hosted/drafts/:id/force-pick", isAuthenticated, commissionerAction(
  (dm, req) => forceDraftPick(db as any, dm, req.user.id, { pickNo: req.body?.pickNo, playerId: req.body?.playerId, slot: req.body?.slot }, clockNow()),
));

// ── Offline entry, early finish, passes (plan 4.3) ───────────────────────────

/** Commissioner pastes results from a draft held elsewhere; dryRun only matches. */
router.post("/api/hosted/drafts/:id/offline", isAuthenticated, commissionerAction(async (dm, req) => {
  const pool = await resolveDraftPool(dm.draft.poolFilter as PoolFilter, { leagueId: dm.draft.leagueId });
  return enterOfflineResults(db as any, { draftId: dm.draft.id, text: String(req.body?.text ?? ""), finish: !!req.body?.finish, dryRun: !!req.body?.dryRun, actorUserId: req.user.id, isInPool: (id) => pool.has(id), poolIds: isFootballKind(dm.league.kind) ? pool.rankedIds : undefined, confirmKeeperCut: req.body?.confirmKeeperCut === true }, clockNow());
}));
/** Offline draft, pick by pick: one result into a chosen slot, in any order; `replace` swaps out a wrong entry. */
router.post("/api/hosted/drafts/:id/offline/pick", isAuthenticated, commissionerAction(async (dm, req) => {
  // The first entry starts the draft (DR11), before the pool is read, so the players the keeper cut releases are in it.
  // That start cuts keepers, so it waits for the commissioner's confirm (draftStartGuard.ts).
  await holdForKeeperCut(db as any, dm.draft.id, "offline", { confirmed: req.body?.confirmKeeperCut === true });
  await launchIfScheduled(db as any, dm.draft.id, req.user.id, clockNow());
  const pool = await resolveDraftPool(dm.draft.poolFilter as PoolFilter, { leagueId: dm.draft.leagueId });
  return enterPickAt(db as any, { draftId: dm.draft.id, pickNo: Number(req.body?.pickNo), playerId: String(req.body?.playerId ?? ""), replace: req.body?.replace === true, actorUserId: req.user.id, isInPool: (id) => pool.has(id), slot: typeof req.body?.slot === "string" && req.body.slot ? req.body.slot : null }, clockNow());
}));
/** Offline draft: take one entered pick back off the board. */
router.post("/api/hosted/drafts/:id/offline/clear", isAuthenticated, commissionerAction(
  (dm, req) => clearPickAt(db as any, { draftId: dm.draft.id, pickNo: Number(req.body?.pickNo), actorUserId: req.user.id }, clockNow()),
));
/**
 * Run automated draft: a scheduled snake draft fills every pick from queues, then best available.
 * WP4 4.1: this used to share the path of the per-team Auto-Draft switch above, so Express answered with the
 * switch and the commissioner's button only toggled their own team.
 */
router.post("/api/hosted/drafts/:id/run-auto", isAuthenticated, commissionerAction(async (dm, req) => {
  if (await isAuctionDraft(db as any, dm.draft.id)) throw new DraftEngineError("bad_state", "An auction cannot be run automatically.");
  // WP4 4.7: the automated draft starts the draft too, so every step before a start runs first (DR11): the keeper cut,
  // the minors list, a random order still waiting for a full league, and protected picks on that order. The keeper cut
  // waits for the commissioner's confirm first (draftStartGuard.ts).
  await holdForKeeperCut(db as any, dm.draft.id, "run", { confirmed: req.body?.confirmKeeperCut === true });
  await prepareDraftStart(db as any, dm.draft.id, req.user.id, clockNow());
  const pool = await resolveDraftPool(dm.draft.poolFilter as PoolFilter, { leagueId: dm.draft.leagueId });
  // Pick rules (Playoff Draft counts and slot fit, a room's draft caps) and a room's counted slots first (E6) apply here
  // as they do to the clock's autopick, through the same walk of the board: 400 players at a time, the next 400 only
  // when none of the 400 before fits (legalRanked, Dec 4 2026; a player past the first 400 used to be read with no
  // positions, so he could only go to the bench).
  const legalPool = (tx: any, draft: any, fid: string, ranked: string[]) => legalRanked(tx, draft, fid, ranked);
  const ranked = await projectedRankedIds(db as any, dm.draft.leagueId, pool.rankedIds);
  return runAutomatedDraft(db as any, dm.draft.id, ranked, req.user.id, clockNow(), { legalPool });
}));
router.post("/api/hosted/drafts/:id/finish", isAuthenticated, commissionerAction(
  (dm, req) => finishDraft(db as any, dm.draft.id, req.user.id, clockNow()),
));
/** Supplemental drafts: the team on the clock passes. The commissioner may pass for anyone. */
router.post("/api/hosted/drafts/:id/pass", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await loadDraftMembership(req.params.id, req.user.id, { turn: true });
    if (!dm) return res.status(404).json({ error: "Draft not found" });
    if (!dm.mine && !dm.isCommissioner) return res.status(403).json({ error: "Not a member" });
    const pickNo = Number(req.body?.pickNo);
    // A commissioner passes as commissioner, except for their own team's pick in a supplemental draft (DC3: never for
    // another team's pick there, which the engine would refuse as not on the clock).
    // Where a pass ends a team's draft (Draft Setup), a commissioner's own pick is his team's pass too.
    const ownPick = !!dm.mine && (dm.draft.type === "supplemental" || passEndsDraft(dm.draft)) && Number.isInteger(pickNo) && pickNo > 0 && (await ownerForPick(db as any, dm.draft, pickNo)).franchiseId === dm.mine.id;
    const result = await passPick(db as any, { draftId: dm.draft.id, pickNo, franchiseId: dm.mine?.id ?? null, madeBy: dm.isCommissioner && !ownPick ? "commissioner" : "user", madeByUserId: req.user.id }, clockNow());
    res.json(result);
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] pass error:", "Failed to pass"); }
});

/** A team that passed (Draft Setup: a pass ends its draft) goes back in; its next pick comes up as usual. Commissioner only. */
router.post("/api/hosted/drafts/:id/put-back-in", isAuthenticated, commissionerAction(
  (dm, req) => putTeamBackIn(db as any, { draftId: dm.draft.id, franchiseId: String(req.body?.franchiseId ?? ""), actorUserId: req.user.id }, clockNow()),
));

// ── Owed picks: Skip the Pick When the Clock Expires ────────────

/** The team that owes the pick makes it, with no clock; the commissioner may make it for them. */
router.post("/api/hosted/drafts/:id/owed", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await loadDraftMembership(req.params.id, req.user.id);
    if (!dm) return res.status(404).json({ error: "Draft not found" });
    if (!dm.owned.length && !dm.isCommissioner) return res.status(403).json({ error: "Not a member" });
    const pickNo = Number(req.body?.pickNo);
    const playerId = String(req.body?.playerId ?? "");
    if (!Number.isInteger(pickNo) || pickNo < 1) return res.status(400).json({ error: "pickNo must be a pick number" });
    const owner = (await ownerForPick(db as any, dm.draft, pickNo)).franchiseId;
    const mine = dm.owned.some((f: any) => f.id === owner);
    // Only the team that owes the pick, or the commissioner for them (as the app's makeOwedPickFor).
    if (!mine && !dm.isCommissioner) return res.status(403).json({ error: "That pick belongs to another team." });
    const violation = await pickViolationFor(db, dm.league, dm.draft.id, owner, playerId, lookupPlayerFacts);
    if (violation) return res.status(409).json({ error: violation });
    const pool = await resolveDraftPool(dm.draft.poolFilter as PoolFilter, { leagueId: dm.draft.leagueId });
    const result = await makeOwedPick(db as any, { draftId: dm.draft.id, pickNo, playerId, franchiseIds: dm.owned.map((f: any) => f.id), madeBy: mine ? "user" : "commissioner", madeByUserId: req.user.id, isInPool: (id) => pool.has(id) }, clockNow());
    await auditAdminDraftWrite(db as any, dm, req.user.id, "owed_pick", { pickNo, playerId });
    res.json(result);
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] owed pick error:", "Failed to make the pick"); }
});
/** The commissioner fills an owed pick as the clock would: the team's queue, then the best player left. */
router.post("/api/hosted/drafts/:id/owed/auto", isAuthenticated, commissionerAction(async (dm, req) => {
  const pool = await resolveDraftPool(dm.draft.poolFilter as PoolFilter, { leagueId: dm.draft.leagueId });
  const rankedPool = await projectedRankedIds(db as any, dm.draft.leagueId, pool.rankedIds);
  return autoFillOwedPick(db as any, { draftId: dm.draft.id, pickNo: Number(req.body?.pickNo), rankedPool, actorUserId: req.user.id }, clockNow());
}));
/** The commissioner closes an owed pick with nobody in it. */
router.post("/api/hosted/drafts/:id/owed/forfeit", isAuthenticated, commissionerAction(
  (dm, req) => forfeitOwedPick(db as any, { draftId: dm.draft.id, pickNo: Number(req.body?.pickNo), actorUserId: req.user.id }, clockNow()),
));

// ── Draft order tools (plan 4.2): scheduled drafts only ──────────────────────

/**
 * Draft settings before the start: rounds, and snake or linear with third-round reversal. A change that
 * would take a league built for the Grand Prize out of it stops with the warning until sent with confirmGrandPrize: true.
 */
router.put("/api/hosted/drafts/:id/settings", isAuthenticated, commissionerAction(
  (dm, req) => updateDraftSetup(db as any, dm.draft.id, { budget: req.body?.budget, rounds: req.body?.rounds, order: req.body?.order, thirdRoundReversal: req.body?.thirdRoundReversal, reversalRound: req.body?.reversalRound, skipOnExpiry: req.body?.skipOnExpiry, equalRosters: req.body?.equalRosters, autopilot: req.body?.autopilot, pickForAbsent: req.body?.pickForAbsent }, req.user.id, clockNow(),
    req.body?.confirmGrandPrize === true ? {} : { check: outsideContest().draftGuard({ isAdmin: isAdminEmail(req.user?.email) }) }),
));
router.put("/api/hosted/drafts/:id/order", isAuthenticated, commissionerAction(
  (dm, req) => setDraftOrder(db as any, dm.draft.id, req.body?.order, req.user.id, clockNow()),
));
router.post("/api/hosted/drafts/:id/order/randomize", isAuthenticated, commissionerAction(
  (dm, req) => randomizeDraftOrder(db as any, dm.draft.id, req.user.id, clockNow()),
));
router.post("/api/hosted/drafts/:id/order/standings", isAuthenticated, commissionerAction(
  (dm, req) => standingsDraftOrder(db as any, dm.draft.id, req.user.id, clockNow()),
));
// Dec 5 2026: the non-playoff bracket's places, then the playoff finish (draftOrderBasis.ts).
router.post("/api/hosted/drafts/:id/order/brackets", isAuthenticated, commissionerAction(
  (dm, req) => bracketsDraftOrder(db as any, dm.draft.id, req.user.id, clockNow()),
));
router.post("/api/hosted/drafts/:id/order/lottery", isAuthenticated, commissionerAction(
  (dm, req) => lotteryDraftOrder(db as any, dm.draft.id, { teams: Number(req.body?.teams), style: req.body?.style, drawn: req.body?.drawn != null ? Number(req.body.drawn) : undefined }, req.user.id, clockNow()),
));

// ── Auction lots (plan 4.1) ──────────────────────────────────────────────────

/** The lot number a room sent with a nomination or bid, or null when it sent none (an old open tab). */
const lotNoOf = (v: unknown): number | null => (v != null && v !== "" && Number.isInteger(Number(v)) ? Number(v) : null);

/** Put a player up: the team on the turn, or the commissioner for them. */
router.post("/api/hosted/drafts/:id/nominate", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await loadDraftMembership(req.params.id, req.user.id, { turn: true });
    if (!dm) return res.status(404).json({ error: "Draft not found" });
    if (!dm.mine && !dm.isCommissioner) return res.status(403).json({ error: "Not a member" });
    const room = inRoomAuction(dm.draft);
    // An auction held in the room starts with the commissioner's first nomination (no Start button, as offline picks),
    // and one started before its lots ran gets its lot now.
    if (room && dm.isCommissioner && dm.draft.status === "scheduled") {
      await holdForKeeperCut(db as any, dm.draft.id, "offline", { confirmed: req.body?.confirmKeeperCut === true });
      await launchIfScheduled(db as any, dm.draft.id, req.user.id, clockNow());
    }
    if (room) await ensureRoomLot(db as any, dm.draft.id, clockNow());
    const pool = await resolveDraftPool(dm.draft.poolFilter as PoolFilter, { leagueId: dm.draft.leagueId });
    // A commissioner whose own team is not on the turn nominates for the team that is (DC3), as one with no team does.
    // In the room he always enters it as the commissioner: Picks Come From set to Commissioner Only takes his word.
    const forTurn = dm.isCommissioner && (room || !dm.mine || (await currentLotOf(db as any, dm.draft.id))?.nominator !== dm.mine.id);
    const result = await nominate(db as any, {
      draftId: dm.draft.id,
      franchiseId: forTurn ? (typeof req.body?.franchiseId === "string" ? req.body.franchiseId : null) : dm.mine!.id,
      playerId: String(req.body?.playerId ?? ""),
      bid: req.body?.bid != null ? Number(req.body.bid) : null,
      madeBy: forTurn ? "commissioner" : "user",
      madeByUserId: req.user.id,
      isInPool: (id) => pool.has(id),
      // The lot the room showed (AU2), and Max Players From One MLB Team for the team the lot goes to, both on the locked lot (DC14).
      lotNo: lotNoOf(req.body?.lotNo),
      clubCheck: (tx, fid, pid) => mlbTeamPickProblem(tx, dm.league, dm.draft.id, fid, pid, lookupPlayerFactsIn(tx)),
    }, clockNow());
    res.json(result);
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] nominate error:", "Failed to nominate"); }
});

/**
 * A proxy max bid on the open lot. In an auction held in the room the commissioner taps a team in: `franchiseId` names
 * the team and `max` is its bid (the room's bidding is open, every bid is the price).
 */
router.post("/api/hosted/drafts/:id/bid", isAuthenticated, async (req: any, res) => {
  try {
    const dm = await loadDraftMembership(req.params.id, req.user.id);
    if (!dm) return res.status(404).json({ error: "Draft not found" });
    const tapIn = typeof req.body?.franchiseId === "string" && dm.isCommissioner && inRoomAuction(dm.draft);
    if (!tapIn && !dm.mine) return res.status(403).json({ error: "You have no team in this league" });
    const result = await placeBid(db as any, {
      draftId: dm.draft.id, franchiseId: tapIn ? req.body.franchiseId : dm.mine!.id, max: Number(req.body?.max),
      madeBy: tapIn ? "commissioner" : "user",
      // The lot and player the room showed (AU2); an old open tab sends neither.
      lotNo: lotNoOf(req.body?.lotNo), playerId: typeof req.body?.playerId === "string" ? req.body.playerId : null,
      // Max Players From One MLB Team: a team may not bid on a player it could not hold, read on the locked lot.
      clubCheck: (tx, fid, pid) => mlbTeamPickProblem(tx, dm.league, dm.draft.id, fid, pid, lookupPlayerFactsIn(tx)),
    }, clockNow());
    res.json(result);
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] bid error:", "Failed to bid"); }
});

/** Sold: in an auction held in the room the commissioner closes the lot up now at the high bid (no clock runs). */
router.post("/api/hosted/drafts/:id/sold", isAuthenticated, commissionerAction(
  (dm, req) => sellRoomLot(db as any, dm.draft.id, { lotNo: lotNoOf(req.body?.lotNo), playerId: typeof req.body?.playerId === "string" ? req.body.playerId : null }, clockNow()),
));

export default router;
