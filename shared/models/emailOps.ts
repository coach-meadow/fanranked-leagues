import { sql } from "drizzle-orm";
import { pgTable, varchar, text, timestamp, uuid, integer, index, uniqueIndex, primaryKey } from "drizzle-orm/pg-core";

/**
 * Email/marketing operational tables that existed in prod but had no Drizzle
 * model (they were only reached through raw SQL). Modeled from the live
 * information_schema on 2026-08-15. Column names/types
 * mirror prod exactly; nothing here is a DDL change.
 *
 * - email_sends: one row per (campaign, user) send, the idempotency key for
 *   batch campaigns (server/routes/email.routes.ts, billing/checkoutRecovery,
 *   billing/winback, email/upgradeOffer, email/dynastyCommentary).
 * - email_unsubscribes: suppression list keyed by email (GET /unsubscribe).
 * - newsletter_subscribers: double-opt-in newsletter list (email/newsletter.ts).
 * - platform_waitlist: fantasy-platform waitlist form (routes/platform.routes.ts).
 *
 * Added later as new tables (never a column on one of the above): email_events (0057), email_category_optouts (0114).
 */

export const emailSends = pgTable(
  "email_sends",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    campaignId: text("campaign_id").notNull(),
    userId: varchar("user_id").notNull(),
    email: text("email").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    /** Resend's message id (migration 0057); joins to email_events. NULL for
     *  sends made before tracking shipped. */
    resendId: text("resend_id"),
  },
  (t) => [
    uniqueIndex("email_sends_campaign_id_user_id_key").on(t.campaignId, t.userId),
    index("email_sends_campaign_idx").on(t.campaignId),
    index("email_sends_resend_id_idx").on(t.resendId),
    // 0096: "anything sent to this user or address lately" audience checks.
    index("email_sends_user_sent_idx").on(t.userId, t.sentAt.desc()),
    index("email_sends_lower_email_sent_idx").on(sql`lower(${t.email})`, t.sentAt.desc()),
  ],
);

/**
 * Engagement events posted by Resend's webhook (server/email/resendEvents.ts):
 * email.delivered / opened / clicked / bounced / complained, keyed by the
 * message id. (resend_id, event, occurred_at) is unique so Svix redeliveries
 * are no-ops. Migration 0057.
 */
export const emailEvents = pgTable(
  "email_events",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    resendId: text("resend_id").notNull(),
    event: text("event").notNull(),
    email: text("email"),
    campaignId: text("campaign_id"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    link: text("link"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("email_events_resend_id_event_occurred_at_key").on(t.resendId, t.event, t.occurredAt),
    index("email_events_resend_id_idx").on(t.resendId),
    index("email_events_campaign_idx").on(t.campaignId),
  ],
);

export const emailUnsubscribes = pgTable("email_unsubscribes", {
  email: text("email").primaryKey(),
  userId: varchar("user_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Per-category opt-outs (migration 0114, a new table): one row per address per optional category in
 * shared/emailCategories.ts the person turned off. No row means on.
 */
export const emailCategoryOptouts = pgTable(
  "email_category_optouts",
  {
    email: text("email").notNull(),
    category: varchar("category", { length: 32 }).notNull(),
    userId: varchar("user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.email, t.category] }),
    index("email_category_optouts_user_idx").on(t.userId),
  ],
);

export const newsletterSubscribers = pgTable(
  "newsletter_subscribers",
  {
    email: varchar("email").primaryKey(),
    source: varchar("source").notNull().default("site"),
    userId: varchar("user_id"),
    confirmToken: varchar("confirm_token"),
    confirmedAt: timestamp("confirmed_at"),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (t) => [index("idx_newsletter_confirmed").on(t.confirmedAt)],
);

export const platformWaitlist = pgTable(
  "platform_waitlist",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    email: text("email").notNull(),
    role: text("role"),
    currentPlatform: text("current_platform"),
    leagueType: text("league_type"),
    teamCount: integer("team_count"),
    notes: text("notes"),
    userId: varchar("user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("platform_waitlist_email_key").on(t.email),
    index("platform_waitlist_created_idx").on(t.createdAt),
  ],
);

export type DbEmailSend = typeof emailSends.$inferSelect;
export type DbEmailEvent = typeof emailEvents.$inferSelect;
export type DbEmailUnsubscribe = typeof emailUnsubscribes.$inferSelect;
export type DbEmailCategoryOptout = typeof emailCategoryOptouts.$inferSelect;
export type DbNewsletterSubscriber = typeof newsletterSubscribers.$inferSelect;
export type DbPlatformWaitlist = typeof platformWaitlist.$inferSelect;
