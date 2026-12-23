import { pgTable, varchar, text, timestamp } from "drizzle-orm/pg-core";

/**
 * First-touch signup attribution — one row per member, written once shortly
 * after signup and never updated. The client (client/src/lib/firstTouch.ts)
 * stashes document.referrer + UTM params + landing page in localStorage on a
 * visitor's very first pageview, then reports it to /api/attribution/signup
 * on the first authenticated load; the server keeps the row only while the
 * account is younger than 48 hours, so an existing member signing in on a
 * fresh device is never relabeled.
 *
 * first_seen_at is the visitor's first pageview, which can predate the
 * account by days (visited Monday, signed up Friday) — that gap is the
 * point: it's true first touch, not signup-session touch.
 *
 * Created by migrations/0042_signup_attributions.sql. Both the report
 * endpoint and the admin lookup guard reads/writes against the table
 * missing (42P01), so deploy order vs the migration is safe either way.
 */
export const signupAttributions = pgTable("signup_attributions", {
  userId: varchar("user_id").primaryKey(),
  referrer: text("referrer"),
  landingPage: text("landing_page"),
  utmSource: text("utm_source"),
  utmMedium: text("utm_medium"),
  utmCampaign: text("utm_campaign"),
  utmContent: text("utm_content"),
  utmTerm: text("utm_term"),
  firstSeenAt: timestamp("first_seen_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type DbSignupAttribution = typeof signupAttributions.$inferSelect;
