/**
 * Drizzle definitions for migration 0021_projection_r1_r3_foundation.sql
 * (PREPARED 2026-07-11, APPLIED — confirmed live in prod 2026-07-11: all
 * three tables plus the mle_factors league_id/era_tag/experience_tier
 * columns exist). Exported from shared/schema.ts (see that file).
 *
 * SS-4 housekeeping (2026-07-11): the mle_factors column additions this file
 * used to only document as a TODO now live directly on that table's
 * definition in ./projectionsV3.ts (leagueId/eraTag/experienceTier) — see
 * the comment there. Nothing left to do here for that migration piece.
 *
 * Feeds: R1 PT allocator (depth_chart_shares), R1 injury features
 * (player_transactions), R3 MLE refit columns (mle_factors, in
 * ./projectionsV3.ts), R3 probit outcome layer (prospect_outcomes).
 */
import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, numeric, text, date, timestamp, uniqueIndex, index } from "drizzle-orm/pg-core";

// ── player_transactions ─────────────────────────────────────────────────────
// statsapi transactions ingest (IL placements/activations, trades, etc.) —
// unblocks R1 fix #4 (injury soft discount) and the injury-history features
// noted as blocked in synth-volatility-distributions.md.
export const playerTransactions = pgTable("player_transactions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  mlbamId: integer("mlbam_id").notNull(),
  transactionId: integer("transaction_id").notNull(),
  transactionType: text("transaction_type").notNull(), // 'IL placement' | 'IL activation' | 'trade' | 'DFA' | 'recall' | 'optioned' ...
  date: date("date").notNull(),
  description: text("description"),
  ilDays: integer("il_days"),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => [
  uniqueIndex("idx_ptxn_transaction_id").on(t.transactionId),
  index("idx_ptxn_mlbam_date").on(t.mlbamId, t.date),
]);

// ── depth_chart_shares ──────────────────────────────────────────────────────
// Zero-sum per-team/position playing-time allocator (R1 fix #2). One row per
// (team, season, position_role, player); shares for a given (team, season,
// position_role) are expected to sum to ~1.0, enforced at the app layer.
export const depthChartShares = pgTable("depth_chart_shares", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  teamId: integer("team_id").notNull(),
  season: integer("season").notNull(),
  positionRole: text("position_role").notNull(), // 'C' | '1B' | ... | 'SP1'..'SP5' | 'CL' | 'SU' | 'MID'
  mlbamId: integer("mlbam_id").notNull(),
  sharePct: numeric("share_pct").notNull(),
  updatedAt: timestamp("updated_at").defaultNow(),
  updatedBy: text("updated_by"),
}, (t) => [
  uniqueIndex("idx_dcs_unique").on(t.teamId, t.season, t.positionRole, t.mlbamId),
  index("idx_dcs_team_season").on(t.teamId, t.season),
]);

// ── prospect_outcomes ────────────────────────────────────────────────────────
// KATOH-style probit outcome layer (R3): 5-tier bust/star probability vector
// per prospect per season, plus ETA. One row per (mlbam_id, season,
// model_version).
// NOTE: this drizzle-orm version (0.39.3) doesn't support numeric()'s later
// `{ mode: "number" }` config — these columns keep drizzle's default
// string-typed insert shape for `numeric`, same as depthChartShares.sharePct
// above. writeProspectOutcomeTiers.ts stringifies the tier probabilities
// (plain `number` throughout outcomeTierShared.ts) before inserting.
export const prospectOutcomes = pgTable("prospect_outcomes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  mlbamId: integer("mlbam_id").notNull(),
  season: integer("season").notNull(),
  modelVersion: varchar("model_version", { length: 20 }).notNull(),
  pWashout: numeric("p_washout"),
  pBackup: numeric("p_backup"),
  pRegular: numeric("p_regular"),
  pAboveAvg: numeric("p_above_avg"),
  pStar: numeric("p_star"),
  etaYear: integer("eta_year"),
  etaConfidence: numeric("eta_confidence"),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => [
  uniqueIndex("idx_po_unique").on(t.mlbamId, t.season, t.modelVersion),
]);

export type DbPlayerTransaction = typeof playerTransactions.$inferSelect;
export type InsertPlayerTransaction = typeof playerTransactions.$inferInsert;
export type DbDepthChartShare = typeof depthChartShares.$inferSelect;
export type InsertDepthChartShare = typeof depthChartShares.$inferInsert;
export type DbProspectOutcome = typeof prospectOutcomes.$inferSelect;
export type InsertProspectOutcome = typeof prospectOutcomes.$inferInsert;
