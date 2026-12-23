/**
 * hosted_contracts with the contract-engine columns from migration 0064
 * (dynasty build plan 1.5, PREPARED NOT APPLIED). Same table as
 * `hostedContracts` in hostedRosters.ts; this shape is used only after
 * schemaProbe.columnExists says the columns are there, so a drizzle select
 * never names a column the database does not have yet.
 */
import { pgTable, varchar, numeric, integer, timestamp, jsonb, uuid, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedContractsV2 = pgTable("hosted_contracts", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  playerId: varchar("player_id").notNull(),
  salary: numeric("salary", { precision: 10, scale: 2 }).notNull(),
  years: integer("years").notNull().default(1),
  startSeason: integer("start_season").notNull(),
  escalatorPct: numeric("escalator_pct", { precision: 5, scale: 2 }).notNull().default("0"),
  contractType: varchar("contract_type", { length: 12 }).notNull().default("standard"),
  escalator: jsonb("escalator"),
  options: jsonb("options").notNull().default(sql`'[]'::jsonb`),
  retained: jsonb("retained").notNull().default(sql`'[]'::jsonb`),
  acquisitionRound: integer("acquisition_round"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_contracts_player_idx").on(t.leagueId, t.playerId),
  index("hosted_contracts_franchise_idx").on(t.franchiseId),
]);

export const CONTRACT_V2_PROBE_COLUMN = "retained";
