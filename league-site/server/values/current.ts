/**
 * The site's player values: whichever source the host picked, by player id. League code reads them through the swaps
 * (league-site/server/swaps/frankValues.ts); the draft pool and every rank on a screen read them from the site's one
 * rankings list, which publishRanks keeps in step.
 */
import { and, eq, sql } from "drizzle-orm";
import { createBoundedCache, invalidateRankingCaches } from "../../../server/cache";
import { db } from "../../../server/db";
import { clearValueOrder } from "../../../server/hosted/valueOrder";
import { mlbamResolver } from "../../../server/hosted/scoring/ingest";
import { clockNow } from "../../../server/lib/clock";
import { lastCompletedMlbSeason } from "../../../shared/hosted/calendar";
import { etDate } from "../../../shared/hosted/etTime";
import { isPitcherOnlyPos } from "../../../shared/hosted/rosterSlots";
import type { ValueRow, ValueSource } from "../../../shared/hosted/valueSource";
import { VALUES_CREDIT } from "../../../shared/hosted/valuesApi";
import { players } from "../../../shared/models/players";
import { rankingEntries, rankingSources } from "../../../shared/models/rankings";
import { fanrankedSource, refreshFanranked } from "./fanranked";
import { sheetSource } from "./sheet";
import { valueSettings, type ValueChoice } from "./store";

const CHOICES: Record<ValueChoice, ValueSource | null> = { none: null, fanranked: fanrankedSource, sheet: sheetSource };

/** The host's pick as one source of the draft order (server/hosted/valueOrder.ts); no rows while they have picked nothing. */
export const PICKED_SOURCE: ValueSource = {
  name: "The host's player values",
  load: async (ask) => (await CHOICES[(await valueSettings()).source]?.load(ask)) ?? [],
};

/** What fills in while the host has picked nothing, or their pick has nothing for the season. */
let fallback: ValueSource | null = null;
export function setFallbackSource(source: ValueSource | null): void {
  fallback = source;
  forgetCurrentValues();
}

/** The season values are for: the one being played, or the next one once a season is over. */
export const valueSeason = (): number => lastCompletedMlbSeason(etDate(clockNow())) + 1;

export interface CurrentValues {
  season: number;
  source: string;
  /** Best first. */
  players: { playerId: string; rank: number; dollars: number | null; kind: "H" | "P" }[];
}

const TTL_MS = 5 * 60_000;
const cache = createBoundedCache<CurrentValues | null>({ name: "league-site-values", maxEntries: 50 });
export const forgetCurrentValues = () => { cache.clear(); clearValueOrder(); };

/** The values priced for a league, or for a standard league with none named. Null when no source has any. Never throws. */
export async function currentValues(leagueId: string | null = null): Promise<CurrentValues | null> {
  const season = valueSeason();
  try {
    return await cache.getOrCompute(`${season}|${leagueId ?? ""}`, TTL_MS, async () => {
      const sources = [CHOICES[(await valueSettings()).source], fallback];
      // A league never mixes two sources: when the site's own cannot price it, it shows the standard league's values.
      const site = leagueId == null ? null : (await currentValues())?.source;
      for (const source of site === null ? sources : sources.filter((s) => s?.name === site)) {
        const rows = source ? await source.load({ season, leagueId }) : [];
        const found = rows.length ? await byPlayerId(rows) : [];
        if (found.length) return { season, source: source!.name, players: found };
      }
      return null;
    });
  } catch (e) {
    console.error("[values] could not read the site's player values:", e);
    return null;
  }
}

async function byPlayerId(rows: readonly ValueRow[]): Promise<CurrentValues["players"]> {
  const known = await db.select({ id: players.id, mlbamId: players.mlbamId, positions: players.positions }).from(players)
    .where(sql`${players.mlbamId} is not null and ${players.sport} is distinct from 'football'`);
  const idOf = mlbamResolver(known);
  const positions = new Map(known.map((p) => [p.id, p.positions as string[]]));
  const placed = new Set<string>();
  return [...rows].sort((a, b) => a.rank - b.rank).flatMap(({ mlbamId, rank, dollars }) => {
    // A two-way player's values go on his hitter record, the one a league rosters him by.
    const playerId = idOf(mlbamId, "hitter");
    // A source that ranks his bat and his arm apart lists him twice: the better one is his.
    if (!playerId || placed.has(playerId)) return [];
    placed.add(playerId);
    return [{ playerId, rank, dollars, kind: isPitcherOnlyPos(positions.get(playerId) ?? []) ? "P" as const : "H" as const }];
  });
}

/** Who to thank wherever a value shows, or null when the values are not FanRanked's. */
export async function valuesCredit(): Promise<{ text: string; url: string } | null> {
  return (await currentValues())?.source === fanrankedSource.name ? VALUES_CREDIT : null;
}

const RANKS_ID = "league-site-values";
const RANK_MODES = ["dynasty", "season_long"];

/**
 * Writes the values' ranks as the site's one rankings list, which orders the draft pool and autopick and fills every
 * rank on a screen. Writes nothing when they have not moved, and leaves the last ranks up while the picked source has nothing to say.
 */
export async function publishRanks(): Promise<void> {
  const values = (await currentValues())?.players ?? [];
  if (!values.length && (await valueSettings()).source !== "none") return;
  const listed = await db.select({ playerId: rankingEntries.playerId, rank: rankingEntries.rank }).from(rankingEntries)
    .where(and(eq(rankingEntries.sourceId, RANKS_ID), eq(rankingEntries.mode, RANK_MODES[0])));
  const was = new Map(listed.map((r) => [r.playerId, r.rank]));
  if (was.size === values.length && values.every((p) => was.get(p.playerId) === p.rank)) return;
  await db.transaction(async (tx) => {
    await tx.insert(rankingSources).values({ id: RANKS_ID, name: "Player Values", url: "/", modesSupported: RANK_MODES }).onConflictDoNothing();
    await tx.delete(rankingEntries).where(eq(rankingEntries.sourceId, RANKS_ID));
    const entries = RANK_MODES.flatMap((mode) => values.map((p) => ({ sourceId: RANKS_ID, playerId: p.playerId, mode, rank: p.rank })));
    for (let i = 0; i < entries.length; i += 1_000) await tx.insert(rankingEntries).values(entries.slice(i, i + 1_000));
  });
  invalidateRankingCaches();
}

/** Brings the picked source up to date and its ranks with it. `now`: the host changed or asked for something. */
export async function refreshValues(opts: { now?: boolean } = {}): Promise<void> {
  if ((await valueSettings()).source === "fanranked") await refreshFanranked(valueSeason(), opts.now ?? false);
  forgetCurrentValues();
  await publishRanks();
}
