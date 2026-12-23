/** Who is hurt and who starts (task D1): injured-list status and probable starts for a league's rostered players. */
import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { hostedMatchups, hostedRosters, players } from "@shared/schema";
import { clockNow } from "../lib/clock";
import { matchupScope } from "../hosted/seasonEngine";
import { etDate } from "../hosted/scoring/statSync";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { leagueAction } from "./hostedRequest";

const router = Router();

router.get("/api/hosted/leagues/:id/availability", isAuthenticated, leagueAction("member", async (m, req) => {
  const { getRawAvailability } = await import("../hosted/availability");
  // Window: the requested week's matchup window, else the next 7 days.
  let fromDate = etDate(clockNow());
  let toDate = etDate(clockNow(), 6);
  const week = Number(req.query.week) || null;
  if (week) {
    const [w] = await db
      .select({ startsOn: hostedMatchups.startsOn, endsOn: hostedMatchups.endsOn })
      .from(hostedMatchups)
      .where(and(await matchupScope(db as any, m.league), eq(hostedMatchups.week, week)))
      .limit(1);
    if (w) { fromDate = w.startsOn; toDate = w.endsOn; }
  }
  const rostered = await db
    .select({ playerId: hostedRosters.playerId, mlbamId: players.mlbamId })
    .from(hostedRosters)
    .leftJoin(players, eq(players.id, hostedRosters.playerId))
    .where(eq(hostedRosters.leagueId, m.league.id));
  const raw = await getRawAvailability(fromDate, toDate);
  const out: Record<string, { il: boolean; status: string; probableDates: string[] }> = {};
  for (const r of rostered) {
    if (!r.mlbamId) continue;
    const mlbam = Number(r.mlbamId);
    const status = raw.statusByMlbam.get(mlbam);
    const probables = raw.probablesByMlbam.get(mlbam) ?? [];
    if (!status && probables.length === 0) continue;
    out[r.playerId] = {
      il: status?.il ?? false,
      status: status?.description ?? "",
      probableDates: probables.filter((d) => d >= fromDate && d <= toDate),
    };
  }
  return { window: { fromDate, toDate }, players: out };
}));

export default router;
