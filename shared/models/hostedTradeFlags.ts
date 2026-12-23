/**
 * Trade flags (migration 0080, trade engine plan 5.1 and 5.2, PREPARED NOT
 * APPLIED): disputes from managers and collusion signals from the engine.
 * Use only after schemaProbe.tableExists says the table exists.
 */
import { pgTable, varchar, timestamp, uuid, text, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedTradeFlags = pgTable("hosted_trade_flags", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  tradeId: uuid("trade_id").notNull(),
  /** The manager who flagged (dispute); null for an engine signal. */
  franchiseId: uuid("franchise_id"),
  kind: varchar("kind", { length: 8 }).notNull(), // dispute | signal
  rule: varchar("rule", { length: 24 }),
  reason: text("reason").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_trade_flags_trade_idx").on(t.tradeId),
  index("hosted_trade_flags_league_idx").on(t.leagueId, t.createdAt),
]);
