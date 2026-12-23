/**
 * Arbitration allocations (migration 0066, dynasty build plan 3.3,
 * PREPARED NOT APPLIED). Used only after schemaProbe.tableExists.
 */
import { pgTable, varchar, numeric, integer, timestamp, uuid, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedArbitration = pgTable("hosted_arbitration", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  season: integer("season").notNull(),
  fromFranchiseId: uuid("from_franchise_id").notNull(),
  playerId: varchar("player_id").notNull(),
  amount: numeric("amount", { precision: 10, scale: 2 }).notNull().default("0"),
  appliedAt: timestamp("applied_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_arbitration_identity_idx").on(t.leagueId, t.season, t.fromFranchiseId, t.playerId),
  index("hosted_arbitration_league_season_idx").on(t.leagueId, t.season),
]);
