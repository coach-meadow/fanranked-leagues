/**
 * hosted_season_archive (migration 0068, dynasty build plan 4.4, PREPARED
 * NOT APPLIED): final standings and awards for every rolled-over season.
 * Used only after schemaProbe.tableExists says the table is there.
 */
import { pgTable, integer, timestamp, jsonb, uuid, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedSeasonArchive = pgTable("hosted_season_archive", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  season: integer("season").notNull(),
  /** [{ rank, franchiseId, name, line }] best first. */
  standings: jsonb("standings").notNull().default(sql`'[]'::jsonb`),
  /** { champion, runnerUp, bestRecord, mostPoints } as franchise ids, plus names. */
  awards: jsonb("awards").notNull().default(sql`'{}'::jsonb`),
  rolledAt: timestamp("rolled_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_season_archive_season_idx").on(t.leagueId, t.season),
]);

export const SEASON_ARCHIVE_TABLE = "hosted_season_archive";
