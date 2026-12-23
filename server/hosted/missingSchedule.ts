/**
 * The schedule a head-to-head league needs before it plays. A league brought over from another host comes with no schedule, and the only prompt to build
 * one was the setup checklist, which leaves the page when the draft starts: the last pick opened the season with no
 * matchups and nothing to score. So the hand-off builds it. When a completed draft is about to open the season
 * (fun/playoffDraft.ts openSeason), a full-season head-to-head league with no weeks gets the same schedule the
 * checklist's Build makes (seasonPlan.defaultScheduleWindows): the league's season plan when it has one, else its
 * scoring periods from Opening Day to Playoffs Start. Pairings read the league's teams, never its managers, so a team
 * nobody has claimed yet is scheduled like any other.
 *
 * Never stops the season from opening: a build that fails is rolled back to its own savepoint, logged, and said in
 * league chat with where to build it by hand.
 */
import { sql } from "drizzle-orm";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { fmtIsoDay } from "../../shared/hosted/etTime";
import { isSeasonKind } from "../../shared/hosted/funRules";
import { isH2h } from "../../shared/hosted/setup";
import type { HostedDb } from "./core/db";
import { postSystemMessage } from "./fun/onboarding";
import { generateSchedule, matchupScopeById } from "./seasonEngine";
import { defaultScheduleWindows } from "./seasonPlan";
import { leagueById } from "./rows";

/** Where the commissioner builds or changes the schedule by hand. */
export const SCHEDULE_SETTINGS_PATH = "Settings > Season > Schedule";

/** The league chat line for a schedule the hand-off built. */
export const scheduleBuiltLine = (weeks: number, firstDay: string | null): string =>
  `The schedule is built: ${weeks} week${weeks === 1 ? "" : "s"} of matchups${firstDay ? `, starting ${fmtIsoDay(firstDay)}` : ""}. The commissioner can change it under ${SCHEDULE_SETTINGS_PATH}.`;

/** The league chat line when it could not be built. */
export const scheduleNotBuiltLine = (reason: string): string =>
  `The season is open, but the weekly matchups could not be built (${reason.replace(/[.\s]+$/, "")}). Commissioner: build them under ${SCHEDULE_SETTINGS_PATH}.`;

/** Weeks of this season's schedule built so far. */
export async function scheduleWeekCount(db: HostedDb, leagueId: string): Promise<number> {
  const [row] = await (db as any).select({ weeks: sql<string>`count(distinct ${hostedMatchups.week})` }).from(hostedMatchups).where(await matchupScopeById(db, leagueId));
  return Number(row?.weeks ?? 0);
}

export interface MissingScheduleResult { built: boolean; weeks: number; /** Why nothing was built, when a build was due and failed. */ problem?: string }

/**
 * Build the league's default schedule when it is a full-season head-to-head league with none. Any other league, and
 * one that already has weeks, is left alone (`built` false, no problem). Safe to call inside a transaction: the build
 * runs in a savepoint of its own.
 */
export async function buildMissingSchedule(db: HostedDb, leagueId: string, nowMs: number): Promise<MissingScheduleResult> {
  const league: any = await leagueById(db, leagueId);
  if (!league || !isSeasonKind(league.kind) || !isH2h(String(league.settings?.scoring?.format ?? "roto_5x5"))) return { built: false, weeks: 0 };
  const have = await scheduleWeekCount(db, leagueId);
  if (have > 0) return { built: false, weeks: have };
  try {
    const windows = defaultScheduleWindows(league, nowMs);
    if (!windows.length) throw new Error("the league's key dates leave no weeks before the playoffs");
    await (db as any).transaction((sp: any) => generateSchedule(sp, leagueId, windows));
    await (db as any).transaction((sp: any) => postSystemMessage(sp, leagueId, scheduleBuiltLine(windows.length, windows[0]?.startsOn ?? null))).catch(() => undefined);
    return { built: true, weeks: windows.length };
  } catch (e: any) {
    const problem = String(e?.message ?? e);
    console.warn(`[hosted] schedule for league ${leagueId} was not built at the hand-off:`, problem);
    await (db as any).transaction((sp: any) => postSystemMessage(sp, leagueId, scheduleNotBuiltLine(problem))).catch(() => undefined);
    return { built: false, weeks: 0, problem };
  }
}
