/**
 * A reset link by email, for someone who forgot their password, on a site that can send email. The one asking learns
 * nothing: the answer is the same, and sent before any of this runs, whether or not the address has an account.
 */
import { sql } from "drizzle-orm";
import { escapeHtml } from "../../../shared/escapeHtml";
import type { HostedDb } from "../../../server/hosted/core/db";
import { layout } from "../../../server/email/layout";
import { sendEmail } from "../../../server/email/resend";
import { siteName } from "../../identity";
import { EMAILED_LINK_HOURS, makeResetLink, resetUrl } from "./members";

const HOUR = 3_600_000;
/** Emails one address may be sent in an hour, however many people ask. */
const PER_ADDRESS = 3;
const sent = new Map<string, number[]>();
function mayEmail(email: string, now = Date.now()): boolean {
  for (const [a, times] of sent) if (times[times.length - 1] <= now - HOUR) sent.delete(a);
  const lately = (sent.get(email) ?? []).filter((t) => t > now - HOUR);
  if (lately.length >= PER_ADDRESS) return false;
  sent.set(email, [...lately, now]);
  return true;
}

/** `address` as it was typed. Answers whether an email went out, for the log and tests alone. */
export async function emailResetLink(db: HostedDb, address: unknown): Promise<boolean> {
  const email = typeof address === "string" ? address.trim().toLowerCase() : "";
  if (!email || email.length > 200) return false;
  const { rows: [person] } = (await db.execute(sql`select id, email from users where lower(email) = ${email} limit 1`)) as { rows: { id: string; email: string }[] };
  if (!person || !mayEmail(email)) return false;
  const { token } = await makeResetLink(db, person.id, { emailed: true });
  const url = resetUrl(token), site = siteName();
  const until = `The link works once, for the next ${EMAILED_LINK_HOURS === 1 ? "hour" : `${EMAILED_LINK_HOURS} hours`}.`;
  const ignore = "If you did not ask for this, ignore this email. Your password stays the same.";
  await sendEmail({
    category: "account", to: person.email, subject: `Reset your ${site} password`,
    text: `Choose a new password for ${site}:\n${url}\n\n${until}\n\n${ignore}`,
    html: layout({ bodyHtml: `<p>Choose a new password for ${escapeHtml(site)}:</p>\n  <p><a href="${escapeHtml(url)}">Choose a new password</a></p>\n  <p>${until}</p>\n  <p>${ignore}</p>` }),
  });
  return true;
}
