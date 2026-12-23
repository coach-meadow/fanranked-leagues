import { sql } from "drizzle-orm";
import { pgTable, varchar, integer, timestamp, text, primaryKey } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { users } from "./auth";

export const userRankings = pgTable("user_rankings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  playerId: varchar("player_id").notNull(),
  mode: varchar("mode", { length: 20 }).notNull(),
  rank: integer("rank").notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertUserRankingSchema = createInsertSchema(userRankings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertUserRanking = z.infer<typeof insertUserRankingSchema>;
export type UserRanking = typeof userRankings.$inferSelect;
