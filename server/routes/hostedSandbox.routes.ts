/** A sandbox copy of the league (plan 7.7), and the season year of a league that has not started. */
import { Router } from "express";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { createSandbox, deleteSandbox } from "../hosted/sandbox";
import { setSeasonYear } from "../hosted/leagueLifecycle";
import { writeLimiter, engineErrors } from "./hostedFunRequest";
import { commissionerOrReply, replyFailed } from "./hostedMember";

const router = Router();

// Season simulation mode (plan 7.7): a sandbox copy of the league.
router.post("/api/hosted/leagues/:id/fun/sandbox", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    res.json(await createSandbox(db as any, m.league, req.user.id));
  } catch (err: any) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted-fun] sandbox error:", `The sandbox was not made: ${String(err?.message ?? err).slice(0, 200)}`); }
});
router.delete("/api/hosted/leagues/:id/fun/sandbox", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    res.json(await deleteSandbox(db as any, m.league, req.user.id));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted-fun] sandbox delete error:", "Failed to delete the sandbox"); }
});

// League lifecycle (SCV acceptance, Sep 3): the season year edits while the league is unstarted.
router.patch("/api/hosted/leagues/:id/fun/season", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    res.json(await setSeasonYear(db as any, m.league, Number(req.body?.seasonYear), req.user.id));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted-fun] season year error:", "Failed to change the season"); }
});

export default router;
