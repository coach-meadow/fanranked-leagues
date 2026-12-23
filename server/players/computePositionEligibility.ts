/**
 * Resolve every baseball player's positions for one eligibility season under
 * every platform profile (shared/baseball/positionEligibility.ts) and upsert
 * player_position_eligibility (migration 0106). Reads player_position_games and
 * position_overrides; MLB primaryPosition comes live from the Stats API for the
 * third fallback, players.positions is the last resort.
 *
 * Does NOT write players.positions: applyPositionEligibility.ts copies the
 * standard profile onto it right after this runs.
 * Survives the migration gap: a missing table logs one line and writes nothing.
 */
import { and, eq, gte, sql } from "drizzle-orm";
import { db } from "../db";
import {
  players,
  playerPositionGames,
  playerPositionEligibility,
  positionOverrides,
  type InsertPlayerPositionEligibility,
} from "@shared/schema";
import { PROFILE_KEYS, type GameLevel, type PositionGameRow, type ProfileKey, type RawPosition } from "@shared/baseball/positionEligibility";
import { resolveAllProfiles } from "@shared/baseball/platformEligibility";
import { twoWayFor } from "@shared/baseball/twoWayPlayers";
import { fetchPrimaryPositions, fetchRegularSeasonEnd } from "../lib/seasonPositionGames";
import { tableExists } from "../hosted/schemaProbe";
import { isMissingTable } from "../lib/missingSchema";

/**
 * The eligibility season to compute: next season once the MLB regular season
 * is over, else this one. Falls back to Sep 30 when the Stats API is down.
 */
export function targetEligibilitySeason(today: Date, regularSeasonEnd: string | null): number {
  const year = today.getUTCFullYear();
  const end = regularSeasonEnd ?? `${year}-09-30`;
  return today.toISOString().slice(0, 10) > end ? year + 1 : year;
}

export interface EligibilityPlayer {
  id: string;
  mlbamId: string | null;
  positions: string[];
}

/** Pure: players + their games + overrides -> one row per player per profile. */
export function buildEligibilityRows(
  season: number,
  roster: readonly EligibilityPlayer[],
  gamesByPlayer: ReadonlyMap<string, PositionGameRow[]>,
  overrides: ReadonlyMap<string, string[]>,
  primaryByMlbam: ReadonlyMap<number, string>,
  profiles: readonly ProfileKey[] = PROFILE_KEYS,
): InsertPlayerPositionEligibility[] {
  const out: InsertPlayerPositionEligibility[] = [];
  for (const p of roster) {
    const tw = twoWayFor(p.id);
    const side = tw ? (p.id === tw.pitcherId ? "pitcher" : "hitter") : null;
    const mlbam = Number(p.mlbamId ?? tw?.mlbamId);
    const all = resolveAllProfiles({
      season,
      games: gamesByPlayer.get(p.id) ?? [],
      mlbPrimaryPosition: Number.isFinite(mlbam) ? primaryByMlbam.get(mlbam) ?? null : null,
      side,
      override: overrides.get(p.id) ?? null,
      manual: p.positions,
    });
    for (const profile of profiles) {
      const r = all[profile];
      if (r.positions.length === 0) continue;
      out.push({ playerId: p.id, season, profile, positions: r.positions, primaryPosition: r.primary, basis: r.basis });
    }
  }
  return out;
}

async function listedPrimaryPositions(year: number): Promise<Map<number, string>> {
  const out = await fetchPrimaryPositions(year);
  (await fetchPrimaryPositions(year - 1)).forEach((v, k) => { if (!out.has(k)) out.set(k, v); });
  return out;
}

export interface ComputePositionEligibilityResult {
  skipped?: "missing_table";
  season: number;
  players: number;
  written: number;
  byBasis: Record<string, number>;
}

let warnedMissing = false;

/**
 * `profiles` limits the rows to some platforms' rules, and `primaryByMlbam` stands in for the feed's season lists (12
 * requests): a league site keeps the standard rules alone, and its rows already start on MLB's listed position.
 */
export async function computePositionEligibility(opts: { season?: number; dryRun?: boolean; log?: (l: string) => void; profiles?: readonly ProfileKey[]; primaryByMlbam?: ReadonlyMap<number, string> } = {}): Promise<ComputePositionEligibilityResult> {
  const log = opts.log ?? ((l: string) => console.log(`[PositionEligibility] ${l}`));
  const now = new Date();
  const season = opts.season ?? targetEligibilitySeason(now, await fetchRegularSeasonEnd(now.getUTCFullYear()));
  const result: ComputePositionEligibilityResult = { season, players: 0, written: 0, byBasis: {} };

  for (const t of ["player_position_games", "player_position_eligibility", "position_overrides"]) {
    if (!(await tableExists(db as any, t))) {
      if (!warnedMissing) { warnedMissing = true; log("migrations/0106_position_eligibility.sql is not applied yet; skipping. Nothing else is affected."); }
      return { ...result, skipped: "missing_table" };
    }
  }

  try {
    const roster = await db.select({ id: players.id, mlbamId: players.mlbamId, positions: players.positions })
      .from(players).where(and(eq(players.sport, "baseball"), eq(players.retired, false)));
    const gameRows = await db.select().from(playerPositionGames).where(gte(playerPositionGames.season, season - 2));
    const gamesByPlayer = new Map<string, PositionGameRow[]>();
    for (const g of gameRows) {
      const list = gamesByPlayer.get(g.playerId) ?? [];
      list.push({ season: g.season, level: g.level as GameLevel, position: g.position as RawPosition, games: g.games, gamesStarted: g.gamesStarted, reliefAppearances: g.reliefAppearances });
      gamesByPlayer.set(g.playerId, list);
    }
    const overrides = new Map<string, string[]>();
    for (const o of await db.select().from(positionOverrides)) overrides.set(o.playerId, o.positions);

    // Primary position: this calendar year's listing, last year's filling gaps.
    const primaryByMlbam = opts.primaryByMlbam ?? await listedPrimaryPositions(now.getUTCFullYear());

    const rows = buildEligibilityRows(season, roster, gamesByPlayer, overrides, primaryByMlbam, opts.profiles);
    result.players = roster.length;
    for (const r of rows) if (r.profile === "standard") result.byBasis[r.basis] = (result.byBasis[r.basis] ?? 0) + 1;
    log(`${season}: ${roster.length} players, ${rows.length} rows; standard basis ${JSON.stringify(result.byBasis)}${opts.dryRun ? " (dry run)" : ""}`);
    if (opts.dryRun) return result;

    for (let i = 0; i < rows.length; i += 1000) {
      const batch = rows.slice(i, i + 1000);
      await db.insert(playerPositionEligibility).values(batch).onConflictDoUpdate({
        target: [playerPositionEligibility.playerId, playerPositionEligibility.season, playerPositionEligibility.profile],
        set: {
          positions: sql`excluded.positions`,
          primaryPosition: sql`excluded.primary_position`,
          basis: sql`excluded.basis`,
          computedAt: sql`now()`,
        },
      });
      result.written += batch.length;
    }
    return result;
  } catch (err) {
    if (isMissingTable(err)) { log("a 0106 table is missing; nothing written."); return { ...result, skipped: "missing_table" }; }
    throw err;
  }
}
