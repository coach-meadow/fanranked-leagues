import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, timestamp, real, primaryKey } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { users } from "./auth";

export const playerRatings = pgTable("player_ratings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId: varchar("player_id").notNull(),
  mode: varchar("mode", { length: 20 }).notNull(),
  rating: real("rating").notNull().default(50),
  totalVotes: integer("total_votes").notNull().default(0),
  weight: real("weight").notNull().default(1.0),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const votes = pgTable("votes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  voterId: varchar("voter_id").references(() => users.id, { onDelete: "set null" }),
  winnerId: varchar("winner_id").notNull(),
  loserId: varchar("loser_id").notNull(),
  mode: varchar("mode", { length: 20 }).notNull(),
  winnerRatingBefore: real("winner_rating_before"),
  loserRatingBefore: real("loser_rating_before"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const powerRankings = pgTable("power_rankings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  voterId: varchar("voter_id").references(() => users.id, { onDelete: "set null" }),
  mode: varchar("mode", { length: 20 }).notNull(),
  rankedPlayerIds: varchar("ranked_player_ids").array().notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertPlayerRatingSchema = createInsertSchema(playerRatings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertVoteSchema = createInsertSchema(votes).omit({
  id: true,
  createdAt: true,
});

export const insertPowerRankingSchema = createInsertSchema(powerRankings).omit({
  id: true,
  createdAt: true,
});

export type InsertPlayerRating = z.infer<typeof insertPlayerRatingSchema>;
export type InsertVote = z.infer<typeof insertVoteSchema>;
export type InsertPowerRanking = z.infer<typeof insertPowerRankingSchema>;
export type PlayerRating = typeof playerRatings.$inferSelect;
export type Vote = typeof votes.$inferSelect;
export type PowerRanking = typeof powerRankings.$inferSelect;

export interface MatchupPlayer {
  id: string;
  name: string;
  team: string;
  positions: string[];
  age: number;
  rating: number;
  totalVotes: number;
  isProspect: boolean;
}

export interface Matchup {
  player1: MatchupPlayer;
  player2: MatchupPlayer;
  mode: string;
}

export interface Matchup5 {
  players: MatchupPlayer[];
  mode: string;
}

export interface MultiVoteResult {
  updates: { playerId: string; oldRating: number; newRating: number; change: number }[];
  totalComparisons: number;
}
