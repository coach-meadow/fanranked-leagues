/**
 * Cached trade page blocks (migration 0081, trade engine plan 3.2, PREPARED
 * NOT APPLIED). Use only after schemaProbe.tableExists says the table exists.
 */
import { pgTable, varchar, timestamp, jsonb, uuid, integer, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedTradeSnapshots = pgTable("hosted_trade_snapshots", {
  tradeId: uuid("trade_id").primaryKey(),
  leagueId: uuid("league_id").notNull(),
  version: integer("version").notNull().default(1),
  status: varchar("status", { length: 12 }).notNull(),
  computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
  blocks: jsonb("blocks").notNull().default(sql`'{}'::jsonb`),
}, (t) => [
  index("hosted_trade_snapshots_league_idx").on(t.leagueId),
]);
