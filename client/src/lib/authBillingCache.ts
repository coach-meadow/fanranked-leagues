/**
 * One cache entry per endpoint for the "who is this visitor" reads.
 *
 * Sep 26 2026: a single /leagues/sample/dynasty load fired /api/auth/user and
 * /api/billing/status six times each. The keys were already shared; the
 * duplicates came from every mounted useAuth() running its own Supabase
 * onAuthStateChange listener. Each listener's INITIAL_SESSION event
 * invalidated both queries, and invalidateQueries cancels an in-flight fetch
 * and starts a new one, so N mounted hooks meant N requests. The session now
 * lives in one module-level store (lib/authSession.ts) that invalidates only
 * when the signed-in identity actually changes.
 *
 * This file holds the keys and the pure decisions so they can be unit tested
 * without a Supabase client.
 */

/** ["/api/auth/user", identity]: identity is the Supabase user id or the Discord activity token. */
export const AUTH_USER_KEY = "/api/auth/user";
export const authUserKey = (identity: string | null | undefined) => [AUTH_USER_KEY, identity ?? null] as const;

/** Every useSubscription()/useAdFree() caller, Supporter's setQueryData and the tests share this key. */
export const BILLING_STATUS_KEY = ["/api/billing/status"] as const;

/** Freshness window for the auth and billing reads. Sign in/out and checkout invalidate explicitly. */
export const AUTH_BILLING_STALE_MS = 5 * 60 * 1000;

export interface BillingStatus {
  adFree: boolean;
  status: string | null;
  /** For a past_due member: the end of the 7-day grace, not a renewal date. */
  currentPeriodEnd: string | null;
  priceId: string | null;
  /** Set to end at currentPeriodEnd ("Ends on"). Signed-in answers only; absent = false. */
  cancelAtPeriodEnd?: boolean;
  /** Pro comes from a seat a commissioner bought, ending here. Null or absent for a subscriber and for a free member. */
  leagueProUntil?: string | null;
}

/**
 * What the server answers for a request with no Authorization header
 * (server/routes/billing.routes.ts: no req.user -> this exact body). The client
 * returns it without the round trip when there is no token to send.
 */
export const ANON_BILLING_STATUS: BillingStatus = Object.freeze({ adFree: false, status: null, currentPeriodEnd: null, priceId: null }) as BillingStatus;

/** Whether the last billing fetch went out signed in; undefined before the first one. */
let billingFetchedAuthed: boolean | undefined;
export function noteBillingFetch(authed: boolean): void { billingFetchedAuthed = authed; }
export function lastBillingFetchAuthed(): boolean | undefined { return billingFetchedAuthed; }

/**
 * Billing status for the current visitor. Skips the network entirely when
 * there is no token (the server would answer ANON_BILLING_STATUS anyway).
 */
export async function fetchBillingStatus(
  getHeaders: () => Promise<Record<string, string>>,
  fetchSigned: () => Promise<BillingStatus>,
): Promise<BillingStatus> {
  const headers = await getHeaders();
  if (!headers.Authorization) {
    noteBillingFetch(false);
    return { ...ANON_BILLING_STATUS };
  }
  noteBillingFetch(true);
  return fetchSigned();
}

/**
 * Whether any request has gone out without a token. Read once, when the
 * session first resolves: a returning visitor's queries normally wait for the
 * restored token (lib/queryClient.ts getAuthHeaders), so nothing went out
 * signed out and nothing needs refetching. If the restore was slow and
 * requests went out bare, the page holds signed-out answers to replace.
 */
let unauthedRequestSent = false;
export function noteRequestAuth(authed: boolean): void { if (!authed) unauthedRequestSent = true; }
export function anyUnauthedRequest(): boolean { return unauthedRequestSent; }

/**
 * What a session answer means for cached data.
 *
 * - "signedIn": a user arrived (from none or from another user). Every cached
 *   answer may differ for them, so refetch everything.
 * - "signedOut": a user left. Drop their data.
 * - "none": same identity, or the boot-time restore. `prev` undefined is the
 *   first answer since page load; a returning visitor's restored session is
 *   not a sign-in, unless requests already went out signed out (a slow
 *   restore, or the OAuth code exchange racing the first queries).
 */
export type IdentityChange = "none" | "signedIn" | "signedOut";
export function identityChange(
  prev: string | null | undefined,
  next: string | null,
  unauthedSent: boolean,
): IdentityChange {
  if (prev === next) return "none";
  if (next === null) return prev === undefined ? "none" : "signedOut";
  if (prev === undefined) return unauthedSent ? "signedIn" : "none";
  return "signedIn";
}

/**
 * Does an identity change require refetching billing?
 * `prev` undefined means the session had not resolved yet: the first answer is
 * not a change, unless billing already went out under the other identity (for
 * example a signed-out fetch that raced the OAuth code exchange).
 */
export function billingNeedsRefetch(
  prev: string | null | undefined,
  next: string | null,
  fetchedAuthed: boolean | undefined,
): boolean {
  if (prev === next) return false;
  if (prev === undefined) return fetchedAuthed !== undefined && fetchedAuthed !== (next !== null);
  return true;
}
