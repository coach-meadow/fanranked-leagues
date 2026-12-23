/**
 * League backups (Fantrax Premium parity, Sep 26 2026): the commissioner's
 * list of nightly and manual backups, Back Up Now, and Restore. Commissioner
 * and co-commissioners only. Every route answers 503 with a plain message
 * until migration 0089 (hosted_league_backups) is applied.
 */
import { Router } from "express";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { DraftEngineError } from "../hosted/core/errors";
import { hostedWriteLimiter } from "../hosted/rateLimit";
import { resolveLeagueId } from "../hosted/fun/leagueNumber";
import { isCoCommissioner } from "../hosted/fun/gaps";
import {
  backupsOn, listBackups, manualBackup, restoreLeague, BackupsMissingError, BACKUPS_MISSING_MESSAGE,
  KEEP_NIGHTLY, KEEP_PRE_RESTORE, MANUAL_PER_DAY,
} from "../hosted/leagueBackup";

import { actsAsCommissioner } from "../hosted/viewAs";
import { leagueById } from "../hosted/rows";
const router = Router();
const writeLimiter = hostedWriteLimiter(10);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadCommissioner(req: any, res: any) {
  const leagueId = await resolveLeagueId(db as any, req.params.id);
  if (!UUID_RE.test(leagueId)) { res.status(404).json({ error: "League not found" }); return null; }
  const league = await leagueById(db, leagueId);
  if (!league) { res.status(404).json({ error: "League not found" }); return null; }
  if (!actsAsCommissioner(league, req.user.id) && !isCoCommissioner(league, req.user.id)) {
    res.status(403).json({ error: "Only the commissioner can manage backups" });
    return null;
  }
  if (!(await backupsOn(db as any))) { res.status(503).json({ error: BACKUPS_MISSING_MESSAGE, code: "backups_missing" }); return null; }
  return league;
}

function fail(res: any, err: unknown, fallback: string) {
  if (err instanceof BackupsMissingError || (err as any)?.code === "42P01" || (err as any)?.cause?.code === "42P01") {
    return res.status(503).json({ error: BACKUPS_MISSING_MESSAGE, code: "backups_missing" });
  }
  if (err instanceof DraftEngineError) {
    const status = err.code === "not_found" ? 404 : err.code === "rate_limited" ? 429 : 400;
    return res.status(status).json({ error: err.message, code: err.code });
  }
  console.error("[league-backup]", fallback, err);
  return res.status(500).json({ error: fallback });
}

router.get("/api/hosted/leagues/:id/backups", isAuthenticated, async (req: any, res) => {
  try {
    const league = await loadCommissioner(req, res);
    if (!league) return;
    const backups = await listBackups(db as any, league.id);
    res.json({ backups, keep: { nightly: KEEP_NIGHTLY, preRestore: KEEP_PRE_RESTORE, manualPerDay: MANUAL_PER_DAY } });
  } catch (err) {
    fail(res, err, "Could not load backups");
  }
});

router.post("/api/hosted/leagues/:id/backups", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const league = await loadCommissioner(req, res);
    if (!league) return;
    const backup = await manualBackup(db as any, league.id, req.user.id);
    res.json({ backup });
  } catch (err) {
    fail(res, err, "Could not back up the league");
  }
});

router.post("/api/hosted/leagues/:id/backups/:backupId/restore", isAuthenticated, writeLimiter, async (req: any, res) => {
  try {
    const league = await loadCommissioner(req, res);
    if (!league) return;
    if (String(req.body?.confirm ?? "") !== "RESTORE") return res.status(400).json({ error: "Type RESTORE to confirm.", code: "confirm_required" });
    if (!UUID_RE.test(String(req.params.backupId))) return res.status(404).json({ error: "That backup was not found for this league." });
    const result = await restoreLeague(db as any, league.id, String(req.params.backupId), req.user.id);
    res.json(result);
  } catch (err) {
    fail(res, err, "Could not restore the league");
  }
});

export default router;
