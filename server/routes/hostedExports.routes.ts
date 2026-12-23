/**
 * Exports and the read API (plan 7.4): every manager downloads CSV; a league token reads the same datasets without a
 * session.
 */
import { Router } from "express";
import { toCsv, exportFilename, isExportDataset, EXPORT_DATASETS } from "@shared/hosted/csv";
import { clockNow } from "../lib/clock";
import { leagueById } from "../hosted/rows";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { exportDataset } from "../hosted/exports";
import { createApiToken, revokeApiToken, verifyApiToken, apiTokenLive, tokenFromRequest, apiReadLimiter } from "../hosted/leagueApi";
import { writeLimiter, engineErrors, loadMembership } from "./hostedFunRequest";
import { commissionerOrReply, replyFailed } from "./hostedMember";

const router = Router();

// Exports and the read API (plan 7.4): every manager downloads CSV; a league
// token reads the same datasets without a session.
router.get("/api/hosted/leagues/:id/export/:dataset", isAuthenticated, async (req: any, res) => {
  try {
    const m = await loadMembership(req.params.id, req.user.id);
    // A seat in the league, not just a look at it: isMember is true for every visitor of a public league.
    if (!m || !(m.isCommissioner || m.owned.length > 0 || m.viewer)) return res.status(404).json({ error: "League not found" });
    const raw = String(req.params.dataset ?? "");
    const dataset = raw.replace(/\.csv$/i, "");
    if (!isExportDataset(dataset)) return res.status(404).json({ error: "Unknown dataset", datasets: EXPORT_DATASETS });
    const out = await exportDataset(db as any, m.league, dataset, { from: req.query.from ? String(req.query.from) : undefined, to: req.query.to ? String(req.query.to) : undefined, commissioner: !!m.isCommissioner, viewerFranchiseId: m.mine?.id ?? null, viewerFranchiseIds: m.owned.map((f) => f.id) });
    if (/\.csv$/i.test(raw) || req.query.format === "csv") {
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${exportFilename(m.league.name, dataset, m.league.seasonYear)}"`);
      return res.send(toCsv(out.columns, out.rows));
    }
    res.json({ dataset, columns: out.columns, rows: out.records });
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted-fun] export error:", "Failed to export"); }
});
router.post("/api/hosted/leagues/:id/fun/api-token", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    res.json(await createApiToken(db as any, m.league.id, req.user.id, m.viewUserId ?? req.user.id));
  } catch (err: any) { if (!engineErrors(res, err)) res.status(500).json({ error: "Failed to make a token" }); }
});
router.delete("/api/hosted/leagues/:id/fun/api-token", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const m = await commissionerOrReply(req, res);
    if (!m) return;
    res.json(await revokeApiToken(db as any, m.league.id, req.user.id));
  } catch (err: any) { if (!engineErrors(res, err)) res.status(500).json({ error: "Failed to revoke" }); }
});
async function leagueApiAuth(req: any, res: any) {
  const league = await leagueById(db, String(req.params.id));
  const token = tokenFromRequest(req);
  if (!league || !apiTokenLive(league) || !verifyApiToken(league.settings, token)) { res.status(401).json({ error: "Unknown league or token" }); return null; }
  if (!apiReadLimiter.allow(`${league.id}:${String(token).slice(0, 12)}`)) { res.status(429).json({ error: "Slow down: 120 reads a minute per token" }); return null; }
  return league;
}
router.get("/api/league-api/v1/leagues/:id", async (req: any, res) => {
  try {
    const league = await leagueApiAuth(req, res); if (!league) return;
    res.json({ league: { id: league.id, name: league.name, kind: league.kind, season: league.seasonYear, state: league.state }, datasets: EXPORT_DATASETS.map((d) => ({ dataset: d, url: `/api/league-api/v1/leagues/${league.id}/${d}` })), formats: ["json", "csv"] });
  } catch (err) { replyFailed(res, err, "[league-api] index error:", "Failed"); }
});
router.get("/api/league-api/v1/leagues/:id/:dataset", async (req: any, res) => {
  try {
    const league = await leagueApiAuth(req, res); if (!league) return;
    const raw = String(req.params.dataset ?? "");
    const dataset = raw.replace(/\.csv$/i, "");
    if (!isExportDataset(dataset)) return res.status(404).json({ error: "Unknown dataset", datasets: EXPORT_DATASETS });
    const out = await exportDataset(db as any, league, dataset, { from: req.query.from ? String(req.query.from) : undefined, to: req.query.to ? String(req.query.to) : undefined });
    if (/\.csv$/i.test(raw) || req.query.format === "csv") {
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${exportFilename(league.name, dataset, league.seasonYear)}"`);
      return res.send(toCsv(out.columns, out.rows));
    }
    res.json({ league: { id: league.id, name: league.name, season: league.seasonYear }, dataset, generatedAt: new Date(clockNow()).toISOString(), columns: out.columns, rows: out.records });
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[league-api] error:", "Failed"); }
});

export default router;
