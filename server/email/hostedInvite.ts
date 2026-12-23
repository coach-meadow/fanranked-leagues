import { siteName } from "../../league-site/identity";
/**
 * The hosted league invite email: the same
 * facts as the invite page, in the house frame. Who invited you, the league
 * in one line, the commissioner's note, the dated steps (keepers, draft,
 * opening day), the team when the link is pinned to one, one button, the
 * plain link. Replies go to the commissioner.
 *
 * Three subjects: the first send, "Still open" for a resend from the setup
 * checklist, and "Draft in N days" for the automatic nudge (inviteNudge.ts).
 *
 * Unsubscribe (NOTIF-12): League Invites is a category nobody can turn off on its
 * own, so each copy names its address and carries the global unsubscribe link,
 * and sendHostedInvite skips an address on the suppression list.
 */
import { escapeHtml } from "@shared/escapeHtml";
import { layout } from "./layout";
import { fmtMoney } from "@shared/hosted/money";
import { KIND_NAME, type FunKind } from "@shared/hosted/funRules";
import type { InvitePreview } from "../hosted/invitePreview";
import { mustChooseTeam } from "@shared/hosted/join";
import { emailFooterLink } from "./address";
import { sendEmail, type SendEmailResult } from "./resend";
import { isSuppressed, type SqlDb } from "./unsubscribe";

export interface HostedInviteEmailInput {
  from: string;
  /** Where replies land. */
  replyTo: string | null;
  /** `openTeams`: where they hold players the invite link makes the joiner choose one, and the email says so. */
  preview: Pick<InvitePreview, "league" | "commissioner" | "steps" | "pinnedTeam" | "dues" | "rules" | "claimed" | "cap" | "draftKind"> & Partial<Pick<InvitePreview, "openTeams">>;
  /** The commissioner's note typed into the send form, or the pinned note. */
  note: string | null;
  url: string;
  variant?: "first" | "resend" | "nudge";
  /** For the nudge subject. */
  daysToDraft?: number | null;
  /** The address this copy goes to: the footer's unsubscribe link names it. Left out (a preview), no footer. */
  to?: string | null;
}

/** The footer for one invited address: why it came and the global unsubscribe link. Nothing without a signing secret (local dev). */
function inviteFooter(to: string | null | undefined, from: string, leagueName: string): { footer?: { text: string; unsubscribeUrl: string; unsubscribeLabel: string }; text: string } {
  if (!to) return { text: "" };
  let link: { url: string; label: string };
  try { link = emailFooterLink(to); } catch { return { text: "" }; }
  const why = `You're getting this because ${from} invited ${to} to ${leagueName} on ${siteName()}. Unsubscribing stops every email to this address.`;
  return { footer: { text: escapeHtml(why), unsubscribeUrl: link.url, unsubscribeLabel: link.label }, text: `\n\n--\n${why}\n${link.label}: ${link.url}` };
}

/** Send one invite copy (League Invites); an address on the suppression list is skipped and nothing is sent. */
export async function sendHostedInvite(db: SqlDb, msg: { to: string; subject: string; html: string; text: string; replyTo: string | null }): Promise<SendEmailResult | { id: null; skipped: "suppressed" }> {
  if (await isSuppressed(db, msg.to)) return { id: null, skipped: "suppressed" };
  return sendEmail({ ...msg, tags: [{ name: "kind", value: "league_invite" }], category: "league_invites" });
}


export function renderHostedInviteEmail(input: HostedInviteEmailInput): { subject: string; html: string; text: string } {
  const { preview: p, from } = input;
  const variant = input.variant ?? "first";
  const league = p.league;
  const isDyn = league.kind === "dynasty";
  const line = [isDyn ? `${league.typeLabel} league` : KIND_NAME[league.kind as FunKind] ?? league.kind, p.draftKind ? `${league.teamCount} teams` : null, league.mode === "postseason" ? `October ${league.seasonYear}` : `${league.seasonYear} season`, p.dues ? `${fmtMoney(p.dues.amount)} dues${p.dues.held ? `, ${p.dues.held.charAt(0).toLowerCase()}${p.dues.held.slice(1)}` : ""}` : "free to play"].filter(Boolean).join(" · ");
  const subject = variant === "nudge" && input.daysToDraft != null
    ? `${league.name} drafts in ${input.daysToDraft} day${input.daysToDraft === 1 ? "" : "s"}. Your seat is still open`
    : variant === "resend" ? `Still open: ${from} invited you to ${league.name} on ${siteName()}`
    : `${from} invited you to ${league.name} on ${siteName()}`;
  const seatsLeft = Math.max(0, p.cap - p.claimed);
  const dated = p.steps.filter((s) => s.key !== "seat");
  const pinned = p.pinnedTeam;
  // The open link in a league whose open teams hold players seats nobody until they choose a team.
  const afterSignIn = !pinned && mustChooseTeam(p.openTeams ?? []) ? "Free. Sign in with Google or an email code, then choose your team." : "Free. You land on your team.";

  const rows: string[] = [];
  rows.push(`<p style="margin:0 0 6px;font-size:15px;color:#6b7683;">${escapeHtml(from)} invited you to</p>`);
  rows.push(`<p style="margin:0 0 4px;font-size:30px;line-height:1.05;font-weight:bold;color:#13233a;">${escapeHtml(league.name)}</p>`);
  rows.push(`<p style="margin:0 0 18px;font-size:15px;color:#6b7683;">${escapeHtml(line)}${p.draftKind ? ` · ${seatsLeft === 0 ? "full" : `${seatsLeft} seat${seatsLeft === 1 ? "" : "s"} left`}` : ""}</p>`);
  if (input.note) rows.push(`<p style="margin:0 0 18px;padding:10px 14px;border-left:3px solid #1c3354;background:#f4f6f9;font-size:16px;">&ldquo;${escapeHtml(input.note)}&rdquo;<br><span style="font-size:13px;color:#6b7683;">${escapeHtml(from)}</span></p>`);
  if (pinned) rows.push(`<p style="margin:0 0 18px;"><b>Your team: ${escapeHtml(pinned.name)}.</b> ${pinned.rosterCount > 0 ? `${pinned.rosterCount} players are already on it${pinned.keepers ? `, ${pinned.keepers} flagged as keepers` : ""}. ` : ""}You keep the name and the roster.</p>`);
  if (dated.length) {
    rows.push(`<p style="margin:0 0 6px;font-size:13px;font-weight:bold;color:#6b7683;">What Happens Next</p>`);
    rows.push(`<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 18px;font-size:15px;">${dated.map((s) => `<tr><td style="padding:3px 0;vertical-align:top;"><b>${escapeHtml(s.title)}</b><br><span style="color:#6b7683;">${escapeHtml(s.detail)}</span></td></tr>`).join("")}</table>`);
  }
  rows.push(`<p style="margin:0 0 20px;"><a href="${escapeHtml(input.url)}" style="display:inline-block;background:#3f8a28;color:#ffffff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:bold;font-family:Arial,sans-serif;">${pinned ? `Take ${escapeHtml(pinned.name)}` : "Take your seat"}</a><br><span style="font-size:13px;color:#6b7683;">${afterSignIn}</span></p>`);
  rows.push(`<p style="margin:0;font-size:13px;color:#6b7683;">If the button does not work, copy this link into your browser:<br>${escapeHtml(input.url)}</p>`);

  const foot = inviteFooter(input.to, from, league.name);
  const html = layout({ bodyHtml: rows.join("\n  "), preheader: `${line}. ${dated[0] ? dated[0].title + "." : ""}`.trim(), footer: foot.footer });
  const text = [
    `${from} invited you to ${league.name}`, line, "",
    input.note ? `"${input.note}"\n` : null,
    pinned ? `Your team: ${pinned.name}. ${pinned.rosterCount > 0 ? `${pinned.rosterCount} players are already on it. ` : ""}You keep the name and the roster.\n` : null,
    ...dated.map((s) => `${s.title}. ${s.detail}`),
    "", `${pinned ? `Take ${pinned.name}` : "Take your seat"}: ${input.url}`, !pinned && mustChooseTeam(p.openTeams ?? []) ? afterSignIn : "Free. Sign in with Google or an email code.",
  ].filter((l): l is string => l != null).join("\n") + foot.text;
  return { subject, html, text };
}
