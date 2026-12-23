/**
 * settings_ask_log (migration 0123, PREPARED NOT APPLIED): every question the Ask box took, every change request it
 * tried to draft and every Describe Your League fill, with what happened to it. Read and written only by
 * server/hosted/settingsAskLog.ts, after its tableExists probe says the table is there.
 */
import { pgTable, varchar, text, timestamp, uuid, index } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const settingsAskLog = pgTable("settings_ask_log", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** shared/hosted/settingsAskLog.ts ASK_LOG_PLACES. */
  place: varchar("place", { length: 12 }).notNull(),
  /** League Settings and change requests only. */
  leagueId: uuid("league_id"),
  question: text("question").notNull(),
  /** shared/hosted/settingsAskLog.ts ASK_LOG_OUTCOMES. */
  outcome: varchar("outcome", { length: 16 }).notNull(),
  /** The answer shown, the drafted change, or why it failed. */
  answer: text("answer"),
  /** The settings the answer named: help or section keys, setting paths for a draft, answer fields for a fill. */
  settings: text("settings").array().notNull().default(sql`'{}'`),
}, (t) => [
  index("settings_ask_log_created_idx").on(t.createdAt.desc()),
  index("settings_ask_log_outcome_idx").on(t.outcome, t.createdAt.desc()),
]);

export const SETTINGS_ASK_LOG_TABLE = "settings_ask_log";
