import { db } from "../db";
import { rankingPublishSnapshots } from "@shared/schema";
import { and, eq, lte, desc } from "drizzle-orm";
import { createBoundedCache } from "../cache";

/**
 * Each publish writes a frozen-in-time list of (playerId, playerName, rank)
 * triples to ranking_publish_snapshots. The next publish reads the most-recent
 * prior snapshot to compute riser/faller deltas vs the current state, which
 * the auto-generated blog post embeds at the top.
 *
 * Snapshots record the PUBLISHED slice only (ranks 1..publishedRankLimit when
 * a cutoff is set) — they're the public record, so a player held below the
 * cutoff has no prior rank and surfaces as "unranked → #N" when they cross
 * into the published range, never their private editor position.
 *
 * Snapshots are append-only and persist forever — they're the historical
 * record of "what did my Top 500 say on each publish date" and the source of
 * truth for delta math. ~10 KB per snapshot at 500 entries; trivial.
 */

export interface SnapshotRank {
  playerId: string;
  playerName: string;
  rank: number;
  /** Published position tiers (position -> tier), only on tiered players.
   *  Absent on snapshots written before tiers existed. */
  posTiers?: Record<string, number>;
}

/**
 * The publicly-visible rank list for a manual source: the latest publish
 * snapshot, trimmed to the publish cutoff — NOT the live ranking_entries.
 * Editor drags write ranking_entries immediately, so live reads would leak
 * unpublished reorders; the snapshot only changes when the author hits
 * Publish. Returns null when the source has no snapshot yet (callers fall
 * back to live entries — pre-snapshot sources only).
 */
export async function getPublishedRanks(
  sourceId: string,
  publishedRankLimit?: number | null,
): Promise<SnapshotRank[] | null> {
  return (await getPublishedSnapshot(sourceId, publishedRankLimit))?.ranks ?? null;
}

/**
 * getPublishedRanks with the id of the snapshot the list came from, for a caller that keeps something worked out
 * from the list (the id names exactly which publish it was worked out from).
 */
export async function getPublishedSnapshot(
  sourceId: string,
  publishedRankLimit?: number | null,
): Promise<{ snapshotId: string; ranks: SnapshotRank[] } | null> {
  // Which publish is the latest is asked every time, so a new publish shows at once. Its ranks are read once.
  const [latest] = await db
    .select({ id: rankingPublishSnapshots.id })
    .from(rankingPublishSnapshots)
    .where(eq(rankingPublishSnapshots.sourceId, sourceId))
    .orderBy(desc(rankingPublishSnapshots.publishedAt))
    .limit(1);
  if (!latest) return null;
  return { snapshotId: latest.id, ranks: withinCutoff(await snapshotRanks(latest.id), publishedRankLimit) };
}

/**
 * How long a snapshot's ranks are held. A written snapshot's ranks never change (a publish adds a row; only its
 * summary is filled in afterwards), so the age is only for a row an operator rewrites by hand.
 */
const SNAPSHOT_RANKS_MAX_AGE_MS = 60 * 60 * 1000;
/** Public boards are few (the staff boards and the member boards people open), and one list is about 57 KB. */
const snapshotRanksById = createBoundedCache<readonly SnapshotRank[]>({ name: "publish-snapshot-ranks", maxEntries: 40 });

/**
 * One snapshot's ranks by its id, read from the database once and then held: every player page, board page and
 * crawler page asked for the latest list, and the whole 57 KB array crossed the wire each time (42,800 reads in four
 * days, Nov 2026). The held array is shared and never handed out; withinCutoff copies it.
 */
function snapshotRanks(snapshotId: string): Promise<readonly SnapshotRank[]> {
  return snapshotRanksById.getOrCompute(snapshotId, SNAPSHOT_RANKS_MAX_AGE_MS, async () => {
    const [row] = await db
      .select({ ranks: rankingPublishSnapshots.ranks })
      .from(rankingPublishSnapshots)
      .where(eq(rankingPublishSnapshots.id, snapshotId));
    return (row?.ranks ?? []) as SnapshotRank[];
  });
}

/** Forget every held snapshot (tests). */
export function clearPublishedRanksCache(): void {
  snapshotRanksById.clear();
}

/** A snapshot's ranks trimmed to the publish cutoff (none = the whole list). Always a new array. */
export function withinCutoff(ranks: readonly SnapshotRank[], publishedRankLimit?: number | null): SnapshotRank[] {
  return publishedRankLimit != null ? ranks.filter((r) => r.rank <= publishedRankLimit) : ranks.slice();
}

/**
 * The most recent snapshot taken at or before `at` — the rank baseline for a
 * composed rankings post ("where did the list stand when the last post went
 * out"). Returns null when no snapshot is that old (source predates its first
 * post marker, or the marker predates every snapshot).
 */
export async function getSnapshotAtOrBefore(
  sourceId: string,
  at: Date,
): Promise<{ id: string; publishedAt: Date; ranks: SnapshotRank[] } | null> {
  const [row] = await db
    .select()
    .from(rankingPublishSnapshots)
    .where(and(eq(rankingPublishSnapshots.sourceId, sourceId), lte(rankingPublishSnapshots.publishedAt, at)))
    .orderBy(desc(rankingPublishSnapshots.publishedAt))
    .limit(1);
  if (!row) return null;
  return { id: row.id, publishedAt: row.publishedAt, ranks: row.ranks as SnapshotRank[] };
}
