/**
 * hosted_side_games (migration 0071, dynasty build plan 7.8, PREPARED NOT
 * APPLIED): weekly pick-em picks, prospect bracket entries and round votes.
 * Used only after schemaProbe.tableExists says the table is there.
 */
import { pgTable, varchar, timestamp, jsonb, uuid, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const SIDE_GAMES_TABLE = "hosted_side_games";

export const hostedSideGames = pgTable("hosted_side_games", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  /** pickem | bracket | bracket_vote */
  game: varchar("game", { length: 24 }).notNull(),
  /** pickem: the week key; bracket: "entry"; bracket_vote: "r<round>:<pair>" */
  key: varchar("key", { length: 64 }).notNull(),
  userId: varchar("user_id", { length: 64 }).notNull(),
  payload: jsonb("payload").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_side_games_entry_idx").on(t.leagueId, t.game, t.key, t.userId),
  index("hosted_side_games_league_idx").on(t.leagueId, t.game),
]);
