import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, real, boolean, text, timestamp, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";
import { players } from "./players";

// ─── Player Projections ─────────────────────────────────────────────────────
export const playerProjections = pgTable("player_projections", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId: varchar("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  season: integer("season").notNull(),
  playerType: varchar("player_type", { length: 10 }).notNull(),

  // Projected component stats (core of the model)
  // Hitters: { pa, avg, obp, slg, hr, rbi, runs, sb, kPct, bbPct, barrelPct, exitVelocity, ... }
  // Pitchers: { ip, era, whip, so, bb, wins, saves, kPct, bbPct, stuffPlus, velocity, ... }
  projectedStats: jsonb("projected_stats").notNull(),

  // Confidence intervals
  projectedStatsP10: jsonb("projected_stats_p10"),
  projectedStatsP50: jsonb("projected_stats_p50"),
  projectedStatsP90: jsonb("projected_stats_p90"),

  // Fantasy value per scoring format
  // { "roto_5x5": { totalValue, sgp: { hr, rbi, ... }, rank }, "points_standard": { ... } }
  fantasyValues: jsonb("fantasy_values"),

  // Risk metrics
  injuryRisk: real("injury_risk"),
  breakoutProbability: real("breakout_probability"),
  bustProbability: real("bust_probability"),

  // Dynasty-specific
  yearsOfProjection: integer("years_of_projection").default(1),
  surplusValue: real("surplus_value"),

  // v2 ML model fields
  archetypeId: integer("archetype_id"),
  archetypeName: varchar("archetype_name", { length: 50 }),
  xStatsResidual: jsonb("x_stats_residual"), // { woba: 0.015, ba: 0.010, ... }
  modelInputs: jsonb("model_inputs"), // the raw skill vector for explainability

  /**
   * Football only (0051). 0 = a season or preseason board, 1..18 = a weekly
   * projection, and on a ROS board the week it was computed from. Null on every
   * baseball row. The unique index below stays keyed on model_version, which
   * carries the week too ('fb-v1.1-wk08'), so weekly rows are unique without it.
   */
  week: integer("week"),

  // Model metadata
  modelVersion: varchar("model_version", { length: 20 }).notNull(),
  confidenceScore: real("confidence_score"),
  dataQuality: varchar("data_quality", { length: 10 }),

  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  uniqueIndex("idx_projections_player_season_years").on(
    table.playerId, table.season, table.yearsOfProjection, table.modelVersion
  ),
  index("idx_projections_season").on(table.season),
  index("idx_projections_type").on(table.playerType),
]);

export type DbPlayerProjection = typeof playerProjections.$inferSelect;
export type InsertPlayerProjection = typeof playerProjections.$inferInsert;

// ─── Projection Runs ─────────────────────────────────────────
export const projectionRuns = pgTable("projection_runs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  modelVersion: varchar("model_version", { length: 20 }).notNull(),
  season: integer("season").notNull(),
  status: varchar("status", { length: 20 }).notNull().default("running"),
  playersProjected: integer("players_projected").default(0),
  hittersProjected: integer("hitters_projected").default(0),
  pitchersProjected: integer("pitchers_projected").default(0),
  startedAt: timestamp("started_at").defaultNow(),
  completedAt: timestamp("completed_at"),
  errorMessage: text("error_message"),
  config: jsonb("config"),
  createdAt: timestamp("created_at").defaultNow(),
});

export type DbProjectionRun = typeof projectionRuns.$inferSelect;
export type InsertProjectionRun = typeof projectionRuns.$inferInsert;

// ─── Aging Curves (Reference Data) ─────────────────────────────────────────
export const agingCurves = pgTable("aging_curves", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerType: varchar("player_type", { length: 10 }).notNull(),
  position: varchar("position", { length: 10 }),
  stat: varchar("stat", { length: 30 }).notNull(),
  age: integer("age").notNull(),
  adjustment: real("adjustment").notNull(),
  sampleSize: integer("sample_size"),
  source: varchar("source", { length: 50 }).default("internal"),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  uniqueIndex("idx_aging_curves_unique").on(table.playerType, table.position, table.stat, table.age),
]);

export type DbAgingCurve = typeof agingCurves.$inferSelect;
export type InsertAgingCurve = typeof agingCurves.$inferInsert;

// ─── Projection Config (Admin-Tuneable Overrides) ──────────────────────────
export const projectionConfig = pgTable("projection_config", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  configKey: varchar("config_key", { length: 60 }).notNull().unique(),
  configValue: jsonb("config_value").notNull(),
  updatedAt: timestamp("updated_at").defaultNow(),
  updatedBy: varchar("updated_by", { length: 255 }),
});

export type DbProjectionConfig = typeof projectionConfig.$inferSelect;
export type InsertProjectionConfig = typeof projectionConfig.$inferInsert;
