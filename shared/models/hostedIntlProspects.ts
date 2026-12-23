/**
 * hosted_intl_prospects (migration 0069, dynasty build plan 5.4, PREPARED
 * NOT APPLIED): a league's overseas watch board. Used only after
 * schemaProbe.tableExists says the table is there.
 */
import { pgTable, varchar, integer, text, timestamp, uuid, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedIntlProspects = pgTable("hosted_intl_prospects", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  name: varchar("name", { length: 120 }).notNull(),
  /** NPB | KBO | CPBL | other */
  origin: varchar("origin", { length: 8 }).notNull().default("NPB"),
  club: varchar("club", { length: 80 }),
  positions: text("positions").array().notNull().default(sql`'{}'::text[]`),
  age: integer("age"),
  postingYear: integer("posting_year"),
  note: varchar("note", { length: 280 }),
  /** players.id once FanRanked has him (posted or signed). */
  playerId: varchar("player_id"),
  linkedAt: timestamp("linked_at", { withTimezone: true }),
  createdBy: varchar("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_intl_league_idx").on(t.leagueId),
  index("hosted_intl_player_idx").on(t.playerId),
]);

export const INTL_TABLE = "hosted_intl_prospects";
