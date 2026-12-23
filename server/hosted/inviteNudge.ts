/**
 * Invite nudge: three days before a
 * scheduled draft in any draft format (dynasty, Playoff Draft, Long Ball;
 * WP10 10.7), anyone the commissioner emailed who has not taken a seat
 * gets the invite again with "drafts in 3 days" in the subject. The
 * commissioner turns it off with settings.membership.nudge = false.
 *
 co-managers count as seated; someone who left or was removed since their last invite is
 * skipped (a fresh invite from the commissioner asks them again); and a league whose invite link seats nobody now
 * (full, claim links only, a draft under way) sends nothing.
 *
 * Runs from the lineup reminder tick (every 30 minutes). Recipients are not
 * users yet, so this sends email directly instead of through the outbox.
 */
import { and, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { hostedLeagues, hostedDrafts, hostedFranchises, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { users } from "../../shared/models/auth";
import type { HostedDb } from "./core/db";
import { pendingInvites } from "./leagueSetup";
import { invitePreview } from "./invitePreview";
import { renderHostedInviteEmail } from "../email/hostedInvite";
import { joinUrl } from "./fun/commish";
import { notDemoLeague } from "./demoLeagues";
import { attachCoManagers } from "./teamManagers";
import { teamManagerIds } from "../../shared/hosted/coManagers";

/** The window: drafts starting between 2.5 and 3.5 days out. */
const NUDGE_MIN_MS = 60 * 3_600_000;
const NUDGE_MAX_MS = 84 * 3_600_000;

/** The log rows that take someone out of a team, and who each one names. */
const GONE: Record<string, (r: { actorUserId: string | null; payload: any }) => unknown> = {
  member_left: (r) => r.actorUserId,
  co_manager_left: (r) => r.actorUserId,
  co_manager_removed: (r) => r.payload?.userId,
  manager_removed: (r) => r.payload?.userId,
  seat_opened: (r) => r.payload?.userId,
  team_opened: (r) => r.payload?.previousOwner,
};

/** Each address whose person left a team here or was taken out of one, with the latest time (ISO), from the league's log. */
async function goneSinceInvite(db: HostedDb, leagueId: string): Promise<Map<string, string>> {
  const rows = await (db as any).select({ actorUserId: hostedLeagueAudit.actorUserId, action: hostedLeagueAudit.action, payload: hostedLeagueAudit.payload, at: hostedLeagueAudit.createdAt })
    .from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, leagueId), inArray(hostedLeagueAudit.action, Object.keys(GONE))));
  const byUser = new Map<string, string>();
  for (const r of rows) {
    const who = GONE[r.action]?.(r);
    const at = r.at ? new Date(r.at).toISOString() : "";
    if (typeof who === "string" && who && at > (byUser.get(who) ?? "")) byUser.set(who, at);
  }
  const out = new Map<string, string>();
  if (!byUser.size) return out;
  const us = await (db as any).select({ id: users.id, email: users.email }).from(users).where(inArray(users.id, [...byUser.keys()])).catch(() => []);
  for (const u of us) if (u.email) out.set(String(u.email).toLowerCase(), byUser.get(u.id)!);
  return out;
}

export type NudgeSender = (msg: { to: string; subject: string; html: string; text: string; replyTo: string | null }) => Promise<unknown>;

export async function enqueueInviteNudges(db: HostedDb, nowMs: number, send: NudgeSender): Promise<{ sent: number }> {
  const d = db as any;
  const drafts = await d.select({ id: hostedDrafts.id, leagueId: hostedDrafts.leagueId, scheduledAt: hostedDrafts.scheduledAt }).from(hostedDrafts)
    .where(and(eq(hostedDrafts.status, "scheduled"), ne(hostedDrafts.mode, "offline"), gte(hostedDrafts.scheduledAt, new Date(nowMs + NUDGE_MIN_MS)), lte(hostedDrafts.scheduledAt, new Date(nowMs + NUDGE_MAX_MS)), notDemoLeague(hostedDrafts.leagueId)));
  if (drafts.length === 0) return { sent: 0 };
  const leagues = await d.select().from(hostedLeagues).where(inArray(hostedLeagues.id, drafts.map((x: any) => x.leagueId)));
  let sent = 0;
  for (const dr of drafts) {
    // Every draft format (WP10 10.7): a Playoff Draft or Long Ball league three days out nudges its invitees too.
    const league = leagues.find((l: any) => l.id === dr.leagueId);
    if (!league) continue;
    const s = (league.settings ?? {}) as any;
    if (s.membership?.nudge === false) continue;
    // Seated: every team's owner and its co-managers.
    const franchises = await attachCoManagers(db, await d.select({ id: hostedFranchises.id, userId: hostedFranchises.userId, leagueId: hostedFranchises.leagueId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id)), [league.id]);
    const seated = franchises.flatMap((f: any) => teamManagerIds(f)) as string[];
    const pending = (await pendingInvites(db, league.id, seated)).filter((p) => !p.claimed);
    if (pending.length === 0) continue;
    // Someone who left or was removed since their last invite is not asked back by a reminder.
    const gone = await goneSinceInvite(db, league.id);
    const done = await d.select({ payload: hostedLeagueAudit.payload }).from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "invite_nudged")));
    const already = new Set<string>();
    for (const r of done) if (r.payload?.draftId === dr.id) for (const e of (r.payload?.emails ?? []) as string[]) already.add(String(e).toLowerCase());
    const targets = pending.filter((p) => !(gone.get(p.email) && gone.get(p.email)! > p.at)).map((p) => p.email).filter((e) => !already.has(e));
    if (targets.length === 0) continue;
    const preview = await invitePreview(db, league, {});
    // The link has to seat someone: a full league, claim links only, or a draft under way sends nothing.
    if (!preview.joinable.ok) continue;
    const [cu] = await d.select({ firstName: users.firstName, email: users.email }).from(users).where(eq(users.id, league.commissionerUserId)).catch(() => [null]);
    const from = preview.commissioner.name;
    const days = Math.round((new Date(dr.scheduledAt).getTime() - nowMs) / 86_400_000);
    const delivered: string[] = [];
    for (const to of targets) {
      // Each copy carries its own address's unsubscribe link (NOTIF-12).
      const msg = renderHostedInviteEmail({ from, replyTo: cu?.email ?? null, preview, note: s.note?.body ?? null, url: joinUrl(league), variant: "nudge", daysToDraft: days, to });
      try { await send({ to, ...msg, replyTo: cu?.email ?? null }); delivered.push(to); sent++; }
      catch (e) { console.warn("[hosted-invite] nudge failed:", to, e); }
    }
    if (delivered.length) await d.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId: league.commissionerUserId, action: "invite_nudged", payload: { draftId: dr.id, emails: delivered, count: delivered.length } });
  }
  return { sent };
}
