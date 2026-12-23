/** Copies of a league (plan 8.4): clone, the wizard's copy source, and renew for the next season. */
import { Router } from "express";
import { seasonYearProblem } from "@shared/hosted/calendar";
import { clockNow } from "../lib/clock";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { etDate } from "../hosted/scoring/statSync";
import { cloneLeague, renewLeague } from "../hosted/renewClone";
import { copySourceOf } from "../hosted/copySource";
import { requireFullSeasonHosting } from "./hostingMiddleware";
import { writeLimiter, engineErrors } from "./hostedFunRequest";
import { commissionerOrReply, replyFailed } from "./hostedMember";

const router = Router();

// Renew and clone (plan 8.4).
router.post("/api/hosted/leagues/:id/fun/clone", isAuthenticated, writeLimiter, requireFullSeasonHosting, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    // A full-season league's copy (the Copy door, or Clone This League in Settings) is set up for a season the wizard
    // offers (W016), as the create route checks. The fun kinds keep their own season rules, and a clone sent without a
    // year keeps the source's, as Renew's does.
    if (m.league.kind === "dynasty" && req.body?.seasonYear != null) { const p = seasonYearProblem(Number(req.body.seasonYear), etDate(clockNow())); if (p) return res.status(400).json({ error: p }); }
    res.json(await cloneLeague(db as any, m.league, req.user.id, { name: req.body?.name ?? null, withTeams: req.body?.withTeams !== false, withManagers: !!req.body?.withManagers, seasonYear: req.body?.seasonYear ?? null }));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted-fun] clone error:", "Failed to clone"); }
});
// Copy a League I Run: what the setup wizard opens on to copy a full-season league (copySource.ts).
router.get("/api/hosted/leagues/:id/fun/copy-source", isAuthenticated, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    if (m.league.kind !== "dynasty") return res.status(400).json({ error: "Only a full-season league opens in the setup" });
    res.json(await copySourceOf(db as any, m.league, req.user.id));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted-fun] copy source error:", "Failed to read the league"); }
});
router.post("/api/hosted/leagues/:id/fun/renew", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    res.json(await renewLeague(db as any, m.league, req.user.id));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted-fun] renew error:", "Failed to renew"); }
});

export default router;
