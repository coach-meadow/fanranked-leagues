/**
 * Minor-league lines for hosted scoring (dynasty build plan 5.1): reads the
 * minor_league_stats rows the MiLB ingestor keeps (MLB Stats API, all four
 * full-season levels) and turns them into league stat lines. Probed, so a
 * database without the table just scores no MiLB.
 */
import { and, eq, inArray } from "drizzle-orm";
import { minorLeagueStats } from "../../shared/models/stats";
import { tableExists } from "./schemaProbe";
import type { HostedDb } from "./core/db";
import { milbToStatLine, type MilbScoring } from "@shared/hosted/milbScoring";
import type { StatLine } from "@shared/hosted/scoringFormats";

export const MILB_TABLE = "minor_league_stats";

/** Each player's MiLB line this season at the league's levels. */
export async function milbLinesFor(db: HostedDb, playerIds: string[], season: number, cfg: MilbScoring): Promise<Map<string, StatLine>> {
  const out = new Map<string, StatLine>();
  if (playerIds.length === 0 || !cfg.enabled) return out;
  if (!(await tableExists(db, MILB_TABLE))) return out;
  const rows = await (db as any).select({ playerId: minorLeagueStats.playerId, playerType: minorLeagueStats.playerType, level: minorLeagueStats.level, statsJson: minorLeagueStats.statsJson })
    .from(minorLeagueStats).where(and(eq(minorLeagueStats.season, season), inArray(minorLeagueStats.playerId, playerIds)));
  const byPlayer = new Map<string, any[]>();
  for (const r of rows) byPlayer.set(r.playerId, [...(byPlayer.get(r.playerId) ?? []), r]);
  for (const [id, list] of byPlayer) out.set(id, milbToStatLine(list, cfg));
  return out;
}

/** Players with any minor-league line this season (rookie status feed). */
export async function milbPlayersThisSeason(db: HostedDb, playerIds: string[], season: number): Promise<Set<string>> {
  if (playerIds.length === 0 || !(await tableExists(db, MILB_TABLE))) return new Set();
  const rows = await (db as any).select({ playerId: minorLeagueStats.playerId }).from(minorLeagueStats)
    .where(and(eq(minorLeagueStats.season, season), inArray(minorLeagueStats.playerId, playerIds)));
  return new Set(rows.map((r: any) => r.playerId));
}
