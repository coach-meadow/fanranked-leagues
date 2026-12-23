/**
 * League lifecycle for the commissioner (SCV acceptance run, Sep 3 2026):
 * change the season year while the league is still being set up, the call a
 * Fantrax commissioner expects after an import lands in the wrong year. The
 * commissioner delete lives in fun/commish.ts and shares the sandbox wipe.
 */
import { and, eq, sql } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedLeagues, hostedLeagueAudit, hostedDrafts } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { applySeasonPlan } from "../../shared/hosted/seasonPlan";
import { shiftIsoDay } from "../../shared/hosted/etTime";
import type { WeekWindow } from "@shared/hosted/scoringPeriods";
import { matchupScope, rebuildScheduleTx } from "./seasonEngine";
import { planToday } from "./seasonPlan";
import { DELETED_USER_ID } from "@shared/account/deletedUser";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { actsAsCommissioner } from "./viewAs";
import { requireLockedLeague } from "./rows";

/** States in which nothing has been played yet. */
const UNSTARTED = new Set(["setup", "predraft"]);

/**
 * Before the season's draft: the league is being set up (setup), is set up and waiting for its draft (predraft), or has
 * rolled over and waits for the new season's first draft (the rollover lands in predraft). The draft starting moves it
 * to drafting (draftHandoff.ts leagueEntersDraft), and a season opened without a draft moves it to in_season.
 */
export const isPreDraft = (league: { state: string }): boolean => UNSTARTED.has(league.state);

/**
 * Has this league finished a season on FanRanked? The rollover moves a dynasty league
 * in_season -> offseason -> predraft, so after it the state reads "unstarted" again;
 * the audited step into the offseason is the lasting mark. Imported
 * history (an import writes archives, never a state transition) does not count.
 */
export async function hasPlayedASeason(db: HostedDb, league: { id: string; state: string }): Promise<boolean> {
  if (league.state === "offseason") return true;
  const rows = await (db as any).select({ id: hostedLeagueAudit.id }).from(hostedLeagueAudit)
    .where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "state_transition"), sql`${hostedLeagueAudit.payload}->>'to' = 'offseason'`))
    .limit(1);
  return rows.length > 0;
}

/**
 * A played league whose only person deleted their account: it stays as the record, with nobody to run it. `archived`
 * is outside the state machine on purpose: no job, list or join door reads it as live, and nothing moves a league out
 * of it. The commissioner column is NOT NULL, so it holds the stand-in. An admin can still delete it from the Directory.
 */
export async function archiveOwnerlessLeague(db: HostedDb, league: { id: string; state: string }, actorUserId: string, nowMs = clockNow()): Promise<void> {
  await (db as any).update(hostedLeagues).set({ state: "archived", commissionerUserId: DELETED_USER_ID, updatedAt: new Date(nowMs) }).where(eq(hostedLeagues.id, league.id));
  await (db as any).insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "league_archived", payload: { from: league.state } });
}

/** The calendar dates a season plan writes (shared/hosted/seasonPlan.ts buildSeasonPlan's calendar). */
const PLAN_OWNED_DATES = ["openingDay", "tradeDeadline", "playoffsStart", "seasonEnd"] as const;

/**
 * A league's settings carried to another season year. A planned league's plan is applied again for the new
 * year (a custom start or end keeps its month and day), so its calendar and its windows are the new year's; any other
 * league drops the plan-owned dates that are not in the new year, so that year's defaults apply. `windows`: the
 * plan's regular weeks, or null without a plan.
 */
function settingsForYear(settings: any, year: number, opts: { from: string; teamCount?: number | null }): { settings: any; windows: WeekWindow[] | null } {
  const plan = settings?.schedule?.plan;
  if (plan) {
    const moved = (d: unknown) => (typeof d === "string" && /^\d{4}-/.test(d) ? `${year}${d.slice(4)}` : d);
    const next = { ...settings, schedule: { ...settings.schedule, plan: { ...plan, ...(plan.startDate ? { startDate: moved(plan.startDate) } : {}), ...(plan.endDate ? { endDate: moved(plan.endDate) } : {}) } } };
    const out = applySeasonPlan(next, year, { from: opts.from, teamCount: opts.teamCount });
    if (out && "problem" in out) throw err("bad_request", `${out.problem} Set the Season Calendar to start on Opening Day and end with the last game, then change the year.`);
    if (out) return { settings: { ...next, ...out.sections }, windows: out.plan.windows };
  }
  const calendar = { ...(settings?.calendar ?? {}) };
  for (const k of PLAN_OWNED_DATES) if (typeof calendar[k] === "string" && !calendar[k].startsWith(`${year}-`)) delete calendar[k];
  return { settings: settings?.calendar ? { ...settings, calendar } : settings, windows: null };
}

/**
 * A schedule without a plan, moved to `year`: windows already in that year stay; any others move by whole
 * weeks (52 or 53 a year), so each keeps its length and its weekday and lands within a few days of the same date.
 */
function windowsForYear(windows: WeekWindow[], year: number): WeekWindow[] {
  const from = Number(String(windows[0]?.startsOn ?? "").slice(0, 4));
  if (!Number.isInteger(from) || from === year) return windows;
  const days = Math.round(((year - from) * 365.25) / 7) * 7;
  return windows.map((w) => ({ ...w, startsOn: shiftIsoDay(w.startsOn, days), endsOn: shiftIsoDay(w.endsOn, days) }));
}

export async function setSeasonYear(db: HostedDb, league: any, seasonYear: number, actorUserId: string) {
  if (!actsAsCommissioner(league, actorUserId)) throw err("forbidden", "only the commissioner can change the season");
  if (!UNSTARTED.has(league.state)) throw err("bad_state", "the season year is fixed once the league starts");
  if (await hasPlayedASeason(db, league)) throw err("bad_state", "the season year is fixed once the league has played a season; the rollover advances it");
  const y = Number(seasonYear);
  const thisYear = new Date(clockNow()).getFullYear();
  if (!Number.isInteger(y) || y < thisYear - 1 || y > thisYear + 2) throw err("bad_request", `Season Year must be ${thisYear - 1} to ${thisYear + 2}.`);
  if (y === league.seasonYear) return { seasonYear: y, changed: false };
  // Everything stamped with the season year moves with it, in one transaction on the locked league row.
  return (db as any).transaction(async (tx: any) => {
    const row = await requireLockedLeague(tx, league.id);
    // A draft's pick rows, order and Draft key date belong to the year it was made for (as the team count's lock).
    const drafts = await tx.select({ id: hostedDrafts.id }).from(hostedDrafts).where(eq(hostedDrafts.leagueId, league.id)).limit(1);
    if (drafts.length) throw err("locked", "The league has a draft. Cancel its drafts on the League tab before changing the season year");
    const was = Number(row.seasonYear);
    const oldScope = await matchupScope(tx, { id: league.id, seasonYear: was });
    const games: { week: number; startsOn: string; endsOn: string; status: string; playoffRound?: number | null }[] = await tx
      .select({ week: hostedMatchups.week, startsOn: hostedMatchups.startsOn, endsOn: hostedMatchups.endsOn, status: hostedMatchups.status, playoffRound: hostedMatchups.playoffRound }).from(hostedMatchups).where(oldScope);
    if (games.some((g) => g.status === "final")) throw err("locked", "A week has been scored; the season year can no longer change");
    const moved = settingsForYear(row.settings, y, { from: planToday(), teamCount: row.teamCount });
    await tx.update(hostedLeagues).set({ seasonYear: y, settings: moved.settings, updatedAt: new Date(clockNow()) }).where(eq(hostedLeagues.id, league.id));
    // A regular-season schedule built for the old year is built again for the new one: on the plan's weeks, or on its
    // own weeks moved to the new year. The old year's rows go first (the build reads only the new year's).
    let scheduleRebuilt: number | null = null;
    const byWeek = new Map<number, WeekWindow>();
    for (const g of games) {
      if (g.playoffRound != null) continue;
      const w = byWeek.get(g.week) ?? { week: g.week, startsOn: String(g.startsOn), endsOn: String(g.endsOn) };
      if (String(g.startsOn) < w.startsOn) w.startsOn = String(g.startsOn);
      if (String(g.endsOn) > w.endsOn) w.endsOn = String(g.endsOn);
      byWeek.set(g.week, w);
    }
    if (games.length) await tx.delete(hostedMatchups).where(oldScope);
    if (byWeek.size) {
      const windows = moved.windows ?? windowsForYear(Array.from(byWeek.values()).sort((a, b) => a.week - b.week), y);
      scheduleRebuilt = (await rebuildScheduleTx(tx, league.id, windows)).weeks;
    }
    await tx.insert(hostedLeagueAudit).values({ leagueId: league.id, actorUserId, action: "season_year_changed", payload: { from: was, to: y, ...(scheduleRebuilt ? { scheduleRebuilt } : {}) } });
    return { seasonYear: y, changed: true, ...(scheduleRebuilt ? { scheduleRebuilt } : {}) };
  });
}
