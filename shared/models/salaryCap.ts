import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, boolean, text, timestamp, index, uniqueIndex, real, jsonb } from "drizzle-orm/pg-core";
import { players } from "./players";
import { leagueConnections } from "./leagues";
import type { CapConfig } from "../salaryCap/types";

// ─── Salary Cap module (migration 0043) ─────────────────────────────────────
// The League Hub's spreadsheet replacement for cap/contract leagues. One
// settings row per connection holds the whole wizard config as jsonb;
// contracts and adjustments are per provider-team-id, which survives roster
// re-syncs (roster rows are deleted and rebuilt every sync — contracts must
// never hang off leagueRosters.id).

export const leagueCapSettings = pgTable("league_cap_settings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueConnectionId: varchar("league_connection_id").notNull()
    .references(() => leagueConnections.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(true),
  currentSeason: integer("current_season").notNull(),
  config: jsonb("config").$type<CapConfig>().notNull(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  uniqueIndex("uq_cap_settings_connection").on(table.leagueConnectionId),
]);

export const leaguePlayerContracts = pgTable("league_player_contracts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueConnectionId: varchar("league_connection_id").notNull()
    .references(() => leagueConnections.id, { onDelete: "cascade" }),
  /** leagueRosters.teamId — the provider's stable team id, not the row id. */
  teamId: varchar("team_id", { length: 100 }).notNull(),
  playerId: varchar("player_id").references(() => players.id, { onDelete: "set null" }),
  playerName: varchar("player_name", { length: 255 }).notNull(),
  position: varchar("position", { length: 50 }),
  /** Signing-season salary; later seasons derive raises (shared/salaryCap/calc). */
  salary: real("salary").notNull(),
  years: integer("years").notNull().default(1),
  startSeason: integer("start_season").notNull(),
  contractType: varchar("contract_type", { length: 20 }).notNull().default("standard"),
  status: varchar("status", { length: 20 }).notNull().default("active"),
  /** season -> charge, written when the contract is cut. */
  deadCap: jsonb("dead_cap").$type<Record<string, number> | null>(),
  /** Keeper state (migration 0044) — tenure/round costs derive from these,
   *  so season advances never rewrite them (shared/salaryCap/calc.ts). */
  isKeeper: boolean("is_keeper").notNull().default(false),
  firstKeptSeason: integer("first_kept_season"),
  acquisitionRound: integer("acquisition_round"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_cap_contracts_connection").on(table.leagueConnectionId),
  index("idx_cap_contracts_team").on(table.leagueConnectionId, table.teamId),
]);

export const leagueCapAdjustments = pgTable("league_cap_adjustments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueConnectionId: varchar("league_connection_id").notNull()
    .references(() => leagueConnections.id, { onDelete: "cascade" }),
  teamId: varchar("team_id", { length: 100 }).notNull(),
  season: integer("season").notNull(),
  /** Positive = extra cap space (rollover, IR credit); negative = penalty. */
  amount: real("amount").notNull(),
  label: varchar("label", { length: 255 }).notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_cap_adjustments_connection").on(table.leagueConnectionId),
  index("idx_cap_adjustments_team_season").on(table.leagueConnectionId, table.teamId, table.season),
]);

export type DbLeagueCapSettings = typeof leagueCapSettings.$inferSelect;
export type DbLeaguePlayerContract = typeof leaguePlayerContracts.$inferSelect;
export type DbLeagueCapAdjustment = typeof leagueCapAdjustments.$inferSelect;
