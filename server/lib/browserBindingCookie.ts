import crypto from "crypto";

/**
 * Binds an OAuth round trip to the browser that started it (Yahoo since
 * Sep 2026, Discord account link since Oct 3 2026).
 *
 * The start route sets a short-lived httpOnly cookie holding a hash of a
 * secret that also rides in the OAuth `state`; the callback only proceeds
 * when that cookie is present and matches. Without it, someone could start
 * the flow, hand the provider link to another person, and have that person's
 * provider account attached to the starter's FanRanked account.
 */

/** The cookie carries a hash of the secret, never the secret itself. */
export function bindingCookieValue(secret: string): string {
  return crypto.createHash("sha256").update(secret).digest("hex");
}

/** True when `cookieHeader` holds `cookieName` set to the hash of `secret`. */
export function bindingCookieMatches(cookieHeader: string | undefined, cookieName: string, secret: string | null | undefined): boolean {
  if (!cookieHeader || !secret) return false;
  const pair = cookieHeader.split(";").map((c) => c.trim()).find((c) => c.startsWith(`${cookieName}=`));
  if (!pair) return false;
  let raw: string;
  try {
    raw = decodeURIComponent(pair.slice(cookieName.length + 1));
  } catch {
    return false;
  }
  const got = Buffer.from(raw, "utf8");
  const want = Buffer.from(bindingCookieValue(secret), "utf8");
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
