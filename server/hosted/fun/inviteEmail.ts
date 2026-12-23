import { siteAddress } from "../../../league-site/identity";
/**
 * Invite by email: the commissioner names addresses, each gets the invite page's facts
 * in the house frame with the league's join link, and replies go to the commissioner. Moved out of
 * POST /api/hosted/leagues/:id/fun/invite/email so the iPhone app's invite route sends the same email.
 */
import { and, eq } from "drizzle-orm";
import { users } from "@shared/schema";
import { hostedFranchises } from "../../../shared/models/hostedLeagues";
import { DraftEngineError } from "../core/errors";
import { renderHostedInviteEmail, sendHostedInvite } from "../../email/hostedInvite";
import { invitePreview, type InvitePreview } from "../invitePreview";
import type { HostedDb } from "../core/db";
import { assertChatClean } from "../chatSafetyError";
import { joinUrl, recordInvites } from "./commish";

type League = Parameters<typeof recordInvites>[1];

/** The refusal for an emailed invite with no team in a league that fills by claim link only. */
export const CLAIM_ONLY_INVITE_REFUSAL = "This league fills by each team's own claim link. Pick the team this invite is for.";

/** How long a note on an emailed invite may run. */
export const INVITE_NOTE_MAX = 400;
/** The note as the email carries it: trimmed, and cut to INVITE_NOTE_MAX. */
export const inviteNoteText = (note: string | null | undefined) => String(note ?? "").trim().slice(0, INVITE_NOTE_MAX);

/**
 * The link an emailed invite carries and the facts it shows: the league's invite link, or, when the commissioner names
 * an open team, that team's claim link, so the email says "Your team: Wisco Rattlers" and its button "Take Wisco
 * Rattlers". A team that has
 * a manager, or is not in this league, is refused before anything is sent.
 */
export async function inviteLinkFor(db: HostedDb, league: League, franchiseId?: string | null): Promise<{ url: string; preview: InvitePreview }> {
  // A league that fills by claim link only (Open Join off, as an import with rosters starts, join.withImportedJoinDefaults)
  // seats nobody from the invite link, so an emailed invite must name the team it is for.
  if (!franchiseId && (league as any).settings?.membership?.openJoin === false) throw new DraftEngineError("bad_state", CLAIM_ONLY_INVITE_REFUSAL);
  if (!franchiseId) return { url: joinUrl(league), preview: await invitePreview(db, league as any, {}) };
  const [team] = await (db as any).select({ userId: hostedFranchises.userId, claimToken: hostedFranchises.claimToken }).from(hostedFranchises)
    .where(and(eq(hostedFranchises.id, String(franchiseId)), eq(hostedFranchises.leagueId, (league as any).id))).limit(1);
  if (!team) throw new DraftEngineError("not_found", "That team is not in this league");
  if (team.userId || !team.claimToken) throw new DraftEngineError("bad_state", "That team already has a manager. Pick an open team.");
  return { url: `${siteAddress()}/leagues/claim/${team.claimToken}`, preview: await invitePreview(db, league as any, { claimToken: team.claimToken }) };
}

/**
 * Refuses a note the league chat's word filter catches (422 chat_refused), then records the invites and emails each address. One failed email does not stop the rest.
 * `sent` counts the emails that went out, `attempted` the addresses tried.
 */
export async function emailInvites(db: HostedDb, league: League, actorUserId: string, input: { emails: string[]; note: string; resend: boolean; /** One open team's claim link instead of the invite link (inviteLinkFor). */ franchiseId?: string | null }): Promise<{ sent: number; attempted: number }> {
  const note = inviteNoteText(input.note);
  // The note goes out under the commissioner's name: the league chat's word filter refuses it before anything is recorded or sent.
  assertChatClean(note);
  // The named team is checked before the invites are recorded, so a refused team sends and records nothing.
  // Invite redesign: the email carries the same facts as the invite page, in the house frame; replies go to the commissioner.
  const { url, preview } = await inviteLinkFor(db, league, input.franchiseId);
  const clean = await recordInvites(db, league, actorUserId, input.emails);
  const [host] = await (db as any).select({ name: users.firstName, email: users.email }).from(users).where(eq(users.id, actorUserId));
  const from = preview.commissioner.name || host?.name || host?.email || "Your commissioner";
  let sent = 0;
  for (const to of clean) {
    // NOTIF-12: each copy carries its address's unsubscribe link; a suppressed address gets nothing.
    const msg = renderHostedInviteEmail({ from, replyTo: host?.email ?? null, preview, note: note || (league.settings as any)?.note?.body || null, url, variant: input.resend ? "resend" : "first", to });
    try {
      const r = await sendHostedInvite(db as any, { to, subject: msg.subject, text: msg.text, html: msg.html, replyTo: host?.email ?? null });
      if (!r.skipped) sent++;
    } catch (e) { console.warn("[hosted-fun] invite email failed:", to, e); }
  }
  return { sent, attempted: clean.length };
}
