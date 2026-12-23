/** Getting a league going (spec 10): a new invite code and the draft-time poll. */
import { Router } from "express";
import { clockNow } from "../lib/clock";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { hasSeat } from "../hosted/actingFranchise";
import { setDraftPoll, voteDraftPoll, pollTally, regenerateInviteCode, newInviteCode } from "../hosted/fun/onboarding";
import { applyDraftPollWinner } from "../hosted/fun/draftSchedule";
import { engineErrors, loadMembership } from "./hostedFunRequest";

const router = Router();

router.post("/api/hosted/leagues/:id/invite/regenerate", isAuthenticated, async (req: any, res) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    res.json(await regenerateInviteCode(db as any, m.league, req.user.id, newInviteCode()));
  } catch (err) {
    if (!engineErrors(res, err)) res.status(500).json({ error: "Failed to regenerate invite" });
  }
});

router.put("/api/hosted/leagues/:id/fun/draft-poll", isAuthenticated, async (req: any, res) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    const options = Array.isArray(req.body?.options) ? req.body.options.map(String) : [];
    // WP4 4.5: an optional close time, and whether the draft moves to the winner when it closes.
    const closesAt = req.body?.closesAt ? String(req.body.closesAt) : null;
    const poll = await setDraftPoll(db as any, m.league, req.user.id, options, { closesAt, autoApply: req.body?.autoApply === true });
    res.json({ ok: true, poll: pollTally(poll) });
  } catch (err) {
    if (!engineErrors(res, err)) res.status(500).json({ error: "Failed to save poll" });
  }
});

/** Use the Winner (WP4 4.5): the commissioner closes the poll and moves the scheduled draft to the winning time. */
router.put("/api/hosted/leagues/:id/fun/draft-poll/apply", isAuthenticated, async (req: any, res) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    const r = await applyDraftPollWinner(db as any, m.league, req.user.id, clockNow());
    res.json({ ok: true, applied: r.applied, winner: r.winner, reason: r.reason, poll: pollTally(r.poll ?? undefined) });
  } catch (err) {
    if (!engineErrors(res, err)) res.status(500).json({ error: "Failed to use the winner" });
  }
});

router.post("/api/hosted/leagues/:id/fun/draft-poll/vote", isAuthenticated, async (req: any, res) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m || !m.isMember) return res.status(404).json({ error: "League not found" });
    if (!hasSeat(m)) return res.status(403).json({ error: "Only a manager in this league can vote" });
    const poll = await voteDraftPoll(db as any, m.league, req.user.id, Number(req.body?.option));
    res.json({ ok: true, poll: pollTally(poll), myVote: Number(req.body?.option) });
  } catch (err) {
    if (!engineErrors(res, err)) res.status(500).json({ error: "Failed to vote" });
  }
});

export default router;
