/** FanRanked Leagues Phase C — push tokens (migration 0038, PREPARED NOT APPLIED). */
import { pgTable, varchar, timestamp, uuid, index, text } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const hostedPushTokens = pgTable("hosted_push_tokens", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id", { length: 64 }).notNull(),
  platform: varchar("platform", { length: 10 }).notNull().default("ios"),
  token: varchar("token", { length: 255 }).notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_push_tokens_user_idx").on(t.userId),
]);

/** Web push subscriptions (migration 0073, hardening plan 4.2): one row per browser that opted in. */
export const hostedPushSubscriptions = pgTable("hosted_push_subscriptions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id", { length: 64 }).notNull(),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("hosted_push_subs_user_idx").on(t.userId),
]);
