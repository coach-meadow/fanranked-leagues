/** A hosted league made from a league posted by one of the import adapters (FR-IMP-1/2). */
import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { leagueConnections } from "@shared/schema";
import { ensureLeagueNumbers } from "../hosted/fun/leagueNumber";
import { clockNow } from "../lib/clock";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { createLeagueFromSource } from "../hosted/duesImport";
import { requireCreateCapRoom, requireFullSeasonHosting } from "./hostingMiddleware";
import { replyFailed } from "./hostedMember";
import { engineErrors } from "./hostedRequest";

const router = Router();

/** FR-IMP-1/2: create a hosted league pre-filled from a source league. The
 *  body is a SourceLeague; connection adapters (Yahoo/ESPN/Fantrax/CBS) build
 *  it server-side later — this endpoint is the shared trunk they'll call. */
router.post("/api/hosted/import", isAuthenticated, requireFullSeasonHosting, requireCreateCapRoom, async (req: any, res) => {
  try {
    const src = req.body ?? {};
    if (!src.name || !Array.isArray(src.teams)) {
      return res.status(400).json({ error: "name and teams[] required" });
    }
    // The source connection must be the caller's own synced league; a
    // connection id belonging to someone else is treated as absent.
    let sourceConnectionId: string | undefined;
    if (src.sourceConnectionId) {
      const [conn] = await db
        .select({ id: leagueConnections.id })
        .from(leagueConnections)
        .where(and(eq(leagueConnections.id, String(src.sourceConnectionId)), eq(leagueConnections.userId, req.user.id)))
        .limit(1);
      if (!conn) return res.status(404).json({ error: "League connection not found" });
      sourceConnectionId = conn.id;
    }
    const result = await createLeagueFromSource(db as any, {
      name: String(src.name),
      leagueType: ["dynasty", "keeper", "redraft"].includes(src.leagueType) ? src.leagueType : "dynasty",
      scoringFormat: ["roto_5x5", "h2h_categories", "h2h_points", "points"].includes(src.scoringFormat)
        ? src.scoringFormat : "h2h_categories",
      provider: String(src.provider ?? "manual").slice(0, 20),
      sourceConnectionId,
      // Owners are never taken from the client: a caller could otherwise make
      // any user a franchise owner in their league. The commissioner takes the
      // first seat and every other team stays unclaimed behind its claim token.
      teams: src.teams.slice(0, 30).map((t: any, i: number) => ({
        name: String(t?.name ?? `Team ${i + 1}`),
        externalId: t?.externalId ? String(t.externalId) : undefined,
        playerIds: Array.isArray(t?.playerIds) ? t.playerIds.slice(0, 60).map(String) : [],
      })),
    }, req.user.id, Number(src.seasonYear) || new Date(clockNow()).getFullYear() + 1);
    await ensureLeagueNumbers(db as any).catch(() => 0);
    res.json(result);
  } catch (err) { if (!engineErrors(res, err)) replyFailed(res, err, "[hosted] import error:", "Failed to import league"); }
});

export default router;
