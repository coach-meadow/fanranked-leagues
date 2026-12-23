import { sql } from "drizzle-orm";
import { pgTable, varchar, text, timestamp, index } from "drizzle-orm/pg-core";

/**
 * First-party email click log — one row per click on a tracked link in any
 * outgoing batch email. Written by GET /e/c (the signed redirect every
 * fanranked.com link in campaign/newsletter/dynasty emails is wrapped
 * through at send time); read by the admin Emails tab's click-through table.
 * Identity is user_id for account-keyed campaigns and email for
 * newsletter-only subscribers.
 */
export const emailClicks = pgTable("email_clicks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  campaignId: varchar("campaign_id", { length: 120 }).notNull(),
  userId: varchar("user_id"),
  email: text("email"),
  url: text("url").notNull(),
  userAgent: text("user_agent"),
  clickedAt: timestamp("clicked_at").defaultNow().notNull(),
}, (t) => [
  index("idx_email_clicks_campaign").on(t.campaignId, t.clickedAt),
  index("idx_email_clicks_user").on(t.userId),
]);

export type EmailClick = typeof emailClicks.$inferSelect;
