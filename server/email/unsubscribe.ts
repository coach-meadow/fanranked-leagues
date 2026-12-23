import { siteAddress } from "../../league-site/identity";
/**
 * The email suppression list, the league-email unsubscribe token (WP10 10.4) and the per-category unsubscribe token
 *.
 *
 * `email_unsubscribes` is one list: a marketing unsubscribe (GET /unsubscribe, the newsletter), an admin mute and a
 * league-email unsubscribe all land here, and every sender (campaigns, the newsletter, the hosted notification
 * sender) skips the addresses on it. `addToSuppressionList` is the one write.
 *
 * League emails carry a one-click link and the List-Unsubscribe headers. Their token holds the user id and an HMAC
 * of it, signed with the server's existing email secret (requireEmailHmacKey), so the URL carries nothing else and
 * nothing in it can be guessed or edited.
 */
import crypto from "crypto";
import { sql, type SQL } from "drizzle-orm";
import { requireEmailHmacKey } from "../config";
import { categoryUnsubscribeLabel, isOptionalCategory, type OptionalEmailCategory } from "@shared/emailCategories";

const SITE = `${siteAddress()}`;

/** Any Drizzle handle that can run raw SQL (the app db or a pglite test db). */
export type SqlDb = { execute: (q: SQL) => Promise<any> };

/** Put an address on the suppression list. Idempotent: an address already there is left as it was. */
export async function addToSuppressionList(db: SqlDb, who: { email: string; userId?: string | null }): Promise<void> {
  const email = String(who.email ?? "").trim().toLowerCase();
  if (!email) return;
  if (who.userId) await db.execute(sql`insert into email_unsubscribes (email, user_id) values (${email}, ${who.userId}) on conflict (email) do nothing`);
  else await db.execute(sql`insert into email_unsubscribes (email) values (${email}) on conflict (email) do nothing`);
}

/** True when the address is on the suppression list ("Unsubscribe from all FanRanked email"). */
export async function isSuppressed(db: SqlDb, email: string): Promise<boolean> {
  const clean = String(email ?? "").trim().toLowerCase();
  if (!clean) return false;
  const r: any = await db.execute(sql`select 1 from email_unsubscribes where lower(email) = ${clean} limit 1`);
  return (r.rows ?? r ?? []).length > 0;
}

const signature = (userId: string) => crypto.createHmac("sha256", requireEmailHmacKey()).update(`league-unsub:${userId}`).digest("base64url").slice(0, 32);

/** `<base64url user id>.<signature>`. Throws when no signing secret is configured, like the marketing token. */
export function leagueUnsubscribeToken(userId: string): string {
  return `${Buffer.from(userId, "utf8").toString("base64url")}.${signature(userId)}`;
}

/** The user id a league unsubscribe token names, or null when the token is malformed or its signature is wrong. */
export function verifyLeagueUnsubscribeToken(token: unknown): string | null {
  const [id64, sig] = String(token ?? "").split(".");
  if (!id64 || !sig || !/^[A-Za-z0-9_-]+$/.test(id64) || !/^[A-Za-z0-9_-]+$/.test(sig)) return null;
  const userId = Buffer.from(id64, "base64url").toString("utf8");
  if (!userId || userId.length > 128) return null;
  const expected = signature(userId);
  if (expected.length !== sig.length) return null;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig)) ? userId : null;
}

/** The global-list link league emails carried before Oct 28 2026 (old emails in inboxes still use the route). */
export function leagueUnsubscribeUrl(userId: string): string {
  return `${SITE}/api/email/unsubscribe?token=${encodeURIComponent(leagueUnsubscribeToken(userId))}`;
}

/** RFC 8058 one-click headers: mail clients POST to the same URL with `List-Unsubscribe=One-Click`. */
export function listUnsubscribeHeaders(url: string): Record<string, string> {
  return { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
}

export type LeagueUnsubscribeResult = "unsubscribed" | "bad_token" | "no_user";

/**
 * Act on a league unsubscribe token: find the user's address and put it on the suppression list. The route answers
 * the same way to GET (the footer link) and POST (the one-click header).
 */
export async function unsubscribeByLeagueToken(db: SqlDb, token: unknown): Promise<LeagueUnsubscribeResult> {
  const userId = verifyLeagueUnsubscribeToken(token);
  if (!userId) return "bad_token";
  const r: any = await db.execute(sql`select email from users where id = ${userId}`);
  const email: string | undefined = (r.rows ?? r)?.[0]?.email;
  if (!email) return "no_user";
  await addToSuppressionList(db, { email, userId });
  return "unsubscribed";
}

// ── Per-category unsubscribe (shared/emailCategories.ts) ────────────────────

/**
 * A category email's token: `<base64url address>.<category>.<signature>`, an HMAC over both signed with the same email
 * secret. It names one address and the category its email was, and lets whoever holds it change that address's
 * switches and nothing else.
 */
const categorySignature = (email: string, category: string) =>
  crypto.createHmac("sha256", requireEmailHmacKey()).update(`category-unsub:${email}:${category}`).digest("base64url").slice(0, 32);

const cleanEmail = (email: string) => String(email ?? "").trim().toLowerCase();

/** Throws when no signing secret is configured, like the other tokens. */
export function categoryUnsubscribeToken(email: string, category: OptionalEmailCategory): string {
  const clean = cleanEmail(email);
  return `${Buffer.from(clean, "utf8").toString("base64url")}.${category}.${categorySignature(clean, category)}`;
}

/** The address and category a token names, or null when it is malformed, names no optional category, or its signature is wrong. */
export function verifyCategoryUnsubscribeToken(token: unknown): { email: string; category: OptionalEmailCategory } | null {
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3) return null;
  const [email64, category, sig] = parts;
  if (!/^[A-Za-z0-9_-]+$/.test(email64) || !/^[A-Za-z0-9_-]+$/.test(sig) || !isOptionalCategory(category)) return null;
  const email = Buffer.from(email64, "base64url").toString("utf8");
  if (!email || email.length > 320 || email !== cleanEmail(email) || !email.includes("@")) return null;
  const expected = categorySignature(email, category);
  if (expected.length !== sig.length) return null;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig)) ? { email, category } : null;
}

/** The footer link: the email settings page; `off=1` has it turn the token's category off first, then show every switch. */
export function categoryUnsubscribeUrl(email: string, category: OptionalEmailCategory): string {
  return `${SITE}/email/preferences?off=1&token=${encodeURIComponent(categoryUnsubscribeToken(email, category))}`;
}

/** The List-Unsubscribe header's URL: mail clients POST `List-Unsubscribe=One-Click` here (RFC 8058). */
export function categoryOneClickUrl(email: string, category: OptionalEmailCategory): string {
  return `${SITE}/api/email/category-unsubscribe?token=${encodeURIComponent(categoryUnsubscribeToken(email, category))}`;
}

/**
 * A category email's footer link, for layout() and the plain-text twin: "Unsubscribe from League Notifications" and its
 * URL. Null without a signing secret (local dev): the email then goes without the link, as league email always did.
 */
export function categoryFooterLink(email: string, category: OptionalEmailCategory): { url: string; label: string } | null {
  try {
    return { url: categoryUnsubscribeUrl(email, category), label: categoryUnsubscribeLabel(category) };
  } catch {
    return null;
  }
}
