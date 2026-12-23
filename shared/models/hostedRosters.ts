/**
 * FanRanked Leagues P2 — rosters/contracts/lineups/cap (migration 0031,
 * PREPARED NOT APPLIED). Semantics in migrations/0031_hosted_rosters_p2.sql.
 */
import { pgTable, varchar, integer, numeric, boolean, timestamp, jsonb, uuid, uniqueIndex, index, date } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedRosters = pgTable("hosted_rosters", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  playerId: varchar("player_id").notNull(),
  slot: varchar("slot", { length: 8 }).notNull().default("bench"),
  keeper: boolean("keeper").notNull().default(false),
  acquiredVia: varchar("acquired_via", { length: 16 }).notNull().default("draft"),
  acquiredAt: timestamp("acquired_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  // Copies of each player (migration 0090, PREPARED NOT APPLIED): once per team; replaces the one-owner
  // hosted_rosters_player_idx (league_id, player_id). Index shapes here are documentation only; nothing reads them at runtime.
  uniqueIndex("hosted_rosters_franchise_player_idx").on(t.leagueId, t.franchiseId, t.playerId),
  index("hosted_rosters_league_player_idx").on(t.leagueId, t.playerId),
  index("hosted_rosters_franchise_idx").on(t.franchiseId),
]);

/** Roster stints (migration 0062): one row per player-per-franchise hold,
 *  closed by released_on. Scoring reads the roster as of each game date. */
export const hostedRosterHistory = pgTable("hosted_roster_history", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  playerId: varchar("player_id").notNull(),
  acquiredOn: date("acquired_on").notNull(),
  releasedOn: date("released_on"),
  via: varchar("via", { length: 16 }).notNull().default("draft"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_roster_history_league_player_idx").on(t.leagueId, t.playerId),
  index("hosted_roster_history_league_franchise_idx").on(t.leagueId, t.franchiseId),
]);

export const hostedContracts = pgTable("hosted_contracts", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  playerId: varchar("player_id").notNull(),
  salary: numeric("salary", { precision: 10, scale: 2 }).notNull(),
  years: integer("years").notNull().default(1),
  startSeason: integer("start_season").notNull(),
  escalatorPct: numeric("escalator_pct", { precision: 5, scale: 2 }).notNull().default("0"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_contracts_player_idx").on(t.leagueId, t.playerId),
  index("hosted_contracts_franchise_idx").on(t.franchiseId),
]);

export const hostedLineups = pgTable("hosted_lineups", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  periodKey: varchar("period_key", { length: 16 }).notNull(),
  assignments: jsonb("assignments").notNull().default(sql`'{}'::jsonb`),
  lockedAt: timestamp("locked_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_lineups_period_idx").on(t.franchiseId, t.periodKey),
  index("hosted_lineups_league_idx").on(t.leagueId, t.periodKey),
]);

export const hostedCapLedger = pgTable("hosted_cap_ledger", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  season: integer("season").notNull(),
  entryType: varchar("entry_type", { length: 16 }).notNull(),
  amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
  ref: jsonb("ref").notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_cap_ledger_franchise_idx").on(t.franchiseId, t.season),
]);

export type HostedRosterRow = typeof hostedRosters.$inferSelect;
export type HostedContract = typeof hostedContracts.$inferSelect;
