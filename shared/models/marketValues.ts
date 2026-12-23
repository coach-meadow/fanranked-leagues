import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, timestamp, uniqueIndex, index } from "drizzle-orm/pg-core";

/**
 * Crowd/market player values (FantasyCalc, derived from real executed trades)
 * shown NEXT TO expert consensus — "experts say X, the market says Y".
 * Never blended into the expert consensus math.
 *
 * KeepTradeCut is deliberately NOT a source here: their terms forbid scraping
 * values. Do not add it without an official KTC API.
 *
 * Current-value table: one row per player+source+format, upserted on refresh.
 * Values stay on the source's native scale; rank is the comparable column.
 *
 * Created by migrations/0037_market_values.sql.
 */
export const marketValues = pgTable("market_values", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId: varchar("player_id", { length: 255 }).notNull(),
  source: varchar("source", { length: 30 }).notNull(), // fantasycalc
  format: varchar("format", { length: 20 }).notNull(), // 1qb | superflex
  value: integer("value").notNull(),
  rank: integer("rank"),
  /** Display name for non-player assets. Rookie picks ride this table with
   *  playerId "pick:<source pick id>" and their name here. */
  label: varchar("label", { length: 60 }),
  capturedAt: timestamp("captured_at").notNull().defaultNow(),
}, (t) => ({
  playerSourceFormatUniq: uniqueIndex("market_values_player_source_format_uniq")
    .on(t.playerId, t.source, t.format),
  sourceFormatIdx: index("market_values_source_format_idx").on(t.source, t.format),
}));

export type DbMarketValue = typeof marketValues.$inferSelect;

/**
 * Daily history of the market values above: one row per player+source+format
 * per UTC day. FantasyCalc's API has no historical series, so this accrues
 * from the day the snapshot job first runs. Powers the market value trend
 * sparkline on the football player page.
 *
 * The table already exists in prod,
 * modeled here without new DDL. Every read and write is 42P01-guarded, and
 * the writer (server/football/marketValueHistory.ts) only runs when
 * FOOTBALL_MARKET_HISTORY=true.
 */
export const marketValueHistory = pgTable("market_value_history", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId: varchar("player_id", { length: 255 }).notNull(),
  source: varchar("source", { length: 30 }).notNull(),
  format: varchar("format", { length: 20 }).notNull(), // 1qb | superflex
  value: integer("value").notNull(),
  rank: integer("rank"),
  /** UTC calendar day, stored as midnight ("YYYY-MM-DD 00:00:00"); string
   *  mode so the wall-clock date is written and read verbatim. */
  snapshotDate: timestamp("snapshot_date", { mode: "string" }).notNull(),
}, (t) => ({
  historyUniq: uniqueIndex("market_value_history_uniq")
    .on(t.playerId, t.source, t.format, t.snapshotDate),
  historyPlayerIdx: index("market_value_history_player_idx").on(t.playerId, t.format),
}));

export type DbMarketValueHistory = typeof marketValueHistory.$inferSelect;
