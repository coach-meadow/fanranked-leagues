/** FanRanked Leagues P2 — H2H matchups (migration 0033, PREPARED NOT APPLIED). */
import {
  pgTable, varchar, integer, timestamp, jsonb, uuid, date, index, uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedMatchups = pgTable("hosted_matchups", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  week: integer("week").notNull(),
  franchiseA: uuid("franchise_a").notNull(),
  franchiseB: uuid("franchise_b"),
  startsOn: date("starts_on").notNull(),
  endsOn: date("ends_on").notNull(),
  status: varchar("status", { length: 10 }).notNull().default("scheduled"),
  result: jsonb("result"),
  /** NULL = regular season; 1,2,3... = playoff rounds (migration 0037). */
  playoffRound: integer("playoff_round"),
  /** NULL = regular/championship; 'consolation' = consolation bracket (0039). */
  bracket: varchar("bracket", { length: 12 }),
  /** The season the matchup belongs to (0072). NULL counts as the current season until the backfill runs. */
  seasonYear: integer("season_year"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_matchups_league_week_idx").on(t.leagueId, t.week),
  // One row per pairing per week (0120): a team plays several games in a week when the league asks for it.
  uniqueIndex("hosted_matchups_game_idx").on(t.leagueId, t.seasonYear, t.week, t.franchiseA, sql`COALESCE(${t.franchiseB}, '00000000-0000-0000-0000-000000000000'::uuid)`),
]);

export type HostedMatchup = typeof hostedMatchups.$inferSelect;
