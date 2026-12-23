/**
 * Commissioner nudges about the draft (WP4 4.8), run from the lineup-reminder tick (every 30 minutes, every
 * league kind). Three of them, each to the commissioner only, each deduped so a tick can run as often as it likes:
 *
 * - draft_unscheduled: a draft-format league (dynasty, Playoff Draft, Long Ball) has sat in setup or predraft
 *   for a week with no draft row. Once a week, three times at most, stamped under settings.draftStart.nudges. A league
 *   that came over from a host with its rosters follows its next step (F25): none for a dynasty league, whose rookie
 *   draft is optional; a keeper league's start the morning after its keeper deadline, when scheduling the draft is the
 *   next step. When one is due and its words are shared/hosted/draftNudges.ts (unscheduledNudgePlan).
 * - seats_open_before_draft: a scheduled draft starts within 24 hours with fewer claimed seats than teams. Once
 *   per draft, deduped on the outbox.
 * - draft_paused_long: a draft has been paused for more than 24 hours. Once a day while it stays paused, deduped
 *   on the outbox's last send.
 *
 * A league FanRanked runs (runByFanRanked: its public rooms and the site pool) skips the first two (Best Ball 40 plan
 * E4, Oct 15 2026): its rooms schedule themselves when they fill, so "schedule the draft" and "share the invite link"
 * mean nothing to the admin on the row. A paused room still tells the admin, since only they can resume it.
 */
import { and, eq, gt, gte, inArray, isNotNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedNotifications } from "../../shared/models/hostedLeagues";
import type { HostedDb } from "./core/db";
import { draftStartOf, stampDraftNudge } from "./draftStart";
import { runByFanRanked } from "../../shared/hosted/siteHosted";
import { isSample } from "./leagueViewer";
import { notDemo, notDemoLeague } from "./demoLeagues";
import { draftRoomPathFor, kindsWhere } from "../../shared/hosted/funRules";
import { leagueUrl } from "./fun/onboarding";
import { hostedRosters } from "../../shared/models/hostedRosters";
import { carryOverStepOf } from "../../shared/hosted/setup";
import { resolveCalendar } from "../../shared/hosted/calendar";
import { UNSCHEDULED_AFTER_MS, UNSCHEDULED_MAX, unscheduledNudgePlan } from "../../shared/hosted/draftNudges";

/** The league kinds that hold a draft (One and Done and the box pool pick instead), from the kind registry. */
export const DRAFT_KINDS: readonly string[] = kindsWhere((k) => k.draftKind);

const DAY_MS = 86_400_000;
export { UNSCHEDULED_AFTER_MS, UNSCHEDULED_MAX };
/** The open-seats nudge goes out inside this window before the start. */
export const SEATS_OPEN_LEAD_MS = DAY_MS;
/** A draft paused longer than this is nudged, once per this long. */
export const PAUSED_LONG_MS = DAY_MS;

const draftTab = (league: { id: string; settings: any; kind?: string | null }) => `${leagueUrl(league)}?tab=draft`;

export interface DraftNudgeResult { unscheduled: number; seatsOpen: number; pausedLong: number }

/**
 * Draft-format leagues in setup or predraft with no draft row: the commissioner hears once a week, three times at most,
 * from a week after the league was made, or (a keeper league that came over with its rosters) from the morning after
 * its keeper deadline. unscheduledNudgePlan decides each league.
 */
export async function enqueueUnscheduledNudges(db: HostedDb, nowMs: number): Promise<number> {
  const d = db as any;
  const leagues = await d.select().from(hostedLeagues).where(and(
    inArray(hostedLeagues.kind, [...DRAFT_KINDS]),
    inArray(hostedLeagues.state, ["setup", "predraft"]),
    // A league is left alone for its first week, but for a keeper league brought over after its keeper deadline.
    or(lte(hostedLeagues.createdAt, new Date(nowMs - UNSCHEDULED_AFTER_MS)), and(eq(hostedLeagues.leagueType, "keeper"), sql`${hostedLeagues.settings}->'importedFrom' is not null`)),
    notDemo(),
  ));
  if (!leagues.length) return 0;
  const withDraft = new Set<string>((await d.select({ leagueId: hostedDrafts.leagueId }).from(hostedDrafts)
    .where(inArray(hostedDrafts.leagueId, leagues.map((l: any) => l.id)))).map((r: any) => r.leagueId));
  // F25: a league that came over from a host with its rosters follows the setup checklist's next step (carryOverStepOf).
  const imported = leagues.filter((l: any) => l.settings?.importedFrom && !withDraft.has(l.id)).map((l: any) => l.id);
  const holding = new Set<string>(imported.length ? (await d.selectDistinct({ leagueId: hostedRosters.leagueId }).from(hostedRosters).where(inArray(hostedRosters.leagueId, imported))).map((r: any) => r.leagueId) : []);
  let n = 0;
  for (const league of leagues) {
    if (withDraft.has(league.id) || runByFanRanked(league.settings)) continue;
    const step = carryOverStepOf(league, holding.has(league.id));
    const sent: string[] = draftStartOf(league.settings).nudges?.unscheduled ?? [];
    const createdAtMs = new Date(league.createdAt).getTime();
    const keeperDeadline = resolveCalendar(league.settings?.calendar, league.seasonYear, league.mode === "postseason" ? "postseason" : "season").keeperDeadline;
    const plan = unscheduledNudgePlan({ step, createdAtMs, keeperDeadline, sent }, nowMs);
    if (!plan.due) continue;
    const days = Math.floor((nowMs - createdAtMs) / DAY_MS);
    await d.insert(hostedNotifications).values({
      userId: league.commissionerUserId, leagueId: league.id, draftId: null, type: "draft_unscheduled",
      payload: { leagueName: league.name, kind: league.kind ?? null, days, nudge: sent.length + 1, of: plan.max, ...(step ? { step } : {}), ...(plan.afterKeepers ? { afterKeepers: true } : {}), url: draftTab(league) }, scheduledAt: new Date(nowMs),
    });
    await stampDraftNudge(db, league.id, "unscheduled", nowMs);
    n++;
  }
  return n;
}

/** A scheduled draft starts within 24 hours with fewer claimed seats than teams: the commissioner hears once per draft and
 *  start time, so a draft moved after the warning went out is warned about again (DS7). */
export async function enqueueSeatsOpenNudges(db: HostedDb, nowMs: number): Promise<number> {
  const d = db as any;
  const drafts = await d.select({ id: hostedDrafts.id, leagueId: hostedDrafts.leagueId, scheduledAt: hostedDrafts.scheduledAt }).from(hostedDrafts).where(and(
    eq(hostedDrafts.status, "scheduled"), ne(hostedDrafts.mode, "offline"), isNotNull(hostedDrafts.scheduledAt),
    gt(hostedDrafts.scheduledAt, new Date(nowMs)), lte(hostedDrafts.scheduledAt, new Date(nowMs + SEATS_OPEN_LEAD_MS)),
    notDemoLeague(hostedDrafts.leagueId),
  ));
  if (!drafts.length) return 0;
  const leagues = await d.select().from(hostedLeagues).where(inArray(hostedLeagues.id, drafts.map((x: any) => x.leagueId)));
  const sentFor = (draftId: unknown, at: unknown) => `${draftId}|${at}`;
  const done = new Set<string>((await d.select({ draftId: hostedNotifications.draftId, payload: hostedNotifications.payload }).from(hostedNotifications)
    .where(and(eq(hostedNotifications.type, "seats_open_before_draft"), inArray(hostedNotifications.draftId, drafts.map((x: any) => x.id))))).map((r: any) => sentFor(r.draftId, r.payload?.scheduledAt)));
  let n = 0;
  for (const dr of drafts) {
    if (done.has(sentFor(dr.id, new Date(dr.scheduledAt).toISOString()))) continue;
    const league = leagues.find((l: any) => l.id === dr.leagueId);
    // A sample's open seats are fictional managers and its draft never starts (server/hosted/sample.ts).
    if (!league || runByFanRanked(league.settings) || isSample(league)) continue;
    const [{ claimed }] = await d.select({ claimed: sql<string>`count(*) filter (where ${hostedFranchises.userId} is not null)` }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
    const teams = Number(league.teamCount);
    const open = teams - Number(claimed);
    if (open <= 0) continue;
    await d.insert(hostedNotifications).values({
      userId: league.commissionerUserId, leagueId: league.id, draftId: dr.id, type: "seats_open_before_draft",
      payload: { leagueName: league.name, kind: league.kind ?? null, open, claimed: Number(claimed), teams, scheduledAt: new Date(dr.scheduledAt).toISOString(), url: draftTab(league) }, scheduledAt: new Date(nowMs),
    });
    n++;
  }
  return n;
}

/** A draft paused for more than a day: the commissioner hears once a day while it stays paused. */
export async function enqueuePausedLongNudges(db: HostedDb, nowMs: number): Promise<number> {
  const d = db as any;
  const drafts = await d.select({ id: hostedDrafts.id, leagueId: hostedDrafts.leagueId, updatedAt: hostedDrafts.updatedAt, currentPickNo: hostedDrafts.currentPickNo }).from(hostedDrafts)
    .where(and(eq(hostedDrafts.status, "paused"), lt(hostedDrafts.updatedAt, new Date(nowMs - PAUSED_LONG_MS)), notDemoLeague(hostedDrafts.leagueId)));
  if (!drafts.length) return 0;
  const leagues = await d.select().from(hostedLeagues).where(inArray(hostedLeagues.id, drafts.map((x: any) => x.leagueId)));
  const recent = new Set<string>((await d.select({ draftId: hostedNotifications.draftId }).from(hostedNotifications).where(and(
    eq(hostedNotifications.type, "draft_paused_long"), inArray(hostedNotifications.draftId, drafts.map((x: any) => x.id)),
    gte(hostedNotifications.scheduledAt, new Date(nowMs - PAUSED_LONG_MS)),
  ))).map((r: any) => r.draftId));
  let n = 0;
  for (const dr of drafts) {
    if (recent.has(dr.id)) continue;
    const league = leagues.find((l: any) => l.id === dr.leagueId);
    if (!league) continue;
    const since = new Date(dr.updatedAt).toISOString();
    const hours = Math.floor((nowMs - new Date(dr.updatedAt).getTime()) / 3_600_000);
    await d.insert(hostedNotifications).values({
      userId: league.commissionerUserId, leagueId: league.id, draftId: dr.id, type: "draft_paused_long",
      payload: { leagueName: league.name, since, hours, pickNo: dr.currentPickNo ?? null, url: draftRoomPathFor(league, dr.id) }, scheduledAt: new Date(nowMs),
    });
    n++;
  }
  return n;
}

/** All three nudges; a failure in one never stops the others. */
export async function enqueueDraftNudges(db: HostedDb, nowMs: number): Promise<DraftNudgeResult> {
  const step = async (label: string, fn: () => Promise<number>) => {
    try { return await fn(); } catch (e: any) {
      if (String(e?.message ?? e).includes("does not exist")) throw e; // the tick disables itself while a migration is unapplied
      console.warn(`[hosted-lineup] draft nudge ${label}:`, e?.message ?? e);
      return 0;
    }
  };
  return {
    unscheduled: await step("unscheduled", () => enqueueUnscheduledNudges(db, nowMs)),
    seatsOpen: await step("seats open", () => enqueueSeatsOpenNudges(db, nowMs)),
    pausedLong: await step("paused long", () => enqueuePausedLongNudges(db, nowMs)),
  };
}
