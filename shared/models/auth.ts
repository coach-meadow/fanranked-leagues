import { sql } from "drizzle-orm";
import { pgTable, timestamp, varchar } from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  email: varchar("email").unique(),
  firstName: varchar("first_name"),
  lastName: varchar("last_name"),
  profileImageUrl: varchar("profile_image_url"),
  // Public handle for User Boards. Nullable until
  // claimed — most existing rows predate usernames and nothing forces a claim.
  // Lowercase, url-safe (^[a-z0-9_]{3,30}$, enforced in userProfile.routes.ts),
  // globally unique so /u/:username resolves unambiguously.
  username: varchar("username", { length: 30 }).unique(),
  displayName: varchar("display_name", { length: 50 }),
  bio: varchar("bio", { length: 200 }),
  // Set the first time `username` is CHANGED after its initial claim — the
  // claim itself (null -> first value) leaves this null. Its presence is what
  // the one-rename rule checks: null = one change still available.
  usernameChangedAt: timestamp("username_changed_at"),
  // Stripe "FanRanked Supporter" (ad-free) subscription. All nullable: a row with
  // no Stripe customer is simply a free user. Source of truth is Stripe; these
  // columns are a webhook-synced cache so we can gate ads without a Stripe call
  // on every request. See server/routes/billing.routes.ts.
  stripeCustomerId: varchar("stripe_customer_id"),
  subscriptionStatus: varchar("subscription_status"), // active | trialing | past_due | canceled | null
  subscriptionPriceId: varchar("subscription_price_id"),
  currentPeriodEnd: timestamp("current_period_end"),
  /** Touched (at most per-request, via the auth upsert) on any
   *  authenticated API call — the DAU/WAU + retention-cohort signal. */
  lastActiveAt: timestamp("last_active_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type UpsertUser = typeof users.$inferInsert;
export type User = typeof users.$inferSelect;

/** Days a member whose renewal payment failed keeps Pro. */
export const PAST_DUE_GRACE_DAYS = 7;

/**
 * Whether a user has the ad-free supporter benefit right now:
 *   - `active` / `trialing`: yes. A sub set to cancel at period end stays
 *     `active` in Stripe until that date, so it keeps Pro to the end.
 *   - `past_due` (a renewal payment failed): yes while `currentPeriodEnd` is
 *     in the future. For past_due rows the billing sync writes the END OF THE
 *     7-DAY GRACE into that column (failed renewal + PAST_DUE_GRACE_DAYS), not
 *     Stripe's rolled-forward period end (server/billing/entitlement.ts,
 *     entitlementFields).
 *   - `canceled`: no. Stripe only reaches `canceled` when access should end
 *     (the scheduled end date arrived, an immediate cancel or refund, or
 *     retries ran out), even though the row still carries the old period end.
 *   - anything else (`unpaid`, `incomplete`, `paused`, null): no.
 * Pure function so client and server agree. Mirrored in SQL by `proSqlWhere`
 * (server/auth/pro.ts) and in server/leagueEconomics (economics.ts,
 * snapshot.ts); change all of them together.
 */
export function isAdFree(
  user:
    | Pick<User, "subscriptionStatus" | "currentPeriodEnd">
    | null
    | undefined,
): boolean {
  if (!user) return false;
  return isAdFreeAt(user.subscriptionStatus, user.currentPeriodEnd, new Date());
}

/** `isAdFree` as of a given moment (league economics snapshots read past days). */
export function isAdFreeAt(
  status: string | null | undefined,
  currentPeriodEnd: Date | string | null | undefined,
  at: Date,
): boolean {
  if (status === "active" || status === "trialing") return true;
  if (status === "past_due" && currentPeriodEnd) {
    return new Date(currentPeriodEnd).getTime() > at.getTime();
  }
  return false;
}
