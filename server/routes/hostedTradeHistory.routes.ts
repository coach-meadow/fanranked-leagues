/**
 * Trade history routes: the League History tab and the
 * per-trade report. Read-only for members (and sample-league viewers); the
 * commissioner can force a rebuild. A cold build answers 202 { building,
 * message } after a few seconds and the page polls; the build keeps going (in
 * one of the process's build slots) and lands in the league's shared cache.
 * The message names the seasons being priced only while they are priced
 * (buildingAnswer in hosted/tradeHistory.ts). The summary, the page League
 * History opens on, serves the league's stored payload, marked refreshing,
 * while a build runs (readTradeSummary), so a deploy no longer makes it wait.
 *
 * Picks: the commissioner's review list of picks read as a
 * guess or not found, and the answer for one (a player, or "not used"). An
 * answer is a small stored row; it needs no repricing. Saving it drops the
 * cached history, the running builds and the stored summary decision
 * (savePickOverride), so the next read waits for a build that uses it, never
 * the summary stored before it.
 */
import { Router } from "express";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { commissionerOrReply, memberOrReply, refuse, replyFailed } from "./hostedMember";
import { isSample } from "../hosted/leagueViewer";
import { hostedWriteLimiter } from "../hosted/rateLimit";
import { tradeHistory, tradeReportFor, reportTradeId, loadHistory, pickReview, savePickOverride, buildingAnswer, readTradeSummary, tradedPlayers, type TradeSummaryPayload } from "../hosted/tradeHistory";
import type { BuildingAnswer } from "@shared/hosted/tradeSummaryCache";
import { isPickKey, type PickOverride } from "@shared/hosted/tradeHistoryLedger";
import { loadTeamLogState, queueTeamLog, runTeamLogTick } from "../hosted/teamLog";
import { teamLogAnswer, teamLogAvailable, type TeamLogAnswer } from "@shared/hosted/teamLog";

const router = Router();
const writeLimiter = hostedWriteLimiter();

export type TradeHistorySummaryResponse = TradeSummaryPayload & { players: Record<string, { pos: string | null; team: string | null }>; refreshing: boolean; myFranchiseId: string | null; isCommissioner: boolean };
export type TradeHistoryBuildingResponse = BuildingAnswer;

router.get("/api/hosted/leagues/:id/trade-history", isAuthenticated, async (req: any, res) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    const r = await readTradeSummary(db as any, m.league);
    if (r.kind === "building") { const body: TradeHistoryBuildingResponse = r.building; return res.status(202).json(body); }
    const body: TradeHistorySummaryResponse = { ...r.summary, players: await tradedPlayers(db as any, r.summary), refreshing: r.refreshing, myFranchiseId: m.mine?.id ?? null, isCommissioner: m.isCommissioner && !isSample(m.league) };
    res.json(body);
  } catch (err) { replyFailed(res, err, "[trade-history] summary:", "Failed to load the league's trade history"); }
});

/** The league's own commissioner: a sample league has none to act for. */
async function commissioner(req: any, res: any) {
  const m = await commissionerOrReply(req, res);
  return m && isSample(m.league) ? refuse(res, 403, "Commissioner only") : m;
}

/**
 * The Team Log: each day's real lineups, read from Yahoo in the background. Members and
 * visitors see where it stands and how far it got; only the commissioner reads the state, with its error
 * text, and can start it (or start it again after a lost connection) from Settings, History Tools. Registered before /:tradeId.
 */
router.get("/api/hosted/leagues/:id/trade-history/team-log", isAuthenticated, async (req: any, res) => {
  try {
    const m = await memberOrReply(req, res);
    if (!m) return;
    const state = await loadTeamLogState(db as any, m.league.id);
    const body: TeamLogAnswer = teamLogAnswer(state, { available: teamLogAvailable(m.league.settings), commissioner: m.isCommissioner && !isSample(m.league) });
    res.json(body);
  } catch (err) { replyFailed(res, err, "[trade-history] team log:", "Failed to load the Team Log"); }
});

router.post("/api/hosted/leagues/:id/trade-history/team-log", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await commissioner(req, res);
    if (!m) return;
    const yahoo = (m.league.settings as any)?.yahooImport;
    if (!yahoo?.userId) return res.status(400).json({ error: "Import the league's Yahoo history first; the Team Log reads the same seasons." });
    const state = await queueTeamLog(db as any, m.league, req.user.id);
    // After the response, one tick for this league alone (the job carries on every 10 minutes).
    res.on("finish", () => setTimeout(() => { runTeamLogTick(db as any, { only: m.league.id, budget: 150 }).catch((e) => console.error("[team-log] start:", e)); }, 100));
    res.json({ ok: true, state });
  } catch (err) { replyFailed(res, err, "[trade-history] team log start:", "Failed to start the Team Log"); }
});

// Registered before /:tradeId, which would read "picks" as a trade id.
router.get("/api/hosted/leagues/:id/trade-history/picks", isAuthenticated, async (req: any, res) => {
  try {
    const m = await commissioner(req, res);
    if (!m) return;
    const only = req.query.pick != null ? String(req.query.pick) : undefined;
    if (only != null && !isPickKey(only)) return res.status(400).json({ error: "Not a pick" });
    const { d, refreshing } = await loadHistory(db as any, m.league);
    if (!d) return res.status(202).json(buildingAnswer(m.league.id));
    const picks = pickReview(d, only);
    res.json({ picks, open: picks.filter((p) => p.status !== "confirmed").length, refreshing });
  } catch (err) { replyFailed(res, err, "[trade-history] picks:", "Failed to load the picks"); }
});

/** Players by name for a pick's answer: every baseball player FanRanked has, retired ones included. */
router.get("/api/hosted/leagues/:id/trade-history/picks/search", isAuthenticated, async (req: any, res) => {
  try {
    const m = await commissioner(req, res);
    if (!m) return;
    const q = String(req.query.q ?? "").trim();
    if (q.length < 2) return res.json({ players: [] });
    const like = `%${q.replace(/[%_\\]/g, "")}%`;
    const r: any = await (db as any).execute(sql`select id, name, team, positions from players where sport = 'baseball' and name ilike ${like} order by (mlbam_id is null), name limit 12`);
    res.json({ players: (r.rows ?? r).map((p: any) => ({ id: String(p.id), name: String(p.name), team: p.team ?? null, positions: p.positions ?? [] })) });
  } catch (err) { replyFailed(res, err, "[trade-history] pick search:", "Search failed"); }
});

router.post("/api/hosted/leagues/:id/trade-history/picks", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await commissioner(req, res);
    if (!m) return;
    const b = req.body ?? {};
    const pick = String(b.pick ?? "");
    if (!isPickKey(pick)) return res.status(400).json({ error: "Not a pick" });
    const clean = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);
    let o: PickOverride | null = null;
    if (b.clear !== true) {
      const ref = clean(b.ref, 120), playerId = clean(b.playerId, 64);
      if (b.unused !== true && !ref && !playerId) return res.status(400).json({ error: "Choose a player, or say the pick was not used" });
      o = { ref: b.unused === true ? null : ref, playerId: b.unused === true ? null : playerId, unused: b.unused === true || undefined, name: b.unused === true ? null : clean(b.name, 120), by: req.user.id, at: new Date().toISOString() };
    }
    await savePickOverride(db as any, m.league.id, pick, o);
    res.json({ ok: true });
  } catch (err) { replyFailed(res, err, "[trade-history] pick fix:", "Failed to save the pick"); }
});

router.get("/api/hosted/leagues/:id/trade-history/:tradeId", isAuthenticated, async (req: any, res) => {
  try {
    // The id is checked before the league, as before the move to tradeReportFor.
    if (!reportTradeId(String(req.params.tradeId ?? ""))) return res.status(400).json({ error: "Not a trade id" });
    const m = await memberOrReply(req, res);
    if (!m) return;
    const a = await tradeReportFor(db as any, m.league, String(req.params.tradeId ?? ""));
    if (a.kind === "bad_id") return res.status(400).json({ error: "Not a trade id" });
    if (a.kind === "building") return res.status(202).json(a.building);
    if (a.kind === "missing") return res.status(404).json({ error: "That trade is not in the league's history" });
    const { report, refreshing } = a;
    const sc: any = (m.league.settings as any)?.scoring ?? {};
    const fmt = String(sc.format ?? "");
    const pricing = { teams: Number(m.league.teamCount) || 0, categories: Array.isArray(sc.categories) ? sc.categories.length : 0, points: fmt.includes("points") };
    res.json({ ...report, refreshing, league: { id: m.league.id, name: m.league.name }, pricing, myFranchiseId: m.mine?.id ?? null, isCommissioner: m.isCommissioner && !isSample(m.league) });
  } catch (err) { replyFailed(res, err, "[trade-history] report:", "Failed to load the trade report"); }
});

router.post("/api/hosted/leagues/:id/trade-history/rebuild", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    // After the response: this write bumps the league's cache on finish, which would discard a build begun before it.
    res.on("finish", () => setTimeout(() => { tradeHistory(db as any, m.league, { rebuild: true }).catch((e) => console.error("[trade-history] rebuild:", e)); }, 100));
    res.json({ ok: true, building: true });
  } catch (err) { replyFailed(res, err, "[trade-history] rebuild:", "Failed"); }
});

export default router;
