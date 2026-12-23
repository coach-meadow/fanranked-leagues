/**
 * The pick clock's deadline and its notices, and what the clock knows of the team on it: open, on auto-draft, or its
 * manager out of the room.
 */
import { and, eq, inArray } from "drizzle-orm";
import { draftRoomPathFor } from "@shared/hosted/funRules";
import { hostedFranchises, hostedNotifications, type HostedDraft, hostedLeagues as hostedLeaguesForRules } from "../../shared/models/hostedLeagues";
import { isOpenFranchise } from "../../shared/hosted/join";
import { teamManagerIds } from "../../shared/hosted/coManagers";
import { teamTag } from "./actingFranchise";
import { SLOW_CLOCK_EMAIL, prefsOf, slowClockEmailWanted } from "./fun/notifyPrefs";
import { hasPushChannel } from "./webPush";
import { computePickDeadline, draftOptionsOf, autoDraftOf, picksForAbsent, clockSecondsForRound, firstUnfrozenAt, clockWarningAt } from "./draftMath";
import { attachCoManagers } from "./teamManagers";
import type { HostedDb } from "./core/db";

/** The deadline for a pick started now: its round's clock (or a handed-back remainder), minus every frozen minute. */
export function deadlineFor(draft: HostedDraft, nowMs: number, pickNo: number | null, clockSeconds?: number): Date {
  const teams = ((draft.draftOrder as string[]) ?? []).length || 1;
  const round = pickNo != null ? Math.ceil(pickNo / teams) : 1;
  const seconds = clockSeconds ?? clockSecondsForRound(draft.pickClockSeconds, draftOptionsOf(draft).roundClocks, round);
  return new Date(
    computePickDeadline(
      nowMs,
      seconds,
      draft.pauseStartMinutes,
      draft.pauseEndMinutes,
      draft.timezone,
      draftOptionsOf(draft).pauseDays ?? null,
    ),
  );
}

/** The notices a clock change replaces; every other pending draft notice is left alone. */
const CLOCK_NOTICE_TYPES = ["on_the_clock", "clock_warning", SLOW_CLOCK_EMAIL];

/** Drop a draft's pending clock notices (a new pick, the end of the draft, a pause), so no "your pick is almost up" lands late. */
export async function supersedeClockNotices(tx: HostedDb, draftId: string) {
  await tx
    .update(hostedNotifications)
    .set({ status: "superseded" })
    .where(and(
      eq(hostedNotifications.draftId, draftId),
      eq(hostedNotifications.status, "pending"),
      inArray(hostedNotifications.type, CLOCK_NOTICE_TYPES),
    ));
}

/** Queue the on-the-clock notice (+ a warning at 75% burn) for a franchise's
 *  manager, superseding any stale pending clock notifications for the draft. Inbox, push and Discord
 *  DM only: the sender never emails these kinds.
 */
export async function enqueueClockNotifications(
  tx: HostedDb,
  draft: HostedDraft,
  franchiseId: string,
  pickNo: number,
  deadline: Date,
  nowMs: number,
) {
  // Only the clock notices move on: a pending "draft starts soon" reminder or schedule notice stays queued.
  await supersedeClockNotices(tx, draft.id);
  const [franchise] = await tx
    .select()
    .from(hostedFranchises)
    .where(eq(hostedFranchises.id, franchiseId));
  if (!franchise?.userId) return; // unclaimed team: commissioner-managed, no ping
  const [league] = await tx.select({ kind: hostedLeaguesForRules.kind, settings: hostedLeaguesForRules.settings }).from(hostedLeaguesForRules).where(eq(hostedLeaguesForRules.id, draft.leagueId));
  // `kind` lets the sender's fast lane skip the push for a football manager already in the room (SC3).
  const payload = { ...(await teamTag(tx, draft.leagueId, franchise)), pickNo, franchiseId, deadline: deadline.toISOString(), leagueId: draft.leagueId, draftType: draft.type ?? null, kind: league?.kind ?? null,
    url: draftRoomPathFor({ kind: league?.kind }, draft.id) };
  // SD6: a clock that comes up inside the overnight pause or on a day off is frozen, so "You're on the clock" waits for
  // its first running minute, and the warning goes at three quarters of its clock time, not of the hours to the deadline.
  const freeze = [draft.pauseStartMinutes ?? null, draft.pauseEndMinutes ?? null, draft.timezone, draftOptionsOf(draft).pauseDays ?? null] as const;
  const upAt = new Date(firstUnfrozenAt(nowMs, ...freeze));
  // SC3: a slow draft also emails "You're on the clock", by default only to a member with no push channel. First the
  // football playoff draft, then a Best Ball room, and since Dec 11 2026 every slow draft: a hosted
  // league's slow startup draft whose managers had no push heard nothing when their two-hour clock came up.
  if (draft.mode === "slow" && slowClockEmailWanted(prefsOf(league?.settings, franchise.userId, league?.kind), await hasPushChannel(tx, franchise.userId))) {
    await tx.insert(hostedNotifications).values({ userId: franchise.userId, leagueId: draft.leagueId, draftId: draft.id, type: SLOW_CLOCK_EMAIL, payload, scheduledAt: upAt });
  }
  await tx.insert(hostedNotifications).values({
    userId: franchise.userId,
    leagueId: draft.leagueId,
    draftId: draft.id,
    type: "on_the_clock",
    payload,
    scheduledAt: upAt,
  });
  const warnAt = new Date(clockWarningAt(nowMs, deadline.getTime(), ...freeze));
  if (warnAt.getTime() > nowMs) {
    await tx.insert(hostedNotifications).values({
      userId: franchise.userId,
      leagueId: draft.leagueId,
      draftId: draft.id,
      type: "clock_warning",
      payload,
      scheduledAt: warnAt,
    });
  }
}

/**
 * How a team's clock runs when it is up: "phantom" (an open seat that drafts itself, picked at once), "auto" (on
 * auto-draft, the two-second countdown: by its switch, after a missed pick, or because it has no manager, autoDraftOf),
 * or null (the draft's own clock).
 */
export async function quickClockOf(tx: HostedDb, draft: HostedDraft, franchiseId: string): Promise<"phantom" | "auto" | null> {
  if (await isPhantomTeam(tx, draft, franchiseId)) return "phantom";
  if (draftOptionsOf(draft).autoDraft?.[franchiseId]) return "auto";
  const [f] = await tx.select({ id: hostedFranchises.id, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.id, franchiseId));
  return f && autoDraftOf(draft, f) ? "auto" : null;
}

/**
 * Is this team an open seat that drafts itself? Where open teams draft themselves (D2), any team with no manager as it
 * comes up. In a Playoff Draft or Long Ball draft with auto-drafted open seats, a team listed open at the start
 * (phantoms) while it still has no manager: a seat claimed mid-draft (a paused draft lets someone join) gets its clock.
 */
export async function isPhantomTeam(tx: HostedDb, draft: HostedDraft, franchiseId: string): Promise<boolean> {
  const o = draftOptionsOf(draft);
  if (o.autodraftOpenTeams) return teamIsOpen(tx, franchiseId);
  return (o.phantoms ?? []).includes(franchiseId) && (await teamIsOpen(tx, franchiseId));
}

/**
 * Who is in a draft's room (Pick at Once for Managers Not in the Room, Nov 17 2026): the user ids there now, or null
 * when the caller cannot say (the process just started and no room has reconnected yet). Set at boot by the routes from
 * the presence registry (draftPresence.ts roomRoll); tests set their own. Unset or null, nobody is ever read as away, so
 * every team gets its clock.
 */
export type DraftRoomPresence = (draftId: string) => ReadonlySet<string> | null;

let presenceHook: DraftRoomPresence | null = null;

/** Set at boot by the routes (tests set their own); null turns picking for absent managers off. */
export function setDraftRoomPresence(fn: DraftRoomPresence | null): void { presenceHook = fn; }

/**
 * Is the team coming on the clock picked for at once because none of its managers is in the room? Only in a draft that
 * asks for it (picksForAbsent: the option, a live clock, no skipped picks), only when presence is known, and only for a
 * team with a manager: an open team is on Auto-Draft by its own rule (autoDraftOf), or on the full clock when the
 * commissioner picks for it by hand. The owner or any co-manager in the room keeps the team's clock.
 */
export async function managersAway(tx: HostedDb, draft: HostedDraft, franchiseId: string): Promise<boolean> {
  if (!presenceHook || !picksForAbsent(draft)) return false;
  const here = presenceHook(draft.id);
  if (!here) return false;
  const [f] = await tx.select({ id: hostedFranchises.id, leagueId: hostedFranchises.leagueId, userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.id, franchiseId));
  if (!f?.userId) return false;
  await attachCoManagers(tx, [f], [f.leagueId]);
  return !teamManagerIds(f).some((u) => here.has(u));
}

/** A team with no manager right now, by the one seat rule the join route and open-seat counts use. */
async function teamIsOpen(tx: HostedDb, franchiseId: string): Promise<boolean> {
  const [f] = await tx.select({ userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.id, franchiseId));
  return !!f && isOpenFranchise(f);
}
