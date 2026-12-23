/**
 * Activity session (integration phase 4, Sep 22 2026). Inside Discord's
 * iframe the site cannot reach Supabase Auth (Discord's proxy blocks outside
 * hosts), so a member who has linked their Discord gets a short-lived signed
 * token instead: "fra1.<payload>.<sig>", HMAC over {u: userId, d: discordId,
 * t: issued, x: expires}. server/auth/middleware.ts accepts it as a bearer
 * and sets req.user exactly as it would for a Supabase JWT. Twelve hours,
 * then the Activity re-authorizes silently.
 */
import { signingKey } from "./link";
import { signJson, verifyJson } from "../lib/signedToken";

export const ACTIVITY_PREFIX = "fra1.";
const TTL_MS = 12 * 3600_000;

export function mintActivityToken(userId: string, discordUserId: string, now = Date.now(), env?: NodeJS.ProcessEnv): string {
  return `${ACTIVITY_PREFIX}${signJson({ u: userId, d: discordUserId, t: now, x: now + TTL_MS }, signingKey(env), "activity")}`;
}

export function isActivityToken(token: string): boolean { return token.startsWith(ACTIVITY_PREFIX); }

export function verifyActivityToken(token: string, now = Date.now(), env?: NodeJS.ProcessEnv): { userId: string; discordUserId: string; expiresAt: number } | null {
  if (!isActivityToken(token)) return null;
  const j = verifyJson(token.slice(ACTIVITY_PREFIX.length), signingKey(env), "activity");
  if (!j || typeof j.u !== "string" || typeof j.d !== "string" || typeof j.x !== "number" || now > j.x) return null;
  return { userId: j.u, discordUserId: j.d, expiresAt: j.x };
}
