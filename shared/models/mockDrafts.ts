import { sql } from "drizzle-orm";
import { pgTable, varchar, jsonb, timestamp, index } from "drizzle-orm/pg-core";

/**
 * Finished Mock Draft Machine drafts — the shareable-recap store. The pool
 * snapshot freezes names/positions/ADP/consensus at draft time so a recap
 * re-grades identically forever. Created by migrations/0041_mock_drafts.sql.
 */
export const mockDrafts = pgTable("mock_drafts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  // NOTE: the DB default is "football" while every other sport column
  // (players.sport, league_connections.sport) defaults to "baseball" — the
  // Mock Draft Machine launched football-first. Callers always write sport
  // explicitly; changing the default is DDL (cleanup E5), not a code change.
  sport: varchar("sport", { length: 20 }).notNull().default("baseball"),
  mode: varchar("mode", { length: 20 }).notNull(),
  config: jsonb("config").notNull(),
  picks: jsonb("picks").notNull(),
  pool: jsonb("pool").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  userIdx: index("mock_drafts_user_idx").on(t.userId),
  createdIdx: index("mock_drafts_created_idx").on(t.createdAt),
}));

export type DbMockDraft = typeof mockDrafts.$inferSelect;
