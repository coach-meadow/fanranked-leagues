/** The league's record of itself (plan 5.5): matchup previews and recaps, the record book, awards and payouts. */
import { Router } from "express";
import { parseSeasonYear } from "@shared/hosted/seasonView";
import { clockNow } from "../lib/clock";
import { settingsViewerOf } from "../hosted/leagueApi";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { matchupPreview, matchupRecap, cachedSeasonAwards, duesPayouts } from "../hosted/recap";
import { recordBookFor } from "../hosted/recordBookRead";
import { seasonQuery } from "./hostedMember";
import { leagueAction } from "./hostedRequest";

const router = Router();

router.get("/api/hosted/leagues/:id/matchups/:matchupId/preview", isAuthenticated, leagueAction("member", (m, req) => matchupPreview(db as any, m.league, String(req.params.matchupId))));
router.get("/api/hosted/leagues/:id/matchups/:matchupId/recap", isAuthenticated, leagueAction("member", (m, req) => matchupRecap(db as any, m.league, String(req.params.matchupId), clockNow(), settingsViewerOf(m))));
// History speed pass: every member reads the same Record Book and Awards, so each is computed once per
// league until a week is scored, an import lands or a league write bumps it (recordBookFor). `?season=` (League History
// PR 7c) names another season: the route only says which book, and the owner decides past, not played yet and nothing
// stored.
router.get("/api/hosted/leagues/:id/records", isAuthenticated, seasonQuery, leagueAction("member", (m, req) => {
  const allTime = String(req.query?.scope ?? "") === "all";
  return recordBookFor(db as any, m.league, { allTime, season: allTime ? null : parseSeasonYear(req.query?.season) });
}));
// Roto and season-points standings come from the stat ledger, so Awards follows ledger changes and the ET day.
router.get("/api/hosted/leagues/:id/awards", isAuthenticated, seasonQuery, leagueAction("member", (m, req) => cachedSeasonAwards(db as any, m.league, parseSeasonYear(req.query?.season))));
router.get("/api/hosted/leagues/:id/dues/payouts", isAuthenticated, leagueAction("member", (m, req) => duesPayouts(db as any, m.league, req.query.season ? Number(req.query.season) : undefined)));

export default router;
