/** FanRanked Leagues P2 — dues ledger (migration 0034, PREPARED NOT APPLIED). */
import {
  pgTable, varchar, integer, numeric, timestamp, uuid, uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedDuesLedger = pgTable("hosted_dues_ledger", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  season: integer("season").notNull(),
  amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
  status: varchar("status", { length: 10 }).notNull().default("pending"),
  method: varchar("method", { length: 10 }),
  stripeRef: varchar("stripe_ref", { length: 120 }),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_dues_identity_idx").on(t.leagueId, t.franchiseId, t.season),
]);
