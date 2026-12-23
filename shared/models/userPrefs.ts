import { pgTable, varchar, jsonb, timestamp } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { users } from "./auth";

/**
 * Per-user saved preferences, one row per user. `tradeDefaults` holds the
 * trade calculator's saved valuation model keyed by calculator, e.g.
 * { baseball_dynasty: { curve: "power", steep: 62, confidence: "balanced" } },
 * so new calculators (football, redraft) can save defaults without DDL.
 * `setupDraft` (migrations/0103, applied Oct 7 2026) is the signed-in commissioner's
 * unfinished Start a League setup, { state, savedAt }, `{ clearedAt }` once one was
 * finished or cleared, or null.
 */
export const userPrefs = pgTable("user_prefs", {
  userId: varchar("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  tradeDefaults: jsonb("trade_defaults").notNull().default(sql`'{}'::jsonb`),
  setupDraft: jsonb("setup_draft"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type DbUserPrefs = typeof userPrefs.$inferSelect;
