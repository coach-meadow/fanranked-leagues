/** Teams with no manager, the marketplace and public league pages (plan 7.5). */
import { Router } from "express";
import { outsideContest } from "../hosted/outsideContest";
import { PUBLIC_LISTING_CACHE } from "../lib/httpCache";
import { resolveLeagueId } from "../hosted/fun/leagueNumber";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { joinPathFor } from "../hosted/joinLeague";
import { loadMembership as loadLeagueMembership } from "../hosted/membership";
import { openTeam, closeTeam, claimOrphan, publicLeague, marketplaceList } from "../hosted/orphans";
import { leagueTaken } from "../hosted/leagueTaken";
import { isAdminEmail } from "./middleware";
import { writeLimiter, engineErrors } from "./hostedFunRequest";
import { publicListingCache, PUBLIC_LISTING_TTL_MS } from "./hostedPublic.routes";
import { commissionerOrReply, replyFailed } from "./hostedMember";

const router = Router();

// Orphan teams, marketplace and public league pages (plan 7.5).
router.get("/api/hosted/market", async (req: any, res) => {
  try {
    // Polled every minute by every open market page: one build serves them all (perf S7). The Grand Prize chip is
    // admins only until launch, so a viewer who sees it reads a build of its own that no shared cache keeps.
    const viewer = { isAdmin: isAdminEmail(req.user?.email) };
    const listing = outsideContest().listing(viewer);
    const body = await publicListingCache.getOrCompute(`market:${listing.variant}`, PUBLIC_LISTING_TTL_MS, () => marketplaceList(db as any, Date.now(), viewer));
    res.set("Cache-Control", listing.publicCache ? PUBLIC_LISTING_CACHE : "private, no-store");
    res.json(body);
  }
  catch (err) { replyFailed(res, err, "[hosted-fun] market error:", "Failed"); }
});
router.get("/api/hosted/public/leagues/:id", async (req: any, res) => {
  try { res.json(await publicLeague(db as any, String(req.params.id))); }
  catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted-fun] public league error:", "Failed"); }
});
// The league page signed out: where to join a public league that seats a new manager now, so the sign-in
// message can offer Join This League (the join page signs the reader in itself). The same rule as the meta's joinPath
// (hosted/joinLeague.ts joinPathFor); a private league, a full one or no league at all answers null, never its code.
router.get("/api/hosted/public/leagues/:id/join-path", async (req: any, res) => {
  try {
    const m = await loadLeagueMembership(db as any, String(req.params.id), null).catch(() => null);
    res.json({ joinPath: m ? await joinPathFor(db as any, m) : null });
  } catch (err) { replyFailed(res, err, "[hosted-fun] join path error:", "Failed"); }
});
router.post("/api/hosted/leagues/:id/fun/franchises/:fid/open", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    res.json(await openTeam(db as any, m.league.id, String(req.params.fid), req.user.id, String(req.body?.note ?? "")));
  } catch (err: any) { if (!engineErrors(res, err)) res.status(500).json({ error: "Failed to open the team" }); }
});
router.post("/api/hosted/leagues/:id/fun/franchises/:fid/close-orphan", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    res.json(await closeTeam(db as any, m.league.id, String(req.params.fid), req.user.id));
  } catch (err: any) { if (!engineErrors(res, err)) res.status(500).json({ error: "Failed" }); }
});
router.post("/api/hosted/leagues/:id/fun/franchises/:fid/claim", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const leagueId = await resolveLeagueId(db as any, String(req.params.id));
    const taken = await claimOrphan(db as any, leagueId, String(req.params.fid), { id: req.user.id }, req.body?.teamName ?? null);
    leagueTaken(req, req.user.id);
    res.json(taken);
  } catch (err: any) { if (!engineErrors(res, err)) res.status(500).json({ error: "Failed to take the team" }); }
});

export default router;
