/**
 * player_news: programmatic per-player updates built from the MLB Stats API
 * (migration 0076). One row per event; (source, external_id) is the dedupe
 * key so the 30-minute sync can re-read the same window without doubling
 * rows. event_date is the baseball day the event belongs to; published_at is
 * when the sync first saw it, which is the feed's sort order.
 */
import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, text, date, timestamp, uniqueIndex, index } from "drizzle-orm/pg-core";

export const PLAYER_NEWS_TONES = ["good", "bad", "neutral"] as const;
export type PlayerNewsTone = (typeof PLAYER_NEWS_TONES)[number];

export const PLAYER_NEWS_KINDS = [
  "il_placement",
  "il_activation",
  "il_transfer",
  "trade",
  "recall",
  "optioned",
  "selected",
  "claimed",
  "released",
  "dfa",
  "signed",
  "free_agent",
  "outrighted",
  "suspended",
  "retired",
  "rule5",
  "probable_start",
  "game_line",
] as const;
export type PlayerNewsKind = (typeof PLAYER_NEWS_KINDS)[number];

export const playerNews = pgTable("player_news", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId: varchar("player_id").notNull(),
  mlbamId: integer("mlbam_id").notNull(),
  /** Where the row came from: "mlb_transactions" | "mlb_schedule" | "mlb_boxscore". */
  source: varchar("source", { length: 30 }).notNull(),
  kind: varchar("kind", { length: 40 }).notNull(),
  externalId: varchar("external_id", { length: 120 }).notNull(),
  headline: text("headline").notNull(),
  body: text("body"),
  url: text("url"),
  tone: varchar("tone", { length: 10 }).notNull().default("neutral"),
  team: varchar("team", { length: 60 }),
  eventDate: date("event_date").notNull(),
  publishedAt: timestamp("published_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("player_news_source_external_idx").on(t.source, t.externalId),
  index("player_news_player_published_idx").on(t.playerId, t.publishedAt),
  index("player_news_published_idx").on(t.publishedAt),
]);

export type DbPlayerNews = typeof playerNews.$inferSelect;
export type InsertPlayerNews = typeof playerNews.$inferInsert;

/** One dated move inside an injury (placed, moved to another list, rehab assignment, activated). */
export interface PlayerUpdateStep {
  /** Ready to print: "Aug 4", or "Aug 4, 2025" in an injury that spans two years. */
  date: string;
  text: string;
  tone: PlayerNewsTone;
}

/**
 * One entry of the player page's Latest Updates: an injury with its moves folded in (`type: "injury"`), or a single
 * update. Built on the server (server/news/injuryTimeline.ts), which owns the grouping and every word; the card prints.
 */
export interface PlayerUpdateEntry {
  id: string;
  type: "injury" | "update";
  /** The injury as MLB words it ("Strained right thumb"), the list when MLB named none ("10-Day IL"), or the update's headline. */
  title: string;
  /** The line under the title: the list, the dates, the days out or how it ended; an update's date and detail. */
  sub: string;
  url: string | null;
  /** An injury's moves, newest first; empty for an update. */
  steps: PlayerUpdateStep[];
  /** He is on the injured list today. */
  current: boolean;
  /** YYYY-MM-DD of its newest move: the feed's order. */
  date: string;
}

/** The shape /api/players/:id/news serves. */
export interface PlayerNewsItem {
  id: string;
  kind: PlayerNewsKind | string;
  source: string;
  headline: string;
  body: string | null;
  url: string | null;
  tone: PlayerNewsTone | string;
  team: string | null;
  eventDate: string;
  publishedAt: string;
}
