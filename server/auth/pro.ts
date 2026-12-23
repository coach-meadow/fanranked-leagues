/**
 * THE Pro predicate, server side. Two forms of one rule:
 *
 *   - `userIsPro(userId)`: the single `users` lookup + `isAdFree()` that every
 *     TS-level gate used to inline (requirePro, userBoards, draftRoom,
 *     football, leagueLimit, leagues, projectionLab...), plus a live seat from
 *     Pro for the Whole League (billing/leagueProSeats.ts).
 *   - `hasProAccess(user)`: the FEATURE gate, `userIsPro` or a site admin.
 *     Every route that decides what a response contains calls this.
 *   - `proSqlWhere(alias)`: the same rule as a SQL boolean expression for
 *     audience queries and admin counts, which used to carry four mutually
 *     inconsistent hand-written `subscription_status in (...)` lists.
 *
 * The subscriber rule itself lives in `shared/models/auth.ts` (`isAdFree`): active or
 * trialing, plus past_due while `current_period_end` (for past_due rows, the
 * end of the 7-day grace) is still in the future. Canceled is never Pro. Change it there, then mirror it in `proSqlWhere` below; the test in
 * `pro.test.ts` pins the SQL text so the two cannot drift silently.
 *
 * `isAdFree` stays subscribers only: it reads a `users` row, and those columns
 * mirror Stripe. A seat is its own table, so a webhook can never wipe it.
 */
import { eq, sql } from "drizzle-orm";
import { isAdFree, users } from "@shared/schema";
import { db } from "../db";
import { isAdminEmail } from "../routes/middleware";

/**
 * Pro a person holds without a subscription of their own: a seat from Pro for the Whole League, plugged in at boot
 * (server/routes/index.ts), so the league code runs without that feature. Unplugged, only a subscriber has Pro.
 */
let heldElsewhere: ((userId: string) => Promise<boolean>) | null = null;
export function setProHeldElsewhere(fn: ((userId: string) => Promise<boolean>) | null): void { heldElsewhere = fn; }

/**
 * Does this person have Pro: a paying (or trialing / in-grace) subscriber, or
 * a manager whose commissioner bought them a seat? One `users` read + the
 * shared rule, then the seat for anyone it leaves out. Unknown/missing user
 * is not Pro. Feature gates use `hasProAccess` below.
 */
export async function userIsPro(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;
  const [u] = await db
    .select({
      subscriptionStatus: users.subscriptionStatus,
      currentPeriodEnd: users.currentPeriodEnd,
    })
    .from(users)
    .where(eq(users.id, userId));
  if (isAdFree(u)) return true;
  return heldElsewhere ? heldElsewhere(userId) : false;
}

/**
 * May this user use Pro features? Anyone with Pro (`userIsPro`) or a site admin
 * (ADMIN_EMAILS, the list requireAdmin reads). Admin counts
 * as Pro everywhere a feature is gated. It does not make an admin a
 * subscriber: billing, ads and subscriber counts still read `isAdFree`.
 *
 * Pass `req.user`. Under admin "view as user" (X-Admin-View-As on a GET) the
 * auth middleware has already swapped `req.user` to the viewed member, so
 * this answers for that member and an admin viewing a free user sees the
 * free experience. Admin is checked first, so it costs no DB read.
 * `isSubscriber` is injectable for tests.
 */
export async function hasProAccess(
  user: { id?: string | null; email?: string | null } | null | undefined,
  isSubscriber: (userId: string) => Promise<boolean> = userIsPro,
): Promise<boolean> {
  if (!user?.id) return false;
  if (isAdminEmail(user.email)) return true;
  return isSubscriber(user.id);
}

/**
 * `hasProAccess` for a read that offers admins the free preview. A site admin always has Pro access, so without this
 * an admin could never see what a free member gets: `?asFree=1` from an admin answers as free. From anyone else the
 * param changes nothing (a free member is trimmed anyway, a subscriber keeps Pro). The client sends it while the
 * admin "view as free" preview is on (useAdminAdView, client/src/hooks/use-subscription.ts). Pass the raw query value.
 */
export async function proAccessFor(
  user: { id?: string | null; email?: string | null } | null | undefined,
  asFree: unknown,
  isSubscriber: (userId: string) => Promise<boolean> = userIsPro,
): Promise<boolean> {
  if (asFree === "1" && isAdminEmail(user?.email)) return false;
  return hasProAccess(user, isSubscriber);
}

/**
 * Cache headers for a response whose body depends on the caller's Pro access
 * when the free and Pro answers share a URL. A shared cache keys on the URL
 * alone (Cloudflare served an anonymous, watermarked share card to a Pro
 * member's authenticated fetch on Aug 16, see og.routes.ts), so:
 *   - a signed-in request (it carries an Authorization header) is never
 *     publicly cached: "private, no-store";
 *   - neither is a request that asked for the Pro variant (`proVariantAsked`,
 *     e.g. `?full=1`), so the free answer never lands at the Pro URL;
 *   - an anonymous request keeps the route's own public value (null = send
 *     no header, as before), plus `Vary: Authorization` so a shared cache
 *     that honours Vary never serves that anonymous copy to an
 *     authenticated request.
 * Returns the headers to set (`res.set(...)`); empty = set nothing.
 */
export function tierCacheHeaders(opts: {
  signedIn: boolean;
  anonymousValue: string | null;
  proVariantAsked?: boolean;
}): Record<string, string> {
  if (opts.signedIn || opts.proVariantAsked) return { "Cache-Control": "private, no-store" };
  if (opts.anonymousValue == null) return {};
  return { "Cache-Control": opts.anonymousValue, Vary: "Authorization" };
}

/**
 * Set `tierCacheHeaders` on a response. Vary is appended (`res.vary`), never
 * overwritten, so a Vary another layer already set (CORS, compression) stays.
 */
export function applyTierCache(
  res: { set(field: string, value: string): unknown; vary(field: string): unknown },
  opts: Parameters<typeof tierCacheHeaders>[0],
): void {
  for (const [field, value] of Object.entries(tierCacheHeaders(opts))) {
    if (field === "Vary") res.vary(value);
    else res.set(field, value);
  }
}

/**
 * SQL boolean expression equivalent to `userIsPro` for a `users` row: the
 * `isAdFree` rule or a live seat. It needs migration 0121, so that file is
 * applied before the code that reads it merges.
 * `alias` is the table alias in the enclosing query ("u" -> `u.subscription_status`);
 * pass "" when the columns are unqualified. Never yields NULL (coalesce on
 * status, explicit `is not null` on the period end), so `not (...)` is a
 * safe "free / non-Pro" filter too.
 */
export function proSqlWhere(alias: string = "u"): string {
  const p = alias ? `${alias}.` : "";
  const status = `coalesce(${p}subscription_status, '')`;
  // The subquery has its own id column, so a bare `id` would match itself: name the users row even with no alias.
  const userId = `${alias || "users"}.id`;
  return (
    `(${status} in ('active', 'trialing')` +
    ` or (${status} = 'past_due'` +
    ` and ${p}current_period_end is not null and ${p}current_period_end > now())` +
    ` or exists (select 1 from league_pro_seats lps where lps.user_id = ${userId}` +
    ` and lps.revoked_at is null and lps.ends_at > now()))`
  );
}

/** Same expression as a Drizzle `sql` fragment for query-builder call sites. */
export function proSql(alias: string = "u") {
  return sql.raw(proSqlWhere(alias));
}

/**
 * SQL: the `users` row `alias` has ever had a Pro subscription of its own, ended or not. For counting purchases, never
 * a gate: a canceled member counts here and has no Pro. `users` holds no start date, so someone who subscribed before
 * the event being measured counts too; Welcome Week leaves those members out when it enrolls (`emailProMembers` off).
 */
export const boughtProSql = (alias: string = "u") =>
  sql.raw(`coalesce(${alias}.subscription_status, '') in ('active', 'trialing', 'past_due', 'canceled')`);
