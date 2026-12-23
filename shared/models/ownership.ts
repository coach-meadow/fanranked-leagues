import { sql } from "drizzle-orm";
import { pgTable, varchar, real, timestamp, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { players } from "./players";
import { rankingSources } from "./rankings";

export const ownershipEntries = pgTable("ownership_entries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sourceId: varchar("source_id").notNull().references(() => rankingSources.id, { onDelete: "cascade" }),
  playerId: varchar("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  percentOwned: real("percent_owned").notNull(),
  percentStarted: real("percent_started"),
  percentChange: real("percent_change"),
  scrapedPlayerName: varchar("scraped_player_name", { length: 255 }),
  scrapeJobId: varchar("scrape_job_id"),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_ownership_entries_source").on(table.sourceId),
  index("idx_ownership_entries_player").on(table.playerId),
  index("idx_ownership_entries_scrape_job").on(table.scrapeJobId),
]);

export const ownershipHistory = pgTable("ownership_history", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId: varchar("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  sourceId: varchar("source_id").notNull().references(() => rankingSources.id, { onDelete: "cascade" }),
  percentOwned: real("percent_owned").notNull(),
  percentStarted: real("percent_started"),
  scrapedAt: timestamp("scraped_at").notNull().defaultNow(),
}, (table) => [
  index("idx_ownership_history_player").on(table.playerId),
  index("idx_ownership_history_source").on(table.sourceId),
  index("idx_ownership_history_date").on(table.scrapedAt),
  index("idx_ownership_history_player_source_date").on(table.playerId, table.sourceId, table.scrapedAt),
]);

export const insertOwnershipEntrySchema = createInsertSchema(ownershipEntries).omit({
  id: true,
  updatedAt: true,
});

export const insertOwnershipHistorySchema = createInsertSchema(ownershipHistory).omit({
  id: true,
});

export type InsertOwnershipEntry = z.infer<typeof insertOwnershipEntrySchema>;
export type InsertOwnershipHistory = z.infer<typeof insertOwnershipHistorySchema>;
export type DbOwnershipEntry = typeof ownershipEntries.$inferSelect;
export type DbOwnershipHistory = typeof ownershipHistory.$inferSelect;
