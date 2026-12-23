import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, boolean, text, timestamp, index, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { players } from "../players";
import { leagueConnections } from "./connections";

// League Transactions - stores add/drop/waiver transactions
export const transactionTypeEnum = ["add", "drop", "add/drop", "trade"] as const;
export type TransactionType = typeof transactionTypeEnum[number];

export const leagueTransactions = pgTable("league_transactions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueConnectionId: varchar("league_connection_id").notNull().references(() => leagueConnections.id, { onDelete: "cascade" }),
  transactionKey: varchar("transaction_key", { length: 100 }).notNull(),
  transactionId: varchar("transaction_id", { length: 50 }).notNull(),
  type: varchar("type", { length: 20 }).notNull(),
  status: varchar("status", { length: 50 }).notNull(),
  timestamp: timestamp("timestamp").notNull(),
  teamKey: varchar("team_key", { length: 100 }).notNull(),
  teamName: varchar("team_name", { length: 255 }).notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_transactions_connection").on(table.leagueConnectionId),
  index("idx_transactions_timestamp").on(table.timestamp),
  index("idx_transactions_team").on(table.teamKey),
]);

// Transaction Players - players involved in add/drop transactions
export const transactionPlayers = pgTable("transaction_players", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  transactionId: varchar("transaction_id").notNull().references(() => leagueTransactions.id, { onDelete: "cascade" }),
  playerId: varchar("player_id").references(() => players.id, { onDelete: "set null" }),
  yahooPlayerId: varchar("yahoo_player_id", { length: 50 }),
  providerPlayerId: varchar("provider_player_id", { length: 100 }),
  playerName: varchar("player_name", { length: 255 }).notNull(),
  position: varchar("position", { length: 50 }),
  team: varchar("team", { length: 20 }),
  action: varchar("action", { length: 20 }).notNull(),
  sourceType: varchar("source_type", { length: 20 }),
  destinationType: varchar("destination_type", { length: 20 }),
}, (table) => [
  index("idx_transaction_players_transaction").on(table.transactionId),
  index("idx_transaction_players_player").on(table.playerId),
]);

// League Standings - stores final standings for each team in a season
export const leagueStandings = pgTable("league_standings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueConnectionId: varchar("league_connection_id").notNull().references(() => leagueConnections.id, { onDelete: "cascade" }),
  teamKey: varchar("team_key", { length: 100 }).notNull(),
  teamId: varchar("team_id", { length: 100 }).notNull(),
  teamName: varchar("team_name", { length: 255 }).notNull(),
  managerName: varchar("manager_name", { length: 255 }),
  rank: integer("rank"),
  playoffSeed: integer("playoff_seed"),
  wins: integer("wins").default(0),
  losses: integer("losses").default(0),
  ties: integer("ties").default(0),
  winPercentage: varchar("win_percentage", { length: 10 }),
  pointsFor: varchar("points_for", { length: 20 }),
  pointsAgainst: varchar("points_against", { length: 20 }),
  gamesBack: varchar("games_back", { length: 10 }),
  outcome: varchar("outcome", { length: 50 }),
  // Cumulative per-category season totals (roto/cats leagues), keyed by
  // canonical ScoringSettings stat keys (h_/p_ namespaced when a key is
  // scored on both sides). Yahoo + ESPN only; null for providers without it.
  categoryStats: jsonb("category_stats").$type<Record<string, number>>(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_standings_connection").on(table.leagueConnectionId),
  index("idx_standings_team").on(table.teamKey),
]);

// Draft Results - stores draft picks for each season
export const draftResults = pgTable("draft_results", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueConnectionId: varchar("league_connection_id").notNull().references(() => leagueConnections.id, { onDelete: "cascade" }),
  pickNumber: integer("pick_number").notNull(),
  round: integer("round").notNull(),
  teamKey: varchar("team_key", { length: 100 }).notNull(),
  teamName: varchar("team_name", { length: 255 }).notNull(),
  yahooPlayerId: varchar("yahoo_player_id", { length: 50 }),
  providerPlayerId: varchar("provider_player_id", { length: 100 }),
  playerName: varchar("player_name", { length: 255 }).notNull(),
  position: varchar("position", { length: 50 }),
  team: varchar("team", { length: 20 }),
  cost: integer("cost"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_draft_connection").on(table.leagueConnectionId),
  index("idx_draft_team").on(table.teamKey),
  index("idx_draft_round").on(table.round),
]);

// ─── Weekly matchup payload (migration 0040) ────────────────────────────────
// Optional per-matchup detail. Sleeper football syncs store each side's
// per-player fantasy points + starters (their matchup API reports both) so
// the football record book can compute player-week records; providers that
// don't report player lines leave the column null, and rows synced before
// the migration simply lack it.
export interface WeeklyMatchupTeamDetail {
  /** provider player id -> fantasy points scored that week (bench included) */
  playersPoints: Record<string, number>;
  /** provider player ids whose points actually counted (the starting lineup) */
  starters: string[];
  /** Baseball team-week category line (Fantrax getMatchupScores): canonical
   *  stat key -> value, h_/p_-prefixed when a stat is scored on both sides.
   *  Feeds the Record Book's per-category records and the playoff-odds
   *  empirical sigma without a live re-fetch. */
  categoryStats?: Record<string, number>;
  /** Every category the league scores, mapped or not: "h:SV+H" / "p:BAA" -> this side's value (v), the provider's outcome text (o) and category
   *  points (p: 1 win, 0.5 tie, 0 loss). categoryStats keeps only the categories the valuation engine knows.
   */
  categoryAll?: Record<string, { v: number | null; o: string | null; p: number | null }>;
  /** Games played by the team's active players that week (Fantrax). */
  gamesPlayed?: number;
}
export interface WeeklyMatchupPayload {
  team1?: WeeklyMatchupTeamDetail;
  team2?: WeeklyMatchupTeamDetail;
}

// Weekly Matchups - stores week-by-week scores and matchup results
export const weeklyMatchups = pgTable("weekly_matchups", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueConnectionId: varchar("league_connection_id").notNull().references(() => leagueConnections.id, { onDelete: "cascade" }),
  week: integer("week").notNull(),
  team1Key: varchar("team1_key", { length: 100 }).notNull(),
  team1Name: varchar("team1_name", { length: 255 }).notNull(),
  team1Points: varchar("team1_points", { length: 20 }),
  team1ProjectedPoints: varchar("team1_projected_points", { length: 20 }),
  team2Key: varchar("team2_key", { length: 100 }).notNull(),
  team2Name: varchar("team2_name", { length: 255 }).notNull(),
  team2Points: varchar("team2_points", { length: 20 }),
  team2ProjectedPoints: varchar("team2_projected_points", { length: 20 }),
  winnerTeamKey: varchar("winner_team_key", { length: 100 }),
  isTie: boolean("is_tie").default(false),
  isPlayoff: boolean("is_playoff").default(false),
  isConsolation: boolean("is_consolation").default(false),
  playoffRound: varchar("playoff_round", { length: 50 }),
  // provider-reported date span ("YYYY-MM-DD"), the source of truth for
  // week→calendar mapping — provider weeks are NOT uniformly 7 days
  weekStart: varchar("week_start", { length: 10 }),
  weekEnd: varchar("week_end", { length: 10 }),
  // per-player detail for the football record book (see WeeklyMatchupPayload)
  payload: jsonb("payload").$type<WeeklyMatchupPayload | null>(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_matchups_connection").on(table.leagueConnectionId),
  index("idx_matchups_week").on(table.week),
  index("idx_matchups_team1").on(table.team1Key),
  index("idx_matchups_team2").on(table.team2Key),
]);

// Player Season Stats - stores season statistics for players in the league
export const playerSeasonStats = pgTable("player_season_stats", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueConnectionId: varchar("league_connection_id").notNull().references(() => leagueConnections.id, { onDelete: "cascade" }),
  yahooPlayerId: varchar("yahoo_player_id", { length: 50 }).notNull(),
  providerPlayerId: varchar("provider_player_id", { length: 100 }),
  playerName: varchar("player_name", { length: 255 }).notNull(),
  position: varchar("position", { length: 50 }),
  team: varchar("team", { length: 20 }),
  statsJson: text("stats_json"),
  fantasyPoints: varchar("fantasy_points", { length: 20 }),
  gamesPlayed: integer("games_played"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_player_stats_connection").on(table.leagueConnectionId),
  index("idx_player_stats_player").on(table.yahooPlayerId),
]);

// Insert schemas
export const insertLeagueTransactionSchema = createInsertSchema(leagueTransactions).omit({
  id: true,
  createdAt: true,
});

export const insertTransactionPlayerSchema = createInsertSchema(transactionPlayers).omit({
  id: true,
});

export const insertLeagueStandingSchema = createInsertSchema(leagueStandings).omit({
  id: true,
  updatedAt: true,
});

export const insertDraftResultSchema = createInsertSchema(draftResults).omit({
  id: true,
  createdAt: true,
});

export const insertWeeklyMatchupSchema = createInsertSchema(weeklyMatchups).omit({
  id: true,
  createdAt: true,
});

export const insertPlayerSeasonStatSchema = createInsertSchema(playerSeasonStats).omit({
  id: true,
  createdAt: true,
});

// Types
export type InsertLeagueTransaction = z.infer<typeof insertLeagueTransactionSchema>;
export type InsertTransactionPlayer = z.infer<typeof insertTransactionPlayerSchema>;
export type InsertLeagueStanding = z.infer<typeof insertLeagueStandingSchema>;
export type InsertDraftResult = z.infer<typeof insertDraftResultSchema>;
export type InsertWeeklyMatchup = z.infer<typeof insertWeeklyMatchupSchema>;
export type InsertPlayerSeasonStat = z.infer<typeof insertPlayerSeasonStatSchema>;

export type DbLeagueTransaction = typeof leagueTransactions.$inferSelect;
export type DbTransactionPlayer = typeof transactionPlayers.$inferSelect;
export type DbLeagueStanding = typeof leagueStandings.$inferSelect;
export type DbDraftResult = typeof draftResults.$inferSelect;
export type DbWeeklyMatchup = typeof weeklyMatchups.$inferSelect;
export type DbPlayerSeasonStat = typeof playerSeasonStats.$inferSelect;
