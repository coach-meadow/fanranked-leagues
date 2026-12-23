/**
 * hosted_trades with the shop-to-many group, version and proposer user from
 * migration 0079 (trade engine plan 1.6, PREPARED NOT APPLIED). Same table as
 * `hostedTrades` in hostedTransactions.ts; use this shape only after
 * schemaProbe.columnExists("hosted_trades", "group_id") says the columns exist.
 */
import { pgTable, varchar, timestamp, jsonb, uuid, integer, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedTradesV2 = pgTable("hosted_trades", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  proposerFranchiseId: uuid("proposer_franchise_id").notNull(),
  status: varchar("status", { length: 12 }).notNull().default("offered"),
  payload: jsonb("payload").notNull(),
  acceptances: jsonb("acceptances").notNull().default(sql`'[]'::jsonb`),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  executedAt: timestamp("executed_at", { withTimezone: true }),
  review: jsonb("review").notNull().default(sql`'{}'::jsonb`),
  /** Shop to many: siblings share a group; the first acceptance wins, the rest close as taken. */
  groupId: uuid("group_id"),
  /** Bumped by a commissioner edit; acceptances reset. */
  version: integer("version").notNull().default(1),
  /** The user who proposed when the proposer seat is the commissioner acting for teams. */
  proposerUserId: varchar("proposer_user_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_trades_league_idx").on(t.leagueId, t.status),
]);
