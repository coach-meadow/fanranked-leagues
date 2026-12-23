import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, boolean, text, timestamp, index, uniqueIndex, jsonb, primaryKey } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { users } from "../auth";
import { players } from "../players";
import type { PlayerPool } from "../../constants/mlbLeagueOf";

export const leagueTypeEnum = ["redraft", "keeper", "dynasty"] as const;
export type LeagueType = typeof leagueTypeEnum[number];

// ─── League scoring settings (migration 0015) ───────────────────────────────
// Stat keys are the valuation-engine keys (see server/projections/engine/
// valuation.ts HITTER_CATEGORIES / PITCHER_CATEGORIES) so projection math can
// consume them directly. Provider stats we can't map are preserved in
// `unmapped` so the UI can be honest about what isn't projected.
export const scoringFormatEnum = ["h2h_categories", "h2h_points", "roto", "points"] as const;
export type ScoringFormat = typeof scoringFormatEnum[number];

export interface ScoringSettings {
  format: ScoringFormat;
  hitterCats: string[];                 // categories mode
  pitcherCats: string[];
  pointsWeights?: { hitters: Record<string, number>; pitchers: Record<string, number> };
  playoffStartWeek?: number;            // provider week number (Mon-Sun fantasy weeks)
  playoffTeams?: number;
  playoffRoundLengths?: number[];       // weeks per round, e.g. [1, 1, 2]
  /** streaming overlay: pickups a manager can realistically make per week */
  movesPerWeek?: number;
  /** lineup cadence for the optimizer: daily (default) or set-once weekly */
  lineupMode?: "daily" | "weekly";
  /**
   * Player universe for AL-only / NL-only leagues (shared/constants/
   * mlbLeagueOf.ts). Set by the commissioner, never by a provider; every
   * sync carries it forward (carryPlayerPool) and every available-players
   * surface (free agents, waiver assistant, morning brief, StreamMachine
   * "My League") drops the other league. Absent = all of MLB.
   */
  playerPool?: PlayerPool;
  unmapped?: string[];                  // provider stat names we couldn't map
  /**
   * The most players a team may hold, set only when the host caps each position instead of fixing a lineup, so the
   * league's roster_slots add up to more than a roster (a Fantrax best ball league: up to 5 C, 13 OF, 22 P, 60 in
   * all, on a 40-player roster; TRAX10 Best Ball, Nov 11 2026). The slots are then caps, and a team is priced at
   * this size (shared/leagues/leagueValuesConfig.ts rosterShapeFromSlots). Set by the provider sync, never by hand.
   */
  rosterSize?: number;
  /**
   * Each team's auction budget, when the league drafts by auction and the host says so (Yahoo's teams'
   * auction_budget_total, ESPN's draftSettings.auctionBudget). The league's dollars are priced on it
   * (shared/leagues/syncLeagueLookPlayers.ts syncPricingSettings). Set by the provider sync, never by hand.
   */
  auctionBudget?: number;
  /**
   * A linked FanRanked league's own settings that its dollars are priced on (hostedPricingSettings in
   * shared/hosted/syncMachineLink.ts). Only a "fanranked" connection carries it.
   */
  hostedSettings?: Record<string, any>;
  source: "yahoo" | "espn" | "fantrax" | "sleeper" | "ottoneu" | "fanranked" | "manual" | "default";
  updatedAt?: string;

  // ── Football (projection engine, Phase 0) ────────────────────────────────
  // Football leagues are points leagues keyed on Sleeper's stat vocabulary
  // (shared/football/statKeys.ts): { pass_yd: 0.04, pass_td: 4, rec: 1, ... }.
  // Stored raw, exactly as the provider returned it, so scoreStatLine() can
  // consume it without a lossy mapping step. Baseball fields stay empty on a
  // football row; nothing reads hitterCats for a football league.
  //
  // jsonb column, so this needs no DDL.
  football?: Record<string, number>;
  /** Which provider's key vocabulary `football` uses. Sleeper's is canonical. */
  footballFormat?: "sleeper" | "espn" | "fantrax" | "mfl" | "fleaflicker";
}

export const DEFAULT_SCORING_SETTINGS: ScoringSettings = {
  format: "h2h_categories",
  hitterCats: ["runs", "hr", "rbi", "sb", "avg"],
  pitcherCats: ["wins", "saves", "so", "era", "whip"],
  source: "default",
};

export const leagueGroups = pgTable("league_groups", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 255 }).notNull(),
  leagueType: varchar("league_type", { length: 20 }).notNull().default("redraft"),
  description: text("description"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_league_groups_user").on(table.userId),
]);

export const leagueConnections = pgTable("league_connections", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: varchar("provider", { length: 20 }).notNull(),
  // Which sport this league is (see shared/constants/sports.ts). Dual-sport
  // providers (Fantrax, ESPN) write it explicitly at import; single-sport
  // providers rely on connectionSport's provider fallback (sleeper→football,
  // others→baseball), so the default keeps every pre-0038 row and legacy
  // insert path correct with zero backfill. Column added by
  // migrations/0038_league_connections_sport.sql. Read it ONLY through
  // connectionSport().
  sport: varchar("sport", { length: 20 }).notNull().default("baseball"),
  // The short id in this league's URL, SMB2600001 (shared/syncLeagueNumber.ts). The database fills it on
  // insert (migrations/0122_sync_league_numbers.sql). NULL on leagues synced before that and on past seasons.
  leagueNumber: varchar("league_number", { length: 16 }),
  providerLeagueId: varchar("provider_league_id", { length: 100 }).notNull(),
  providerTeamId: varchar("provider_team_id", { length: 100 }),
  leagueName: varchar("league_name", { length: 255 }).notNull(),
  teamName: varchar("team_name", { length: 255 }),
  teamCount: integer("team_count").notNull().default(12),
  scoringType: varchar("scoring_type", { length: 255 }).notNull().default("head-to-head"),
  rosterSlots: text("roster_slots").array().default([]),
  seasonYear: integer("season_year").notNull(),
  leagueType: varchar("league_type", { length: 20 }).notNull().default("redraft"),
  scoringSettings: jsonb("scoring_settings").$type<ScoringSettings>(),
  leagueGroupId: varchar("league_group_id").references(() => leagueGroups.id, { onDelete: "set null" }),
  lastSyncAt: timestamp("last_sync_at").defaultNow(),
  isActive: boolean("is_active").notNull().default(true),
  // The user's default league: pre-selected in every tool's league picker
  // (StreamMachine boards, Waiver Radar, Two-Start, Today's Lineups).
  // At most one per user, enforced in the set-default endpoint.
  isDefault: boolean("is_default").notNull().default(false),
  syncError: varchar("sync_error", { length: 100 }),
  syncErrorAt: timestamp("sync_error_at"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_league_connections_user").on(table.userId),
  index("idx_league_connections_provider").on(table.provider),
  index("idx_league_connections_group").on(table.leagueGroupId),
  uniqueIndex("uq_league_connections_league_number").on(table.leagueNumber),
]);

export const leagueRosters = pgTable("league_rosters", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueConnectionId: varchar("league_connection_id").notNull().references(() => leagueConnections.id, { onDelete: "cascade" }),
  teamId: varchar("team_id", { length: 100 }).notNull(),
  teamName: varchar("team_name", { length: 255 }).notNull(),
  isUserTeam: boolean("is_user_team").notNull().default(false),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_rosters_connection").on(table.leagueConnectionId),
  // One row per team per connection — interleaved syncs used to double every
  // team (migration 0019). The sync worker also coalesces in-flight runs.
  uniqueIndex("uq_league_rosters_connection_team").on(table.leagueConnectionId, table.teamId),
]);

export const rosterPlayers = pgTable("roster_players", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueRosterId: varchar("league_roster_id").notNull().references(() => leagueRosters.id, { onDelete: "cascade" }),
  playerId: varchar("player_id").references(() => players.id, { onDelete: "set null" }),
  yahooPlayerId: varchar("yahoo_player_id", { length: 50 }),
  providerPlayerId: varchar("provider_player_id", { length: 100 }),
  playerName: varchar("player_name", { length: 255 }).notNull(),
  position: varchar("position", { length: 50 }),
  rosterPosition: varchar("roster_position", { length: 50 }),
  team: varchar("team", { length: 20 }),
  status: varchar("status", { length: 50 }),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_roster_players_roster").on(table.leagueRosterId),
  index("idx_roster_players_player").on(table.playerId),
]);

export const insertLeagueGroupSchema = createInsertSchema(leagueGroups).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertLeagueConnectionSchema = createInsertSchema(leagueConnections).omit({
  id: true,
  leagueNumber: true,
  createdAt: true,
  lastSyncAt: true,
});

export const insertLeagueRosterSchema = createInsertSchema(leagueRosters).omit({
  id: true,
  updatedAt: true,
});

export const insertRosterPlayerSchema = createInsertSchema(rosterPlayers).omit({
  id: true,
  updatedAt: true,
});

export type InsertLeagueGroup = z.infer<typeof insertLeagueGroupSchema>;
export type InsertLeagueConnection = z.infer<typeof insertLeagueConnectionSchema>;
export type InsertLeagueRoster = z.infer<typeof insertLeagueRosterSchema>;
export type InsertRosterPlayer = z.infer<typeof insertRosterPlayerSchema>;

export type DbLeagueGroup = typeof leagueGroups.$inferSelect;
export type DbLeagueConnection = typeof leagueConnections.$inferSelect;
export type DbLeagueRoster = typeof leagueRosters.$inferSelect;
export type DbRosterPlayer = typeof rosterPlayers.$inferSelect;

/**
 * Provider player ids learned from league syncs (migration 0072): the
 * FanRanked player the name matcher linked a provider's own id to most
 * recently. Read before matching, consulted only when the name match misses,
 * written back after every sync. See server/sync/providerPlayerIds.ts.
 */
export const providerPlayerIds = pgTable("provider_player_ids", {
  provider: varchar("provider", { length: 20 }).notNull(),
  sport: varchar("sport", { length: 20 }).notNull().default("baseball"),
  providerPlayerId: varchar("provider_player_id", { length: 100 }).notNull(),
  playerId: varchar("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  confirmedCount: integer("confirmed_count").notNull().default(1),
  firstSeen: timestamp("first_seen", { withTimezone: true }).notNull().defaultNow(),
  lastSeen: timestamp("last_seen", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.provider, table.sport, table.providerPlayerId] }),
  index("provider_player_ids_player_idx").on(table.playerId),
]);
