/**
 * The league page's feeds:
 */
import { Router } from "express";
import { clockNow } from "../lib/clock";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { DraftEngineError } from "../hosted/core/errors";
import { etDate } from "../hosted/scoring/statSync";
import { leagueNews } from "../hosted/newsFeed";
import { teamValueSummary } from "../hosted/teamValue";
import { preDraftRead } from "../hosted/preDraft";
import { rivalry } from "../hosted/rivalry";
import { lineupCheck, probableStartsRead } from "../hosted/lineupIntel";
import { deleteLeague, activityFeed, correctionsLog, commishLog } from "../hosted/fun/commish";
import { leagueRankTrend } from "../hosted/fun/snapshots";
import { writeLimiter, commish, member } from "./hostedFunRequest";

const router = Router();

router.get("/api/hosted/leagues/:id/fun/trend", isAuthenticated, member((m) => leagueRankTrend(db as any, m.league.id, clockNow())));

router.delete("/api/hosted/leagues/:id/fun", isAuthenticated, writeLimiter, commish(async (m, req) => {
  if (String(req.body?.confirm ?? "").trim() !== m.league.name) throw new DraftEngineError("invalid", "Type the league name exactly to confirm");
  return deleteLeague(db as any, m.league as any, req.user.id);
}));

router.get("/api/hosted/leagues/:id/fun/activity", isAuthenticated, member(async (m) => ({ items: await activityFeed(db as any, m.league.id, undefined, m) })));
/** News (plan 5.3): MLB moves on this league's players over the last week, and who is on the IL now. ?mine=1 keeps it to the caller's team. */
// My Team rail: ?franchiseId= reads any team's players (the team in view), scoped to this league's rosters.
router.get("/api/hosted/leagues/:id/fun/news", isAuthenticated, member(async (m, req) => leagueNews(db as any, m.league, { franchiseId: req.query.franchiseId ? String(req.query.franchiseId) : req.query.mine === "1" ? m.mine?.id ?? null : null, days: Math.max(1, Math.min(30, Number(req.query.days) || 7)) })));
// The My Team rail: Roster Value for any team, today's Lineup Check for your own, a team's probable starts.
const teamInView = (m: { franchises: { id: string }[] }, req: any): string | null => { const id = String(req.query.franchiseId ?? ""); return m.franchises.some((f) => f.id === id) ? id : null; };
router.get("/api/hosted/leagues/:id/fun/team-value", isAuthenticated, member(async (m, req) => { const fid = teamInView(m, req); return fid ? teamValueSummary(db as any, m.league, fid) : null; }));
// My Team before the draft: the roster count of the team in view, and the
// viewer's own queues and auto-draft for each pending draft.
router.get("/api/hosted/leagues/:id/fun/predraft", isAuthenticated, member(async (m, req) => { const fid = teamInView(m, req); return fid ? preDraftRead(db as any, m.league.id, fid, m.owned.some((f: { id: string }) => f.id === fid)) : null; }));
router.get("/api/hosted/leagues/:id/fun/lineup-check", isAuthenticated, member(async (m) => (m.mine ? lineupCheck(db as any, m.league, m.mine.id, etDate(Date.now())) : null)));
router.get("/api/hosted/leagues/:id/fun/rivalry", isAuthenticated, member(async (m, req) => { const fid = teamInView(m, req); return m.mine && fid && fid !== m.mine.id ? rivalry(db as any, m.league, m.mine.id, fid) : null; }));
router.get("/api/hosted/leagues/:id/fun/probables", isAuthenticated, member(async (m, req) => {
  const fid = teamInView(m, req);
  if (!fid) return { starts: [], total: 0 };
  return probableStartsRead(db as any, m.league, fid, req.query.to, Date.now());
}));
router.get("/api/hosted/leagues/:id/fun/corrections", isAuthenticated, member(async (m) => ({ rows: await correctionsLog(db as any, m.league.id) })));
router.get("/api/hosted/leagues/:id/fun/audit", isAuthenticated, commish(async (m) => ({ rows: await commishLog(db as any, m.league.id) })));

export default router;
