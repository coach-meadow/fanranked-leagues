/**
 * FanRanked Leagues P2 — scoring ledger (migration 0030, PREPARED NOT
 * APPLIED). See migrations/0030_hosted_scoring_p2.sql for semantics.
 */
import {
  pgTable, varchar, integer, numeric, timestamp, date, uuid, uniqueIndex, index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedScoringEvents = pgTable("hosted_scoring_events", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  sourceEventKey: varchar("source_event_key", { length: 120 }).notNull(),
  gameDate: date("game_date").notNull(),
  gamePk: integer("game_pk"),
  playerId: varchar("player_id").notNull(),
  stat: varchar("stat", { length: 12 }).notNull(),
  value: numeric("value", { precision: 10, scale: 3 }).notNull(),
  reversesKey: varchar("reverses_key", { length: 120 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_scoring_key_idx").on(t.sourceEventKey),
  index("hosted_scoring_player_date_idx").on(t.playerId, t.gameDate),
  index("hosted_scoring_date_idx").on(t.gameDate),
  index("hosted_scoring_game_pk_idx").on(t.gamePk).where(sql`${t.gamePk} IS NOT NULL`), // 0096
]);

export type HostedScoringEvent = typeof hostedScoringEvents.$inferSelect;
