/** Who this site's email comes from and the name it carries, in place of server/email/brand.ts: the owner's, never FanRanked's. */
import { escapeHtml } from "../../../shared/escapeHtml";
import { getAdminEmails } from "../../../server/routes/middleware";
import { siteAddress, siteHost, siteName } from "../../identity";

/** The owner is the first admin. */
const owner = (): string | null => getAdminEmails()[0] ?? null;

/** EMAIL_FROM as the owner saved it, with the site's name before a bare address. */
export function fromAddress(): string {
  const from = process.env.EMAIL_FROM;
  if (!from) throw new Error("EMAIL_FROM not configured");
  return from.includes("<") ? from : `"${siteName().replace(/["\\]/g, "")}" <${from}>`;
}
export const onlyAddress = fromAddress;
export const leagueFromAddress = fromAddress;
export const replyToAddress = owner;
export const reportsAddress = owner;
export const REPORTS_PAGE: string | null = null;
export function pushContact(): string {
  const email = owner();
  return email ? `mailto:${email}` : siteAddress();
}

export const wordmark = (): string => `<span style="font-family:Arial,sans-serif;font-weight:bold;font-size:20px;color:#1e3a5f;">${escapeHtml(siteName())}</span>`;
export const cardBrand = (): { html: string; url: string } => ({ html: escapeHtml(siteName()), url: siteHost() });
