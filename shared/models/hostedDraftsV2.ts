/**
 * hosted_drafts and hosted_draft_selections with the auction columns from
 * migration 0067 (dynasty build plan 4.1, PREPARED NOT APPLIED). Same tables
 * as `hostedDrafts` / `hostedDraftSelections` in hostedLeagues.ts; these
 * shapes are used only after schemaProbe.columnExists says the columns are
 * there, so a drizzle select never names a column the database lacks.
 */
import { pgTable, varchar, numeric, integer, boolean, timestamp, jsonb, uuid, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedDraftsV2 = pgTable("hosted_drafts", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  type: varchar("type", { length: 12 }).notNull().default("startup"),
  mode: varchar("mode", { length: 8 }).notNull().default("slow"),
  status: varchar("status", { length: 12 }).notNull().default("scheduled"),
  rounds: integer("rounds").notNull(),
  thirdRoundReversal: boolean("third_round_reversal").notNull().default(false),
  pickClockSeconds: integer("pick_clock_seconds").notNull(),
  pauseStartMinutes: integer("pause_start_minutes"),
  pauseEndMinutes: integer("pause_end_minutes"),
  timezone: varchar("timezone", { length: 40 }).notNull().default("America/New_York"),
  draftOrder: jsonb("draft_order").notNull(),
  poolFilter: jsonb("pool_filter").notNull().default(sql`'{"kind":"universe"}'::jsonb`),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
  startedAt: timestamp("started_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  currentPickNo: integer("current_pick_no"),
  currentPickDeadline: timestamp("current_pick_deadline", { withTimezone: true }),
  /** snake | auction (0067). */
  format: varchar("format", { length: 8 }).notNull().default("snake"),
  /** Auction settings: budget, minBid, increment, nominationClockSeconds, bidClockSeconds, defaultYears. */
  auction: jsonb("auction"),
  /** The live lot: nominating or bidding, with every team's proxy max. */
  currentLot: jsonb("current_lot"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_drafts_league_idx").on(t.leagueId),
]);

export const hostedDraftSelectionsV2 = pgTable("hosted_draft_selections", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  draftId: uuid("draft_id").notNull(),
  pickNo: integer("pick_no").notNull(),
  round: integer("round").notNull(),
  slotInRound: integer("slot_in_round").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  playerId: varchar("player_id").notNull(),
  madeBy: varchar("made_by", { length: 16 }).notNull().default("user"),
  madeByUserId: varchar("made_by_user_id"),
  /** Winning bid (0067). */
  bid: numeric("bid", { precision: 10, scale: 2 }),
  /** Contract years called at the podium (0067). */
  years: integer("years"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_selections_pickno_idx").on(t.draftId, t.pickNo),
  // Copies of each player (migration 0090): once per team per draft.
  uniqueIndex("hosted_selections_franchise_player_idx").on(t.draftId, t.franchiseId, t.playerId),
  index("hosted_selections_draft_player_idx").on(t.draftId, t.playerId),
  index("hosted_selections_franchise_idx").on(t.franchiseId),
]);

export const AUCTION_PROBE_COLUMN = "format";
