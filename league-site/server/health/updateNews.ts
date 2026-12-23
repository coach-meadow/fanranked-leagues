/** Telling the site's owner about a new version by email, once each, and the two choices beside the version in Site Health. */
import { escapeHtml } from "../../../shared/escapeHtml";
import { HOW_TO_UPDATE } from "../../../shared/hosted/siteSource";
import { layout } from "../../../server/email/layout";
import { sendEmail } from "../../../server/email/resend";
import { siteName } from "../../identity";
import { AccountError } from "../accounts/accounts";
import { saveSiteSettings, sendsEmail, siteSettings } from "../settings";
import { newerVersion } from "./updates";
import { SITE_VERSION } from "./version";

/** Answers the version it told them about, or null. */
export async function emailUpdateNews(ours = SITE_VERSION.number): Promise<string | null> {
  const { adminEmails, choices } = siteSettings();
  if (!sendsEmail() || choices.noUpdateEmail || !adminEmails.length) return null;
  const newer = await newerVersion(ours);
  if (!newer || newer.number === choices.updateTold) return null;
  const site = siteName(), said = `Version ${newer.number} of the software ${site} runs on is out. You have ${ours}.`;
  const stop = `To stop these emails, open Site Health on your site.`;
  await sendEmail({
    category: "account", to: adminEmails, subject: `Version ${newer.number} is out for ${site}`, idempotencyKey: `new-version-${newer.number}-${adminEmails[0]}`,
    text: `${said}\n\nWhat changed: ${newer.url}\nHow to update: ${HOW_TO_UPDATE}\n\n${stop}`,
    html: layout({ bodyHtml: `<p>${escapeHtml(said)}</p>\n  <p><a href="${escapeHtml(newer.url)}">What changed</a></p>\n  <p><a href="${HOW_TO_UPDATE}">How to update</a></p>\n  <p>${stop}</p>` }),
  });
  await saveSiteSettings({ choices: { updateTold: newer.number } });
  return newer.number;
}

/** `sourceUrl`: empty or null goes back to the project's own. */
export async function saveVersionChoices({ sourceUrl, updateEmail }: { sourceUrl?: unknown; updateEmail?: unknown }): Promise<{ ok: true }> {
  const link = typeof sourceUrl === "string" ? sourceUrl.trim() : null;
  if (link && !(link.length <= 300 && URL.canParse(link) && new URL(link).protocol === "https:")) throw new AccountError("Use the full address of your code, starting with https://.");
  await saveSiteSettings({ choices: { ...(sourceUrl !== undefined && { sourceUrl: link || null }), ...(typeof updateEmail === "boolean" && { noUpdateEmail: !updateEmail }) } });
  return { ok: true };
}
