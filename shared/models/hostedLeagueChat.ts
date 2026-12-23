/** FanRanked Leagues Phase B — league chat (migration 0036, PREPARED NOT APPLIED). */
import { pgTable, varchar, timestamp, uuid, index, jsonb } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedLeagueChat = pgTable("hosted_league_chat", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  userId: varchar("user_id", { length: 64 }).notNull(),
  displayName: varchar("display_name", { length: 60 }),
  body: varchar("body", { length: 500 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** Migration 0074 (hardening plan 4.5): emoji to the user ids who reacted. Read through chatColumns until every database has it. */
  reactions: jsonb("reactions").notNull().default(sql`'{}'::jsonb`),
  // Migration 0086 (Discord phase 2) adds `source` and `discord_message_id`. They are NOT modeled here on
  // purpose: Drizzle fills every model column with DEFAULT on insert, so listing a column prod lacks breaks
  // every chat insert until the migration lands. server/discord/chatIn.ts reads and writes them with raw SQL.
}, (t) => [
  index("hosted_league_chat_league_idx").on(t.leagueId, t.createdAt),
]);
