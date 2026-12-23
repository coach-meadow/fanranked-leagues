/**
 * Coming into a league (spec 1.3): the invite and claim previews, joining by code, and handing a league to the person
 * who will run it.
 */
import { Router } from "express";
import { HANDOFF_REFUSALS } from "../../shared/hosted/leagueHandoff";
import { acceptHandoff, cancelHandoffLink, handoffPreview, handoffTarget, makeHandoffLink } from "../hosted/leagueHandoff";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { invitePreview } from "../hosted/invitePreview";
import { claimTarget, joinByInvite, joinWebBody, leagueForInvite, SeatRefused } from "../hosted/joinLeague";
import { leagueTaken } from "../hosted/leagueTaken";
import { isAdminEmail } from "./middleware";
import { writeLimiter, engineErrors, loadMembership } from "./hostedFunRequest";
import { replyFailed } from "./hostedMember";

const router = Router();

router.get("/api/hosted/join/:code", async (req: any, res) => {
  try {
    const league = await leagueForInvite(db as any, req.params.code);
    if (!league) return res.status(404).json({ error: "That invite link is not valid" });
    // Invite redesign: one builder for the open-join link, the pinned ?team= link and the claim link.
    res.json(await invitePreview(db as any, league as any, { userId: req.user?.id ?? null, isAdmin: isAdminEmail(req.user?.email), pinnedTeamId: req.query?.team ? String(req.query.team) : null }));
  } catch (err) { replyFailed(res, err, "[hosted-fun] join preview error:", "Failed to load invite"); }
});

// The claim link's preview: the same page as the invite, pinned to that franchise. Claiming stays on POST /api/hosted/claim/:token.
router.get("/api/hosted/claim/:token", async (req: any, res) => {
  try {
    const target = await claimTarget(db as any, req.params.token);
    if (!target) return res.status(404).json({ error: "That claim link is not valid" });
    res.json(await invitePreview(db as any, target.league as any, { userId: req.user?.id ?? null, isAdmin: isAdminEmail(req.user?.email), claimToken: req.params.token }));
  } catch (err) { replyFailed(res, err, "[hosted-fun] claim preview error:", "Failed to load invite"); }
});

// ── Hand a league to the person who will run it ──

// The hand-off link's page: the league and the teams to pick from. Readable signed out, as an invite is.
router.get("/api/hosted/handoff/:token", async (req: any, res) => {
  try {
    const league = await handoffTarget(db as any, req.params.token);
    if (!league) return res.status(404).json({ error: HANDOFF_REFUSALS.gone });
    res.json(await handoffPreview(db as any, league, req.user?.id ?? null));
  } catch (err) { replyFailed(res, err, "[hosted-fun] hand-off preview error:", "Failed to load the league"); }
});

// Use the link: take a team and become the commissioner.
router.post("/api/hosted/handoff/:token", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    res.json(await acceptHandoff(db as any, req.params.token, req.user, req.body ?? {}));
  } catch (err) {
    if (err instanceof SeatRefused) return res.status(err.status).json(err.webBody());
    if (engineErrors(res, err)) return;
    replyFailed(res, err, "[hosted-fun] hand-off error:", "Failed to take over the league");
  }
});

// The commissioner makes the link (a FanRanked admin's own league only), or takes it away.
router.post("/api/hosted/leagues/:id/fun/handoff", isAuthenticated, async (req: any, res) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    res.json(await makeHandoffLink(db as any, m.league as any, req.user));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted-fun] hand-off link error:", "Failed to make the link"); }
});
router.delete("/api/hosted/leagues/:id/fun/handoff", isAuthenticated, async (req: any, res) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    res.json(await cancelHandoffLink(db as any, m.league as any, req.user));
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted-fun] hand-off cancel error:", "Failed to cancel the link"); }
});

// The checks and writes live in hosted/joinLeague.ts, which the app's join route runs too.
router.post("/api/hosted/join/:code", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const league = await leagueForInvite(db as any, req.params.code);
    if (!league) return res.status(404).json({ error: "That invite link is not valid" });
    const joined = await joinByInvite(db as any, league, req.user, req.body ?? {});
    leagueTaken(req, req.user.id);
    res.json(joinWebBody(joined));
  } catch (err) {
    if (err instanceof SeatRefused) return res.status(err.status).json(err.webBody());
    // A refused seat (a public room's house team, E7) answers with its own status and message.
    if (engineErrors(res, err)) return;
    replyFailed(res, err, "[hosted-fun] join error:", "Failed to join");
  }
});

export default router;
