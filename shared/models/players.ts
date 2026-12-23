import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, boolean, text, timestamp, date, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const players = pgTable("players", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  // Which sport's player universe this row belongs to (see
  // shared/constants/sports.ts). Every pre-football row is baseball; the
  // default keeps every existing insert path working unchanged.
  // Column added by migrations/0036_players_sport.sql.
  sport: varchar("sport", { length: 20 }).notNull().default("baseball"),
  name: varchar("name", { length: 255 }).notNull(),
  team: varchar("team", { length: 10 }).notNull(),
  positions: text("positions").array().notNull(),
  age: integer("age").notNull(),
  birthDate: date("birth_date"),
  isProspect: boolean("is_prospect").notNull().default(false),
  prospectEta: varchar("prospect_eta", { length: 10 }),
  mlbamId: varchar("mlbam_id", { length: 20 }),
  fangraphsId: varchar("fangraphs_id", { length: 20 }),
  fangraphsSlug: varchar("fangraphs_slug", { length: 100 }),
  savantId: varchar("savant_id", { length: 20 }),
  // Football player spine: api.sleeper.app player id (0036).
  sleeperId: varchar("sleeper_id", { length: 20 }),
  // Minor league roster sync (0088, applied Sep 24 2026): the highest affiliate level the player was rostered
  // at on the last sync (MLB, AAA, AA, A+, A, ROK), his parent club, 'milb_roster' when the sync created the
  // row, and the last sync date he appeared on any roster.
  level: varchar("level", { length: 8 }),
  org: varchar("org", { length: 10 }),
  rosterSource: varchar("roster_source", { length: 20 }),
  lastSeenOn: date("last_seen_on"),
  // The school or overseas club of a player no MLB club holds ("Vanderbilt", "Hanshin Tigers"); 0137, applied Nov 20 2026.
  affiliation: varchar("affiliation", { length: 120 }),
  imageUrl: varchar("image_url", { length: 500 }),
  retired: boolean("retired").notNull().default(false),

  // ─── Football projection meta (0051) ──────────────────────────────────────
  // All nullable and football-only in practice. The nightly Sleeper spine sync
  // (server/football/sleeperPlayerSync.ts) fills the depth-chart, injury and
  // id columns; draft capital comes from DynastyProcess
  // (server/football/stats/dynastyProcessIds.ts). Baseball rows leave them null.
  depthChartOrder: integer("depth_chart_order"),
  depthChartPosition: varchar("depth_chart_position", { length: 10 }),
  injuryStatus: varchar("injury_status", { length: 30 }),
  injuryBodyPart: varchar("injury_body_part", { length: 60 }),
  injuryNotes: text("injury_notes"),
  practiceParticipation: varchar("practice_participation", { length: 40 }),
  rosterStatus: varchar("roster_status", { length: 30 }),
  yearsExp: integer("years_exp"),
  gsisId: varchar("gsis_id", { length: 20 }),
  espnId: varchar("espn_id", { length: 20 }),
  yahooId: varchar("yahoo_id", { length: 20 }),
  draftYear: integer("draft_year"),
  draftRound: integer("draft_round"),
  draftPick: integer("draft_pick"),
  draftOvr: integer("draft_ovr"),
  newsUpdatedAt: timestamp("news_updated_at", { withTimezone: true }),

  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => [
  // 0096: name matching compares LOWER(name).
  index("players_lower_name_idx").on(sql`lower(${t.name})`),
]);

export const insertPlayerSchema = createInsertSchema(players).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertPlayer = z.infer<typeof insertPlayerSchema>;
export type DbPlayer = typeof players.$inferSelect;

export const playerEdits = pgTable("player_edits", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId: varchar("player_id", { length: 255 }).notNull(),
  editedBy: varchar("edited_by", { length: 255 }),
  editedByEmail: varchar("edited_by_email", { length: 255 }),
  fieldName: varchar("field_name", { length: 100 }).notNull(),
  oldValue: text("old_value"),
  newValue: text("new_value"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertPlayerEditSchema = createInsertSchema(playerEdits).omit({
  id: true,
  createdAt: true,
});

export type InsertPlayerEdit = z.infer<typeof insertPlayerEditSchema>;
export type DbPlayerEdit = typeof playerEdits.$inferSelect;

/**
 * Proposed player-field changes from the automated MLB data sync, queued for
 * manual admin review. The sync NEVER writes player fields (team/positions)
 * directly anymore — it inserts a "pending" proposal here, and the change is
 * only applied to `players` when an admin approves it in the admin panel.
 *
 * Lifecycle (one row per player+field+source, enforced by the unique index):
 *   - pending  → awaiting review (shown in the admin "Sync Proposals" tab)
 *   - approved → admin accepted; the change has been written to `players`
 *
 *   - rejected → admin declined; kept as a STANDING RULE so the next sync run
 *                won't re-propose the same value (it stops nagging you).
 *
 * `currentValue` / `proposedValue` hold JSON-encoded snapshots (positions is an
 * array, team is a string) captured at propose time.
 */
export const syncProposals = pgTable("sync_proposals", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId: varchar("player_id", { length: 255 }).notNull(),
  source: varchar("source", { length: 50 }).notNull().default("mlb"),
  fieldName: varchar("field_name", { length: 100 }).notNull(), // 'positions' | 'team'
  currentValue: text("current_value"),
  proposedValue: text("proposed_value").notNull(),
  status: varchar("status", { length: 20 }).notNull().default("pending"), // pending | approved | rejected
  reviewedBy: varchar("reviewed_by", { length: 255 }),
  reviewedByEmail: varchar("reviewed_by_email", { length: 255 }),
  reviewedAt: timestamp("reviewed_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  // One live proposal per player+field+source. The sync upserts on this key so
  // re-running it refreshes the pending row instead of piling up duplicates.
  uniquePlayerField: uniqueIndex("sync_proposals_player_field_source_uniq")
    .on(table.playerId, table.fieldName, table.source),
}));

export const insertSyncProposalSchema = createInsertSchema(syncProposals).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertSyncProposal = z.infer<typeof insertSyncProposalSchema>;
export type DbSyncProposal = typeof syncProposals.$inferSelect;
