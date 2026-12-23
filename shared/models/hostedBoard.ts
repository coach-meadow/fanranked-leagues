/**
 * hosted_board_posts and hosted_board_votes (migration 0070, dynasty build
 * plan 7.1, PREPARED NOT APPLIED): the league message board and polls. Used
 * only after schemaProbe.tableExists says the tables are there.
 */
import { pgTable, varchar, text, boolean, integer, timestamp, jsonb, uuid, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedBoardPosts = pgTable("hosted_board_posts", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  leagueId: uuid("league_id").notNull(),
  /** null = a thread; else the thread this reply belongs to. */
  parentId: uuid("parent_id"),
  userId: varchar("user_id", { length: 64 }).notNull(),
  displayName: varchar("display_name", { length: 60 }),
  title: varchar("title", { length: 120 }),
  body: text("body").notNull(),
  pinned: boolean("pinned").notNull().default(false),
  /** { question, options: string[], multi: boolean, closesAt: string | null } */
  poll: jsonb("poll"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_board_league_idx").on(t.leagueId, t.createdAt),
  index("hosted_board_parent_idx").on(t.parentId),
]);

export const hostedBoardVotes = pgTable("hosted_board_votes", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  postId: uuid("post_id").notNull(),
  userId: varchar("user_id", { length: 64 }).notNull(),
  optionIdx: integer("option_idx").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("hosted_board_votes_idx").on(t.postId, t.userId, t.optionIdx),
]);

export const BOARD_TABLE = "hosted_board_posts";
