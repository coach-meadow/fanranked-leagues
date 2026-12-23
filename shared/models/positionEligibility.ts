/**
 * Position eligibility from games played (migration 0106). New tables only: Rules: shared/baseball/positionEligibility.ts.
 */
import { pgTable, varchar, integer, text, timestamp, primaryKey, index } from "drizzle-orm/pg-core";
import { players } from "./players";

export const playerPositionGames = pgTable("player_position_games", {
  playerId: varchar("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  season: integer("season").notNull(),
  level: text("level").notNull(),
  position: text("position").notNull(),
  games: integer("games").notNull().default(0),
  gamesStarted: integer("games_started").notNull().default(0),
  reliefAppearances: integer("relief_appearances"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.playerId, t.season, t.level, t.position] }),
  index("player_position_games_season_idx").on(t.season, t.level),
]);

export const playerPositionEligibility = pgTable("player_position_eligibility", {
  playerId: varchar("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  season: integer("season").notNull(),
  profile: text("profile").notNull(),
  positions: text("positions").array().notNull(),
  primaryPosition: text("primary_position"),
  basis: text("basis").notNull(),
  computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.playerId, t.season, t.profile] }),
  index("player_position_eligibility_season_profile_idx").on(t.season, t.profile),
]);

export const positionOverrides = pgTable("position_overrides", {
  playerId: varchar("player_id").primaryKey().references(() => players.id, { onDelete: "cascade" }),
  positions: text("positions").array().notNull(),
  reason: text("reason"),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type DbPlayerPositionGames = typeof playerPositionGames.$inferSelect;
export type InsertPlayerPositionGames = typeof playerPositionGames.$inferInsert;
export type DbPlayerPositionEligibility = typeof playerPositionEligibility.$inferSelect;
export type InsertPlayerPositionEligibility = typeof playerPositionEligibility.$inferInsert;
export type DbPositionOverride = typeof positionOverrides.$inferSelect;
