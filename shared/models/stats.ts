import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, real, text, timestamp, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";
import { players } from "./players";

// ─── Hitter Season Stats ────────────────────────────────────────────────────
export const hitterSeasonStats = pgTable("hitter_season_stats", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId: varchar("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  season: integer("season").notNull(),
  team: varchar("team", { length: 10 }),
  age: integer("age"),

  // Counting stats
  pa: integer("pa").default(0),
  ab: integer("ab").default(0),
  hits: integer("hits").default(0),
  doubles: integer("doubles").default(0),
  triples: integer("triples").default(0),
  hr: integer("hr").default(0),
  rbi: integer("rbi").default(0),
  runs: integer("runs").default(0),
  sb: integer("sb").default(0),
  cs: integer("cs").default(0),
  bb: integer("bb").default(0),
  so: integer("so").default(0),
  hbp: integer("hbp").default(0),

  // Rate stats
  avg: real("avg"),
  obp: real("obp"),
  slg: real("slg"),
  ops: real("ops"),
  iso: real("iso"),
  babip: real("babip"),
  kPct: real("k_pct"),
  bbPct: real("bb_pct"),

  // Statcast data
  exitVelocity: real("exit_velocity"),
  exitVelocity90: real("exit_velocity_90"),
  barrelPct: real("barrel_pct"),
  hardHitPct: real("hard_hit_pct"),
  launchAngle: real("launch_angle"),
  sweetSpotPct: real("sweet_spot_pct"),
  sprintSpeed: real("sprint_speed"),
  batSpeed: real("bat_speed"), // Savant avg bat speed, mph (bat tracking, 2023+)

  // Expected stats (stored for reference, NOT used as projection base)
  xba: real("xba"),
  xslg: real("xslg"),
  xwoba: real("xwoba"),
  woba: real("woba"),

  // Plate discipline
  chaseRate: real("chase_rate"),
  whiffPct: real("whiff_pct"),
  zoneContactPct: real("zone_contact_pct"),

  // Advanced
  warFangraphs: real("war_fangraphs"),
  wrcPlus: real("wrc_plus"),

  // Batted ball profile
  groundBallPct: real("ground_ball_pct"),
  flyBallPct: real("fly_ball_pct"),
  lineDrivePct: real("line_drive_pct"),
  hrFbRate: real("hr_fb_rate"),

  // Metadata
  source: varchar("source", { length: 20 }).notNull().default("savant"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  uniqueIndex("idx_hitter_stats_player_season").on(table.playerId, table.season, table.source),
  index("idx_hitter_stats_season").on(table.season),
]);

export type DbHitterSeasonStats = typeof hitterSeasonStats.$inferSelect;
export type InsertHitterSeasonStats = typeof hitterSeasonStats.$inferInsert;

// ─── Pitcher Season Stats ───────────────────────────────────────────────────
export const pitcherSeasonStats = pgTable("pitcher_season_stats", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId: varchar("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  season: integer("season").notNull(),
  team: varchar("team", { length: 10 }),
  age: integer("age"),

  // Counting stats
  games: integer("games").default(0),
  gamesStarted: integer("games_started").default(0),
  ip: real("ip").default(0),
  wins: integer("wins").default(0),
  losses: integer("losses").default(0),
  saves: integer("saves").default(0),
  holds: integer("holds").default(0),
  so: integer("so").default(0),
  bb: integer("bb").default(0),
  hitsAllowed: integer("hits_allowed").default(0),
  hrAllowed: integer("hr_allowed").default(0),
  er: integer("er").default(0),

  // Rate stats
  era: real("era"),
  whip: real("whip"),
  kPct: real("k_pct"),
  bbPct: real("bb_pct"),
  kBbPct: real("k_bb_pct"),
  k9: real("k_9"),
  bb9: real("bb_9"),
  hr9: real("hr_9"),
  babip: real("babip"),
  lobPct: real("lob_pct"),
  fip: real("fip"),
  xfip: real("xfip"),
  siera: real("siera"),

  // Statcast pitch data
  avgFastballVelocity: real("avg_fastball_velocity"),
  maxFastballVelocity: real("max_fastball_velocity"),
  avgSpinRate: real("avg_spin_rate"),
  stuffPlus: real("stuff_plus"),
  locationPlus: real("location_plus"),
  pitchingPlus: real("pitching_plus"),

  // Expected stats
  xera: real("xera"),
  xba: real("xba"),
  xwoba: real("xwoba"),

  // Plate discipline (pitcher perspective)
  chaseRate: real("chase_rate"),
  whiffPct: real("whiff_pct"),
  cswPct: real("csw_pct"),

  // Batted ball profile
  groundBallPct: real("ground_ball_pct"),
  flyBallPct: real("fly_ball_pct"),
  hrFbRate: real("hr_fb_rate"),

  // Advanced
  warFangraphs: real("war_fangraphs"),

  // Pitch mix (percentage of each pitch type)
  pitchMix: jsonb("pitch_mix"),

  // Metadata
  source: varchar("source", { length: 20 }).notNull().default("savant"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  uniqueIndex("idx_pitcher_stats_player_season").on(table.playerId, table.season, table.source),
  index("idx_pitcher_stats_season").on(table.season),
]);

export type DbPitcherSeasonStats = typeof pitcherSeasonStats.$inferSelect;
export type InsertPitcherSeasonStats = typeof pitcherSeasonStats.$inferInsert;

// ─── Minor League Stats ─────────────────────────────────────────────────────
export const minorLeagueStats = pgTable("minor_league_stats", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId: varchar("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  season: integer("season").notNull(),
  level: varchar("level", { length: 10 }).notNull(),
  team: varchar("team", { length: 100 }),
  age: integer("age"),
  playerType: varchar("player_type", { length: 10 }).notNull(),

  // Flexible stats storage (MiLB data varies by source/level)
  statsJson: jsonb("stats_json").notNull(),

  // Key stats extracted for querying
  pa: integer("pa"),
  ip: real("ip"),
  kPct: real("k_pct"),
  bbPct: real("bb_pct"),

  // AAA Statcast data (available since 2023)
  exitVelocity: real("exit_velocity"),
  barrelPct: real("barrel_pct"),
  avgFastballVelocity: real("avg_fastball_velocity"),

  // Metadata
  source: varchar("source", { length: 20 }).notNull().default("mlb_api"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  uniqueIndex("idx_milb_stats_player_season_level").on(table.playerId, table.season, table.level, table.source),
  index("idx_milb_stats_season").on(table.season),
]);

export type DbMinorLeagueStats = typeof minorLeagueStats.$inferSelect;
export type InsertMinorLeagueStats = typeof minorLeagueStats.$inferInsert;

// ─── Park Factors ───────────────────────────────────────────────────────────
export const parkFactors = pgTable("park_factors", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  team: varchar("team", { length: 10 }).notNull(),
  season: integer("season").notNull(),
  runsFactorOverall: real("runs_factor_overall").default(100),
  runsFactorLhb: real("runs_factor_lhb"),
  runsFactorRhb: real("runs_factor_rhb"),
  hrFactorOverall: real("hr_factor_overall").default(100),
  source: varchar("source", { length: 20 }).default("fangraphs"),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  uniqueIndex("idx_park_factors_team_season").on(table.team, table.season),
]);

export type DbParkFactor = typeof parkFactors.$inferSelect;
export type InsertParkFactor = typeof parkFactors.$inferInsert;

// ─── Data Ingestion Jobs ────────────────────────────────────────────────────
export const dataIngestionJobs = pgTable("data_ingestion_jobs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  source: varchar("source", { length: 30 }).notNull(),
  dataType: varchar("data_type", { length: 30 }).notNull(),
  season: integer("season").notNull(),
  status: varchar("status", { length: 20 }).notNull().default("pending"),
  recordsProcessed: integer("records_processed").default(0),
  recordsMatched: integer("records_matched").default(0),
  unmatchedPlayers: text("unmatched_players").array().default([]),
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at").defaultNow(),
});

export type DbDataIngestionJob = typeof dataIngestionJobs.$inferSelect;
export type InsertDataIngestionJob = typeof dataIngestionJobs.$inferInsert;
