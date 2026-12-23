import { pgTable, varchar, integer, timestamp, date, index, primaryKey } from "drizzle-orm/pg-core";
import { users } from "./auth";

/**
 * Per-user daily activity rollup — the visit-history table behind the admin
 * user drill-down. One row per user x ET calendar day x site area, so a very
 * active user writes a handful of rows a day, not an event stream.
 *
 * Two writers, both via server/activity/tracker.ts's buffered upsert:
 *  - auth middleware: area '_site' on any authenticated request (the "they
 *    showed up today" signal, immune to which pages they visit)
 *  - page beacon (POST /api/activity/page): the client reports SPA route
 *    changes and the server buckets them into areas via areaForPath()
 *
 * Admin accounts and view-as (support mode) traffic are never recorded.
 */
export const userActivityDaily = pgTable("user_activity_daily", {
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** ET calendar day (site convention — matches the per-ET-day tool caches). */
  day: date("day").notNull(),
  area: varchar("area", { length: 40 }).notNull(),
  hits: integer("hits").notNull().default(0),
  lastSeenAt: timestamp("last_seen_at").defaultNow().notNull(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.day, t.area] }),
  index("idx_user_activity_daily_day").on(t.day),
]);

export type UserActivityDaily = typeof userActivityDaily.$inferSelect;
