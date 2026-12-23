/**
 * The MLB Free Agent Tracker's tables (migration 0141; PREPARED, NOT APPLIED): signings and extensions, who became a
 * free agent, and trades, one winter at a time. Read and written only by server/mlbFreeAgency/*, and only after
 * schemaProbe.tableExists says they are there. Money is in millions of dollars.
 */
import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, boolean, text, timestamp, date, jsonb, numeric, uuid, bigserial, index, uniqueIndex } from "drizzle-orm/pg-core";

export const MLB_FA_DEALS_TABLE = "mlb_fa_deals";
export const MLB_FA_POOL_TABLE = "mlb_fa_pool";
export const MLB_FA_TRADES_TABLE = "mlb_fa_trades";

/** One major or minor league free agent signing or extension. */
export const mlbFaDeals = pgTable(MLB_FA_DEALS_TABLE, {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  /** The tracker year: 2027 for the 2026-27 winter. */
  offseason: integer("offseason").notNull(),
  /** signing | extension */
  kind: varchar("kind", { length: 10 }).notNull(),
  mlbamId: integer("mlbam_id"),
  playerId: varchar("player_id"),
  playerName: varchar("player_name", { length: 120 }).notNull(),
  position: varchar("position", { length: 10 }),
  birthDate: date("birth_date"),
  oldClub: varchar("old_club", { length: 10 }),
  oldClubAbroadLabel: varchar("old_club_abroad_label", { length: 10 }),
  oldClubAbroadFull: varchar("old_club_abroad_full", { length: 120 }),
  newClub: varchar("new_club", { length: 10 }).notNull(),
  minorLeague: boolean("minor_league").notNull().default(false),
  reportedDate: date("reported_date"),
  officialDate: date("official_date"),
  feedTransactionId: integer("feed_transaction_id"),
  feedDescription: text("feed_description"),
  years: integer("years"),
  total: numeric("total", { precision: 10, scale: 3 }),
  signingBonus: numeric("signing_bonus", { precision: 10, scale: 3 }),
  optOutAfter: integer("opt_out_after"),
  options: jsonb("options").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  /** accepted | declined */
  qualifyingOffer: varchar("qualifying_offer", { length: 10 }),
  notes: jsonb("notes").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  sources: jsonb("sources").$type<{ url: string; title: string }[]>().notNull().default(sql`'[]'::jsonb`),
  termsSetBy: varchar("terms_set_by"),
  termsSetAt: timestamp("terms_set_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("mlb_fa_deals_feed_txn_idx").on(t.feedTransactionId).where(sql`feed_transaction_id IS NOT NULL`),
  uniqueIndex("mlb_fa_deals_player_club_idx").on(t.offseason, t.kind, t.mlbamId, t.newClub).where(sql`mlbam_id IS NOT NULL`),
  index("mlb_fa_deals_offseason_idx").on(t.offseason, t.kind),
]);

/** A declaration of free agency or a release by an MLB organization: who became a free agent and the club he left. */
export const mlbFaPool = pgTable(MLB_FA_POOL_TABLE, {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  offseason: integer("offseason").notNull(),
  feedTransactionId: integer("feed_transaction_id").notNull(),
  mlbamId: integer("mlbam_id").notNull(),
  playerName: varchar("player_name", { length: 120 }).notNull(),
  /** declared | released */
  how: varchar("how", { length: 10 }).notNull(),
  oldClub: varchar("old_club", { length: 10 }).notNull(),
  date: date("date").notNull(),
  feedDescription: text("feed_description"),
  qualifyingOffer: varchar("qualifying_offer", { length: 10 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("mlb_fa_pool_feed_txn_idx").on(t.feedTransactionId, t.mlbamId),
  index("mlb_fa_pool_offseason_idx").on(t.offseason, t.how),
  index("mlb_fa_pool_player_idx").on(t.mlbamId, t.date),
]);

/** A stored trade piece: a player as the feed named him (his MLB id when the feed's rows carry him), or a line such as "Cash". */
export type MlbFaTradePiece =
  | { kind: "player"; name: string; mlbamId: number | null; position: string }
  | { kind: "other"; name: string };

export interface MlbFaTradeSide {
  /** A site club code, else the club's name as the feed writes it. */
  club: string;
  gets: MlbFaTradePiece[];
}

/** One trade with an MLB club on either side. */
export const mlbFaTrades = pgTable(MLB_FA_TRADES_TABLE, {
  feedTransactionId: integer("feed_transaction_id").primaryKey(),
  offseason: integer("offseason").notNull(),
  date: date("date").notNull(),
  description: text("description").notNull(),
  clubA: varchar("club_a", { length: 40 }).notNull(),
  clubB: varchar("club_b", { length: 40 }).notNull(),
  sides: jsonb("sides").$type<[MlbFaTradeSide, MlbFaTradeSide]>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("mlb_fa_trades_offseason_idx").on(t.offseason, t.date),
]);

export type MlbFaDealRow = typeof mlbFaDeals.$inferSelect;
export type MlbFaPoolRow = typeof mlbFaPool.$inferSelect;
export type MlbFaTradeRow = typeof mlbFaTrades.$inferSelect;
