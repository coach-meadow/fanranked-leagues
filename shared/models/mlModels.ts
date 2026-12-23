import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, real, timestamp, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";
import { players } from "./players";

// ─── Model Coefficients ────────────────────────────────────────────────────
// Stores trained regression model coefficients so models persist across restarts
export const modelCoefficients = pgTable("model_coefficients", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  modelName: varchar("model_name", { length: 50 }).notNull(),
  modelVersion: varchar("model_version", { length: 20 }).notNull(),
  targetStat: varchar("target_stat", { length: 30 }).notNull(),

  // { featureName: coefficient, _intercept: value }
  coefficients: jsonb("coefficients").notNull(),

  // Fit metrics
  rSquared: real("r_squared"),
  rmse: real("rmse"),
  mae: real("mae"),
  trainingSampleSize: integer("training_sample_size"),
  trainingSeasons: jsonb("training_seasons"), // [2022, 2023, 2024]

  // Feature normalization params: { featureName: { mean, std } }
  normalizationParams: jsonb("normalization_params"),

  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  uniqueIndex("idx_model_coeff_name_version_stat").on(
    table.modelName, table.modelVersion, table.targetStat
  ),
]);

export type DbModelCoefficient = typeof modelCoefficients.$inferSelect;
export type InsertModelCoefficient = typeof modelCoefficients.$inferInsert;

// ─── Archetype Assignments ─────────────────────────────────────────────────
export const archetypeAssignments = pgTable("archetype_assignments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId: varchar("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  season: integer("season").notNull(),
  playerType: varchar("player_type", { length: 10 }).notNull(),
  archetypeId: integer("archetype_id").notNull(),
  archetypeName: varchar("archetype_name", { length: 50 }).notNull(),
  archetypeConfidence: real("archetype_confidence"), // 0-1, closeness to centroid
  featureVector: jsonb("feature_vector"), // normalized features used for clustering
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  uniqueIndex("idx_archetype_player_season_type").on(
    table.playerId, table.season, table.playerType
  ),
  index("idx_archetype_season").on(table.season),
]);

export type DbArchetypeAssignment = typeof archetypeAssignments.$inferSelect;
export type InsertArchetypeAssignment = typeof archetypeAssignments.$inferInsert;

// ─── Archetype Centroids ───────────────────────────────────────────────────
export const archetypeCentroids = pgTable("archetype_centroids", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerType: varchar("player_type", { length: 10 }).notNull(),
  archetypeId: integer("archetype_id").notNull(),
  archetypeName: varchar("archetype_name", { length: 50 }).notNull(),
  centroid: jsonb("centroid").notNull(), // { featureName: meanValue }
  sampleSize: integer("sample_size"),
  season: integer("season").notNull(), // season the clustering was computed for
  modelVersion: varchar("model_version", { length: 20 }).notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  uniqueIndex("idx_centroid_type_id_season").on(
    table.playerType, table.archetypeId, table.season, table.modelVersion
  ),
]);

export type DbArchetypeCentroid = typeof archetypeCentroids.$inferSelect;
export type InsertArchetypeCentroid = typeof archetypeCentroids.$inferInsert;

// ─── Simulation Distributions ──────────────────────────────────────────────
// Stores summary statistics from Monte Carlo simulation runs
export const simulationDistributions = pgTable("simulation_distributions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId: varchar("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  season: integer("season").notNull(),
  playerType: varchar("player_type", { length: 10 }).notNull(),
  yearsOfProjection: integer("years_of_projection").default(1),
  simulationCount: integer("simulation_count").notNull(),

  // { stat: { mean, median, stdDev, p5, p10, p25, p50, p75, p90, p95, skewness } }
  statDistributions: jsonb("stat_distributions").notNull(),

  breakoutProbability: real("breakout_probability"),
  bustProbability: real("bust_probability"),
  injuryAdjustedPA: jsonb("injury_adjusted_pa"), // PA distribution summary

  modelVersion: varchar("model_version", { length: 20 }).notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  uniqueIndex("idx_sim_dist_player_season_years").on(
    table.playerId, table.season, table.yearsOfProjection, table.modelVersion
  ),
  index("idx_sim_dist_season").on(table.season),
]);

export type DbSimulationDistribution = typeof simulationDistributions.$inferSelect;
export type InsertSimulationDistribution = typeof simulationDistributions.$inferInsert;
