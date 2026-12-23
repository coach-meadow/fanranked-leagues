import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, real, text, timestamp, jsonb, uniqueIndex, index, date, boolean } from "drizzle-orm/pg-core";

// ─── Player ID Map (Chadwick register spine) ────────────────────────────────
export const playerIdMap = pgTable("player_id_map", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  mlbamId: integer("mlbam_id").notNull(),
  fangraphsId: varchar("fangraphs_id", { length: 20 }),
  bbrefId: varchar("bbref_id", { length: 20 }),
  retroId: varchar("retro_id", { length: 20 }),
  internalPlayerId: varchar("internal_player_id"),
  nameFirst: varchar("name_first", { length: 100 }),
  nameLast: varchar("name_last", { length: 100 }),
  birthDate: date("birth_date"),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => [
  uniqueIndex("idx_id_map_mlbam").on(t.mlbamId),
  index("idx_id_map_internal").on(t.internalPlayerId),
]);

// ─── Unified component seasons (feature store; keyed by mlbamId, no FK) ────
export const playerComponentSeasons = pgTable("player_component_seasons", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  mlbamId: integer("mlbam_id").notNull(),
  season: integer("season").notNull(),
  level: varchar("level", { length: 10 }).notNull().default("MLB"), // MLB/AAA/AA/A+/A
  playerType: varchar("player_type", { length: 10 }).notNull(), // hitter/pitcher
  age: integer("age"),
  team: varchar("team", { length: 10 }),
  leagueId: integer("league_id"),

  // playing time
  pa: integer("pa"),
  ab: integer("ab"),
  games: integer("games"),
  gamesStarted: integer("games_started"),
  ip: real("ip"),
  tbf: integer("tbf"),

  // hitter components
  hits: integer("hits"),
  doubles: integer("doubles"),
  triples: integer("triples"),
  hr: integer("hr"),
  bb: integer("bb"),
  so: integer("so"),
  hbp: integer("hbp"),
  sb: integer("sb"),
  cs: integer("cs"),
  rbi: integer("rbi"),
  runs: integer("runs"),

  // pitcher components
  wins: integer("wins"),
  losses: integer("losses"),
  saves: integer("saves"),
  holds: integer("holds"),
  er: integer("er"),
  hitsAllowed: integer("hits_allowed"),
  hrAllowed: integer("hr_allowed"),
  bbAllowed: integer("bb_allowed"),
  soPitched: integer("so_pitched"),

  raw: jsonb("raw"), // full statsapi split for anything not extracted
  source: varchar("source", { length: 20 }).notNull().default("statsapi"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => [
  uniqueIndex("idx_pcs_unique").on(t.mlbamId, t.season, t.level, t.playerType, t.source),
  index("idx_pcs_season_level").on(t.season, t.level),
]);

// ─── Games / schedule (for ROS park weighting) ─────────────────────────────
export const mlbGames = pgTable("mlb_games", {
  gamePk: integer("game_pk").primaryKey(),
  season: integer("season").notNull(),
  gameDate: date("game_date").notNull(),
  gameType: varchar("game_type", { length: 5 }).notNull(), // R, P, S...
  venueId: integer("venue_id"),
  venueName: varchar("venue_name", { length: 100 }),
  homeTeamId: integer("home_team_id"),
  awayTeamId: integer("away_team_id"),
  status: varchar("status", { length: 20 }),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => [
  index("idx_games_season_date").on(t.season, t.gameDate),
  index("idx_games_venue").on(t.venueId),
]);

// ─── Park factors v2 (component × handedness × venue × season) ─────────────
export const parkFactorsV2 = pgTable("park_factors_v2", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  venueId: integer("venue_id").notNull(),
  season: integer("season").notNull(), // end year of rolling window
  level: varchar("level", { length: 10 }).notNull().default("MLB"),
  component: varchar("component", { length: 20 }).notNull(), // hr, double, triple, single, bb, so, runs
  handedness: varchar("handedness", { length: 2 }).notNull().default("B"), // L/R/B
  factor: real("factor").notNull(), // 100 = neutral
  sampleSize: integer("sample_size"),
  windowYears: integer("window_years").default(3),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => [
  uniqueIndex("idx_pf2_unique").on(t.venueId, t.season, t.level, t.component, t.handedness),
]);

// ─── Daily starting lineups (hitter streamer: slot + start-rate history) ───
// One row per (game, team, lineup slot) from statsapi schedule hydrate=lineups.
// Confirmed lineups appear ~1-4h before first pitch; past dates return the
// actual starting nine. Game logs do NOT carry batting order, so this table
// is the only slot history we have — it powers "most common recent slot vs
// hand" and per-hand start rates for the hitter stream engine.
export const mlbLineups = pgTable("mlb_lineups", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  gamePk: integer("game_pk").notNull(),
  gameDate: date("game_date").notNull(),
  teamId: integer("team_id").notNull(),
  oppTeamId: integer("opp_team_id"),
  mlbamId: integer("mlbam_id").notNull(),
  slot: integer("slot").notNull(), // 1-9 batting order position
  /** opposing probable/actual starter's throwing hand at snapshot time */
  oppSpHand: varchar("opp_sp_hand", { length: 1 }),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => [
  uniqueIndex("idx_lineups_unique").on(t.gamePk, t.teamId, t.mlbamId),
  index("idx_lineups_date").on(t.gameDate),
  index("idx_lineups_player").on(t.mlbamId, t.gameDate),
]);

// ─── MLE translation factors ───────────────────────────────────────────────
// SS-4 (2026-07-11): league_id/era_tag/experience_tier added by migration
// 0021_projection_r1_r3_foundation.sql (applied — verified live in prod).
// All three are nullable so every pre-existing v1 (fitVersion='v3.0.0') row
// stays valid unset ("pooled / all levels"). Populated by mleFitV2.ts
// --write-table for its era/league/experience-tier-stratified v2 rows — see
// that file's module doc for why `fitVersion` (not these three columns) is
// what mleFitV2.ts uses to keep stratified rows unique: idx_mle_unique below
// is unchanged from the v1 schema (from_level/to_level/component/player_type/
// fit_version only, no DDL to widen it), so mleFitV2.ts folds era/league/tier
// into a composite fitVersion string per cell to avoid collisions, while
// these three columns carry the same values in queryable, typed form for
// mleV2Loader.ts's table-preferring reader.
export const mleFactors = pgTable("mle_factors", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  fromLevel: varchar("from_level", { length: 10 }).notNull(),
  toLevel: varchar("to_level", { length: 10 }).notNull(),
  component: varchar("component", { length: 20 }).notNull(),
  playerType: varchar("player_type", { length: 10 }).notNull(),
  factor: real("factor").notNull(),
  sampleSize: integer("sample_size"),
  seasonRange: varchar("season_range", { length: 20 }),
  fitVersion: varchar("fit_version", { length: 20 }).notNull().default("v3.0.0"),
  leagueId: integer("league_id"),
  eraTag: text("era_tag"), // 'pre_2023' | '2023' | '2024_plus' | 'pre_2024' | 'all_eras'
  experienceTier: text("experience_tier"), // 'first_year_level' | 'repeat_level'
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => [
  uniqueIndex("idx_mle_unique").on(t.fromLevel, t.toLevel, t.component, t.playerType, t.fitVersion),
]);

// ─── Backtest results ──────────────────────────────────────────────────────
export const backtestResults = pgTable("backtest_results", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  engineVersion: varchar("engine_version", { length: 30 }).notNull(),
  configSnapshotId: varchar("config_snapshot_id"),
  protocol: varchar("protocol", { length: 20 }).notNull(), // fp_zscore | woba_rmse
  season: integer("season").notNull(), // season being predicted
  cohort: varchar("cohort", { length: 30 }).notNull().default("all"),
  system: varchar("system", { length: 30 }).notNull(), // v3, marcel, naive, steamer, zips...
  playerType: varchar("player_type", { length: 10 }).notNull(),
  score: real("score").notNull(),
  detail: jsonb("detail"), // per-category breakdown
  playersScored: integer("players_scored"),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => [
  index("idx_bt_engine_season").on(t.engineVersion, t.season),
]);

// ─── Frozen projection snapshots (accuracy page) ───────────────────────────
export const projectionSnapshots = pgTable("projection_snapshots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  season: integer("season").notNull(),
  system: varchar("system", { length: 30 }).notNull(),
  snapshotDate: date("snapshot_date").notNull(),
  mlbamId: integer("mlbam_id"),
  internalPlayerId: varchar("internal_player_id"),
  playerType: varchar("player_type", { length: 10 }).notNull(),
  projectedStats: jsonb("projected_stats").notNull(),
  /**
   * Football only (0051). 0 on a preseason board, the checkpoint week on a
   * frozen ROS board. Null on every baseball row, whose key is mlbam_id.
   */
  week: integer("week"),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => [
  uniqueIndex("idx_psnap_unique").on(t.season, t.system, t.snapshotDate, t.mlbamId, t.playerType),
  // Football's key: mlbam_id is always null on these rows, so the index above
  // never dedupes them. Partial, matching migrations/0051.
  uniqueIndex("idx_psnap_internal_week_unique")
    .on(t.season, t.system, t.snapshotDate, t.internalPlayerId, t.playerType, t.week)
    .where(sql`internal_player_id is not null and week is not null`),
  index("idx_psnap_season_system").on(t.season, t.system),
]);

export type DbPlayerIdMap = typeof playerIdMap.$inferSelect;
export type DbPlayerComponentSeason = typeof playerComponentSeasons.$inferSelect;
export type InsertPlayerComponentSeason = typeof playerComponentSeasons.$inferInsert;
export type DbParkFactorV2 = typeof parkFactorsV2.$inferSelect;
export type DbMleFactor = typeof mleFactors.$inferSelect;
export type DbBacktestResult = typeof backtestResults.$inferSelect;
export type InsertBacktestResult = typeof backtestResults.$inferInsert;
