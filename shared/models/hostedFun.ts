/**
 * FanRanked Leagues Phase 4 — fun formats (migration 0058, PREPARED NOT
 * APPLIED). Long Ball, One and Done, October Box Pool. Spec:
 */
import {
  pgTable, varchar, integer, numeric, boolean, timestamp, date, uuid, uniqueIndex, index,
  primaryKey,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** Mirror of the statsapi schedule for the dates hosted leagues care about. */
export const hostedDaySchedule = pgTable("hosted_day_schedule", {
  gamePk: integer("game_pk").primaryKey(),
  gameDate: date("game_date").notNull(),
  gameType: varchar("game_type", { length: 2 }).notNull().default("R"),
  seriesRound: varchar("series_round", { length: 4 }), // WC | DS | LCS | WS | null
  homeTeamId: integer("home_team_id").notNull(),
  awayTeamId: integer("away_team_id").notNull(),
  homeAbbrev: varchar("home_abbrev", { length: 6 }),
  awayAbbrev: varchar("away_abbrev", { length: 6 }),
  startUtc: timestamp("start_utc", { withTimezone: true }),
  status: varchar("status", { length: 24 }).notNull().default("Scheduled"),
  homeProbableMlbam: integer("home_probable_mlbam"),
  awayProbableMlbam: integer("away_probable_mlbam"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_day_schedule_date_idx").on(t.gameDate),
]);

export const hostedDailyPicks = pgTable("hosted_daily_picks", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  gameDate: date("game_date").notNull(),
  slot: varchar("slot", { length: 8 }).notNull(), // H | P
  playerId: varchar("player_id").notNull(),
  altPlayerId: varchar("alt_player_id"),
  gamePk: integer("game_pk"),
  lockAt: timestamp("lock_at", { withTimezone: true }),
  status: varchar("status", { length: 12 }).notNull().default("pending"), // pending | locked | scored | void | missed
  swappedFrom: varchar("swapped_from"),
  auto: boolean("auto").notNull().default(false),
  resolvedPoints: numeric("resolved_points", { precision: 8, scale: 2 }),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_daily_picks_identity_idx").on(t.franchiseId, t.gameDate, t.slot),
  index("hosted_daily_picks_league_date_idx").on(t.leagueId, t.gameDate),
  index("hosted_daily_picks_franchise_player_idx").on(t.franchiseId, t.playerId),
  index("hosted_daily_picks_lock_idx").on(t.status, t.lockAt),
]);

export const hostedBoxEntries = pgTable("hosted_box_entries", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  boxId: varchar("box_id", { length: 12 }).notNull(),
  playerId: varchar("player_id").notNull(),
  swappedFrom: varchar("swapped_from"),
  swappedAt: timestamp("swapped_at", { withTimezone: true }),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_box_entries_identity_idx").on(t.franchiseId, t.boxId),
  index("hosted_box_entries_league_idx").on(t.leagueId),
]);

export const hostedBracketPicks = pgTable("hosted_bracket_picks", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  seriesKey: varchar("series_key", { length: 16 }).notNull(),
  teamId: integer("team_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_bracket_picks_identity_idx").on(t.franchiseId, t.seriesKey),
]);

/** Nightly standings snapshot per franchise (migration 0059): feeds the rank sparkline. */
export const hostedStandingsSnapshots = pgTable("hosted_standings_snapshots", {
  leagueId: uuid("league_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  snapshotDate: date("snapshot_date").notNull(),
  rank: integer("rank").notNull(),
  total: numeric("total", { precision: 12, scale: 2 }).notNull().default("0"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.leagueId, t.franchiseId, t.snapshotDate] }),
  index("hosted_standings_snapshots_league_date_idx").on(t.leagueId, t.snapshotDate),
]);

export type HostedDaySchedule = typeof hostedDaySchedule.$inferSelect;
export type HostedDailyPick = typeof hostedDailyPicks.$inferSelect;
export type HostedBoxEntry = typeof hostedBoxEntries.$inferSelect;
