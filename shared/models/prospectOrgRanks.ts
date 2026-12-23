/**
 * Where each prospect stands inside his organization, from free sources (migration 0153; PREPARED, NOT APPLIED).
 * Read and written only by server/prospects/orgRanks.ts, and only after schemaProbe.tableExists says it is there.
 * The rules are shared/baseball/prospectOrgRanks.ts.
 */
import { pgTable, varchar, integer, timestamp, primaryKey, index } from "drizzle-orm/pg-core";

export const PROSPECT_ORG_RANKS_TABLE = "prospect_org_ranks";

export const prospectOrgRanks = pgTable(PROSPECT_ORG_RANKS_TABLE, {
  /** fangraphs | pipeline */
  source: varchar("source", { length: 16 }).notNull(),
  /** FanGraphs' list name ("2027prospect", "2026updated"); "pipeline" for MLB Pipeline's team Top 30s. */
  listKey: varchar("list_key", { length: 32 }).notNull(),
  /** FanGraphs' player id ("sa3024108"), or the MLBAM id for Pipeline. */
  sourcePlayerId: varchar("source_player_id", { length: 32 }).notNull(),
  playerId: varchar("player_id"),
  playerName: varchar("player_name", { length: 120 }).notNull(),
  org: varchar("org", { length: 8 }).notNull(),
  orgRank: integer("org_rank").notNull(),
  overallRank: integer("overall_rank"),
  fv: varchar("fv", { length: 8 }),
  risk: varchar("risk", { length: 16 }),
  eta: varchar("eta", { length: 10 }),
  level: varchar("level", { length: 8 }),
  position: varchar("position", { length: 16 }),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.source, t.listKey, t.sourcePlayerId] }),
  index("prospect_org_ranks_player_idx").on(t.playerId),
]);

export type ProspectOrgRankRow = typeof prospectOrgRanks.$inferSelect;
