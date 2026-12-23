/**
 * The players each kind of league can pick from: the board, its views, Long Ball's home runs and the Playoff Draft's
 * value ranks.
 */
import { Router } from "express";
import { playersViewAnswer } from "../hosted/fun/playersViews";
import { isDynasty } from "../hosted/fun/dynastyShell";
import { boardRosterRows, leagueBoardAnswer } from "../hosted/fun/playersAnswer";
import { liftLegalityLockIfClean } from "../hosted/legality";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { memberOrReply, replyFailed } from "./hostedMember";
import { addOnGame } from "../hosted/addOnGames";

const router = Router();

/** Available players: who is free in THIS league, with the
 *  stats its settings score. Long Ball: unrostered HR hitters priced by the
 *  standings' floor + multiplier math. Playoff Draft: unrostered players on
 *  the field, points or roto-category lines, plus regular-season totals for
 *  scouting before October starts. One and Done has /board; Box Pool picks
 *  from boxes.
 */
router.get("/api/hosted/leagues/:id/fun/available", isAuthenticated, async (req: any, res) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    const rosterRows = await boardRosterRows(db as any, m.league.id);

    const played = addOnGame(m.league.kind);
    if (played?.playersPage) return res.json(await played.playersPage(db as any, m, req.query, rosterRows.map((r) => r.playerId)));

    const board = played?.playersBoard;
    if (isDynasty(m.league) || board) {
      return res.json(await leagueBoardAnswer(db as any, m, rosterRows, {
        query: req.query, watchUserId: req.user.id,
        gameBoard: board && ((slot, range, today) => board(db as any, m.league as any, slot, range, today)),
        staleLock: (leagueId, franchiseId) => liftLegalityLockIfClean(db as any, leagueId, franchiseId),
      }));
    }

    res.status(400).json({ error: "The available board is a Long Ball / Playoff Draft view" });
  } catch (err) { replyFailed(res, err, "[hosted-fun] available error:", "Failed to load available players"); }
});

/** The desktop Players tab's views: My Team's views over the page of players the board shows
 *  (server/hosted/fun/playersViews.ts). `ids` is that page; `view`, `opt`, `span` and `proj` are team-day's.
 */
router.get("/api/hosted/leagues/:id/fun/available-view", isAuthenticated, async (req: any, res) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    const out = await playersViewAnswer(db, m, req.query);
    if ("error" in out) return res.status(400).json({ error: out.error });
    res.json(out);
  } catch (err) { replyFailed(res, err, "[hosted-fun] available-view error:", "Failed to load the view"); }
});

export default router;
