/**
 * Reads of player_news (migration 0076): one query shape for every feed that
 * shows it. The player page reads one player's updates; the /leagues home
 * reads the newest updates for the players on a member's hosted teams, or
 * across MLB. Before the migration is applied the table is
 * missing (42P01) and every read returns an empty list rather than failing.
 */
import { desc, eq, inArray } from "drizzle-orm";
import { db } from "../db";
import { playerNews, players, type PlayerNewsItem } from "@shared/schema";

/** A feed row: the update plus who it is about. */
export interface PlayerNewsFeedItem extends PlayerNewsItem {
  playerId: string;
  player: { id: string; name: string; team: string | null; positions: string[] };
}

export const missingTable = (e: any) => e?.code === "42P01" || e?.cause?.code === "42P01";

export async function selectNews(playerIds: string[] | null, limit: number) {
  try {
    const q = db
      .select({
        id: playerNews.id,
        playerId: playerNews.playerId,
        kind: playerNews.kind,
        externalId: playerNews.externalId,
        source: playerNews.source,
        headline: playerNews.headline,
        body: playerNews.body,
        url: playerNews.url,
        tone: playerNews.tone,
        team: playerNews.team,
        eventDate: playerNews.eventDate,
        publishedAt: playerNews.publishedAt,
      })
      .from(playerNews);
    const rows = await (playerIds ? q.where(playerIds.length === 1 ? eq(playerNews.playerId, playerIds[0]) : inArray(playerNews.playerId, playerIds)) : q)
      .orderBy(desc(playerNews.eventDate), desc(playerNews.publishedAt))
      .limit(limit);
    return rows.map((r) => ({
      ...r,
      eventDate: String(r.eventDate),
      publishedAt: r.publishedAt instanceof Date ? r.publishedAt.toISOString() : String(r.publishedAt),
    }));
  } catch (e) {
    if (missingTable(e)) return [];
    throw e;
  }
}

/** The newest updates for these players, or across MLB when `playerIds` is null, with each player's name, team and positions. */
export async function newsFeed(playerIds: string[] | null, limit: number): Promise<PlayerNewsFeedItem[]> {
  if (playerIds && playerIds.length === 0) return [];
  const rows = await selectNews(playerIds, limit);
  if (rows.length === 0) return [];
  const ids = Array.from(new Set(rows.map((r) => r.playerId)));
  const facts = await db.select({ id: players.id, name: players.name, team: players.team, positions: players.positions }).from(players).where(inArray(players.id, ids));
  const byId = new Map(facts.map((f) => [f.id, f]));
  return rows.map(({ externalId: _e, ...r }) => {
    const f = byId.get(r.playerId);
    return { ...r, player: { id: r.playerId, name: f?.name ?? "Unknown player", team: f?.team ?? r.team ?? null, positions: (f?.positions as string[] | null) ?? [] } };
  });
}

export const PLAYER_NEWS_CACHE_PREFIX = "player-news:";
