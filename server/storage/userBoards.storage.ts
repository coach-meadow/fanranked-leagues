/**
 * Member boards (ranking_sources rows with scraperType "user"): the reads every feature shares. The default board
 * for a mode is decided by shared/boards/userBoards.ts pickDefaultBoard; this module only loads the rows it needs.
 * Routes (userBoards.routes.ts, leagues.routes.ts) and the mock draft pool call these instead of reading
 * ranking_sources themselves.
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db } from "../db";
import { rankingEntries, rankingSources, type DbRankingSource } from "@shared/schema";
import { DEFAULT_BOARD_TAG, NO_DEFAULT_TAG, pickDefaultBoard, unpinnedModes, type DefaultCandidate } from "@shared/boards/userBoards";
import { getPublishedRanks } from "../lib/publishSnapshots";

export type BoardRow = Pick<DbRankingSource, "id" | "name" | "slug" | "modesSupported" | "formatTags" | "visibility" | "lastUpdated" | "createdAt">;

export const boardMode = (src: Pick<DbRankingSource, "modesSupported">): string | null =>
  ((src.modesSupported as string[])[0] ?? null);

export const boardIsDefault = (src: Pick<DbRankingSource, "formatTags">): boolean =>
  ((src.formatTags as string[] | null) ?? []).includes(DEFAULT_BOARD_TAG);

const hasTag = (src: Pick<DbRankingSource, "formatTags">, tag: string): boolean => ((src.formatTags as string[] | null) ?? []).includes(tag);

/** A board row as the default rule reads it (shared/boards/userBoards.ts pickDefaultBoard). */
export const boardCandidate = (b: DbRankingSource): DbRankingSource & DefaultCandidate => ({
  ...b,
  mode: boardMode(b),
  isDefault: boardIsDefault(b),
  defaultOff: hasTag(b, NO_DEFAULT_TAG),
  updatedAt: b.lastUpdated,
});

export async function selectUserBoards(userId: string): Promise<DbRankingSource[]> {
  return db
    .select()
    .from(rankingSources)
    .where(and(eq(rankingSources.userId, userId), eq(rankingSources.scraperType, "user")))
    .orderBy(sql`${rankingSources.lastUpdated} desc nulls last`);
}

/**
 * Every board the member owns, newest edit first. A mode with boards but no marked default gets one pinned here,
 * once: the board pickDefaultBoard falls back to (the most recently edited, which is what features read before
 * defaults existed). From then on the default only moves when the member moves it.
 */
export async function listUserBoards(userId: string): Promise<DbRankingSource[]> {
  const boards = await selectUserBoards(userId);
  const modes = unpinnedModes(boards.map(boardCandidate));
  if (modes.length === 0) return boards;
  for (const mode of modes) {
    const pick = pickDefaultBoard(boards.map(boardCandidate), mode);
    if (pick) await setDefaultBoard(userId, pick);
  }
  return selectUserBoards(userId);
}

/** playerId -> rank on one board. */
export async function boardRankMap(sourceId: string): Promise<Map<string, number>> {
  const rows = await db
    .select({ playerId: rankingEntries.playerId, rank: rankingEntries.rank })
    .from(rankingEntries)
    .where(eq(rankingEntries.sourceId, sourceId))
    .orderBy(asc(rankingEntries.rank));
  return new Map(rows.map((r) => [r.playerId, r.rank]));
}

/**
 * Mark one board the default for its mode and clear the tag on the member's other boards in that mode, in one
 * statement, so two quick clicks can never leave two boards marked. Picking a default also clears "turned off"
 * (NO_DEFAULT_TAG) across the mode.
 */
export async function setDefaultBoard(userId: string, board: Pick<DbRankingSource, "id" | "modesSupported">): Promise<void> {
  const mode = boardMode(board);
  if (!mode) return;
  await db.execute(sql`
    update ${rankingSources}
    set format_tags = case
      when id = ${board.id} then array_append(array_remove(array_remove(coalesce(format_tags, '{}'::text[]), ${NO_DEFAULT_TAG}), ${DEFAULT_BOARD_TAG}), ${DEFAULT_BOARD_TAG})
      else array_remove(array_remove(coalesce(format_tags, '{}'::text[]), ${NO_DEFAULT_TAG}), ${DEFAULT_BOARD_TAG})
    end
    where user_id = ${userId} and scraper_type = 'user' and modes_supported[1] = ${mode}`);
}

export interface RankRow { playerId: string; rank: number }

/**
 * The staff board's order for a mode: the most recently updated live (published, non-archived) staff source that
 * supports the mode, as published (its publish snapshot and rank limit). Almost always the "Staff Rankings" dynasty
 * board; picked generically so a future redraft or prospects staff board works without code changes. Empty when
 * no staff board covers the mode.
 */
export async function staffOrder(mode: string): Promise<RankRow[]> {
  const candidates = await db
    .select()
    .from(rankingSources)
    .where(and(
      eq(rankingSources.scraperType, "manual"),
      isNull(rankingSources.userId),
      eq(rankingSources.isArchived, false),
      eq(rankingSources.isActive, true),
      eq(rankingSources.isDraft, false),
    ));
  const staffSrc = candidates
    .filter((s) => (s.modesSupported as string[]).includes(mode))
    .sort((a, b) => (b.lastUpdated?.getTime() ?? 0) - (a.lastUpdated?.getTime() ?? 0))[0];
  if (!staffSrc) return [];
  const published = await getPublishedRanks(staffSrc.id, staffSrc.publishedRankLimit);
  if (published) return published.map((r) => ({ playerId: r.playerId, rank: r.rank }));
  const live = await db
    .select({ playerId: rankingEntries.playerId, rank: rankingEntries.rank })
    .from(rankingEntries)
    .where(and(eq(rankingEntries.sourceId, staffSrc.id), eq(rankingEntries.mode, mode)))
    .orderBy(asc(rankingEntries.rank));
  return live.filter((r) => staffSrc.publishedRankLimit == null || r.rank <= staffSrc.publishedRankLimit);
}
