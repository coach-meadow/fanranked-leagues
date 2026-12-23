/**
 * FanRanked for Notion.
 * Every reader probes for the table first (server/notion/link.ts).
 */
import { pgTable, varchar, timestamp, text, jsonb, integer, primaryKey } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** One Notion workspace per FanRanked user. Tokens are encrypted at rest. */
export const notionConnections = pgTable("notion_connections", {
  userId: varchar("user_id", { length: 64 }).primaryKey(),
  workspaceId: varchar("workspace_id", { length: 64 }).notNull(),
  workspaceName: varchar("workspace_name", { length: 200 }),
  botId: varchar("bot_id", { length: 64 }).notNull(),
  accessToken: text("access_token").notNull(),
  refreshToken: text("refresh_token"),
  connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A board sent to Notion: its database and the row map that keeps refreshes in place. */
export const notionBoardExports = pgTable(
  "notion_board_exports",
  {
    userId: varchar("user_id", { length: 64 }).notNull(),
    board: varchar("board", { length: 16 }).notNull(),
    pageId: varchar("page_id", { length: 64 }).notNull(),
    databaseId: varchar("database_id", { length: 64 }),
    dataSourceId: varchar("data_source_id", { length: 64 }),
    databaseUrl: text("database_url"),
    status: varchar("status", { length: 16 }).notNull().default("idle"),
    done: integer("done").notNull().default(0),
    total: integer("total").notNull().default(0),
    lastError: text("last_error"),
    rows: jsonb("rows").$type<Record<string, [string, string]>>().notNull().default(sql`'{}'::jsonb`),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.board] })],
);
