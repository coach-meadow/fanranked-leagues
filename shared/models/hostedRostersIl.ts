/**
 * hosted_rosters with the IL grace column from migration 0065 (dynasty
 * build plan 2.1, PREPARED NOT APPLIED). Same table as `hostedRosters`;
 * this shape is used only after schemaProbe.columnExists confirms the
 * column, so a select never names it before the migration lands.
 */
import { pgTable, varchar, uuid, date } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedRostersIl = pgTable("hosted_rosters", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  playerId: varchar("player_id").notNull(),
  slot: varchar("slot", { length: 8 }).notNull().default("bench"),
  ilClearedOn: date("il_cleared_on"),
});

export const IL_CLEARED_COLUMN = "il_cleared_on";
