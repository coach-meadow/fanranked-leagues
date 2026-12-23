import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, real, date, text, timestamp, jsonb, index } from "drizzle-orm/pg-core";
import { players } from "./players";

// ─── Historical rankings + projections archive (2015 onward) ────────────────
// Created by migrations/0100_historical_rankings.sql and
// migrations/0101_historical_projections.sql. Reference data: past expert lists, ADP, FanRanked $ Earned
// (source_key 'fanranked_earned') and outside preseason projections. Outside
// projections are display-only and never feed a FanRanked value (AGENTS.md
// Valuations). The expression unique indexes (coalesce(expert, '')) live in
// the SQL only; drizzle-kit is never run against this schema.

/** One dated version of one source's list (an article as published, or one Wayback capture). */
export const historicalRankingLists = pgTable("historical_ranking_lists", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sport: varchar("sport", { length: 20 }).notNull().default("baseball"),
  sourceKey: varchar("source_key", { length: 80 }).notNull(),
  sourceName: varchar("source_name", { length: 255 }).notNull(),
  expert: varchar("expert", { length: 255 }),
  /** redraft | dynasty | prospect | adp | ros | auction | earned */
  listType: varchar("list_type", { length: 20 }).notNull(),
  /** roto | points | obp | avg | best_ball | unknown */
  scoring: varchar("scoring", { length: 20 }).notNull().default("unknown"),
  /** 'overall', or one position code for positional lists. */
  positionScope: varchar("position_scope", { length: 10 }).notNull().default("overall"),
  season: integer("season").notNull(),
  asOfDate: date("as_of_date").notNull(),
  url: varchar("url", { length: 1000 }).notNull(),
  /** web.archive.org capture when the list came from the Wayback Machine. */
  snapshotUrl: varchar("snapshot_url", { length: 1000 }),
  /** live | wayback | api */
  fetchedFrom: varchar("fetched_from", { length: 20 }).notNull(),
  entryCount: integer("entry_count").notNull().default(0),
  notes: text("notes"),
  importedAt: timestamp("imported_at").notNull().defaultNow(),
}, (table) => [
  index("idx_hist_lists_season_type").on(table.season, table.listType, table.scoring, table.positionScope),
]);

/** One player's row on one historical list, name as printed plus MLBAM id when matched. */
export const historicalRankingEntries = pgTable("historical_ranking_entries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  listId: varchar("list_id").notNull().references(() => historicalRankingLists.id, { onDelete: "cascade" }),
  rank: integer("rank"),
  playerName: varchar("player_name", { length: 255 }).notNull(),
  team: varchar("team", { length: 20 }),
  pos: varchar("pos", { length: 50 }),
  adp: real("adp"),
  minPick: real("min_pick"),
  maxPick: real("max_pick"),
  /** Dollar value where the list carries one ($ Earned for 'fanranked_earned'). */
  value: real("value"),
  mlbamId: varchar("mlbam_id", { length: 20 }),
  playerId: varchar("player_id").references(() => players.id, { onDelete: "set null" }),
}, (table) => [
  index("idx_hist_entries_list").on(table.listId),
  index("idx_hist_entries_player").on(table.playerId),
  index("idx_hist_entries_mlbam").on(table.mlbamId),
]);

/** One outside system's preseason projection line for one player and season. */
export const historicalProjections = pgTable("historical_projections", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sport: varchar("sport", { length: 20 }).notNull().default("baseball"),
  /** steamer | zips | zipsdc | atc | thebat | thebatx | fangraphsdc | oopsy */
  system: varchar("system", { length: 30 }).notNull(),
  season: integer("season").notNull(),
  /** final = last full capture before Opening Day; feb1 = capture nearest Feb 1. */
  capture: varchar("capture", { length: 10 }).notNull(),
  asOfDate: date("as_of_date").notNull(),
  /** hitter | pitcher */
  playerType: varchar("player_type", { length: 10 }).notNull(),
  playerKey: varchar("player_key", { length: 40 }).notNull(),
  mlbamId: varchar("mlbam_id", { length: 20 }),
  fangraphsId: varchar("fangraphs_id", { length: 20 }),
  playerName: varchar("player_name", { length: 255 }).notNull(),
  team: varchar("team", { length: 20 }),
  /** Every field the source gives, under FanGraphs key names (PA, HR, ERA, WHIP, ...). */
  stats: jsonb("stats").notNull(),
  source: varchar("source", { length: 40 }).notNull(),
  snapshotUrl: varchar("snapshot_url", { length: 1000 }),
  playerId: varchar("player_id").references(() => players.id, { onDelete: "set null" }),
  importedAt: timestamp("imported_at").notNull().defaultNow(),
}, (table) => [
  index("idx_hist_proj_mlbam").on(table.mlbamId),
  index("idx_hist_proj_player").on(table.playerId),
  index("idx_hist_proj_season_system").on(table.season, table.system, table.capture),
]);

export type DbHistoricalRankingList = typeof historicalRankingLists.$inferSelect;
export type DbHistoricalRankingEntry = typeof historicalRankingEntries.$inferSelect;
export type DbHistoricalProjection = typeof historicalProjections.$inferSelect;
