/**
 * Show My Email to This League: who receives a member's email, and the read behind the Members card's
 * Email column. Off by default. The choice alone is kept, in the league settings at memberPrefs[userId].showEmail; the
 * address is read from the account each time and never copied into the league. Its own read, never part of the league
 * page's meta, so the sample league, share previews, the app's API and exports have nothing to leave out.
 * A member who leaves has no team here and a deleted account has no address, so neither shows.
 */
import { inArray } from "drizzle-orm";
import { users } from "../../shared/models/auth";
import { teamManagerIds } from "../../shared/hosted/coManagers";
import type { MemberEmailsPayload } from "../../shared/hosted/memberEmail";
import { hasSeat } from "./actingFranchise";
import { isSample } from "./leagueViewer";
import { setMemberPref } from "./leaguePage";
import type { Membership } from "./membership";
import type { HostedDb } from "./core/db";

type Reader = Pick<Membership, "league" | "franchises" | "owned" | "isCommissioner" | "viewer" | "viewAs">;

/** Whether this member turned their email on for this league. Anything but a stored true is off. */
export const showsEmail = (settings: unknown, userId: string): boolean =>
  (settings as { memberPrefs?: Record<string, { showEmail?: unknown }> } | null)?.memberPrefs?.[userId]?.showEmail === true;

/**
 * Who may read the emails: someone who runs a team or the league, signed in as themselves. Never a visitor to a public
 * league (a member there for reads only), the sample league or its viewers, or an admin standing in someone's seat.
 */
export const readsMemberEmails = (m: Reader): boolean => hasSeat(m) && !m.viewer && !m.viewAs && !isSample(m.league);

/** Each team's managers who turned theirs on, by user id: only people running a team here now. Pure. */
export function emailsToShow(m: Reader): Map<string, string[]> {
  if (!readsMemberEmails(m)) return new Map();
  return new Map(m.franchises.map((f) => [f.id, teamManagerIds(f).filter((id) => showsEmail(m.league.settings, id))] as [string, string[]]).filter(([, ids]) => ids.length > 0));
}

/** The Members card's Email column for this reader. */
export async function memberEmails(db: HostedDb, m: Reader, userId: string): Promise<MemberEmailsPayload> {
  if (!readsMemberEmails(m)) return { canShow: false, showing: null, emails: {} };
  const teams = emailsToShow(m);
  const ids = Array.from(new Set(Array.from(teams.values()).flat()));
  const rows = ids.length ? await db.select({ id: users.id, email: users.email }).from(users).where(inArray(users.id, ids)) : [];
  const byId = new Map(rows.map((r) => [r.id, r.email]));
  const emails: Record<string, string[]> = {};
  for (const [fid, managers] of Array.from(teams)) {
    const list = managers.map((id) => byId.get(id)).filter((e): e is string => !!e);
    if (list.length) emails[fid] = list;
  }
  return { canShow: true, showing: m.owned.length > 0 ? showsEmail(m.league.settings, userId) : null, emails };
}

/** Save the member's own choice for this league. Off removes it, so nothing is left behind. */
export async function setShowEmail(db: HostedDb, leagueId: string, userId: string, show: boolean): Promise<void> {
  await setMemberPref(db, leagueId, userId, "showEmail", show ? true : null);
}
