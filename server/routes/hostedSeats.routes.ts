/** Who sits where: a team's auto-pick, co-commissioners, and taking a manager off, putting one on or removing a team. */
import { Router } from "express";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { nameCoCommissioner, dropTeamlessCoCommissioner, unassignFranchise, removeFranchise, assignFranchiseToMember } from "../hosted/fun/gaps";
import { engineErrors, loadMembership } from "./hostedFunRequest";
import { commissionerOrReply } from "./hostedMember";

const router = Router();

// ── Gaps: auto-pick, co-commissioners, unassign/remove, share card ──────────

router.post("/api/hosted/leagues/:id/fun/co-commissioner", isAuthenticated, async (req: any, res) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    // A co-commissioner with no team of their own is named by person, never by seat: only to drop them.
    if (!req.body?.franchiseId && req.body?.userId && req.body?.on !== true) return res.json(await dropTeamlessCoCommissioner(db as any, m.league, m.franchises, req.user.id, String(req.body.userId)));
    res.json(await nameCoCommissioner(db as any, m.league, m.franchises, req.user.id, String(req.body?.franchiseId ?? ""), req.body?.on === true));
  } catch (err) { if (!engineErrors(res, err)) res.status(500).json({ error: "Failed to update" }); }
});

router.post("/api/hosted/leagues/:id/fun/franchises/:fid/unassign", isAuthenticated, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    res.json(await unassignFranchise(db as any, m.league, req.params.fid, req.user.id));
  } catch (err) { if (!engineErrors(res, err)) res.status(500).json({ error: "Failed to unassign" }); }
});

/** Multiple teams per manager: seat an existing member on an open team as an extra team. */
router.post("/api/hosted/leagues/:id/fun/franchises/:fid/assign", isAuthenticated, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    res.json(await assignFranchiseToMember(db as any, m.league, req.params.fid, String(req.body?.userId ?? ""), req.user.id));
  } catch (err) { if (!engineErrors(res, err)) res.status(500).json({ error: "Failed to assign" }); }
});

router.post("/api/hosted/leagues/:id/fun/franchises/:fid/remove", isAuthenticated, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    res.json(await removeFranchise(db as any, m.league, req.params.fid, req.user.id));
  } catch (err) { if (!engineErrors(res, err)) res.status(500).json({ error: "Failed to remove" }); }
});

export default router;
