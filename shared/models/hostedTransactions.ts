/**
 * FanRanked Leagues P2 — waivers/FAAB/trades (migration 0032, PREPARED NOT
 * APPLIED). Semantics in migrations/0032_hosted_transactions_p2.sql.
 */
import {
  pgTable, varchar, numeric, timestamp, jsonb, uuid, index, text,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedWaiverClaims = pgTable("hosted_waiver_claims", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  playerId: varchar("player_id").notNull(),
  dropPlayerId: varchar("drop_player_id"),
  bid: numeric("bid", { precision: 10, scale: 2 }).notNull().default("0"),
  status: varchar("status", { length: 10 }).notNull().default("pending"),
  processAfter: timestamp("process_after", { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_waivers_league_idx").on(t.leagueId, t.status, t.processAfter),
]);

export const hostedFaabLedger = pgTable("hosted_faab_ledger", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
  entryType: varchar("entry_type", { length: 12 }).notNull(),
  ref: jsonb("ref").notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_faab_franchise_idx").on(t.leagueId, t.franchiseId),
]);

export const hostedTrades = pgTable("hosted_trades", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  proposerFranchiseId: uuid("proposer_franchise_id").notNull(),
  status: varchar("status", { length: 12 }).notNull().default("offered"),
  payload: jsonb("payload").notNull(),
  acceptances: jsonb("acceptances").notNull().default(sql`'[]'::jsonb`),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  executedAt: timestamp("executed_at", { withTimezone: true }),
  review: jsonb("review").notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_trades_league_idx").on(t.leagueId, t.status),
]);

/** Transaction ledger (migration 0063, dynasty build plan 1.4, PREPARED NOT APPLIED). */
export const hostedTransactions = pgTable("hosted_transactions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  kind: varchar("kind", { length: 16 }).notNull(),
  status: varchar("status", { length: 12 }).notNull().default("proposed"),
  franchiseId: uuid("franchise_id"),
  actorUserId: varchar("actor_user_id"),
  payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
  review: jsonb("review").notNull().default(sql`'{}'::jsonb`),
  ref: jsonb("ref").notNull().default(sql`'{}'::jsonb`),
  executedAt: timestamp("executed_at", { withTimezone: true }),
  reversedAt: timestamp("reversed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_transactions_league_status_idx").on(t.leagueId, t.status),
  index("hosted_transactions_league_created_idx").on(t.leagueId, t.createdAt),
]);

export interface TradeAsset {
  from: string; // franchise id
  to: string;   // franchise id (a drop names its own team: the player leaves for the pool)
  kind: "player" | "pick" | "faab" | "cap_space" | "cash" | "drop" | "swap" | "adds";
  playerId?: string;
  pickId?: string;
  /** swap (trade engine plan 6.1): the receiving team may swap `pickId` (the giver's) for `otherPickId` (its own), same season and round. */
  otherPickId?: string;
  /** pick: a condition that rides on the pick once the trade executes (finish, protect, usage). */
  condition?: { kind: "finish" | "protect" | "usage"; place?: number; toRound?: number; top?: number; playerId?: string; games?: number; innings?: number; franchiseId?: string } | null;
  amount?: number;
  /** FAAB and cap space: the season the dollars belong to (trade engine plan 1.1, 1.2). Defaults to the current season. Adds always name theirs. */
  season?: number;
  /** Retained salary (plan 3.4): share of a traded player's salary the giver keeps, and for how many seasons. */
  retainPct?: number;
  retainSeasons?: number;
}
