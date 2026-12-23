/** The message board with its polls (plan 7.1) and the overseas watch board (plan 5.4). */
import { Router } from "express";
import { clockNow } from "../lib/clock";
import { hiddenUsersFor } from "../hosted/chatSafety";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { listIntl, addIntl, updateIntl, removeIntl, linkIntl } from "../hosted/intl";
import type { Membership } from "../hosted/membership";
import { listThreads, thread as boardThread, vote as boardVote, pinThread, removePost } from "../hosted/board";
import { boardActorOf, postBoardReply, postBoardThread } from "../hosted/boardPost";
import { leagueAction } from "./hostedRequest";

const router = Router();

const boardActor = (m: Membership, req: any) => boardActorOf(m, req.user.id as string);
router.get("/api/hosted/leagues/:id/board", isAuthenticated, leagueAction("member", async (m, req) => {
  const viewer = m.viewUserId ?? req.user.id;
  return listThreads(db as any, m.league.id, viewer, clockNow(), await hiddenUsersFor(db as any, viewer));
}));
router.post("/api/hosted/leagues/:id/board", isAuthenticated, leagueAction("member", (m, req) => postBoardThread(db as any, m.league.id, boardActor(m, req), req.body ?? {})));
router.get("/api/hosted/leagues/:id/board/:postId", isAuthenticated, leagueAction("member", async (m, req) => {
  const viewer = m.viewUserId ?? req.user.id;
  return boardThread(db as any, m.league.id, String(req.params.postId), viewer, clockNow(), await hiddenUsersFor(db as any, viewer));
}));
router.post("/api/hosted/leagues/:id/board/:postId/reply", isAuthenticated, leagueAction("member", (m, req) => postBoardReply(db as any, m.league.id, String(req.params.postId), boardActor(m, req), req.body ?? {})));
router.post("/api/hosted/leagues/:id/board/:postId/vote", isAuthenticated, leagueAction("member", (m, req) => boardVote(db as any, m.league.id, String(req.params.postId), req.user.id, Number(req.body?.optionIdx))));
router.post("/api/hosted/leagues/:id/board/:postId/pin", isAuthenticated, leagueAction("commissioner", (m, req) => pinThread(db as any, m.league.id, String(req.params.postId), req.body?.pinned !== false, boardActor(m, req))));
router.delete("/api/hosted/leagues/:id/board/:postId", isAuthenticated, leagueAction("member", (m, req) => removePost(db as any, m.league.id, String(req.params.postId), boardActor(m, req))));

// ── Overseas watch board (plan 5.4) ──────────────────────────────────────────

router.get("/api/hosted/leagues/:id/intl", isAuthenticated, leagueAction("member", async (m) => { await linkIntl(db as any, m.league.id).catch(() => null); return listIntl(db as any, m.league.id); }));
router.post("/api/hosted/leagues/:id/intl", isAuthenticated, leagueAction("commissioner", (m, req) => addIntl(db as any, m.league.id, req.body ?? {}, req.user.id)));
router.put("/api/hosted/leagues/:id/intl/:entryId", isAuthenticated, leagueAction("commissioner", (m, req) => updateIntl(db as any, m.league.id, String(req.params.entryId), req.body ?? {}, req.user.id)));
router.delete("/api/hosted/leagues/:id/intl/:entryId", isAuthenticated, leagueAction("commissioner", (m, req) => removeIntl(db as any, m.league.id, String(req.params.entryId), req.user.id)));

export default router;
