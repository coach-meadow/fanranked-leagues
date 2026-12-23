/**
 * League Settings Changes, the sender. Every few minutes (jobs/hostedSettingsNotices.jobs.ts) it reads the settings saves of the
 * last day that recorded what they changed, cuts each league's saves into bursts
 * (settingsChangeNotice.ts), and for each burst that has been quiet for 30 minutes queues one notice per member: every
 * team's manager and co-manager and every commissioner, except the people who saved in the burst. The outbox sends it
 * as an email with an inbox note, under the member's League Settings Changes switches.
 *
 * Durable with no table of its own: Before queuing, the league row is locked and the outbox checked for that id, so a second run, a
 * restart or a second server never sends a burst twice.
 *
 * Not sent: a league still in setup (the wizard, before a draft is scheduled), a sample league, a public room, a
 * sandbox copy, an admin test league or a demo league; a job's own write (it records no changes); and a burst whose
 * changes all went back to where they began.
 */
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedFranchises, hostedLeagueAudit, hostedLeagues, hostedNotifications } from "../../shared/models/hostedLeagues";
import { SETTINGS_CHANGED, SETTINGS_NOTICE_QUIET_MS, burstSettled, netSettingsChanges, settingsBursts, settingsChangeGroups, type SettingsSave } from "../../shared/hosted/settingsChangeNotice";
import { changedByWords, commissionerUserIds } from "../../shared/hosted/commissioners";
import { leagueNoticePath } from "../../shared/hosted/funRules";
import { isPublicRoom } from "../../shared/hosted/publicRooms";
import { isTestLeague } from "../../shared/hosted/testDraft";
import { attachCoManagers } from "./teamManagers";
import { isDemoLeague } from "./demoLeagues";
import { sandboxOf } from "./sandbox";
import type { HostedDb } from "./core/db";

/** How far back a run reads saves. A burst still unsent after a day (the job down that long) is dropped, not sent late. */
export const SETTINGS_NOTICE_LOOKBACK_MS = 24 * 3_600_000;
export const SETTINGS_NOTICE_ACTIONS = ["settings_updated", "visibility_changed"] as const;

interface NoticeLeague { id: string; name: string; kind: string | null; leagueType: string | null; state: string | null; visibility: string | null; settings: any; commissionerUserId: string | null }

/** Why a league's members get no settings email, or null when they do. */
export function settingsNoticeSkip(league: Pick<NoticeLeague, "state" | "visibility" | "settings">): string | null {
  if (league.state === "setup") return "in setup";
  if (league.state === "archived") return "archived";
  if (league.visibility === "sample") return "sample league";
  if (isPublicRoom(league.settings)) return "public room";
  if (sandboxOf(league.settings)) return "sandbox";
  if (isTestLeague(league.settings)) return "test league";
  if (isDemoLeague({ settings: league.settings })) return "demo league";
  return null;
}

/** Where the email's View League Settings goes: League Settings for a commissioner, the Rules tab (the league's settings as members read them) for everyone else. */
export function settingsNoticeUrl(leagueId: string, commissioner: boolean): string {
  return commissioner ? `${leagueNoticePath(leagueId, "settings")}&settings=league` : leagueNoticePath(leagueId, "rules");
}

export interface SettingsNoticeRun { saves: number; bursts: number; queued: number; skipped: number }

/** One run: queue the email for every burst that has gone quiet and was not sent. */
export async function runSettingsChangeNotices(db: HostedDb, nowMs = clockNow()): Promise<SettingsNoticeRun> {
  const d = db as any;
  const since = new Date(nowMs - SETTINGS_NOTICE_LOOKBACK_MS);
  // Only leagues written to in the window can hold a save.
  const touched = d.select({ id: hostedLeagues.id }).from(hostedLeagues).where(gte(hostedLeagues.updatedAt, since));
  const rows: { id: string; leagueId: string; actorUserId: string; changes: any; createdAt: Date | string }[] = await d.select({
    id: hostedLeagueAudit.id, leagueId: hostedLeagueAudit.leagueId, actorUserId: hostedLeagueAudit.actorUserId,
    changes: sql`${hostedLeagueAudit.payload}->'changes'`, createdAt: hostedLeagueAudit.createdAt,
  }).from(hostedLeagueAudit).where(and(
    inArray(hostedLeagueAudit.leagueId, touched), gte(hostedLeagueAudit.createdAt, since),
    inArray(hostedLeagueAudit.action, [...SETTINGS_NOTICE_ACTIONS]), sql`jsonb_typeof(${hostedLeagueAudit.payload}->'changes') = 'array'`,
  ));
  const out: SettingsNoticeRun = { saves: rows.length, bursts: 0, queued: 0, skipped: 0 };
  if (!rows.length) return out;

  const byLeague = new Map<string, SettingsSave[]>();
  for (const r of rows) {
    const save: SettingsSave = { id: String(r.id), actorUserId: String(r.actorUserId), atMs: new Date(r.createdAt).getTime(), changes: Array.isArray(r.changes) ? r.changes : [] };
    byLeague.set(String(r.leagueId), [...(byLeague.get(String(r.leagueId)) ?? []), save]);
  }
  const due = Array.from(byLeague, ([leagueId, saves]) => ({ leagueId, bursts: settingsBursts(saves).filter((b) => burstSettled(b, nowMs, SETTINGS_NOTICE_QUIET_MS)) }))
    .flatMap(({ leagueId, bursts }) => bursts.map((burst) => ({ leagueId, burst, changes: netSettingsChanges(burst.saves) })))
    .filter((x) => x.changes.length > 0);
  if (!due.length) return out;

  // Bursts already queued, read once: most runs find every settled burst sent and stop here.
  const leagueIds = Array.from(new Set(due.map((x) => x.leagueId)));
  const sentRows: { leagueId: string; burst: string | null }[] = await d.select({ leagueId: hostedNotifications.leagueId, burst: sql<string | null>`${hostedNotifications.payload}->>'burst'` })
    .from(hostedNotifications).where(and(inArray(hostedNotifications.leagueId, leagueIds), eq(hostedNotifications.type, SETTINGS_CHANGED), gte(hostedNotifications.scheduledAt, since)));
  const sent = new Set(sentRows.map((r) => `${r.leagueId}:${r.burst}`));
  const todo = due.filter((x) => !sent.has(`${x.leagueId}:${x.burst.key}`));
  if (!todo.length) return out;

  const leagues: NoticeLeague[] = await d.select({
    id: hostedLeagues.id, name: hostedLeagues.name, kind: hostedLeagues.kind, leagueType: hostedLeagues.leagueType, state: hostedLeagues.state,
    visibility: hostedLeagues.visibility, settings: hostedLeagues.settings, commissionerUserId: hostedLeagues.commissionerUserId,
  }).from(hostedLeagues).where(inArray(hostedLeagues.id, Array.from(new Set(todo.map((x) => x.leagueId)))));
  const teams: { id: string; leagueId: string; name: string | null; userId: string | null; coManagerUserIds?: string[] }[] = await attachCoManagers(db, await d.select({
    id: hostedFranchises.id, leagueId: hostedFranchises.leagueId, name: hostedFranchises.name, userId: hostedFranchises.userId,
  }).from(hostedFranchises).where(inArray(hostedFranchises.leagueId, Array.from(new Set(todo.map((x) => x.leagueId))))));

  for (const { leagueId, burst, changes } of todo) {
    const league = leagues.find((l) => String(l.id) === leagueId);
    if (!league || settingsNoticeSkip(league)) { out.skipped++; continue; }
    out.bursts++;
    const mine = teams.filter((t) => String(t.leagueId) === leagueId);
    const actors = Array.from(new Set(burst.saves.map((s) => s.actorUserId)));
    const commish = new Set(commissionerUserIds(league));
    const members = Array.from(new Set([...mine.flatMap((t) => [t.userId, ...(t.coManagerUserIds ?? [])]), ...commish].filter((u): u is string => !!u)))
      .filter((u) => !actors.includes(u));
    if (!members.length) continue;
    const byName = changedByWords(league, actors, (u) => mine.find((t) => t.userId === u)?.name ?? null);
    const groups = settingsChangeGroups(changes, league);
    const base = { burst: burst.key, leagueName: league.name, kind: league.kind, byName, count: changes.length, labels: changes.map((c) => c.label), groups };
    out.queued += await queueOnce(db, leagueId, burst.key, members.map((userId) => ({
      userId, leagueId, draftId: null, type: SETTINGS_CHANGED, payload: { ...base, url: settingsNoticeUrl(leagueId, commish.has(userId)) }, scheduledAt: new Date(nowMs),
    })));
  }
  return out;
}

/** Insert a burst's rows unless they are already there, under the league row's lock, so two runs at once send it once. */
async function queueOnce(db: HostedDb, leagueId: string, burst: string, rows: any[]): Promise<number> {
  return (db as any).transaction(async (tx: any) => {
    await tx.select({ id: hostedLeagues.id }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId)).for("update");
    const [dup] = await tx.select({ id: hostedNotifications.id }).from(hostedNotifications)
      .where(and(eq(hostedNotifications.leagueId, leagueId), eq(hostedNotifications.type, SETTINGS_CHANGED), sql`${hostedNotifications.payload}->>'burst' = ${burst}`)).limit(1);
    if (dup) return 0;
    await tx.insert(hostedNotifications).values(rows);
    return rows.length;
  });
}
