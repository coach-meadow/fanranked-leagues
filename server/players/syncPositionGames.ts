/**
 * Nightly games-by-position ingest (migration 0106, position eligibility
 * engine). Pulls MLB + MiLB fielding and pitching season lines from the Stats
 * API bulk endpoint (server/lib/seasonPositionGames.ts fetchSeasonPositionGames),
 * maps each mlbam id to its players rows, routes two-way players by side (the
 * bat to the DH entity, the arm to the SP entity) and upserts
 * player_position_games.
 *
 * Survives the migration gap: until 0106 is applied the table probe fails, the
 * job logs one line and returns without fetching or writing anything.
 */
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "../db";
import { players, playerPositionGames, type InsertPlayerPositionGames } from "@shared/schema";
import { GAME_LEVELS, type GameLevel } from "@shared/baseball/positionEligibility";
import { twoWayFor } from "@shared/baseball/twoWayPlayers";
import { fetchSeasonPositionGames, type PersonPositionGames } from "../lib/seasonPositionGames";
import { tableExists } from "../hosted/schemaProbe";
import { isMissingTable } from "../lib/missingSchema";

export const POSITION_GAMES_TABLE = "player_position_games";

/**
 * Stats API rows -> player_position_games rows. A two-way person's P line goes
 * to the pitcher entity and every fielding line to the hitter entity; anyone
 * else's rows go to every players row carrying that mlbam id. Unknown ids drop.
 */
export function routePositionGames(rows: readonly PersonPositionGames[], idsByMlbam: ReadonlyMap<string, readonly string[]>): InsertPlayerPositionGames[] {
  const out = new Map<string, InsertPlayerPositionGames>();
  for (const r of rows) {
    const mlbam = String(r.mlbamId);
    const tw = twoWayFor(mlbam);
    const targets = tw ? [r.position === "P" ? tw.pitcherId : tw.hitterId] : idsByMlbam.get(mlbam) ?? [];
    for (const playerId of targets) {
      const key = `${playerId}|${r.season}|${r.level}|${r.position}`;
      const prev = out.get(key);
      if (prev) {
        // Same person twice in one bulk response (should not happen; the endpoint aggregates trades): keep the larger line.
        if ((prev.games ?? 0) >= r.games) continue;
      }
      out.set(key, {
        playerId, season: r.season, level: r.level, position: r.position,
        games: r.games, gamesStarted: r.gamesStarted, reliefAppearances: r.reliefAppearances,
      });
    }
  }
  return Array.from(out.values());
}

/** mlbam id -> players.id list for every baseball row carrying one. */
export async function loadIdsByMlbam(): Promise<Map<string, string[]>> {
  const rows = await db.select({ id: players.id, mlbamId: players.mlbamId }).from(players)
    .where(and(eq(players.sport, "baseball"), isNotNull(players.mlbamId)));
  const map = new Map<string, string[]>();
  for (const r of rows) {
    const k = String(r.mlbamId).trim();
    if (!k) continue;
    const list = map.get(k) ?? [];
    list.push(r.id);
    map.set(k, list);
  }
  return map;
}

export interface SyncPositionGamesOptions {
  seasons: number[];
  levels?: readonly GameLevel[];
  dryRun?: boolean;
  log?: (line: string) => void;
}

export interface SyncPositionGamesResult {
  skipped?: "missing_table";
  fetched: number;
  routed: number;
  written: number;
  bySeasonLevel: Record<string, number>;
}

let warnedMissing = false;

export async function syncPositionGames(opts: SyncPositionGamesOptions): Promise<SyncPositionGamesResult> {
  const log = opts.log ?? ((l: string) => console.log(`[PositionGames] ${l}`));
  const result: SyncPositionGamesResult = { fetched: 0, routed: 0, written: 0, bySeasonLevel: {} };
  if (!opts.dryRun && !(await tableExists(db as any, POSITION_GAMES_TABLE))) {
    if (!warnedMissing) { warnedMissing = true; log("migrations/0106_position_eligibility.sql is not applied yet; skipping. Nothing else is affected."); }
    return { ...result, skipped: "missing_table" };
  }

  const idsByMlbam = await loadIdsByMlbam();
  for (const season of opts.seasons) {
    for (const level of opts.levels ?? GAME_LEVELS) {
      let rows: PersonPositionGames[];
      try {
        rows = await fetchSeasonPositionGames(season, level);
      } catch (err) {
        log(`${season} ${level}: fetch failed (${(err as Error).message}); skipping this level`);
        continue;
      }
      const routed = routePositionGames(rows, idsByMlbam);
      result.fetched += rows.length;
      result.routed += routed.length;
      result.bySeasonLevel[`${season} ${level}`] = routed.length;
      log(`${season} ${level}: ${rows.length} Stats API lines, ${routed.length} matched to players${opts.dryRun ? " (dry run)" : ""}`);
      if (opts.dryRun || routed.length === 0) continue;
      try {
        for (let i = 0; i < routed.length; i += 500) {
          const batch = routed.slice(i, i + 500);
          await db.insert(playerPositionGames).values(batch).onConflictDoUpdate({
            target: [playerPositionGames.playerId, playerPositionGames.season, playerPositionGames.level, playerPositionGames.position],
            set: {
              games: sql`excluded.games`,
              gamesStarted: sql`excluded.games_started`,
              reliefAppearances: sql`excluded.relief_appearances`,
              updatedAt: sql`now()`,
            },
          });
          result.written += batch.length;
        }
      } catch (err) {
        if (isMissingTable(err)) { log("player_position_games is missing; stopping."); return { ...result, skipped: "missing_table" }; }
        throw err;
      }
    }
  }
  return result;
}
