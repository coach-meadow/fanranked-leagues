/**
 * hosted_chat_reports and hosted_user_blocks (migration 0118, PREPARED NOT APPLIED): what a member reported and who a
 * member blocked. Read and written only by server/hosted/chatSafety.ts, after its tableExists probe says both are there.
 */
import { pgTable, varchar, text, timestamp, uuid, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedChatReports = pgTable("hosted_chat_reports", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  reporterUserId: varchar("reporter_user_id", { length: 64 }).notNull(),
  reportedUserId: varchar("reported_user_id", { length: 64 }).notNull(),
  /** shared/hosted/chatSafety.ts REPORT_KINDS. */
  contentKind: varchar("content_kind", { length: 16 }).notNull(),
  contentId: uuid("content_id").notNull(),
  /** The words as reported: a removed message leaves nothing else to look back at. */
  contentText: text("content_text").notNull(),
  reason: varchar("reason", { length: 24 }).notNull(),
  note: varchar("note", { length: 500 }),
  /** open | removed | dismissed */
  status: varchar("status", { length: 12 }).notNull().default("open"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  resolvedBy: varchar("resolved_by", { length: 64 }),
}, (t) => [
  uniqueIndex("hosted_chat_reports_once_idx").on(t.reporterUserId, t.contentKind, t.contentId),
  index("hosted_chat_reports_status_idx").on(t.status, t.createdAt),
  index("hosted_chat_reports_content_idx").on(t.contentKind, t.contentId),
]);

export const hostedUserBlocks = pgTable("hosted_user_blocks", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  blockerUserId: varchar("blocker_user_id", { length: 64 }).notNull(),
  blockedUserId: varchar("blocked_user_id", { length: 64 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_user_blocks_pair_idx").on(t.blockerUserId, t.blockedUserId),
  index("hosted_user_blocks_blocked_idx").on(t.blockedUserId),
]);

export const CHAT_REPORTS_TABLE = "hosted_chat_reports";
export const USER_BLOCKS_TABLE = "hosted_user_blocks";
