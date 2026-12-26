/**
 * The projected stats the host uploaded (migration 0166), for the one season they were made for. League code reads them
 * through league-site/server/swaps/frankValues.ts. They are stats only: they price nobody and move no rank.
 */
import { sql } from "drizzle-orm";
import { createBoundedCache } from "../../../server/cache";
import { db } from "../../../server/db";
import { mlbamResolver } from "../../../server/hosted/scoring/ingest";
import type { ProjectedStats, ProjectionSide } from "../../../shared/hosted/projectionSheet";
import { players } from "../../../shared/models/players";
import type { StatLine } from "../swaps/frankPricing";

export interface ProjectedPlayer { mlbamId: number; stats: ProjectedStats }

const TTL_MS = 5 * 60_000;
const cache = createBoundedCache<{ hitters: StatLine[]; pitchers: StatLine[] } | null>({ name: "league-site-projections", maxEntries: 5 });

export async function saveProjections(side: ProjectionSide, season: number, list: readonly ProjectedPlayer[]): Promise<void> {
  await db.execute(sql`
    insert into league_site_projections (side, season, players) values (${side}, ${season}, ${JSON.stringify(list)}::jsonb)
    on conflict (side) do update set season = excluded.season, players = excluded.players, saved_at = now()`);
  cache.clear();
}

export async function dropProjections(): Promise<void> {
  await db.execute(sql`delete from league_site_projections`);
  cache.clear();
}

export interface ProjectionsStatus { season: number; hitters: number; pitchers: number; savedAt: string }
/** The newest season with anything uploaded, or null. */
export async function projectionsStatus(): Promise<ProjectionsStatus | null> {
  const { rows } = await db.execute<{ season: number; hitters: number; pitchers: number; at: string }>(sql`
    select season, coalesce(sum(jsonb_array_length(players)) filter (where side = 'hitters'), 0)::int as hitters,
      coalesce(sum(jsonb_array_length(players)) filter (where side = 'pitchers'), 0)::int as pitchers, max(saved_at) as at
    from league_site_projections group by season order by season desc limit 1`);
  const r = rows[0];
  return r ? { season: r.season, hitters: r.hitters, pitchers: r.pitchers, savedAt: new Date(r.at).toISOString() } : null;
}

/** Each side's lines by player id, or null when nothing was uploaded for the season. */
export function projectedLines(season: number): Promise<{ hitters: StatLine[]; pitchers: StatLine[] } | null> {
  return cache.getOrCompute(String(season), TTL_MS, async () => {
    const { rows } = await db.execute<{ side: ProjectionSide; players: ProjectedPlayer[] }>(sql`select side, players from league_site_projections where season = ${season}`);
    if (!rows.length) return null;
    const known = await db.select({ id: players.id, mlbamId: players.mlbamId, name: players.name, team: players.team, positions: players.positions }).from(players)
      .where(sql`${players.mlbamId} is not null and ${players.sport} is distinct from 'football'`);
    const idOf = mlbamResolver(known), byId = new Map(known.map((p) => [p.id, p]));
    const lines = (side: ProjectionSide, role: "hitter" | "pitcher"): StatLine[] =>
      (rows.find((r) => r.side === side)?.players ?? []).flatMap(({ mlbamId, stats }) => {
        const p = byId.get(idOf(mlbamId, role) ?? "");
        return p ? [{ playerId: p.id, name: p.name, team: p.team, positions: p.positions as string[], stats }] : [];
      });
    return { hitters: lines("hitters", "hitter"), pitchers: lines("pitchers", "pitcher") };
  });
}
