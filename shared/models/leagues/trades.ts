import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { users } from "../auth";
import { players } from "../players";
import { leagueConnections } from "./connections";

export const leagueTrades = pgTable("league_trades", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueConnectionId: varchar("league_connection_id").notNull().references(() => leagueConnections.id, { onDelete: "cascade" }),
  transactionKey: varchar("transaction_key", { length: 100 }).notNull(),
  transactionId: varchar("transaction_id", { length: 50 }).notNull(),
  status: varchar("status", { length: 50 }).notNull(),
  timestamp: timestamp("timestamp").notNull(),
  traderTeamKey: varchar("trader_team_key", { length: 100 }).notNull(),
  traderTeamName: varchar("trader_team_name", { length: 255 }).notNull(),
  tradeeTeamKey: varchar("tradee_team_key", { length: 100 }).notNull(),
  tradeeTeamName: varchar("tradee_team_name", { length: 255 }).notNull(),
  /** "provider" for a real transaction feed, "derived" for a trade inferred
   *  from roster history (Fantrax private leagues — see
   *  server/sync/fantraxTradeDetector.ts). Derived trades are labeled as
   *  inferred in the UI and never presented as confirmed. */
  source: varchar("source", { length: 20 }).notNull().default("provider"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_trades_connection").on(table.leagueConnectionId),
  index("idx_trades_timestamp").on(table.timestamp),
  index("idx_trades_source").on(table.source),
]);

// Community votes on real synced-league trades shown on the public tape.
// Votes attach to the feed's representative trade row (the earliest-created
// duplicate per provider/league/transaction — see the league-feed DISTINCT ON).
export const leagueTradeVotes = pgTable("league_trade_votes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tradeId: varchar("trade_id").notNull().references(() => leagueTrades.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  side: varchar("side", { length: 1 }).notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  uniqueIndex("idx_league_trade_votes_unique").on(table.tradeId, table.userId),
  index("idx_league_trade_votes_trade").on(table.tradeId),
]);

export const tradePlayers = pgTable("trade_players", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tradeId: varchar("trade_id").notNull().references(() => leagueTrades.id, { onDelete: "cascade" }),
  playerId: varchar("player_id").references(() => players.id, { onDelete: "set null" }),
  yahooPlayerId: varchar("yahoo_player_id", { length: 50 }),
  providerPlayerId: varchar("provider_player_id", { length: 100 }),
  playerName: varchar("player_name", { length: 255 }).notNull(),
  position: varchar("position", { length: 50 }),
  team: varchar("team", { length: 20 }),
  sourceTeamKey: varchar("source_team_key", { length: 100 }).notNull(),
  destinationTeamKey: varchar("destination_team_key", { length: 100 }).notNull(),
}, (table) => [
  index("idx_trade_players_trade").on(table.tradeId),
  index("idx_trade_players_player").on(table.playerId),
]);

export const tradeDraftPicks = pgTable("trade_draft_picks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tradeId: varchar("trade_id").notNull().references(() => leagueTrades.id, { onDelete: "cascade" }),
  round: integer("round").notNull(),
  originalTeamKey: varchar("original_team_key", { length: 100 }),
  originalTeamName: varchar("original_team_name", { length: 255 }),
  sourceTeamKey: varchar("source_team_key", { length: 100 }).notNull(),
  destinationTeamKey: varchar("destination_team_key", { length: 100 }).notNull(),
}, (table) => [
  index("idx_trade_picks_trade").on(table.tradeId),
]);

export const insertLeagueTradeSchema = createInsertSchema(leagueTrades).omit({
  id: true,
  createdAt: true,
});

export const insertTradePlayerSchema = createInsertSchema(tradePlayers).omit({
  id: true,
});

export const insertTradeDraftPickSchema = createInsertSchema(tradeDraftPicks).omit({
  id: true,
});

export type InsertLeagueTrade = z.infer<typeof insertLeagueTradeSchema>;
export type InsertTradePlayer = z.infer<typeof insertTradePlayerSchema>;
export type InsertTradeDraftPick = z.infer<typeof insertTradeDraftPickSchema>;

export type DbLeagueTrade = typeof leagueTrades.$inferSelect;
export type DbTradePlayer = typeof tradePlayers.$inferSelect;
export type DbTradeDraftPick = typeof tradeDraftPicks.$inferSelect;
