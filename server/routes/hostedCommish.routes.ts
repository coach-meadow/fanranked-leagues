/**
 * Commissioner tools (spec 13): league setup, notes and messages, invites, roster edits, overrides, the draft's
 * schedule and closing the season.
 */
import { Router } from "express";
import { isFootballKind } from "@shared/hosted/funRules";
import { outsideContest } from "../hosted/outsideContest";
import { assertClean } from "../lib/profanity";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { DraftEngineError } from "../hosted/core/errors";
import { assertChatClean } from "../hosted/chatSafetyError";
import { lookupPlayerFacts } from "../hosted/fun/playerFacts";
import { stepDownCoCommissioner } from "../hosted/fun/gaps";
import { retroRosterMove } from "../hosted/fun/retroMove";
import { setNote, messageLeague, commissionerRosterMove, resetDraft, closeSeason, rosterEditSearch, dismissInvite } from "../hosted/fun/commish";
import { memberSetupChecklist, transferCommissioner, setTeamCount, openSeasonWithRosters, resolveUnmatched } from "../hosted/leagueSetup";
import { standingsRows } from "../hosted/fun/standingsRows";
import { seasonOverFor } from "../hosted/fun/seasonClose";
import { rescheduleLeagueDraft } from "../hosted/draftCommish";
import { emailInvites } from "../hosted/fun/inviteEmail";
import {
  addMatchupAdjustment, addMoveCountAdjustment, addTeamAdjustment, clearPlayerOverride, clearWaiverOverride,
  overridesView, podiumChoices, setPlayerOverride, setPodiumOverride, setWaiverOverride, teamMoveCounts,
  undoAdjustment, undoMoveCountAdjustment, undoPodiumOverride, waiverDateStatus,
} from "../hosted/commishOverrides";
import { isAdminEmail } from "./middleware";
import { writeLimiter, loadMembership, commish, commishAct, member } from "./hostedFunRequest";
import { memberOrReply, replyFailed } from "./hostedMember";

const router = Router();

/** A co-commissioner steps down on their own (onboarding gap 6). */
router.post("/api/hosted/leagues/:id/fun/co-commissioner/step-down", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: "League not found" });
    const refusal = await stepDownCoCommissioner(db as any, m.league, req.user.id);
    if (refusal) return res.status(400).json({ error: refusal.message });
    res.json({ ok: true });
  } catch (err) { replyFailed(res, err, "[hosted-fun] step down error:", "Request failed"); }
});

/** The setup checklist the commissioner works through until the season opens. */
router.get("/api/hosted/leagues/:id/fun/setup", isAuthenticated, async (req: any, res) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    res.json(await memberSetupChecklist(db as any, m));
  } catch (err) { replyFailed(res, err, "[hosted-fun] setup error:", "Request failed"); }
});
router.post("/api/hosted/leagues/:id/fun/setup/unmatched-resolve", isAuthenticated, writeLimiter, commishAct(async (m, req) => resolveUnmatched(db as any, m.league.id, String(req.body?.team ?? ""), String(req.body?.name ?? ""))));
router.post("/api/hosted/leagues/:id/fun/transfer-commissioner", isAuthenticated, writeLimiter, commishAct(async (m, req) => transferCommissioner(db as any, m.league as any, req.user.id, String(req.body?.userId ?? ""))));
router.post("/api/hosted/leagues/:id/fun/team-count", isAuthenticated, writeLimiter, commishAct(async (m, req) => setTeamCount(db as any, m.league as any, req.user.id, Number(req.body?.teamCount))));
router.post("/api/hosted/leagues/:id/fun/setup/start-season", isAuthenticated, writeLimiter, commishAct(async (m, req) => openSeasonWithRosters(db as any, m.league as any, req.user.id, { confirmUnclaimed: req.body?.confirmUnclaimed === true })));

// One commissioner note (on-ramp PRD bug 4, Sep 24 2026): the pinned banner and the League tab card read and write this field.
// The chat word filter runs first, so a slur answers 422 chat_refused as in chat; the name screen still refuses swearing here.
router.put("/api/hosted/leagues/:id/fun/note", isAuthenticated, writeLimiter, commish(async (m, req) => { assertChatClean(String(req.body?.body ?? "")); assertClean(String(req.body?.body ?? ""), "That note"); return { note: await setNote(db as any, m.league as any, req.user.id, String(req.body?.body ?? ""), m.mine?.name ?? null) }; }));

router.post("/api/hosted/leagues/:id/fun/message", isAuthenticated, writeLimiter, commish(async (m, req) =>
  messageLeague(db as any, m.league as any, req.user.id, String(req.body?.subject ?? ""), String(req.body?.body ?? ""))));

router.post("/api/hosted/leagues/:id/fun/invite/email", isAuthenticated, writeLimiter, commish(async (m, req) => {
  const emails = Array.isArray(req.body?.emails) ? req.body.emails.map(String) : String(req.body?.emails ?? "").split(/[\s,;]+/);
  // `franchiseId`: one open team's claim link instead of the invite link (inviteEmail.ts inviteLinkFor).
  return emailInvites(db as any, m.league as any, req.user.id, { emails, note: String(req.body?.note ?? ""), resend: !!req.body?.resend, franchiseId: req.body?.franchiseId ? String(req.body.franchiseId) : null });
}));

// Takes an emailed address off the checklist's "Emailed, not yet in" list and out of the reminder before the draft.
router.post("/api/hosted/leagues/:id/fun/invite/dismiss", isAuthenticated, writeLimiter, commish(async (m, req) =>
  dismissInvite(db as any, m.league as any, req.user.id, String(req.body?.email ?? ""))));

router.post("/api/hosted/leagues/:id/fun/roster-edit", isAuthenticated, writeLimiter, commish(async (m, req) =>
  commissionerRosterMove(db as any, m.league as any, req.user.id, String(req.body?.franchiseId ?? ""), { add: req.body?.add ? String(req.body.add) : null, drop: req.body?.drop ? String(req.body.drop) : null, poolOverride: req.body?.override === true })));

/** Retroactive transaction execution: the same commissioner move with a past effective date; finished weeks re-score. */
router.post("/api/hosted/leagues/:id/fun/roster-edit-retro", isAuthenticated, writeLimiter, commishAct(async (m, req) => {
  const b = req.body ?? {};
  const s = (v: any) => (v ? String(v) : null);
  return retroRosterMove(db as any, m.league as any, req.user.id, {
    franchiseId: String(b.franchiseId ?? ""), add: s(b.add), drop: s(b.drop), toFranchiseId: s(b.toFranchiseId), slot: s(b.slot),
    effectiveDate: String(b.effectiveDate ?? ""), poolOverride: b.override === true,
  });
}));

// Commissioner overrides (Fantrax parity, Nov 2026): every member reads the decisions; only a commissioner makes or undoes one.
router.get("/api/hosted/leagues/:id/fun/commish-overrides", isAuthenticated, member(async (m) => overridesView(db as any, m.league as any)));
router.post("/api/hosted/leagues/:id/fun/commish/adjustments", isAuthenticated, writeLimiter, commishAct(async (m, req) => {
  const b = req.body ?? {};
  if (b.kind === "matchup") return addMatchupAdjustment(db as any, m.league.id, req.user.id, { matchupId: String(b.matchupId ?? ""), a: b.a, b: b.b, reason: b.reason });
  return addTeamAdjustment(db as any, m.league.id, req.user.id, { franchiseId: String(b.franchiseId ?? ""), field: b.field, amount: b.amount, reason: b.reason, category: b.category ?? null });
}));
router.delete("/api/hosted/leagues/:id/fun/commish/adjustments/:adjustmentId", isAuthenticated, writeLimiter, commishAct(async (m, req) => undoAdjustment(db as any, m.league.id, req.user.id, String(req.params.adjustmentId))));
router.get("/api/hosted/leagues/:id/fun/commish/podium/:season", isAuthenticated, commishAct(async (m, req) => podiumChoices(db as any, m.league as any, Number(req.params.season))));
router.post("/api/hosted/leagues/:id/fun/commish/podium", isAuthenticated, writeLimiter, commishAct(async (m, req) => {
  const b = req.body ?? {};
  return setPodiumOverride(db as any, m.league.id, req.user.id, { season: Number(b.season), first: b.first, second: b.second ?? null, third: b.third ?? null, reason: b.reason });
}));
router.delete("/api/hosted/leagues/:id/fun/commish/podium/:season", isAuthenticated, writeLimiter, commishAct(async (m, req) => undoPodiumOverride(db as any, m.league.id, req.user.id, Number(req.params.season))));
router.post("/api/hosted/leagues/:id/fun/commish/players", isAuthenticated, writeLimiter, commishAct(async (m, req) => {
  const b = req.body ?? {};
  return setPlayerOverride(db as any, m.league.id, req.user.id, { playerId: String(b.playerId ?? ""), positions: b.positions ?? null, pool: b.pool ?? null, reason: b.reason });
}));
router.delete("/api/hosted/leagues/:id/fun/commish/players/:playerId", isAuthenticated, writeLimiter, commishAct(async (m, req) => clearPlayerOverride(db as any, m.league.id, req.user.id, String(req.params.playerId))));
// Waiver Dates and Move Counts: the same commissioner overrides, logged and posted to chat, each with an undo.
router.post("/api/hosted/leagues/:id/fun/commish/waiver-dates", isAuthenticated, writeLimiter, commishAct(async (m, req) => {
  const b = req.body ?? {};
  return setWaiverOverride(db as any, m.league.id, req.user.id, { playerId: String(b.playerId ?? ""), clear: b.clear === true, until: b.until ?? null, reason: b.reason });
}));
router.get("/api/hosted/leagues/:id/fun/commish/waiver-dates/:playerId", isAuthenticated, commishAct(async (m, req) => waiverDateStatus(db as any, m.league as any, String(req.params.playerId))));
router.delete("/api/hosted/leagues/:id/fun/commish/waiver-dates/:playerId", isAuthenticated, writeLimiter, commishAct(async (m, req) => clearWaiverOverride(db as any, m.league.id, req.user.id, String(req.params.playerId))));
router.get("/api/hosted/leagues/:id/fun/commish/move-counts/:franchiseId", isAuthenticated, commishAct(async (m, req) => teamMoveCounts(db as any, m.league as any, String(req.params.franchiseId))));
router.post("/api/hosted/leagues/:id/fun/commish/move-counts", isAuthenticated, writeLimiter, commishAct(async (m, req) => {
  const b = req.body ?? {};
  return addMoveCountAdjustment(db as any, m.league.id, req.user.id, { franchiseId: String(b.franchiseId ?? ""), counter: b.counter, window: b.window, amount: b.amount, reason: b.reason });
}));
router.delete("/api/hosted/leagues/:id/fun/commish/move-counts/:adjustmentId", isAuthenticated, writeLimiter, commishAct(async (m, req) => undoMoveCountAdjustment(db as any, m.league.id, req.user.id, String(req.params.adjustmentId))));

router.get("/api/hosted/leagues/:id/fun/roster-edit/search", isAuthenticated, commish((m, req) => rosterEditSearch(db as any, m.league as any, String(req.query.q ?? ""))));

/**
 * Change time (Draft tab, Sep 27 2026): move the scheduled draft in place; order, queues and pool stay. A rounds change
 * that would take a league built for the Grand Prize out of it stops with the warning (grandPrize/ruleChange.ts) until
 * the commissioner sends it again with confirmGrandPrize: true.
 */
router.put("/api/hosted/leagues/:id/fun/draft/schedule", isAuthenticated, writeLimiter, commishAct(async (m, req) => {
  // A start moved to on or before the keeper deadline is held the same way (draftStartGuard.ts) until sent with confirmKeeperCut: true.
  const { confirmGrandPrize, confirmKeeperCut, ...body } = req.body ?? {};
  const draftCheck = confirmGrandPrize === true ? undefined : outsideContest().draftGuard({ isAdmin: isAdminEmail(req.user?.email) });
  return rescheduleLeagueDraft(db as any, m.league as any, req.user.id, body, Date.now(), { draftCheck, keeperDeadlineHold: confirmKeeperCut !== true });
}));

router.post("/api/hosted/leagues/:id/fun/draft/reset", isAuthenticated, writeLimiter, commish(async (m, req) => resetDraft(db as any, m.league as any, req.user.id)));

router.post("/api/hosted/leagues/:id/fun/close-season", isAuthenticated, writeLimiter, commish(async (m, req) => {
  // A football league closes itself at the archive, from its own standings (server/hosted/fb/commish.ts fbCloseSeason, D8).
  if (isFootballKind(m.league.kind)) throw new DraftEngineError("bad_kind", "A football league closes on its own once the final round settles.");
  // Oct 2 2026: the season-over rule runs first; the commissioner can still force a close with the standings as they are.
  const over = await seasonOverFor(db as any, m.league as any);
  if (!over.over && !req.body?.force) throw new DraftEngineError("season_not_over", `${over.reason} Close anyway and the standings freeze as they are now.`);
  return closeSeason(db as any, m.league as any, req.user.id, await standingsRows(db as any, m.league as any, m.franchises, lookupPlayerFacts), { reason: over.reason, forced: !over.over });
}));

export default router;
