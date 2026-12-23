/**
 * The season plan's I/O: the pure builder is shared/hosted/seasonPlan.ts. Here a settings save
 * re-applies a league's plan (calendar dates from the plan, the schedule rebuilt to match) while the season has not
 * started, the schedule routes build from the plan, and a started season keeps the plan it played under.
 * A league without settings.schedule.plan never comes through here: it keeps the schedule it stored.
 */
import { and, eq, isNull } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { etDate, shiftIsoDay } from "../../shared/hosted/etTime";
import { resolveCalendar } from "../../shared/hosted/calendar";
import { PLAN_CALENDAR_KEYS, applySeasonPlan, planAfterImport, planInForce, planOpenOn, resolveSeasonPlan, samePlanPeriod } from "../../shared/hosted/seasonPlan";
import { periodOf, seasonPeriods, weekStartProblem, type WeekWindow } from "@shared/hosted/scoringPeriods";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { matchupScope, rebuildSchedule } from "./seasonEngine";
import { leagueById } from "./rows";

type PlanLeague = { id: string; seasonYear: number; mode?: string | null; settings?: any; teamCount?: number | null };

/** The ET day the plan reads as "today": a league set up mid-season starts its weeks from this Monday on. */
export const planToday = (nowMs: number = clockNow()) => etDate(nowMs);

/**
 * True once the season is under way: Opening Day (the league's calendar) has come, or a week has been scored. The plan
 * is then frozen; the schedule changes week by week from the Schedule tools.
 */
export async function seasonStarted(db: HostedDb, league: PlanLeague, nowMs: number = clockNow()): Promise<boolean> {
  const cal = resolveCalendar(league.settings?.calendar, league.seasonYear, league.mode === "postseason" ? "postseason" : "season");
  if (!planOpenOn(cal, planToday(nowMs))) return true;
  const final = await (db as any).select({ id: hostedMatchups.id }).from(hostedMatchups).where(and(await matchupScope(db, league), eq(hostedMatchups.status, "final"))).limit(1);
  return final.length > 0;
}

/**
 * A settings save on a planned league (called inside updateLeagueSettings with the merged settings): before the
 * season starts, the plan's dates go into settings.calendar; after, a changed plan is refused and the calendar is left
 * as it is. Returns the settings to write and whether the plan was applied (the schedule may then need rebuilding).
 *
 * The scoring period (settings.schedule.period) is one of the plan's inputs, like the playoffs: a save that sends it
 * re-applies the plan before the season starts, and once the season has started a period that would build other
 * weeks is refused the way a changed plan is. Nothing scored is ever rebuilt.
 *
 * The trade deadline the league plays. A save that leaves the plan's choices as they
 * were (a point value, a tie-breaker, the playoffs, the whole schedule section sent back unchanged) plays the plan as
 * the league plays it (planInForce): a trade deadline stored apart from the plan's weeks choice, as an import writes
 * Fantrax's, becomes the plan's chosen date, so no save puts the weeks choice's date back over it. A League Calendar
 * save that sets or clears one of the four dates the plan owns gets the plan's date for it: the editor shows those four
 * as the plan's, so the stored calendar never holds another.
 */
export async function planOnSave(db: HostedDb, league: PlanLeague, merged: any, patch: any, nowMs: number = clockNow()): Promise<{ settings: any; applied: boolean }> {
  if (!merged?.schedule?.plan) return { settings: merged, applied: false };
  const planTouched = patch?.schedule?.plan !== undefined;
  const periodTouched = patch?.schedule?.period !== undefined;
  const datesTouched = PLAN_CALENDAR_KEYS.some((k) => patch?.calendar && typeof patch.calendar === "object" && k in patch.calendar);
  if (!planTouched && !periodTouched && !patch?.playoffs && !patch?.scoring && !datesTouched) return { settings: merged, applied: false };
  if (await seasonStarted(db, league, nowMs)) {
    const was = JSON.stringify(league.settings?.schedule?.plan ?? null);
    if (planTouched && JSON.stringify(merged.schedule.plan) !== was) throw err("locked", "The season has started; its weeks can only change one at a time from the Schedule tools.");
    if (periodTouched && !samePlanPeriod(merged.schedule.period, league.settings?.schedule?.period)) throw err("locked", "The season has started; its scoring periods can only change one at a time from the Schedule tools.");
    return { settings: merged, applied: false };
  }
  const planOpts = { from: planToday(nowMs), teamCount: league.teamCount };
  const before = league.settings?.schedule?.plan;
  const sameChoices = before != null && JSON.stringify(resolveSeasonPlan(before)) === JSON.stringify(resolveSeasonPlan(merged.schedule.plan));
  if (sameChoices) merged = { ...merged, schedule: { ...merged.schedule, plan: planInForce(league.settings ?? {}, league.seasonYear, planOpts) } };
  const out = applySeasonPlan(merged, league.seasonYear, planOpts);
  if (!out) return { settings: merged, applied: false };
  if ("problem" in out) throw err("invalid_settings", out.problem);
  return { settings: { ...merged, ...out.sections }, applied: true };
}

/**
 * A planned league's settings after the Fantrax Helper's rules were merged in: while the plan can still change, Fantrax's trade deadline
 * becomes the plan's chosen date and the plan writes the calendar (shared planAfterImport). Once the season has
 * started, or in a league with no plan, the settings come back as they were.
 */
export function planAfterRelayedRules(league: PlanLeague, merged: any, imported: { tradeDeadline?: unknown } | null | undefined, nowMs: number = clockNow()): any {
  if (!merged?.schedule?.plan) return merged;
  const today = planToday(nowMs);
  const cal = resolveCalendar(league.settings?.calendar, league.seasonYear, league.mode === "postseason" ? "postseason" : "season");
  if (!planOpenOn(cal, today)) return merged;
  return { ...merged, ...planAfterImport(merged, imported, league.seasonYear, { from: today, teamCount: league.teamCount }) };
}

/**
 * The regular-season windows a planned league's schedule is built from, or null for a league without a plan.
 * `keepStarted` (a rebuild, SP6): once the league's season has begun, the weeks are cut from its Opening Day as the
 * plan set it, so the week under way keeps its dates instead of the schedule starting at the next week.
 */
export function plannedWindows(league: PlanLeague, nowMs: number = clockNow(), opts: { keepStarted?: boolean } = {}): WeekWindow[] | null {
  const today = planToday(nowMs);
  const cal = resolveCalendar(league.settings?.calendar, league.seasonYear, league.mode === "postseason" ? "postseason" : "season");
  const from = opts.keepStarted && !planOpenOn(cal, today) ? shiftIsoDay(cal.openingDay, -1) : today;
  const out = applySeasonPlan(league.settings ?? {}, league.seasonYear, { from, teamCount: league.teamCount });
  if (!out) return null;
  if ("problem" in out) throw err("invalid_settings", out.problem);
  return out.plan.windows;
}

/**
 * The windows a schedule build uses: the plan's when the league has one, else the ones the request sent. A league
 * without a plan on weekly periods builds weeks that start on its Week Starts On day (SP11), or the matchups and the
 * add limits would count different weeks. A rebuild and a first build alike keep the season's start (plannedWindows
 * keepStarted; SE1, Dec 4 2026: a first build after Opening Day started Week 1 at the next week and left the days
 * before it in no matchup). `rebuild` says which one the caller is; both read the same windows.
 */
export function scheduleWindowsFor(league: PlanLeague, sent: unknown, _opts: { rebuild?: boolean } = {}): WeekWindow[] {
  const planned = plannedWindows(league, clockNow(), { keepStarted: true });
  if (planned) return planned;
  const windows = Array.isArray(sent) ? (sent as WeekWindow[]) : [];
  const problem = weekStartProblem(windows, periodOf(league.settings));
  if (problem) throw err("bad_request", problem);
  return windows;
}

/**
 * The windows a league's first schedule is built on when nobody sends any (the setup checklist's Build, F27: an
 * imported league comes over with none, where the wizard builds one): the plan's when the league has one, else the
 * league's scoring periods from Opening Day up to Playoffs Start, the periods the join page counts. Built after Opening
 * Day, Week 1 still starts on it (keepStarted, SE1).
 */
export function defaultScheduleWindows(league: PlanLeague, nowMs: number = clockNow()): WeekWindow[] {
  const planned = plannedWindows(league, nowMs, { keepStarted: true });
  if (planned) return planned;
  const cal = resolveCalendar(league.settings?.calendar, league.seasonYear, league.mode === "postseason" ? "postseason" : "season");
  return seasonPeriods(cal, periodOf(league.settings));
}

/**
 * After a plan save: when the league already has a regular-season schedule that no longer matches the plan's
 * windows, build it again (nothing has been scored, or the save would have been refused). A league with no schedule
 * yet is left for the commissioner to build. `before` (the settings before the save, SP6): when the plan builds the
 * same weeks it built before, the schedule stays, so a week whose dates were moved by hand survives a scoring save.
 */
export async function syncPlannedSchedule(db: HostedDb, leagueId: string, opts: { before?: any } = {}): Promise<{ rebuilt: boolean; weeks?: number }> {
  const league: any = await leagueById(db, leagueId);
  if (!league) return { rebuilt: false };
  const windows = plannedWindows(league);
  if (!windows) return { rebuilt: false };
  if (opts.before !== undefined) {
    let was: WeekWindow[] | null = null;
    try { was = plannedWindows({ ...league, settings: opts.before }); } catch { was = null; }
    if (was && JSON.stringify(was) === JSON.stringify(windows)) return { rebuilt: false };
  }
  const rows: { week: number; startsOn: string; endsOn: string }[] = await (db as any)
    .select({ week: hostedMatchups.week, startsOn: hostedMatchups.startsOn, endsOn: hostedMatchups.endsOn })
    .from(hostedMatchups).where(and(await matchupScope(db, league), isNull(hostedMatchups.playoffRound)));
  if (!rows.length) return { rebuilt: false };
  const stored = new Map(rows.map((r) => [r.week, `${r.startsOn}|${r.endsOn}`]));
  const same = stored.size === windows.length && windows.every((w) => stored.get(w.week) === `${w.startsOn}|${w.endsOn}`);
  if (same) return { rebuilt: false };
  const out = await rebuildSchedule(db, leagueId, windows, { divisionWeeks: Number(league.settings?.schedule?.divisionWeeks ?? 0) || undefined });
  return { rebuilt: true, weeks: out.weeks };
}
