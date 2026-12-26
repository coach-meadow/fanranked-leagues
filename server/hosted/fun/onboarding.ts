import { siteAddress } from "../../../league-site/identity";
/**
 * Onboarding touches (spec §10): host hears when someone joins, everyone
 * hears when picks open or a draft is an hour away, and a draft-time poll
 * lives in league settings. Notifications go through the existing outbox
 * (notifySender) so email + push behave like every other league alert.
 */
import crypto from "crypto";
import { and, eq, gt, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { notSeededDraft } from "../leagueScope";
import { compareDraftsNewestFirst } from "@shared/hosted/draftMath";
import { SYSTEM_USER } from "@shared/hosted/chatSafety";
import { clockNow } from "../../lib/clock";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedNotifications, type HostedLeague, type HostedDraft } from "../../../shared/models/hostedLeagues";
import { fieldAt, spreadOf } from "../../../shared/hosted/jsonRead";
import type { SettingsSection } from "../../../shared/hosted/settingsValidation";
import { hostedLeagueChat } from "../../../shared/models/hostedLeagueChat";
import { hostedDraftsV2 } from "../../../shared/models/hostedDraftsV2";
import { type HostedDb } from "../core/db";
import { DraftEngineError } from "../core/errors";
import { addOnGame } from "../addOnGames";
import { patchLeagueSettings } from "../leagueSettings";
import { newClaimToken } from "../openSeats";
import { dropLeagueInvite } from "../../discord/guild";
import { mirrorSystemLine, discordInBackground } from "../discord";
import { feedChannelIdFor } from "../chatChannels";
import { actsAsCommissioner } from "../viewAs";
import { isCoCommissioner } from "../../../shared/hosted/commissioners";
import { ensureLeagueNumbers } from "./leagueNumber";
import { picksOpenCopy, longDay, draftReminderCopy } from "../notifySender";
import { runByFanRanked, SITE_HOST_NAME } from "../../../shared/hosted/siteHosted";
import { isPublicRoom } from "../../../shared/hosted/publicRooms";
import { draftRoomPathFor, isFootballKind, leaguePathFor } from "../../../shared/hosted/funRules";
import { notDemo, notDemoLeague } from "../demoLeagues";
import { hostedRosters } from "../../../shared/models/hostedRosters";
import { carryOverStepOf } from "../../../shared/hosted/setup";
import { runJobNow } from "../../jobs/registry";

const err = (code: string, msg: string) => new DraftEngineError(code, msg);
/** A team's manager, null while the seat is open. */
type MemberRow = { userId: string | null };
/** A hosted_drafts row, read through either model (the v2 model adds the auction columns). */
type DraftRow = HostedDraft | typeof hostedDraftsV2.$inferSelect;
/** A league's page for notices and My Leagues: leaguePathFor for every kind (football under /football). The old
 *  `/leagues/l/<id>` shape for dynasty leagues went through a client redirect that dropped the link's `?tab=`. */
export const leagueUrl = (league: { id: string; kind?: string | null; number?: number | string | null; settings?: unknown }) => leaguePathFor(league);

/**
 * System line in league chat (rendered muted by the client). In a league with chat channels (migration 0125,
 * chatChannels.ts) the line lands in the feed channel it belongs in: trades, waivers, injuries, the rules or league
 * updates. Anywhere else it is saved as it always was.
 */
export async function postSystemMessage(db: HostedDb, leagueId: string, body: string, opts: { discord?: boolean } = {}) {
  const channelId = await feedChannelIdFor(db, leagueId, body).catch((e: unknown) => { console.warn("[chat-channels] feed channel not found, line goes to the main channel:", fieldAt(e, "message") ?? e); return null; });
  if (channelId) {
    // channel_id is not in the Drizzle model until 0125 is confirmed in production (AGENTS.md).
    await db.execute(sql`insert into hosted_league_chat (league_id, user_id, display_name, body, channel_id) values (${leagueId}::uuid, ${SYSTEM_USER}, ${SITE_HOST_NAME}, ${body.slice(0, 500)}, ${channelId}::uuid)`);
  } else {
    await db.insert(hostedLeagueChat).values({ leagueId, userId: SYSTEM_USER, displayName: SITE_HOST_NAME, body: body.slice(0, 500) });
  }
  // A caller that posts its own typed card passes discord: false so the line is not mirrored twice.
  if (opts.discord !== false) discordInBackground(mirrorSystemLine(db, leagueId, body.slice(0, 500)));
}

/**
 * Someone joined: tell the host (email + push) and the league chat. The new manager hears when the draft is, if one is
 * already scheduled (enqueueDraftScheduledForJoiner), since "Draft scheduled" went only to the managers seated then.
 */
export async function enqueueLeagueJoined(db: HostedDb, league: { id: string; name: string; kind?: string | null; commissionerUserId: string; settings?: unknown }, franchise: { id: string; name: string; userId: string | null }) {
  await postSystemMessage(db, league.id, `${franchise.name} joined the league.`);
  // A league FanRanked runs schedules its own draft when its last seat fills, and tells everyone then.
  if (franchise.userId && !runByFanRanked(league.settings)) await enqueueDraftScheduledForJoiner(db, league, franchise.userId).catch((e: unknown) => console.warn("[hosted] draft time for the new manager:", fieldAt(e, "message") ?? e));
  if (franchise.userId === league.commissionerUserId) return { notified: 0 };
  // A league FanRanked runs takes joins all day: the site pool thousands, each public room twelve before it schedules
  // its own draft (Best Ball 40 plan E4). The admin on the row reads them on the admin pages, not one notice each.
  if (runByFanRanked(league.settings)) return { notified: 0 };
  await db.insert(hostedNotifications).values({
    userId: league.commissionerUserId, leagueId: league.id, type: "league_joined",
    payload: { teamName: franchise.name, leagueName: league.name, url: leagueUrl(league) },
  });
  return { notified: 1 };
}

/**
 * Whether POST /fun/start announces picks open (FUN-11): never for Long Ball, and a Box Pool only once its boxes exist,
 * since there is nothing to pick before then (the worker's box build posts its own line). Pure.
 */
export function picksOpenOnStart(league: { kind?: string | null; settings?: unknown }): boolean {
  return addOnGame(league.kind)?.picksOpenOnStart?.(league) ?? true;
}

/** Picks opened (pick-based kinds): every claimed member hears once. */
export async function enqueuePicksOpen(db: HostedDb, league: { id: string; name: string; kind?: string | null; mode?: string | null; seasonYear?: number | null; settings?: unknown }) {
  const members: MemberRow[] = await db.select({ userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  const existing: { userId: string }[] = await db.select({ userId: hostedNotifications.userId }).from(hostedNotifications)
    .where(and(eq(hostedNotifications.leagueId, league.id), eq(hostedNotifications.type, "picks_open")));
  const done = new Set(existing.map((e) => e.userId));
  const opening = await addOnGame(league.kind)?.opening?.(db, { ...league, settings: league.settings, mode: league.mode ?? "", seasonYear: league.seasonYear ?? 0 }) ?? null;
  const base = { leagueName: league.name, kind: league.kind ?? null, url: leagueUrl(league), ...(opening ?? {}) };
  const copy = picksOpenCopy(base, clockNow());
  const payload = { ...base, text: copy.text };
  const rows = Array.from(new Set(members.map((m) => m.userId).filter(Boolean) as string[]))
    .filter((u) => !done.has(u))
    .map((userId) => ({ userId, leagueId: league.id, type: "picks_open", payload }));
  if (rows.length) await db.insert(hostedNotifications).values(rows);
  await postSystemMessage(db, league.id, opening && copy.upcoming
    ? `Picks are open for the ${opening.round} round starting ${longDay(opening.opensOn, true)}.`
    : "Picks are open. Make today's picks from the Today tab.");
  return { notified: rows.length };
}

/** A draft was just scheduled: every seated manager hears when (onboarding gap 3, Sep 24 2026). */
export async function enqueueDraftScheduled(db: HostedDb, league: { id: string; name: string; kind?: string | null }, draft: { id: string; scheduledAt: Date | string | null; mode?: string; rounds?: number; format?: string | null }, opts: { /** DR6: what a keeper league's board is missing until keepers lock (preCutBoardNote), for the email. */ boardNote?: string | null } = {}) {
  // An offline draft has no time to announce; nobody is notified when one is set up.
  if (!draft.scheduledAt || draft.mode === "offline") return { notified: 0 };
  const members: MemberRow[] = await db.select({ userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
  const payload = draftScheduledPayload(league, draft);
  const rows = Array.from(new Set(members.map((m) => m.userId).filter(Boolean) as string[])).map((userId) => ({
    userId, leagueId: league.id, draftId: draft.id, type: "draft_scheduled", payload,
  }));
  // DR6: a keeper league's email says what its board is missing until keepers lock.
  if (opts.boardNote) for (const r of rows) Object.assign(r.payload, { boardNote: opts.boardNote });
  if (rows.length) await db.insert(hostedNotifications).values(rows);
  return { notified: rows.length };
}

type ScheduledDraftFacts = { id: string; scheduledAt: Date | string | null; mode?: string; rounds?: number; format?: string | null };
/** The draft_scheduled notice's payload: the start time, "live snake, 28 rounds" and the draft room's link. */
function draftScheduledPayload(league: { name: string; kind?: string | null }, draft: ScheduledDraftFacts) {
  const line = `${draft.mode === "live" ? "live" : "slow"} ${draft.format === "auction" ? "auction" : "snake"}, ${draft.rounds ?? ""} ${draft.format === "auction" ? "roster spots" : "rounds"}`;
  return { leagueName: league.name, scheduledAt: new Date(draft.scheduledAt as Date | string).toISOString(), line, url: draftRoomPathFor(league, draft.id) };
}

/**
 * A manager took a team in a league whose draft is already scheduled: he hears the time, as the managers
 * seated when it was scheduled did. enqueueDraftScheduled runs only when a draft is scheduled or moved, so until now a
 * manager who joined afterwards first heard of the draft an hour before it. Once per manager, draft and start time: a
 * second team, a seat taken back or a join in the same moment the draft was scheduled never repeats it. An offline
 * draft has no time to announce, and a draft whose time has passed is not news.
 */
export async function enqueueDraftScheduledForJoiner(db: HostedDb, league: { id: string; name: string; kind?: string | null }, userId: string, nowMs = clockNow()) {
  const drafts: ScheduledDraftFacts[] = await db.select({ id: hostedDraftsV2.id, scheduledAt: hostedDraftsV2.scheduledAt, mode: hostedDraftsV2.mode, rounds: hostedDraftsV2.rounds, format: hostedDraftsV2.format }).from(hostedDraftsV2)
    .where(and(eq(hostedDraftsV2.leagueId, league.id), eq(hostedDraftsV2.status, "scheduled"), gt(hostedDraftsV2.scheduledAt, new Date(nowMs)), notSeededDraft(hostedDraftsV2.poolFilter)));
  let notified = 0;
  for (const d of drafts) {
    if (d.mode === "offline") continue;
    const payload = draftScheduledPayload(league, d);
    const told: { id: string }[] = await db.select({ id: hostedNotifications.id }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.userId, userId), eq(hostedNotifications.leagueId, league.id), eq(hostedNotifications.draftId, d.id), eq(hostedNotifications.type, "draft_scheduled"), sql`${hostedNotifications.payload}->>'scheduledAt' = ${payload.scheduledAt}`)).limit(1);
    if (told.length) continue;
    await db.insert(hostedNotifications).values({ userId, leagueId: league.id, draftId: d.id, type: "draft_scheduled", payload });
    notified++;
  }
  return { notified };
}

/**
 * The league exists: the commissioner gets the what-happens-next email with the invite link. A league brought over from
 * a host with its rosters (the imports call this after their rosters are written) says its own next step (F25):
 * `next` is the setup checklist's carryOverStepOf, so the email and the checklist agree.
 */
export async function enqueueLeagueCreated(db: HostedDb, league: { id: string; name: string; kind?: string | null; leagueType?: string | null; settings?: unknown; inviteCode?: string | null; commissionerUserId: string }, opts: { provider?: string | null } = {}) {
  const holds = fieldAt(league.settings, "importedFrom") ? ((await db.select({ id: hostedRosters.id }).from(hostedRosters).where(eq(hostedRosters.leagueId, league.id)).limit(1)) as { id: string }[]).length > 0 : false;
  const next = carryOverStepOf(league, holds);
  await db.insert(hostedNotifications).values({
    userId: league.commissionerUserId, leagueId: league.id, draftId: null, type: "league_created",
    payload: { leagueName: league.name, inviteUrl: league.inviteCode ? joinUrlFor(league.inviteCode) : null, provider: opts.provider ?? null, ...(next ? { next } : {}), url: isFootballKind(league.kind) ? `${leaguePathFor(league)}?tab=league` : `/leagues/fun/${league.id}?tab=league` },
  });
}
const joinUrlFor = (code: string) => `${siteAddress()}/leagues/join/${code}`;

/**
 * The one step after any path inserts a league (WP10 10.7): give it a number, re-read the numbered row and queue
 * the commissioner's what-happens-next notice. Every kind, every create path (the create form and the host
 * imports) calls this once, so no kind is left without the setup email. Returns the numbered league row.
 */
export async function finishLeagueCreate<L extends { id: string; name: string; inviteCode?: string | null; commissionerUserId: string }>(db: HostedDb, league: L, opts: { provider?: string | null } = {}): Promise<L> {
  await ensureLeagueNumbers(db).catch(() => 0);
  const [numbered]: HostedLeague[] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  // The numbered row holds every column, so it stands in for whatever shape the caller inserted.
  const fresh: L = (numbered as unknown as L | undefined) ?? league;
  // A public room (Best Ball 40 plan E3) fills from the public list and schedules its own draft, and the spawner opens
  // them all day: its admin reads them on the Rooms tab, not one invite-and-schedule notice each.
  if (!isPublicRoom(fieldAt(fresh, "settings"))) await enqueueLeagueCreated(db, fresh, opts).catch((e: unknown) => console.warn("[hosted] league_created notice:", fieldAt(e, "message") ?? e));
  // runJobNow never throws, and does nothing where the job isn't registered (tests).
  if (fieldAt(fresh, "settings", "importedFrom")) void runJobNow("league-welcome", "import");
  return fresh;
}

/** The role changed hands: the new commissioner hears from whom. `leaves`: the old commissioner left the league (a hand-off), so the notice does not say they stay on. */
export async function enqueueCommissionerTransferred(db: HostedDb, league: { id: string; name: string }, toUserId: string, byName: string | null, opts: { leaves?: boolean } = {}) {
  await db.insert(hostedNotifications).values({ userId: toUserId, leagueId: league.id, draftId: null, type: "commissioner_transferred", payload: { leagueName: league.name, byName, ...(opts.leaves ? { leaves: true } : {}), url: `/leagues/fun/${league.id}?tab=settings&settings=league` } });
}

/** How far ahead of a scheduled draft its reminder goes out. */
export const DRAFT_REMINDER_LEAD_MS = 3_600_000;
/** The reminder rows' `payload.lead` tag ("1h"), derived from the lead so the two cannot drift. */
export const DRAFT_REMINDER_LEAD = `${DRAFT_REMINDER_LEAD_MS / 3_600_000}h`;

/**
 * Draft reminders: every scheduled draft starting within the next hour gets
 * one reminder per member (the fun worker ticks every 5 minutes, so it lands
 * 55 to 60 minutes out). Dedupe on (type, draftId, userId, lead tag, start time)
 * so restarts and repeated ticks never double-send, and a draft moved after its reminder went out gets one for its
 * new time (DS7). Rows from the older
 * 24-hour reminder predate this deploy, are already status "sent" and carry
 * no lead, so they do not count and the 1-hour reminder still goes out.
 *
 * A longer reminder (the Football Playoff Draft's 24-hour one, D5) passes its own window, tagged by its length in
 * hours, the kinds it is for, and `afterMs` so a draft scheduled at short notice is not reminded twice.
 */
export async function enqueueDraftReminders(db: HostedDb, nowMs: number, windowMs = DRAFT_REMINDER_LEAD_MS, opts: { kinds?: readonly string[]; afterMs?: number } = {}) {
  const lead = windowMs === DRAFT_REMINDER_LEAD_MS ? DRAFT_REMINDER_LEAD : `${windowMs / 3_600_000}h`;
  const drafts: HostedDraft[] = await db.select().from(hostedDrafts).where(and(
    eq(hostedDrafts.status, "scheduled"),
    gte(hostedDrafts.scheduledAt, new Date(nowMs + (opts.afterMs ?? 0))),
    lte(hostedDrafts.scheduledAt, new Date(nowMs + windowMs)),
    notDemoLeague(hostedDrafts.leagueId),
  ));
  let notified = 0;
  for (const d of drafts) {
    if (d.mode === "offline") continue; // held elsewhere: no reminder
    const [league]: HostedLeague[] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, d.leagueId));
    if (!league || (opts.kinds && !opts.kinds.includes(league.kind))) continue;
    // The query keeps only drafts with a start time inside the window.
    const at = d.scheduledAt as Date;
    const members: MemberRow[] = await db.select({ userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, d.leagueId));
    // DS7: deduped on the start time too, so a draft moved after its reminder went out is reminded again for the new time.
    const existing: { userId: string }[] = await db.select({ userId: hostedNotifications.userId }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.draftId, d.id), eq(hostedNotifications.type, "draft_reminder"), sql`${hostedNotifications.payload}->>'lead' = ${lead}`, sql`${hostedNotifications.payload}->>'scheduledAt' = ${new Date(at).toISOString()}`));
    const done = new Set(existing.map((e) => e.userId));
    const minutes = Math.max(1, Math.round((new Date(at).getTime() - nowMs) / 60_000));
    const copy = draftReminderCopy({ minutes });
    const rows = Array.from(new Set(members.map((m) => m.userId).filter(Boolean) as string[]))
      .filter((u) => !done.has(u))
      .map((userId) => ({
        userId, leagueId: d.leagueId, draftId: d.id, type: "draft_reminder",
        payload: { lead, minutes, leagueName: league.name, kind: league.kind ?? null, scheduledAt: new Date(at).toISOString(), url: draftRoomPathFor(league, d.id), title: copy.subject, text: copy.text },
      }));
    if (rows.length) { await db.insert(hostedNotifications).values(rows); notified += rows.length; }
  }
  return { drafts: drafts.length, notified };
}

// ── Draft-time poll (settings.draftPoll) ────────────────────────────────────

/**
 * WP4 4.5: `closesAt` (ISO) is when the fun worker closes the poll; `autoApply` moves the scheduled draft to the
 * winning time when it does (draftSchedule.closeDuePolls). Both optional; a poll with neither stays open until the
 * commissioner uses the winner.
 */
export interface DraftPoll { options: string[]; votes: Record<string, number>; createdAt: string; closedAt?: string | null; closesAt?: string | null; autoApply?: boolean }

/**
 * A poll time: a date-time Date.parse reads, in the years 2000 to 2100. It is stored as toISOString (draftPollTimes),
 * the one form the fun worker's SQL cast of closesAt reads for every league at once (duePolls).
 */
const pollTimeOk = (s: unknown): boolean => {
  const ms = typeof s === "string" ? Date.parse(s) : NaN;
  if (!Number.isFinite(ms)) return false;
  const year = new Date(ms).getUTCFullYear();
  return year >= 2000 && year <= 2100;
};

export function validateDraftPollSection(section: unknown): string | null {
  if (!section || typeof section !== "object") return "draftPoll must be an object";
  const v = section as SettingsSection;
  if (v.options != null) {
    if (!Array.isArray(v.options) || v.options.length < 2 || v.options.length > 6) return "draftPoll needs 2-6 options";
    if (v.options.some((o: unknown) => !pollTimeOk(o))) return "draftPoll options must be ISO date-times";
  }
  if (v.votes != null && (typeof v.votes !== "object" || Object.values(v.votes).some((n: unknown) => !Number.isInteger(n)))) return "draftPoll votes must map users to option indexes";
  if (v.closesAt != null && !pollTimeOk(v.closesAt)) return "draftPoll closesAt must be an ISO date-time";
  if (v.autoApply != null && typeof v.autoApply !== "boolean") return "draftPoll autoApply must be true or false";
  return null;
}

/** A checked draftPoll section with its times as toISOString, whatever form the save sent them in (validateDraftPollSection first). */
export function draftPollTimes<T extends { options?: unknown; closesAt?: unknown }>(v: T): T {
  const out: { options?: unknown; closesAt?: unknown } = { ...v };
  if (typeof v.closesAt === "string") out.closesAt = new Date(v.closesAt).toISOString();
  if (Array.isArray(v.options)) out.options = v.options.map((o: string) => new Date(o).toISOString());
  return out as T;
}

export async function setDraftPoll(db: HostedDb, league: { id: string; settings: unknown; commissionerUserId: string }, actorUserId: string, options: string[], opts: { closesAt?: string | null; autoApply?: boolean } = {}) {
  // A co-commissioner posts a poll too: they move the draft to its winner and reschedule it (draftSchedule.ts), and the
  // draft block offers them Post Poll.
  if (!actsAsCommissioner(league, actorUserId) && !isCoCommissioner(league, actorUserId)) throw err("bad_franchise", "Commissioner only");
  const problem = validateDraftPollSection({ options, closesAt: opts.closesAt ?? null, autoApply: opts.autoApply });
  if (problem) throw err("invalid_settings", problem);
  const now = clockNow();
  if (opts.closesAt && Date.parse(opts.closesAt) <= now) throw err("bad_request", "The poll must close in the future");
  const poll: DraftPoll = {
    options: options.map((o) => new Date(o).toISOString()), votes: {}, createdAt: new Date(now).toISOString(), closedAt: null,
    closesAt: opts.closesAt ? new Date(opts.closesAt).toISOString() : null, autoApply: opts.autoApply === true,
  };
  const settings = { ...spreadOf(league.settings), draftPoll: poll };
  await db.update(hostedLeagues).set({ settings, updatedAt: new Date(now) }).where(eq(hostedLeagues.id, league.id));
  const closes = poll.closesAt ? ` Voting closes ${new Date(poll.closesAt).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} ET${poll.autoApply ? " and the draft moves to the winning time" : ""}.` : "";
  await postSystemMessage(db, league.id, `The commissioner proposed ${options.length} draft times. Vote from the draft block.${closes}`);
  return poll;
}

/** The winning option's index: most votes, ties to the earliest time (WP4 4.5). Null only for a poll with no options. Pure. */
export function pollWinner(poll: DraftPoll | undefined | null): number | null {
  if (!poll?.options?.length) return null;
  const counts = poll.options.map(() => 0);
  for (const v of Object.values(poll.votes ?? {})) if (counts[v] != null) counts[v]++;
  let best = 0;
  for (let i = 1; i < counts.length; i++) {
    if (counts[i] > counts[best] || (counts[i] === counts[best] && Date.parse(poll.options[i]) < Date.parse(poll.options[best]))) best = i;
  }
  return best;
}

/** Mark the poll closed (idempotent) under a row lock; returns the stored poll. */
export async function closeDraftPoll(db: HostedDb, leagueId: string, nowMs: number): Promise<DraftPoll | null> {
  let out: DraftPoll | null = null;
  await patchLeagueSettings(db, leagueId, (s) => {
    const poll: DraftPoll | undefined = s?.draftPoll;
    if (!poll) return s;
    out = poll.closedAt ? poll : { ...poll, closedAt: new Date(nowMs).toISOString() };
    return { ...s, draftPoll: out };
  }, nowMs);
  return out;
}

/** Leagues whose open poll has a closesAt at or before now. */
export async function duePolls(db: HostedDb, nowMs: number): Promise<any[]> {
  return db.select().from(hostedLeagues).where(and(
    sql`${hostedLeagues.settings}->'draftPoll'->>'closesAt' is not null`,
    sql`coalesce(${hostedLeagues.settings}->'draftPoll'->>'closedAt', '') = ''`,
    sql`(${hostedLeagues.settings}->'draftPoll'->>'closesAt')::timestamptz <= ${new Date(nowMs).toISOString()}::timestamptz`,
    notDemo(),
  ));
}

export async function voteDraftPoll(db: HostedDb, league: { id: string; settings: unknown }, userId: string, optionIdx: number) {
  const poll = fieldAt(league.settings, "draftPoll") as DraftPoll | undefined;
  if (!poll) throw err("not_found", "no draft poll");
  if (poll.closedAt) throw err("bad_state", "the poll is closed");
  if (!Number.isInteger(optionIdx) || optionIdx < 0 || optionIdx >= poll.options.length) throw err("bad_request", "bad option");
  const next: DraftPoll = { ...poll, votes: { ...poll.votes, [userId]: optionIdx } };
  await db.update(hostedLeagues).set({ settings: { ...spreadOf(league.settings), draftPoll: next }, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, league.id));
  return next;
}

export function pollTally(poll: DraftPoll | undefined) {
  if (!poll) return null;
  const counts = poll.options.map(() => 0);
  for (const v of Object.values(poll.votes ?? {})) if (counts[v] != null) counts[v]++;
  // One tie rule (WP4 4.5): the leader shown is the option Use the Winner would pick.
  const leader = pollWinner(poll) ?? 0;
  return { options: poll.options, counts, leader, total: Object.keys(poll.votes ?? {}).length, closedAt: poll.closedAt ?? null, closesAt: poll.closesAt ?? null, autoApply: poll.autoApply === true };
}

/** A fresh invite code: up to twelve lower-case letters and digits. */
export const newInviteCode = (len = 12) => crypto.randomBytes(12).toString("base64url").replace(/[-_]/g, "").slice(0, len).toLowerCase();

/**
 * Regenerate the invite code (old links stop working). Each open team's claim link changes too, as New Invite Link promises: a claim link sent before, used or not, stops working. A team with a manager
 * keeps its link (its manager already holds the team).
 */
export async function regenerateInviteCode(db: HostedDb, league: { id: string; commissionerUserId: string }, actorUserId: string, code: string) {
  if (!actsAsCommissioner(league, actorUserId)) throw err("bad_franchise", "Commissioner only");
  await db.update(hostedLeagues).set({ inviteCode: code, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, league.id));
  const open: { id: string }[] = await db.select({ id: hostedFranchises.id }).from(hostedFranchises).where(and(eq(hostedFranchises.leagueId, league.id), isNull(hostedFranchises.userId)));
  for (const f of open) await db.update(hostedFranchises).set({ claimToken: newClaimToken() }).where(and(eq(hostedFranchises.id, f.id), isNull(hostedFranchises.userId)));
  // The league's Discord server invite stops working too; seated managers get the new one on the Discord card.
  await dropLeagueInvite(db, league.id).catch((e: unknown) => console.warn("[hosted] Discord invite not dropped:", fieldAt(e, "message") ?? e));
  await postSystemMessage(db, league.id, "The commissioner made a new invite link. The old one no longer works.");
  return { inviteCode: code };
}

/** Membership summary for league cards. */
export async function leagueCardStatus(db: HostedDb, leagueIds: string[]) {
  return (await leagueDraftRows(db, leagueIds)).status;
}

/**
 * The card status plus each league's latest draft row (the Draft tab reads the row's order, clock and zone).
 * `v2`: read through hostedDraftsV2 so the row carries format and auction (only once migration 0067's
 * columns exist; the caller probes with auctionOn).
 */
export async function leagueDraftRows(db: HostedDb, leagueIds: string[], opts: { v2?: boolean } = {}) {
  const status = new Map<string, { claimed: number; members: number; draftAt: string | null; draftStatus: string | null; draftId: string | null }>();
  const rows = new Map<string, DraftRow>();
  if (leagueIds.length === 0) return { status, rows };
  const fr: { leagueId: string; claimed: string; total: string }[] = await db.select({ leagueId: hostedFranchises.leagueId, claimed: sql<string>`count(*) filter (where ${hostedFranchises.userId} is not null)`, total: sql<string>`count(*)` })
    .from(hostedFranchises).where(inArray(hostedFranchises.leagueId, leagueIds)).groupBy(hostedFranchises.leagueId);
  // The v2 model is the same table with the auction columns added, so the shared columns read the same from either.
  const table: typeof hostedDrafts = opts.v2 ? (hostedDraftsV2 as unknown as typeof hostedDrafts) : hostedDrafts;
  // A seeded sample draft opens only by id in the app (sampleDrafts.ts); the league shows the drafts it had.
  const drafts: DraftRow[] = await db.select().from(table).where(and(inArray(table.leagueId, leagueIds), notSeededDraft(table.poolFilter)));
  for (const id of leagueIds) {
    const f = fr.find((r) => r.leagueId === id);
    const d = drafts.filter((x) => x.leagueId === id).sort(compareDraftsNewestFirst)[0];
    status.set(id, { claimed: Number(f?.claimed ?? 0), members: Number(f?.total ?? 0), draftAt: d?.scheduledAt ? new Date(d.scheduledAt).toISOString() : null, draftStatus: d?.status ?? null, draftId: d?.id ?? null });
    if (d) rows.set(id, d);
  }
  return { status, rows };
}
