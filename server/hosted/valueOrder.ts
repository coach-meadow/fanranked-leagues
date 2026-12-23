/**
 * The site's own player values, where it has some: the order a draft board, autopick and Rank By list players in. A
 * league site plugs its sources in when it boots (league-site/server/routes.ts), best one first. FanRanked plugs in
 * none, so its pools keep the consensus order they have always had.
 */
import { eq } from "drizzle-orm";
import type { ValueRow, ValueSource } from "@shared/hosted/valueSource";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { createBoundedCache } from "../cache";
import { db } from "../db";
import { clockNow } from "../lib/clock";
import { TWO_WAY_PLAYERS } from "../lib/twoWayPlayers";

let sources: readonly ValueSource[] = [];
/** The sources in the order they are trusted: each one places the players those before it left out. */
export function setValueSources(list: readonly ValueSource[]): void {
  sources = [...list];
  clearValueOrder();
}
/** The sources in use, by name, for the pages that say where values come from. */
export const valueSourceNames = (): string[] => sources.map((s) => s.name);

const TTL_MS = 10 * 60_000;
const orderCache = createBoundedCache<ReadonlyMap<string, number>>({ name: "value-order", maxEntries: 200 });
/** After new values, players or stats come in. */
export const clearValueOrder = (): void => orderCache.clear();

type PlayerRow = { id: string; mlbamId?: string | number | null };

/**
 * Pure: each player's place, 1 at the top, down the sources in turn. A two-way player is two records with one MLB id:
 * a source that lists him twice gives his bat first and his arm second, and one that lists him once gives both.
 */
export function placesFrom(lists: readonly (readonly ValueRow[])[], rows: readonly PlayerRow[]): Map<string, number> {
  const arms = new Set(TWO_WAY_PLAYERS.map((t) => t.pitcherId));
  const out = new Map<string, number>();
  for (const list of lists) {
    const ranks = new Map<number, number[]>();
    for (const r of list) ranks.set(r.mlbamId, [...(ranks.get(r.mlbamId) ?? []), r.rank]);
    const start = out.size;
    const found = rows.flatMap((p) => {
      const his = p.mlbamId != null && !out.has(p.id) ? ranks.get(Number(p.mlbamId)) : undefined;
      return his ? [{ id: p.id, rank: (arms.has(p.id) ? his[1] : undefined) ?? his[0] }] : [];
    });
    found.sort((a, b) => a.rank - b.rank).forEach((p, i) => out.set(p.id, start + i + 1));
  }
  return out;
}

/** Each player's place by the site's own values for this league, or null where no source has any. */
export async function valuePlaces(leagueId: string | null, rows: readonly PlayerRow[]): Promise<ReadonlyMap<string, number> | null> {
  if (!sources.length) return null;
  // Read on its own connection, as the sources read: a league its creator has not committed yet gets the standard order
  // under its own key, never a standard order kept as the league's.
  const [league] = leagueId
    ? await db.select({ seasonYear: hostedLeagues.seasonYear, teamCount: hostedLeagues.teamCount, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId))
    : [];
  const season = league?.seasonYear ?? new Date(clockNow()).getUTCFullYear();
  // A change to the scoring or the roster is a new order, so it is part of the key.
  const s = league?.settings as { scoring?: unknown; roster?: unknown; game?: unknown; rules?: unknown } | null | undefined;
  const key = JSON.stringify([league ? leagueId : null, season, league?.teamCount, s?.scoring, s?.roster, s?.game, s?.rules]);
  const places = await orderCache.getOrCompute(key, TTL_MS, async () => {
    const lists: ValueRow[][] = [];
    let failed: unknown = null;
    for (const source of sources) {
      try { lists.push(await source.load({ season, leagueId: league ? leagueId : null })); }
      catch (e) { failed = e; console.warn(`[values] ${source.name} could not be read:`, e instanceof Error ? e.message : e); }
    }
    // With nothing to go on, throw so the next read asks again rather than keeping an empty order.
    if (failed && !lists.some((l) => l.length)) throw failed;
    return placesFrom(lists, rows);
  }).catch(() => null);
  return places?.size ? places : null;
}
