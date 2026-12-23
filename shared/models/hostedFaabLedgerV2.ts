/**
 * hosted_faab_ledger with the season column from migration 0077 (trade engine
 * plan 1.1, PREPARED NOT APPLIED). Same table as `hostedFaabLedger` in
 * hostedTransactions.ts; use this shape only after schemaProbe.columnExists
 * says the column is there, so a drizzle select never names a column the
 * database lacks.
 */
import { pgTable, varchar, numeric, timestamp, jsonb, uuid, integer, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedFaabLedgerV2 = pgTable("hosted_faab_ledger", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  franchiseId: uuid("franchise_id").notNull(),
  amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
  entryType: varchar("entry_type", { length: 12 }).notNull(),
  ref: jsonb("ref").notNull().default(sql`'{}'::jsonb`),
  /** The season the dollars belong to (0077). Null rows predate the column and count as the current season. */
  season: integer("season"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_faab_franchise_idx").on(t.leagueId, t.franchiseId),
]);
