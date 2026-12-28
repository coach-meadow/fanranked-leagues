/**
 * Between seasons (plan 4.4): rollover and its undo, past seasons, keepers with their cut and records, the dynasty
 * board and Keeper Value.
 */
import { Router } from "express";
import { eq } from "drizzle-orm";
import { hostedRosters } from "@shared/schema";
import { clockNow } from "../lib/clock";
import { settingsViewerOf } from "../hosted/leagueApi";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { applyKeeperCuts, keeperCutState, keeperCutDrafted, keeperCutUndoState, undoKeeperCut, teamsLockingEmptyFor } from "../hosted/keeperCuts";
import { fixKeeperRecord, keeperRecords } from "../hosted/keeperRecords";
import { startupDraftOf } from "../hosted/draftSetup";
import { DraftEngineError } from "../hosted/core/errors";
import { rolloverPreview, rolloverSeason, undoRollover, seasonHistory, keepersState, declareKeepers } from "../hosted/rollover";
import { dynastyBoardFor, keeperPicksHidden } from "../hosted/dynastyBoard";
import { keeperPreviewRoster } from "../hosted/keeperPreview";
import { keeperOutlookFor, keeperMarketFor, picksKeeperFor, dynastyPowerFor } from "../hosted/keeperOutlook";
import { rankMetrics } from "../hosted/rankMetrics";
import { leagueAction } from "./hostedRequest";

const router = Router();

router.get("/api/hosted/leagues/:id/rollover", isAuthenticated, leagueAction("commissioner", (m) => rolloverPreview(db as any, m.league.id)));
router.post("/api/hosted/leagues/:id/rollover", isAuthenticated, leagueAction("commissioner", (m, req) =>
  rolloverSeason(db as any, m.league.id, req.user.id, { duesAmount: req.body?.duesAmount != null && req.body.duesAmount !== "" ? Number(req.body.duesAmount) : null, force: req.body?.force === true }),
));
/** Undo Rollover (every league, Nov 16 2026): back to the rollover's backup within 48 hours (GET /rollover's `undo` says when). */
router.post("/api/hosted/leagues/:id/rollover/undo", isAuthenticated, leagueAction("commissioner", (m, req) => undoRollover(db as any, m.league, req.user.id)));
router.get("/api/hosted/leagues/:id/history", isAuthenticated, leagueAction("member", (m) => seasonHistory(db as any, m.league)));
router.get("/api/hosted/leagues/:id/keepers", isAuthenticated, leagueAction("member", (m, req) => keepersState(db as any, m.league, m.isCommissioner && typeof req.query.franchiseId === "string" ? String(req.query.franchiseId) : m.mine?.id ?? null)));
/** Keeper cut (onboarding gap 3): lock the declarations and release the rest, once per season. */
router.get("/api/hosted/leagues/:id/keepers/cut", isAuthenticated, leagueAction("commissioner", async (m) => ({
  ...keeperCutState(m.league, await db.select({ keeper: hostedRosters.keeper }).from(hostedRosters).where(eq(hostedRosters.leagueId, m.league.id))),
  drafted: keeperCutDrafted(m.league),
  // Undo Keeper Cut: whether this season's cut can be undone, and why not.
  undo: await keeperCutUndoState(db as any, m.league),
  // KE1: the teams this lock would empty though nobody saved keepers for them; the confirm names them.
  unsaved: (await teamsLockingEmptyFor(db as any, m.league)).map((t) => ({ name: t.name, hasManager: t.hasManager })),
})));
router.post("/api/hosted/leagues/:id/keepers/cut", isAuthenticated, leagueAction("commissioner", (m, req) => applyKeeperCuts(db as any, m.league, req.user.id)));
/** Undo Keeper Cut: rosters, flags, salaries and the ledger back from the cut's backup, until the draft starts. */
router.post("/api/hosted/leagues/:id/keepers/cut/undo", isAuthenticated, leagueAction("commissioner", (m, req) => undoKeeperCut(db as any, m.league, req.user.id)));
router.put("/api/hosted/leagues/:id/keepers", isAuthenticated, leagueAction("member", (m, req) => {
  // The commissioner can declare for any team.
  const fid = m.isCommissioner && typeof req.body?.franchiseId === "string" ? String(req.body.franchiseId) : m.mine?.id;
  if (!fid || !m.franchises.some((f) => f.id === fid)) throw new DraftEngineError("bad_franchise", "you have no team in this league");
  // Keeper customization: the commissioner may declare for any team after the deadline.
  return declareKeepers(db as any, m.league, fid, Array.isArray(req.body?.playerIds) ? req.body.playerIds.map(String) : [], clockNow(), { commissioner: m.isCommissioner });
}));
/** Fix Keeper Records: every rostered player's keeper facts, for the commissioner's fix screen. */
router.get("/api/hosted/leagues/:id/keepers/ledger", isAuthenticated, leagueAction("commissioner", (m) => keeperRecords(db as any, m.league)));
/**
 * Keeper customization: the commissioner sets a player's keeper facts by hand (round, seasons kept in a row and in
 * all, and the price where the league prices keepers by the last price paid), with a reason for the commissioner log.
 * `franchiseId` names the copy when more than one team holds him. `price` absent leaves it; null clears it.
 */
router.put("/api/hosted/leagues/:id/keepers/ledger", isAuthenticated, leagueAction("commissioner", (m, req) => {
  const b = req.body ?? {};
  const opt = (v: unknown) => (v == null || v === "" ? null : Number(v));
  return fixKeeperRecord(db as any, m.league, {
    playerId: String(b.playerId ?? ""), franchiseId: typeof b.franchiseId === "string" && b.franchiseId ? b.franchiseId : null,
    round: opt(b.round), kept: Number(b.kept ?? 0), keptTotal: opt(b.keptTotal),
    ...("price" in b ? { price: opt(b.price) } : {}), reason: typeof b.reason === "string" ? b.reason : null,
  }, req.user.id);
}));

/**
 * Keeper Preview (League Settings > Keepers, Oct 8 2026): one team's roster with what the preview prices it from.
 * A manager sees their own team; the commissioner may pick any team (?team=).
 */
router.get("/api/hosted/leagues/:id/keepers/preview", isAuthenticated, leagueAction("member", (m, req) => {
  const asked = typeof req.query?.team === "string" ? String(req.query.team) : null;
  const fid = asked && m.isCommissioner ? asked : m.mine?.id ?? (m.isCommissioner ? m.franchises[0]?.id : null);
  if (!fid || !m.franchises.some((f) => f.id === fid)) throw new DraftEngineError("bad_franchise", "you have no team in this league");
  return keeperPreviewRoster(db as any, m.league, fid);
}));

/** Dynasty Management tab: every roster with keepers, the keeper rules and three seasons of picks by slot. */
router.get("/api/hosted/leagues/:id/dynasty", isAuthenticated, leagueAction("member", async (m, req) => {
  // Hide Rosters Until the Deadline: every roster shows here; another team's seats wait for their lock.
  const board = await dynastyBoardFor(db as any, m.league, { franchiseId: m.mine?.id ?? null, isCommissioner: m.isCommissioner, lineupViewer: settingsViewerOf(m) }, clockNow());
  // Rank By: consensus, the viewer's own boards, last season's values, next season's projection.
  const metrics = await rankMetrics(db as any, m.league, m.viewUserId ?? req.user.id, board.teams.flatMap((t) => t.players.map((p) => p.playerId)));
  return { ...board, metrics };
}));

/**
 * Keeper and Dynasty Values: ?team= one team's Keeper Value view and its rail cards, ?player=
 * one rostered player's Keeper Outlook. Every member sees every team's (costs and values, never who was declared); free
 * in every league. A league that keeps nobody answers { available: false } (shared/hosted/keeperOutlook.ts).
 */
router.get("/api/hosted/leagues/:id/keeper-outlook", isAuthenticated, leagueAction("member", (m, req) => {
  // Phase 3: ?view=market is the League tab's Keeper Market, ?view=picks the picks board's Round Value and keeper marks.
  // Other teams' keepers stay hidden where the league hides them until the deadline (the commissioner sees all).
  const view = typeof req.query?.view === "string" ? String(req.query.view) : null;
  // Phase 4: ?view=power is the League tab's Dynasty Power. It reads rosters, not declarations, so every member sees every team.
  if (view === "power") return dynastyPowerFor(db as any, m.league, { franchiseId: m.mine?.id ?? null });
  if (view === "market" || view === "picks") {
    const viewer = { franchiseId: m.mine?.id ?? null, hidden: keeperPicksHidden(m.league, clockNow(), !!m.isCommissioner) };
    if (view === "picks") return picksKeeperFor(db as any, m.league, viewer);
    return startupDraftOf(db as any, m.league.id).catch(() => null).then((startup) => keeperMarketFor(db as any, m.league, viewer, startup));
  }
  const team = typeof req.query?.team === "string" && req.query.team ? String(req.query.team) : null;
  const player = typeof req.query?.player === "string" && req.query.player ? String(req.query.player) : null;
  if (team && !m.franchises.some((f) => f.id === team)) throw new DraftEngineError("bad_franchise", "no such team in this league");
  return keeperOutlookFor(db as any, m.league, { franchiseId: team, playerId: player, viewerFranchiseId: m.mine?.id ?? null, lineupViewer: settingsViewerOf(m) });
}));

export default router;
