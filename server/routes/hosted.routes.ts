/**
 * FanRanked Leagues (hosted platform) API: the core routers in the order they answer, behind the team lock gate and
 * the write limit. Each is a thin HTTP layer; the rules live in server/hosted. What they share (the caller's place in
 * a league or draft, refusals, wrappers) is hostedRequest.ts. The hooks the engines ask (who is in a room, what a
 * queue may pick, what a seat change starts) are set here.
 */
import { Router } from "express";
import { lookupPlayerFacts } from "../hosted/fun/playerFacts";
import { lockGatedWrite } from "@shared/hosted/leagueGuards";
import { clockNow } from "../lib/clock";
import { db } from "../db";
import { setSeatChanging, setSeatTaken, setSeatSaved } from "../hosted/openSeats";
import { beforeSeatChange, afterSeatTaken, afterSeatSaved } from "../hosted/publicRooms";
import { setDraftLegality, setDraftPoolCheck, setDraftRoomPresence } from "../hosted/draftEngine";
import { makeLegalFilter } from "../hosted/clockWorker";
import { resolveDraftPool, type PoolFilter } from "../hosted/pool";
import { roomRoll } from "../hosted/draftPresence";
import { lockGatedTeam, teamLockRefusal } from "../hosted/legality";
import { drawOrdersWhenFull } from "../hosted/draftOrder";
import { outsideGameIfAny } from "../hosted/outsideGame";
import { loadMembership, writeLimiter } from "./hostedRequest";
import leaguesRoutes from "./hostedLeagues.routes";
import draftRoomRoutes from "./hostedDraftRoom.routes";
import draftToolsRoutes from "./hostedDraftTools.routes";
import draftPoolRoutes from "./hostedDraftPool.routes";
import scoringRoutes from "./hostedScoring.routes";
import rostersRoutes from "./hostedRosters.routes";
import waiversRoutes from "./hostedWaivers.routes";
import tradesRoutes from "./hostedTrades.routes";
import legalityRoutes from "./hostedLegality.routes";
import tradeAssetsRoutes from "./hostedTradeAssets.routes";
import recordsRoutes from "./hostedRecords.routes";
import assistantRoutes from "./hostedAssistant.routes";
import constitutionRoutes from "./hostedConstitution.routes";
import boardRoutes from "./hostedBoard.routes";
import keepersRoutes from "./hostedKeepers.routes";
import contractsRoutes from "./hostedContracts.routes";
import rosterSheetRoutes from "./hostedRosterSheet.routes";
import duesRoutes from "./hostedDues.routes";
import seasonRoutes from "./hostedSeason.routes";
import chatRoutes from "./hostedChat.routes";
import availabilityRoutes from "./hostedAvailability.routes";
import pushTokensRoutes from "./hostedPushTokens.routes";
import sourceLeagueRoutes from "./hostedSourceLeague.routes";

const router = Router();

/**
 * Team locks: a locked team's manager
 * cannot change the lineup, add, drop, claim, trade, edit the trade block or declare keepers.
 * One gate in front of every manager write so no route can miss it; the commissioner is exempt.
 * Trades are also checked inside the engine, which covers the other side of a deal.
 * The gate reads the league id as the route does (decoded), and a write it cannot check does not go through
 *: skipping the lock on a lookup error let a malformed id past it.
 */
router.use(async (req: any, res: any, next: any) => {
  if (req.method === "GET" || !req.user) return next();
  const hit = lockGatedWrite(req.path);
  if (!hit) return next();
  if (hit.leagueId == null) return res.status(400).json({ error: "Bad league id" });
  try {
    const m = await loadMembership(hit.leagueId, req.user.id);
    // The decision lives in legality.ts (teamLockRefusal), so the app's writes ask the same one.
    // The team the write acts on: a commissioner may name another team in the body (lockGatedTeam).
    const team = m ? lockGatedTeam(m.franchises, m.mine, m.isCommissioner, req.body) : null;
    const refused = m && team ? await teamLockRefusal(db as any, m.league, team, m.isCommissioner, hit.path, req.body, m.viewUserId ?? req.user.id) : null;
    if (refused) return res.status(423).json(refused);
  } catch (e) {
    console.warn("[hosted] lock gate:", e);
    return res.status(503).json({ error: "Could not check the team lock. Try again." });
  }
  next();
});

// Playoff Draft position limits on every autopick path: pick-from-queue on the clock and the
// automated draft's queues run through the same check the clock worker applies at expiry.
setDraftLegality(makeLegalFilter(lookupPlayerFacts as any));
// Queue pool guard (EN3): an autopick from a queue skips a queued player the draft's pool no longer holds.
setDraftPoolCheck(async (draft, tx) => {
  const pool = await resolveDraftPool(draft.poolFilter as PoolFilter, { leagueId: draft.leagueId, db: tx });
  return (id) => pool.has(id);
});
// Pick at Once for Managers Not in the Room: the engine asks who is in a draft's room (draftPresence.ts).
setDraftRoomPresence(roomRoll());
// A public room fills, draws its order and schedules its draft on the seat write that fills it (Best Ball 40 plan D3),
// and once that seat is saved the next room opens (E3). Before any seat write a room takes its locks, refuses a house
// team and, on a vacate, ends its vote on house teams (E7).
// A game plugged in from outside (outsideGame.ts) applies its own seat rules first.
setSeatChanging(async (tx, franchiseId, change) => { await outsideGameIfAny()?.beforeSeatChange(tx, franchiseId, change); return beforeSeatChange(tx, franchiseId, change); });
setSeatTaken(async (tx, franchiseId) => { await outsideGameIfAny()?.afterSeatTaken(tx, franchiseId); return afterSeatTaken(tx, franchiseId); });
// After the seat commits: a public room opening the next one (E3), and a league that just filled drawing any random
// draft order that waited for it. Each runs whatever the other did.
setSeatSaved(async (sdb, franchiseId, taken) => {
  await Promise.resolve(afterSeatSaved(sdb, franchiseId, taken)).catch((e) => console.error("[seats] room after seat saved:", e));
  await drawOrdersWhenFull(sdb, franchiseId, clockNow()).catch((e) => console.error("[seats] draft order draw on fill:", e));
});

// C9: per-user write budget across every hosted mutation. Reads are free;
// the Stripe webhook is machine traffic and exempt.
router.use("/api/hosted", (req, res, next) =>
  req.path.endsWith("/dues/webhook") ? next() : writeLimiter(req, res, next));

// Mounted in one fixed order, so a path two of them could match is always answered by the same one.
router.use(leaguesRoutes);
router.use(draftRoomRoutes);
router.use(draftToolsRoutes);
router.use(draftPoolRoutes);
router.use(scoringRoutes);
router.use(rostersRoutes);
router.use(waiversRoutes);
router.use(tradesRoutes);
router.use(legalityRoutes);
router.use(tradeAssetsRoutes);
router.use(recordsRoutes);
router.use(assistantRoutes);
router.use(constitutionRoutes);
router.use(boardRoutes);
router.use(keepersRoutes);
router.use(contractsRoutes);
router.use(rosterSheetRoutes);
router.use(duesRoutes);
router.use(seasonRoutes);
router.use(chatRoutes);
router.use(availabilityRoutes);
router.use(pushTokensRoutes);
router.use(sourceLeagueRoutes);

export default router;
