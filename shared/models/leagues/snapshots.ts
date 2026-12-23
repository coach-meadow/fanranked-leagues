import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, text, timestamp, index, uniqueIndex, real } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { players } from "../players";
import { leagueConnections } from "./connections";

// ============================================
// Daily Snapshot & Sync Tracking Tables
// ============================================

// Daily roster snapshots — one row per team per day (append-only history)
export const rosterSnapshots = pgTable("roster_snapshots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueConnectionId: varchar("league_connection_id").notNull()
    .references(() => leagueConnections.id, { onDelete: "cascade" }),
  snapshotDate: varchar("snapshot_date", { length: 10 }).notNull(), // "YYYY-MM-DD"
  teamId: varchar("team_id", { length: 100 }).notNull(),
  teamName: varchar("team_name", { length: 255 }).notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_snapshots_connection_date").on(table.leagueConnectionId, table.snapshotDate),
  index("idx_snapshots_team_date").on(table.teamId, table.snapshotDate),
  uniqueIndex("uq_snapshots_connection_date_team").on(table.leagueConnectionId, table.snapshotDate, table.teamId),
]);

// Players within a roster snapshot
export const snapshotPlayers = pgTable("snapshot_players", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  snapshotId: varchar("snapshot_id").notNull()
    .references(() => rosterSnapshots.id, { onDelete: "cascade" }),
  playerId: varchar("player_id").references(() => players.id, { onDelete: "set null" }),
  providerPlayerId: varchar("provider_player_id", { length: 100 }),
  playerName: varchar("player_name", { length: 255 }).notNull(),
  position: varchar("position", { length: 50 }),
  rosterPosition: varchar("roster_position", { length: 50 }),
  team: varchar("team", { length: 20 }),
  status: varchar("status", { length: 50 }),
}, (table) => [
  index("idx_snapshot_players_snapshot").on(table.snapshotId),
  index("idx_snapshot_players_player").on(table.playerId),
]);

// Daily power rankings — one row per team per day per mode
export const powerRankingSnapshots = pgTable("power_ranking_snapshots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueConnectionId: varchar("league_connection_id").notNull()
    .references(() => leagueConnections.id, { onDelete: "cascade" }),
  snapshotDate: varchar("snapshot_date", { length: 10 }).notNull(), // "YYYY-MM-DD"
  mode: varchar("mode", { length: 30 }).notNull(), // "consensus_redraft" | "consensus_dynasty" | "frv"
  teamId: varchar("team_id", { length: 100 }).notNull(),
  teamName: varchar("team_name", { length: 255 }).notNull(),
  rank: integer("rank").notNull(),
  score: real("score"), // avg consensus rank or total FRV
  rankedPlayerCount: integer("ranked_player_count"),
  totalPlayers: integer("total_players"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_pr_snapshots_connection_date").on(table.leagueConnectionId, table.snapshotDate),
  index("idx_pr_snapshots_team_date_mode").on(table.teamId, table.snapshotDate, table.mode),
  uniqueIndex("uq_pr_snapshots_connection_date_team_mode").on(table.leagueConnectionId, table.snapshotDate, table.teamId, table.mode),
]);

export const syncJobs = pgTable("sync_jobs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueConnectionId: varchar("league_connection_id").notNull()
    .references(() => leagueConnections.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 20 }).notNull().default("pending"),
  // "pending" | "running" | "completed" | "failed" | "skipped"
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
  snapshotDate: varchar("snapshot_date", { length: 10 }),
  totalPlayers: integer("total_players"),
  matchedPlayers: integer("matched_players"),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_sync_jobs_connection").on(table.leagueConnectionId),
  index("idx_sync_jobs_date").on(table.snapshotDate),
]);

// Insert schemas for snapshot tables
export const insertRosterSnapshotSchema = createInsertSchema(rosterSnapshots).omit({
  id: true,
  createdAt: true,
});

export const insertSnapshotPlayerSchema = createInsertSchema(snapshotPlayers).omit({
  id: true,
});

export const insertPowerRankingSnapshotSchema = createInsertSchema(powerRankingSnapshots).omit({
  id: true,
  createdAt: true,
});

export const insertSyncJobSchema = createInsertSchema(syncJobs).omit({
  id: true,
  createdAt: true,
});

// Types for snapshot tables
export type InsertRosterSnapshot = z.infer<typeof insertRosterSnapshotSchema>;
export type InsertSnapshotPlayer = z.infer<typeof insertSnapshotPlayerSchema>;
export type InsertPowerRankingSnapshot = z.infer<typeof insertPowerRankingSnapshotSchema>;
export type InsertSyncJob = z.infer<typeof insertSyncJobSchema>;

export type DbRosterSnapshot = typeof rosterSnapshots.$inferSelect;
export type DbSnapshotPlayer = typeof snapshotPlayers.$inferSelect;
export type DbPowerRankingSnapshot = typeof powerRankingSnapshots.$inferSelect;
export type DbSyncJob = typeof syncJobs.$inferSelect;
