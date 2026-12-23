import { siteAddress } from "../../league-site/identity";
/** What any email needs to know about an address: whether it is one, and its own unsubscribe link. */
import crypto from "crypto";
import type { OptionalEmailCategory } from "@shared/emailCategories";
import { requireEmailHmacKey } from "../config";
import { categoryFooterLink } from "./unsubscribe";

const SITE = `${siteAddress()}`;

/** The keyed hash behind every email link token. */
export function emailHmac(input: string): string {
  const key = requireEmailHmacKey();
  return crypto.createHmac("sha256", key).update(input).digest("hex").slice(0, 32);
}

/** Email-keyed unsubscribe token (newsletter subscribers may not be users). */
export const emailUnsubToken = (email: string) => emailHmac(`unsub-email:${email.toLowerCase()}`);
export const emailUnsubUrl = (email: string) =>
  `${SITE}/unsubscribe?e=${encodeURIComponent(email)}&t=${emailUnsubToken(email)}`;

/** The email-keyed footer link: "Unsubscribe from <Category>" when the email has an optional category
 *  (shared/emailCategories.ts), else the global email-keyed link. */
export function emailFooterLink(email: string, category?: OptionalEmailCategory): { url: string; label: string } {
  return (category ? categoryFooterLink(email, category) : null) ?? { url: emailUnsubUrl(email), label: "Unsubscribe" };
}

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
/** The length first: the pattern backtracks on a long domain, so it only ever reads an address of a real size. */
export const isValidEmail = (e: string) => e.length <= 320 && EMAIL_RE.test(e);
