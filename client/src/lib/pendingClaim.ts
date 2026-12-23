/**
 * A guest checkout waiting to be tied to an account. Someone who pays before signing in comes back from Stripe with a
 * claim, which the Go Pro page (pages/Supporter.tsx) keeps in localStorage under this key until a sign-in there
 * redeems it. While it waits, this browser has already paid for Pro: nothing on the site may offer to sell it Pro
 * again, or open checkout by itself. The header's Sign In and the Draft Kit page both ask here. No imports on
 * purpose: the header loads this on every page.
 */
const PENDING_CLAIM_KEY = "fr_pending_claim";

export function paidGuestClaimPending(): boolean {
  try {
    return !!globalThis.localStorage?.getItem(PENDING_CLAIM_KEY);
  } catch {
    return false; // storage blocked
  }
}
