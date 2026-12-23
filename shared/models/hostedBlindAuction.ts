/**
 * The blind daily Free-Agent Auction's tables (migration 0136, contract rules v2 rule 13; PREPARED, NOT APPLIED). Used
 * only by server/hosted/blindAuction.ts, and only after schemaProbe.tableExists says they are there.
 */
import { pgTable, varchar, numeric, integer, timestamp, uuid, date, text, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const BLIND_LOTS_TABLE = "hosted_blind_lots";
export const BLIND_BIDS_TABLE = "hosted_blind_bids";

/** One nominated player: who put him up, when bidding closes, and how the lot came out. */
export const hostedBlindLots = pgTable(BLIND_LOTS_TABLE, {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  season: integer("season").notNull(),
  playerId: varchar("player_id").notNull(),
  nominatedBy: uuid("nominated_by").notNull(),
  /** The Eastern day of the nomination (one a team a day). */
  nominatedOn: date("nominated_on").notNull(),
  nominatedAt: timestamp("nominated_at", { withTimezone: true }).notNull().defaultNow(),
  closesAt: timestamp("closes_at", { withTimezone: true }).notNull(),
  /** open | awarded | unsold */
  status: varchar("status", { length: 12 }).notNull().default("open"),
  winnerFranchiseId: uuid("winner_franchise_id"),
  price: numeric("price", { precision: 10, scale: 2 }),
  years: integer("years"),
  bidCount: integer("bid_count"),
  awardedAt: timestamp("awarded_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_blind_lots_open_player_idx").on(t.leagueId, t.playerId).where(sql`status = 'open'`),
  index("hosted_blind_lots_due_idx").on(t.status, t.closesAt),
  index("hosted_blind_lots_league_idx").on(t.leagueId, t.season, t.closesAt),
]);

/** One team's bid on a lot. Blind: only that team's requests ever read its row before the lot closes. */
export const hostedBlindBids = pgTable(BLIND_BIDS_TABLE, {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  lotId: uuid("lot_id").notNull(),
  leagueId: uuid("league_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  salary: numeric("salary", { precision: 10, scale: 2 }).notNull(),
  years: integer("years").notNull(),
  /** When this salary was bid: a tie goes to the earlier. */
  salaryAt: timestamp("salary_at", { withTimezone: true }).notNull().defaultNow(),
  /** won | lost | void, set at the award. */
  result: varchar("result", { length: 8 }),
  voidReason: text("void_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_blind_bids_lot_team_idx").on(t.lotId, t.franchiseId),
  index("hosted_blind_bids_league_team_idx").on(t.leagueId, t.franchiseId),
]);
