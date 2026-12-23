/** Daily Player Values per league (migration 0075, hardening plan 5.1). */
import { pgTable, uuid, date, varchar, numeric, integer, primaryKey, index } from "drizzle-orm/pg-core";

export const hostedPlayerValues = pgTable("hosted_player_values", {
  leagueId: uuid("league_id").notNull(),
  asOf: date("as_of").notNull(),
  playerId: varchar("player_id").notNull(),
  dollars: numeric("dollars", { precision: 8, scale: 2 }).notNull(),
  rank: integer("rank").notNull(),
}, (t) => [
  primaryKey({ columns: [t.leagueId, t.asOf, t.playerId] }),
  index("hosted_player_values_player_idx").on(t.leagueId, t.playerId, t.asOf),
]);
