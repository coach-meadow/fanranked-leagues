/** Side games (plan 7.8): weekly pick-em and the prospect bracket. */
import { Router } from "express";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { pickemView, submitPickem, bracketView, startBracket, submitBracketEntry, voteBracket, closeBracketRound, clearBracket } from "../hosted/sideGames";
import { writeLimiter, engineErrors, loadMembership } from "./hostedFunRequest";
import { replyFailed } from "./hostedMember";

const router = Router();

// Side games (plan 7.8): weekly pick-em and the prospect bracket.
async function sideGame(req: any, res: any, commissioner: boolean, fn: (m: any) => Promise<any>) {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    if (commissioner && !m.isCommissioner) return res.status(403).json({ error: "Commissioner only" });
    // Hardening plan 0.3: picks and bracket votes come from teams in the league, not any signed-in user.
    if (!commissioner && !m.mine && !m.isCommissioner) return res.status(403).json({ error: "You have no team in this league" });
    res.json(await fn(m));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted-fun] side game error:", "Failed"); }
}
router.get("/api/hosted/leagues/:id/fun/side-games/pickem", isAuthenticated, (req: any, res) => sideGame(req, res, false, (m) => pickemView(db as any, m.league, m.viewUserId ?? req.user.id)));
router.post("/api/hosted/leagues/:id/fun/side-games/pickem", isAuthenticated, writeLimiter, (req: any, res) => sideGame(req, res, false, (m) => submitPickem(db as any, m.league, req.user.id, String(req.body?.key ?? ""), req.body?.picks)));
router.get("/api/hosted/leagues/:id/fun/side-games/bracket", isAuthenticated, (req: any, res) => sideGame(req, res, false, (m) => bracketView(db as any, m.league, m.viewUserId ?? req.user.id)));
router.post("/api/hosted/leagues/:id/fun/side-games/bracket/start", isAuthenticated, writeLimiter, (req: any, res) => sideGame(req, res, true, (m) => startBracket(db as any, m.league, req.user.id, Number(req.body?.size ?? 8), { playerIds: Array.isArray(req.body?.playerIds) ? req.body.playerIds.map(String) : undefined })));
router.post("/api/hosted/leagues/:id/fun/side-games/bracket/entry", isAuthenticated, writeLimiter, (req: any, res) => sideGame(req, res, false, (m) => submitBracketEntry(db as any, m.league, req.user.id, req.body)));
router.post("/api/hosted/leagues/:id/fun/side-games/bracket/vote", isAuthenticated, writeLimiter, (req: any, res) => sideGame(req, res, false, (m) => voteBracket(db as any, m.league, req.user.id, Number(req.body?.pair), String(req.body?.playerId ?? ""))));
router.post("/api/hosted/leagues/:id/fun/side-games/bracket/close", isAuthenticated, writeLimiter, (req: any, res) => sideGame(req, res, true, (m) => closeBracketRound(db as any, m.league, req.user.id)));
router.delete("/api/hosted/leagues/:id/fun/side-games/bracket", isAuthenticated, writeLimiter, (req: any, res) => sideGame(req, res, true, (m) => clearBracket(db as any, m.league, req.user.id)));

export default router;
