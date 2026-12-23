/**
 * player_notes: short factual notes about a player written by Claude Haiku from
 * MLB Stats API data (migration 0104, server/news/playerNotes/). Admin review
 * only for now; nothing public reads this table. trigger_key is the dedupe key
 * (routine:<player>:<date> or event:<player_news id>), so a job re-run never
 * writes the same note twice.
 */
import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, text, date, timestamp, jsonb, numeric, uniqueIndex, index } from "drizzle-orm/pg-core";

/** routine = cadence slot, event = IL move / trade / start / big game, manual = written from the admin page. */
export const PLAYER_NOTE_TRIGGERS = ["routine", "event", "manual"] as const;
export type PlayerNoteTrigger = (typeof PLAYER_NOTE_TRIGGERS)[number];

export const PLAYER_NOTE_STATUSES = ["pending", "approved", "flagged"] as const;
export type PlayerNoteStatus = (typeof PLAYER_NOTE_STATUSES)[number];

export const playerNotes = pgTable("player_notes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId: varchar("player_id").notNull(),
  mlbamId: integer("mlbam_id").notNull(),
  noteDate: date("note_date").notNull(),
  trigger: varchar("trigger", { length: 20 }).notNull(),
  triggerKey: varchar("trigger_key", { length: 160 }).notNull(),
  triggerDetail: text("trigger_detail"),
  headline: text("headline").notNull(),
  body: text("body").notNull(),
  facts: jsonb("facts").notNull(),
  model: varchar("model", { length: 60 }).notNull(),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  costUsd: numeric("cost_usd", { precision: 10, scale: 6 }).notNull().default("0"),
  unknownNumbers: jsonb("unknown_numbers").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  styleProblems: jsonb("style_problems").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  rewrites: integer("rewrites").notNull().default(0),
  status: varchar("status", { length: 20 }).notNull().default("pending"),
  reviewNote: text("review_note"),
  reviewedBy: varchar("reviewed_by"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("player_notes_trigger_key_idx").on(t.triggerKey),
  index("player_notes_player_date_idx").on(t.playerId, t.noteDate),
  index("player_notes_created_idx").on(t.createdAt),
  index("player_notes_status_idx").on(t.status, t.createdAt),
]);

export type DbPlayerNote = typeof playerNotes.$inferSelect;
export type InsertPlayerNote = typeof playerNotes.$inferInsert;

/** One row as the admin review page reads it. */
export interface AdminPlayerNote {
  id: string;
  playerId: string;
  playerName: string;
  team: string | null;
  staffRank: number | null;
  noteDate: string;
  trigger: PlayerNoteTrigger | string;
  triggerDetail: string | null;
  headline: string;
  body: string;
  facts: unknown;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  unknownNumbers: string[];
  styleProblems: string[];
  rewrites: number;
  status: PlayerNoteStatus | string;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
}
