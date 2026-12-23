/**
 * TV draft board link: a private read-only link a commissioner opens on a TV that has no
 * FanRanked login. The key in the link is an HMAC of the draft id, so it works for exactly one draft, needs no
 * table, and never expires (the board shows nothing a league member could not already see in the room).
 *
 *   token = base64url(HMAC-SHA256(key, "draft-tv:" + draftId)), first 22 characters (132 bits)
 *
 * The key is the server's existing token-signing secret (requireEmailHmacKey: TOKEN_ENCRYPTION_KEY, else
 * STRIPE_WEBHOOK_SECRET); the "draft-tv:" prefix keeps these tokens apart from every other use of that key.
 * Pure: callers pass the key, so this module is testable without the server config.
 */
import crypto from "crypto";

export const DRAFT_TV_TOKEN_LENGTH = 22;

export function signDraftTv(draftId: string, key: string): string {
  if (!key) throw new Error("draft TV token needs a signing key");
  return crypto.createHmac("sha256", key).update(`draft-tv:${draftId}`).digest("base64url").slice(0, DRAFT_TV_TOKEN_LENGTH);
}

/** True when the token is this draft's, compared in constant time. */
export function verifyDraftTv(draftId: string, token: unknown, key: string): boolean {
  if (typeof token !== "string" || token.length !== DRAFT_TV_TOKEN_LENGTH || !key) return false;
  const want = Buffer.from(signDraftTv(draftId, key));
  const got = Buffer.from(token);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

/** The board's page path, key included. */
export function draftTvPath(draftId: string, key: string): string {
  return `/draft-tv/${encodeURIComponent(draftId)}?k=${signDraftTv(draftId, key)}`;
}
