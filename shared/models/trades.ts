import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, timestamp, text, boolean, real, index, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { users } from "./auth";

export const communityTrades = pgTable("community_trades", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id, { onDelete: "set null" }),
  title: varchar("title", { length: 255 }),
  notes: text("notes"),
  isActive: boolean("is_active").notNull().default(true),
  totalVotes: integer("total_votes").notNull().default(0),
  sideAVotes: integer("side_a_votes").notNull().default(0),
  sideBVotes: integer("side_b_votes").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_community_trades_user").on(table.userId),
  index("idx_community_trades_created").on(table.createdAt),
  index("idx_community_trades_active").on(table.isActive),
]);


/**
 * One row per calculator verdict (same debounce as the trade_evaluated GA4
 * event, mirrored server-side so the count is OURS — GA4 samples, expires,
 * and can't be shown on the site). No player ids on purpose: this is a
 * volume/shape counter, not a trade log.
 */
export const tradeEvaluations = pgTable("trade_evaluations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id, { onDelete: "set null" }),
  leagueMode: boolean("league_mode").notNull().default(false),
  sideACount: integer("side_a_count").notNull(),
  sideBCount: integer("side_b_count").notNull(),
  winner: varchar("winner", { length: 5 }),
  marginPct: real("margin_pct"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_trade_evaluations_created").on(table.createdAt),
]);

export const communityTradePlayers = pgTable("community_trade_players", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tradeId: varchar("trade_id").notNull().references(() => communityTrades.id, { onDelete: "cascade" }),
  playerId: varchar("player_id").notNull(),
  side: varchar("side", { length: 1 }).notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
}, (table) => [
  index("idx_community_trade_players_trade").on(table.tradeId),
  index("idx_community_trade_players_player").on(table.playerId),
]);

export const communityTradeVotes = pgTable("community_trade_votes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tradeId: varchar("trade_id").notNull().references(() => communityTrades.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  side: varchar("side", { length: 1 }).notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  uniqueIndex("idx_community_trade_votes_unique").on(table.tradeId, table.userId),
  index("idx_community_trade_votes_trade").on(table.tradeId),
]);

export const tradeFrvSnapshots = pgTable("trade_frv_snapshots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tradeId: varchar("trade_id").notNull().references(() => communityTrades.id, { onDelete: "cascade" }),
  sideATotalFrv: real("side_a_total_frv").notNull(),
  sideBTotalFrv: real("side_b_total_frv").notNull(),
  sideAExcessFrv: real("side_a_excess_frv"),
  sideBExcessFrv: real("side_b_excess_frv"),
  snapshotDate: timestamp("snapshot_date").notNull(),
}, (table) => [
  index("idx_trade_frv_snapshots_trade").on(table.tradeId),
  index("idx_trade_frv_snapshots_date").on(table.snapshotDate),
]);

export const insertCommunityTradeSchema = createInsertSchema(communityTrades).omit({
  id: true, createdAt: true, updatedAt: true, totalVotes: true, sideAVotes: true, sideBVotes: true,
});
export const insertCommunityTradePlayerSchema = createInsertSchema(communityTradePlayers).omit({ id: true });
export const insertCommunityTradeVoteSchema = createInsertSchema(communityTradeVotes).omit({ id: true, createdAt: true });
export const insertTradeFrvSnapshotSchema = createInsertSchema(tradeFrvSnapshots).omit({ id: true });

export type InsertCommunityTrade = z.infer<typeof insertCommunityTradeSchema>;
export type InsertCommunityTradePlayer = z.infer<typeof insertCommunityTradePlayerSchema>;
export type InsertCommunityTradeVote = z.infer<typeof insertCommunityTradeVoteSchema>;
export type InsertTradeFrvSnapshot = z.infer<typeof insertTradeFrvSnapshotSchema>;
export type CommunityTrade = typeof communityTrades.$inferSelect;
export type CommunityTradePlayer = typeof communityTradePlayers.$inferSelect;
export type CommunityTradeVote = typeof communityTradeVotes.$inferSelect;
export type TradeFrvSnapshot = typeof tradeFrvSnapshots.$inferSelect;
