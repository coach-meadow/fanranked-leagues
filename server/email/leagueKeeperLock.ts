/**
 * Keeper-lock notification emails (shared league access Phase 2, item 5):
 * (a) a reminder N days before the deadline, sent by the keeper-lock-reminder
 * job (server/jobs/keeperLockReminder.jobs.ts); (b) a "keepers are locked"
 * notice, sent by server/leagues/keeperNotify.ts (notifyKeepersLocked),
 * which the lock endpoint (shared league access item 2) wires in later.
 * Both share the house frame and a "Open Keepers & Cap" button; both are
 * best-effort, sent through the shared Resend client.
 */
import { escapeHtml } from "@shared/escapeHtml";
import { layout } from "./layout";
import { sendEmail } from "./resend";
import { categoryFooterLink } from "./unsubscribe";

function capUrl(siteUrl: string, leagueId: string): string {
  return `${siteUrl.replace(/\/+$/, "")}/leagues/${encodeURIComponent(leagueId)}/cap`;
}

function button(url: string, label: string): string {
  return `<p style="margin:0 0 20px;"><a href="${escapeHtml(url)}" style="display:inline-block;background:#1e6b3a;color:#ffffff;padding:11px 22px;border-radius:6px;text-decoration:none;font-weight:bold;font-family:Arial,sans-serif;">${escapeHtml(label)}</a></p>`;
}

function fallbackLine(url: string): string {
  return `<p style="margin:0;font-size:13px;color:#6b7683;">If the button does not work, copy this link into your browser:<br>${escapeHtml(url)}</p>`;
}

/** yyyy-mm-dd parsed and formatted as UTC so the printed date never shifts
 *  with the server's local timezone. */
function fmtDeadline(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/**
 * The League Notifications footer (shared/emailCategories.ts) for the address it goes to: the HTML footer and its
 * plain-text line. Nothing without an address or a signing secret (a preview, local dev).
 */
function leagueFooter(to: string | undefined, leagueName: string): { footer?: { text: string; unsubscribeUrl: string; unsubscribeLabel: string }; text: string } {
  const link = to ? categoryFooterLink(to, "league") : null;
  if (!link) return { text: "" };
  const why = `You're getting this because you have a team in ${leagueName}.`;
  return { footer: { text: escapeHtml(why), unsubscribeUrl: link.url, unsubscribeLabel: link.label }, text: `\n\n--\n${why}\n${link.label}: ${link.url}` };
}

// ─── (a) Reminder ────────────────────────────────────────────────────────────

export interface KeeperLockReminderBody {
  leagueName: string;
  leagueId: string;
  siteUrl: string;
  /** ISO yyyy-mm-dd, config.keepers.deadline. */
  deadline: string;
  /** 1, 2, or 3. */
  daysUntil: number;
}

/** `to`: the address it goes to, for the League Notifications footer link. */
export function renderKeeperLockReminderEmail(input: KeeperLockReminderBody & { to?: string }): { subject: string; html: string; text: string } {
  const dayWord = input.daysUntil === 1 ? "day" : "days";
  const subject = `Keeper lock in ${input.daysUntil} ${dayWord} for ${input.leagueName}`;
  const url = capUrl(input.siteUrl, input.leagueId);
  const deadlineLabel = fmtDeadline(input.deadline);
  const bodyLine = `Keepers lock on ${deadlineLabel} for ${input.leagueName}. Set your keepers before then.`;

  const foot = leagueFooter(input.to, input.leagueName);
  const html = layout({
    bodyHtml: [
      `<p style="margin:0 0 20px;">${escapeHtml(bodyLine)}</p>`,
      button(url, "Open Keepers & Cap"),
      fallbackLine(url),
    ].join("\n  "),
    footer: foot.footer,
  });
  const text = [bodyLine, "", `Open Keepers & Cap: ${url}`].join("\n\n") + foot.text;
  return { subject, html, text };
}

export interface SendKeeperLockReminderInput extends KeeperLockReminderBody {
  to: string;
}

export async function sendKeeperLockReminderEmail(input: SendKeeperLockReminderInput): Promise<{ id: string | null }> {
  const { subject, html, text } = renderKeeperLockReminderEmail(input);
  return sendEmail({
    to: input.to,
    subject,
    html,
    text,
    tags: [{ name: "kind", value: "keeper_lock_reminder" }],
    category: "league",
  });
}

// ─── (b) Locked notice ───────────────────────────────────────────────────────

export interface KeepersLockedBody {
  leagueName: string;
  leagueId: string;
  siteUrl: string;
}

/** `to`: the address it goes to, for the League Notifications footer link. */
export function renderKeepersLockedEmail(input: KeepersLockedBody & { to?: string }): { subject: string; html: string; text: string } {
  const subject = `Keepers are locked for ${input.leagueName}`;
  const url = capUrl(input.siteUrl, input.leagueId);
  const bodyLine = `The keeper book for ${input.leagueName} is final. If you need a change, ask your commissioner.`;

  const foot = leagueFooter(input.to, input.leagueName);
  const html = layout({
    bodyHtml: [
      `<p style="margin:0 0 20px;">${escapeHtml(bodyLine)}</p>`,
      button(url, "Open Keepers & Cap"),
      fallbackLine(url),
    ].join("\n  "),
    footer: foot.footer,
  });
  const text = [bodyLine, "", `Open Keepers & Cap: ${url}`].join("\n\n") + foot.text;
  return { subject, html, text };
}

export interface SendKeepersLockedInput extends KeepersLockedBody {
  to: string;
}

export async function sendKeepersLockedEmail(input: SendKeepersLockedInput): Promise<{ id: string | null }> {
  const { subject, html, text } = renderKeepersLockedEmail(input);
  return sendEmail({
    to: input.to,
    subject,
    html,
    text,
    tags: [{ name: "kind", value: "keepers_locked" }],
    category: "league",
  });
}
