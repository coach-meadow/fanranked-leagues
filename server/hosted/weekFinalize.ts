/**
 * Week finalization (hardening plan 0.1). Head-to-head weeks used to finalize
 * only when a commissioner clicked score-week on the old shell, so standings,
 * waiver priority and the playoffs all waited on a click. This module scores
 * any week whose last day has passed and whose games are all final, re-scores
 * recently finalized weeks when a stat correction changed a result, starts
 * the playoffs on the calendar date once the regular season is final, and
 * advances a round when every matchup in it is final. A roto or points
 * dynasty league has no bracket to end on (WP9 9.3, Oct 3 2026): it closes
 * on the final standings the day after Season Ends, once that day's games
 * are final, through the same closeSeason the fun worker uses. The nightly
 * job calls it for every in-season league; the commissioner's "Finalize
 * what is due" calls it for one.
 */
import { asc, eq, inArray } from "drizzle-orm";
import { asOfClockMs, clockNow } from "../lib/clock";
import { inSeasonLive } from "./leagueScope";
import { hostedLeagues, hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { matchupColumns, matchupScope, scoreWeek, rescoreWeek, resetDayTotalsCache, forgetLeagueDayTotals, keepWeekRules } from "./seasonEngine";
import { captureWeekRules } from "../../shared/hosted/weekRules";
import { startPlayoffs, advancePlayoffs } from "./playoffEngine";
import { gamesBetween, isFinalStatus, isVoidStatus, type ScheduleGame } from "./fun/daySchedule";
import { boxScoreSyncTimes, etDate } from "./scoring/statSync";
import { resolveCalendar } from "../../shared/hosted/calendar";
import { hostedDaySchedule } from "../../shared/models/hostedFun";
import { hostedScoringEvents } from "../../shared/models/hostedScoring";
import { ledgerRows } from "./scoring/foldedLedger";
import { resolveExcludeGames, exclusionChanges } from "../../shared/hosted/scoringExtras";
import { postSystemMessage } from "./fun/onboarding";
import { afterPlayoffStep, notifyWeekUnscored, WEEK_UNSCORED_AFTER_DAYS } from "./notifyEvents";
import { seasonOver } from "../../shared/hosted/seasonOver";
import { closeSeason } from "./fun/commish";
import { closeLeaders, finalStandingsRows } from "./rollover";
import { runGuillotine } from "./guillotineEngine";
import { guillotineOn } from "../../shared/hosted/guillotine";
import { recapLeague } from "./fun/weeklyRecap";
import { isDemoLeague } from "./demoLeagues";
import { leagueById } from "./rows";

const H2H = new Set(["h2h_categories", "h2h_points"]);

export interface FinalizeOpts {
  nowMs?: number;
  /** One league only (the commissioner's control). */
  leagueId?: string;
  /** Test seam: the mirrored schedule for a date window. */
  gamesFor?: (db: HostedDb, from: string, to: string) => Promise<ScheduleGame[]>;
}

export interface FinalizeReport {
  leagues: number;
  scored: { leagueId: string; week: number }[];
  rescored: { leagueId: string; week: number; changed: number }[];
  started: string[];
  advanced: { leagueId: string; round?: number; champion?: string }[];
  /** Roto and points leagues closed on their final standings (WP9 9.3). */
  closed: string[];
  /** Guillotine cuts made. */
  cuts: { leagueId: string; period: number; franchiseId: string }[];
  skipped: { leagueId: string; week: number; why: string }[];
}

type MatchupRow = { id: string; week: number; startsOn: string; endsOn: string; status: string; result: any; playoffRound?: number | null };

const weekLabel = (rows: MatchupRow[]) => {
  const round = rows[0]?.playoffRound;
  return round ? `Playoff round ${round}` : `Week ${rows[0]?.week}`;
};

/**
 * Every game in the window is final or void, and every final game's box score was read after it went final (TM-04); a
 * window with no mirrored games counts once it is two days old.
 */
async function weekReady(db: HostedDb, games: NonNullable<FinalizeOpts["gamesFor"]>, startsOn: string, endsOn: string, nowMs: number): Promise<boolean> {
  const list = await games(db, startsOn, endsOn);
  if (list.length === 0) return endsOn < etDate(nowMs, -1);
  if (!list.every((g) => isFinalStatus(g.status) || isVoidStatus(g.status))) return false;
  // A demo league's clock reads a season already in the ledger; its mirror and sync times are today's, not the clock's.
  if (asOfClockMs() != null) return true;
  const checked = list.filter((g) => isFinalStatus(g.status) && g.updatedAt != null);
  return boxScoresReadAfterFinal(checked, await boxScoreSyncTimes(db, checked.map((g) => String(g.gameDate).slice(0, 10))));
}

/**
 * TM-04: the stat sync started a run over each final game's date after the schedule mirror saw the game final (the
 * mirror row's updatedAt, which moves only on a change), so the box score it read holds the final plays. The in-game
 * sync stops once the mirror says Final, so a late last game could otherwise be scored a few plays short, and a final
 * week is never re-scored. A void game has no box score, and a game with no mirror time is not held.
 */
export function boxScoresReadAfterFinal(games: readonly Pick<ScheduleGame, "gameDate" | "status" | "updatedAt">[], syncedAt: ReadonlyMap<string, number>): boolean {
  return games.every((g) => {
    if (!isFinalStatus(g.status) || g.updatedAt == null) return true;
    const at = syncedAt.get(String(g.gameDate).slice(0, 10));
    return at != null && at > new Date(g.updatedAt).getTime();
  });
}

/** What keeps a week from scoring, in one sentence for the commissioner (WP10 10.2). */
export function weekBlockedReason(games: Pick<ScheduleGame, "status">[]): string {
  if (games.length === 0) return "no games are on the schedule mirror for the week yet";
  const open = games.filter((g) => !isFinalStatus(g.status) && !isVoidStatus(g.status));
  if (open.length === 0) return "the week's games are final but the week did not score";
  const live = open.filter((g) => /^(In Progress|Live|Delayed|Suspended)/i.test(g.status)).length;
  return `${open.length} of ${games.length} game${games.length === 1 ? "" : "s"} in the week ${open.length === 1 ? "is" : "are"} not final yet${live ? ` (${live} in progress or delayed)` : ""}`;
}

/** The week ended more than WEEK_UNSCORED_AFTER_DAYS ago and still is not final: tell the commissioner why, once per week. */
async function noteUnscored(db: HostedDb, leagueId: string, week: number, endsOn: string, reason: string, nowMs: number) {
  if (endsOn >= etDate(nowMs, -WEEK_UNSCORED_AFTER_DAYS)) return;
  await notifyWeekUnscored(db, leagueId, { week, endsOn, reason }, nowMs);
}

async function loadMatchups(db: HostedDb, league: { id: string; seasonYear: number }): Promise<MatchupRow[]> {
  const cols = await matchupColumns(db);
  return db.select(cols).from(hostedMatchups).where(await matchupScope(db, league)).orderBy(asc(hostedMatchups.week));
}

function byWeek(rows: MatchupRow[]): Map<number, MatchupRow[]> {
  const out = new Map<number, MatchupRow[]>();
  for (const r of rows) { const list = out.get(r.week) ?? []; list.push(r); out.set(r.week, list); }
  return out;
}

async function note(db: HostedDb, leagueId: string, action: string, payload: any, line: string) {
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId: "system", action, payload }).catch(() => {});
  await postSystemMessage(db, leagueId, line).catch(() => {});
}

const weekSpan = (ms: MatchupRow[]) => ({
  startsOn: ms.reduce((min, m) => (String(m.startsOn) < min ? String(m.startsOn) : min), String(ms[0].startsOn)),
  endsOn: ms.reduce((max, m) => (String(m.endsOn) > max ? String(m.endsOn) : max), ""),
});

/**
 * Re-score every finalized week whose window covers one of the dates, in every in-season head-to-head league (or
 * one league), with the chat line once per week whose result changed. Deliberate repairs only: a commissioner's
 * retro move or scoring change, the operator scripts that fix bad ledger data, and a suspended game's resumed
 * innings filed under the date it started (SC1, the stat sync's resumedGameRescorer). An ordinary stat correction
 * never calls this: a final week stays as it was scored.
 */
export async function rescoreWeeksForDates(db: HostedDb, dates: string[], opts: { leagueId?: string; /** The chat line's reason; a stat correction by default. */ reason?: string; /** Leave playoff rounds alone (their bracket has moved on): a suspended game finished later (SC1). */ regularOnly?: boolean } = {}): Promise<FinalizeReport["rescored"]> {
  const out: FinalizeReport["rescored"] = [];
  const hit = Array.from(new Set(dates)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  if (hit.length === 0) return out;
  // Finished days are remembered for ten minutes; a correction must not read the old totals.
  resetDayTotalsCache();
  const leagues = await db.select().from(hostedLeagues)
    .where(opts.leagueId ? eq(hostedLeagues.id, opts.leagueId) : inSeasonLive());
  for (const league of leagues) {
    const format = String((league.settings as any)?.scoring?.format ?? "h2h_categories");
    if (!H2H.has(format)) continue;
    let rows: MatchupRow[] = [];
    try { rows = await loadMatchups(db, league); } catch (e) { console.warn(`[hosted-finalize] matchups for ${league.id}:`, e); continue; }
    for (const [week, ms] of byWeek(rows)) {
      if (ms.some((m) => m.status !== "final")) continue;
      if (opts.regularOnly && ms.some((m) => m.playoffRound != null)) continue;
      const { startsOn, endsOn } = weekSpan(ms);
      const inWeek = hit.filter((d) => d >= startsOn && d <= endsOn);
      if (inWeek.length === 0) continue;
      try {
        const r = await rescoreWeek(db, league.id, week);
        if (r.changed > 0) {
          out.push({ leagueId: league.id, week, changed: r.changed });
          await note(db, league.id, "week_rescored", { week, changed: r.changed, dates: inWeek }, `${weekLabel(ms)} was re-scored ${opts.reason ?? "after a stat correction"}: ${r.changed} result${r.changed === 1 ? "" : "s"} changed.`);
        }
      } catch (e) { console.warn(`[hosted-finalize] re-score ${league.id} week ${week}:`, e); }
    }
  }
  return out;
}

/**
 * Game ids to the dates they were played, from the mirrored schedule, else from the ledger. An
 * excluded game's week is found by its date.
 */
export async function datesForGames(db: HostedDb, gamePks: number[]): Promise<string[]> {
  if (gamePks.length === 0) return [];
  const out = new Set<string>();
  const sched = await db.select({ gameDate: hostedDaySchedule.gameDate }).from(hostedDaySchedule).where(inArray(hostedDaySchedule.gamePk, gamePks)).catch(() => []);
  for (const r of sched) out.add(String(r.gameDate).slice(0, 10));
  const led = await db.selectDistinct({ gameDate: hostedScoringEvents.gameDate }).from(ledgerRows()).where(inArray(hostedScoringEvents.gamePk, gamePks)).catch(() => []);
  for (const r of led) out.add(String(r.gameDate).slice(0, 10));
  return Array.from(out).sort();
}

/**
 * Scoring settings that change finished weeks: a new list of excluded games or dates
 * re-scores the finalized weeks covering what was added or removed, each under the rules it kept
 * (SC8). No other scoring change reaches a finished week.
 */
/** The chat line for a changed exclusion list: what scoring now leaves out. */
export function exclusionLine(now: { dates: string[]; gamePks: number[] }, diff: { dates: string[]; gamePks: number[] }): string {
  const parts: string[] = [];
  if (now.dates.length) parts.push(`${now.dates.length === 1 ? "the games on" : "games on"} ${now.dates.slice(0, 4).join(", ")}${now.dates.length > 4 ? ` and ${now.dates.length - 4} more dates` : ""}`);
  if (now.gamePks.length) parts.push(`${now.gamePks.length} single game${now.gamePks.length === 1 ? "" : "s"}`);
  const touched = diff.dates.length + diff.gamePks.length;
  return parts.length
    ? `The commissioner changed the excluded games. Scoring now leaves out ${parts.join(" and ")}. Finished weeks that cover the ${touched === 1 ? "change are" : "changes are"} re-scored.`
    : "The commissioner cleared the excluded games. Every game counts again, and finished weeks that were affected are re-scored.";
}

export async function rescoreForScoringChange(db: HostedDb, leagueId: string, before: any, after: any): Promise<FinalizeReport["rescored"]> {
  const out: FinalizeReport["rescored"] = [];
  const diff = exclusionChanges(resolveExcludeGames(before), resolveExcludeGames(after));
  const dates = new Set<string>(diff.dates);
  for (const d of await datesForGames(db, diff.gamePks)) dates.add(d);
  // SC8: the league median game, like every other scoring rule, counts from the next week to finish.
  // Finished weeks keep the rules they were played under, so turning it on or off re-scores nothing; the commissioner's
  // Re-Score With Current Rules (rescoreSeasonWithCurrentRules) brings it to past weeks on purpose.
  const exclusionChanged = diff.dates.length > 0 || diff.gamePks.length > 0;
  // The league hears what changed even when no finished week moves.
  if (exclusionChanged) await postSystemMessage(db, leagueId, exclusionLine(resolveExcludeGames(after), diff)).catch(() => {});
  if (dates.size === 0) return out;
  return rescoreWeeksForDates(db, Array.from(dates), { leagueId, reason: "after the excluded games changed" });
}

/** The chat line for Re-Score With Current Rules: what the commissioner did and how many results moved. */
export function currentRulesLine(weeks: number, changed: number): string {
  const what = weeks === 1 ? "the finished week" : `all ${weeks} finished weeks`;
  return `The commissioner re-scored ${what} with the current scoring rules: ${changed} result${changed === 1 ? "" : "s"} changed.`;
}

/**
 * Re-Score With Current Rules: every finished regular-season week of the season is scored again
 * under today's scoring rules, which replace the rules each week kept. Playoff rounds keep theirs: their bracket has
 * moved on. One commissioner log row (season_rescored) and one league chat line, written even when no result changed.
 * The website's POST .../rescore-current-rules calls it; a phone route can call it the same way.
 */
export async function rescoreSeasonWithCurrentRules(db: HostedDb, leagueId: string, actorUserId: string): Promise<{ weeks: number[]; changed: number; rescored: { week: number; changed: number }[] }> {
  const league = await leagueById(db, leagueId);
  if (!league) throw new DraftEngineError("not_found", "league not found");
  if (!H2H.has(String((league.settings as any)?.scoring?.format ?? "h2h_categories"))) throw new DraftEngineError("invalid", "Only a head-to-head league scores by the week, so there are no weeks to re-score.");
  if (league.state !== "in_season") throw new DraftEngineError("invalid", "Past weeks can be re-scored only while the season is under way.");
  const weeks = Array.from(byWeek(await loadMatchups(db, league)))
    .filter(([, ms]) => ms.every((m) => m.status === "final") && ms.every((m) => m.playoffRound == null))
    .map(([week]) => week).sort((a, b) => a - b);
  if (weeks.length === 0) throw new DraftEngineError("invalid", "No regular-season week is final yet, so there is nothing to re-score.");
  // Today's rules, read under the row lock, with no dated history: every option reads its value today on every day.
  await db.transaction((tx) => keepWeekRules(tx, league.id, Number(league.seasonYear), weeks, (settings) => captureWeekRules(settings, { current: true })));
  forgetLeagueDayTotals(league.id);
  const rescored: { week: number; changed: number }[] = [];
  for (const week of weeks) rescored.push({ week, changed: (await rescoreWeek(db, league.id, week)).changed });
  const changed = rescored.reduce((n, r) => n + r.changed, 0);
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "season_rescored", payload: { weeks, changed, rescored: rescored.filter((r) => r.changed > 0) }, createdAt: new Date(clockNow()) });
  await postSystemMessage(db, leagueId, currentRulesLine(weeks.length, changed)).catch(() => {});
  return { weeks, changed, rescored };
}

export async function finalizeDueWeeks(db: HostedDb, opts: FinalizeOpts = {}): Promise<FinalizeReport> {
  const nowMs = opts.nowMs ?? clockNow();
  const today = etDate(nowMs);
  const games = opts.gamesFor ?? ((d: HostedDb, a: string, b: string) => gamesBetween(d, a, b).catch(() => [] as ScheduleGame[]));
  const report: FinalizeReport = { leagues: 0, scored: [], rescored: [], started: [], advanced: [], closed: [], cuts: [], skipped: [] };
  // A8: finalization (weeks, re-scores, the season close's standings) reads the ledger fresh. One league's
  // run (the demo advance, a commissioner action) forgets only that league's remembered days.
  if (opts.leagueId) forgetLeagueDayTotals(opts.leagueId); else resetDayTotalsCache();

  const leagues = await db.select().from(hostedLeagues)
    .where(opts.leagueId ? eq(hostedLeagues.id, opts.leagueId) : inSeasonLive());

  for (const league of leagues) {
    const format = String((league.settings as any)?.scoring?.format ?? "h2h_categories");
    if (!H2H.has(format)) {
      // Guillotine leagues: a period whose games are final cuts its lowest team before anything else,
      // so the last cut crowns the champion ahead of the season close below.
      if (guillotineOn(league.settings) && league.state === "in_season") {
        try {
          const g = await runGuillotine(db, league, { nowMs, ready: (a, b) => weekReady(db, games, a, b, nowMs) });
          report.cuts.push(...g.cuts);
          for (const s of g.skipped) report.skipped.push({ leagueId: league.id, week: s.period, why: `guillotine: ${s.why}` });
        } catch (e: any) {
          report.skipped.push({ leagueId: league.id, week: 0, why: `guillotine: ${String(e?.message ?? e).slice(0, 200)}` });
        }
      }
      // WP9 9.3: a roto or points dynasty season ends on its final standings. The fun kinds close from the fun
      // worker (fun/seasonClose.ts), which also knows their picks.
      if (league.kind !== "dynasty" || league.state !== "in_season") continue;
      await closeAtSeasonEnd(db, league, games, today, nowMs, report);
      continue;
    }
    const teams = Number((league.settings as any)?.playoffs?.teams ?? 0);
    let rows = await loadMatchups(db, league);
    if (rows.length === 0) {
      // A head-to-head league with no schedule and no playoffs has no week or bracket to end on either: it closes at
      // Season Ends on its standings (SP4), or it would stay in season forever.
      if (!(teams > 0) && league.kind === "dynasty" && league.state === "in_season") await closeAtSeasonEnd(db, league, games, today, nowMs, report);
      continue;
    }
    report.leagues++;

    for (const [week, ms] of byWeek(rows)) {
      const { startsOn, endsOn } = weekSpan(ms);
      const open = ms.some((m) => m.status !== "final");
      if (open) {
        if (endsOn >= today) continue; // still being played
        if (!(await weekReady(db, games, startsOn, endsOn, nowMs))) {
          report.skipped.push({ leagueId: league.id, week, why: "games not final" });
          await noteUnscored(db, league.id, week, endsOn, weekBlockedReason(await games(db, startsOn, endsOn)), nowMs);
          continue;
        }
        try {
          await scoreWeek(db, league.id, week);
        } catch (e: any) {
          // Scoring itself failed (missing stats, a bad lineup row): the sweep moves on and the commissioner hears why (WP10 10.2).
          const why = String(e?.message ?? e).slice(0, 200);
          report.skipped.push({ leagueId: league.id, week, why: `scoring: ${why}` });
          await noteUnscored(db, league.id, week, endsOn, `scoring failed: ${why}`, nowMs);
          continue;
        }
        report.scored.push({ leagueId: league.id, week });
        await note(db, league.id, "week_finalized", { week }, `${weekLabel(ms)} is final.`);
      }
      // A final week stays as it was scored: a stat correction that lands after it never moves it.
    }

    // Playoffs: start on the calendar date once the regular season is final; advance when a round is final.
    rows = await loadMatchups(db, league);
    if (!(teams > 0)) {
      // SP4: a head-to-head league with no playoffs has no bracket to end on. Its final standings decide the champion, so it
      // closes at Season Ends the way a roto league does, once every week is final.
      if (league.kind === "dynasty" && league.state === "in_season" && rows.every((r) => r.status === "final")) {
        await closeAtSeasonEnd(db, league, games, today, nowMs, report, { recap: true });
      }
      continue;
    }
    const regular = rows.filter((r) => r.playoffRound == null);
    const playoff = rows.filter((r) => r.playoffRound != null);
    if (playoff.length === 0) {
      if (regular.length === 0 || regular.some((r) => r.status !== "final")) continue;
      const cal = resolveCalendar((league.settings as any)?.calendar, league.seasonYear, league.mode === "postseason" ? "postseason" : "season");
      if (!cal.playoffsStart || cal.playoffsStart > today) continue;
      try {
        const started: any = await startPlayoffs(db, league.id, "system", { nowMs });
        report.started.push(league.id);
        await postSystemMessage(db, league.id, `The playoffs have started. ${teams} teams are in.${started?.datesNote ? ` ${started.datesNote}` : ""}`).catch(() => {});
        await afterPlayoffStep(db, league.id, { toiletMatchups: started?.toiletMatchups, round: started?.round });
      } catch (e: any) {
        report.skipped.push({ leagueId: league.id, week: 0, why: `playoffs: ${e?.code ?? e?.message ?? e}` });
      }
      continue;
    }
    const currentRound = Math.max(...playoff.map((r) => Number(r.playoffRound)));
    const current = playoff.filter((r) => Number(r.playoffRound) === currentRound);
    if (current.some((r) => r.status !== "final")) continue;
    const champion = (league.settings as any)?.playoffs?.champion;
    // Crowned already, unless a side bracket (consolation, toilet bowl, placement games) still has a round to set.
    if (champion && !(league.settings as any)?.playoffs?.sidePending) {
      await closeCrowned(db, league.id, report, nowMs);
      continue;
    }
    try {
      const r: any = await advancePlayoffs(db, league.id, "system");
      report.advanced.push({ leagueId: league.id, round: r?.round, champion: r?.champion });
      // Toilet bowl and placement games: the side brackets get their lines and every new game reaches its teams.
      await afterPlayoffStep(db, league.id, r);
      // The close's own line names the champion; the crowned line is for a season a side bracket keeps open.
      const closed = r?.crowned ? await closeCrowned(db, league.id, report, nowMs) : false;
      if (r?.crowned && !closed) await postSystemMessage(db, league.id, "The playoffs are over. The champion is crowned.").catch(() => {});
      else if (!r?.crowned && r?.round) await postSystemMessage(db, league.id, `Playoff round ${r.round} is set.`).catch(() => {});
    } catch (e: any) {
      report.skipped.push({ leagueId: league.id, week: currentRound, why: `advance: ${e?.code ?? e?.message ?? e}` });
    }
  }
  return report;
}

/**
 * A season with no bracket to end on (WP9 9.3: roto and points; SP4: head-to-head with no playoffs) closes on its final
 * standings the day after Season Ends, once that day's games are final. `recap`: a head-to-head league's last weeks
 * get their recaps first (SP8).
 */
async function closeAtSeasonEnd(db: HostedDb, league: any, games: NonNullable<FinalizeOpts["gamesFor"]>, today: string, nowMs: number, report: FinalizeReport, opts: { recap?: boolean } = {}): Promise<void> {
  const cal = resolveCalendar((league.settings as any)?.calendar, league.seasonYear, league.mode === "postseason" ? "postseason" : "season");
  const over = seasonOver({ today, mode: "season", seasonEnd: cal.seasonEnd, pendingPicks: 0 });
  if (!over.over) return;
  if (!(await weekReady(db, games, cal.seasonEnd, cal.seasonEnd, nowMs))) { report.skipped.push({ leagueId: league.id, week: 0, why: "season end: games not final" }); return; }
  if (opts.recap) await recapBeforeClose(db, league, nowMs);
  try {
    await closeSeason(db, league, "system", await finalStandingsRows(db, league), { reason: over.reason, nowMs, leaders: await closeLeaders(db, league) });
    report.closed.push(league.id);
  } catch (e: any) {
    report.skipped.push({ leagueId: league.id, week: 0, why: `season close: ${e?.code ?? e?.message ?? e}` });
  }
}

/** SP8: post the recaps a league is still owed (the final week's above all) while it is in season. A demo or sample league gets none, as from the sweep. */
async function recapBeforeClose(db: HostedDb, league: any, nowMs: number): Promise<void> {
  if (league.visibility === "sample" || isDemoLeague(league)) return;
  try {
    const fresh = await leagueById(db, league.id);
    if (fresh) await recapLeague(db, fresh, nowMs);
  } catch (e) { console.warn(`[hosted-finalize] recap before the close of ${league.id}:`, e); }
}

/**
 * F8: a head-to-head season closes once its champion is crowned and no side bracket has a round
 * left, as a roto or points season closes at Season Ends: the closing standings go into the history and the league
 * moves to the offseason, where moves follow Offseason Mode. True when it closed.
 */
async function closeCrowned(db: HostedDb, leagueId: string, report: FinalizeReport, nowMs: number): Promise<boolean> {
  const league = await leagueById(db, leagueId);
  const playoffs = (league?.settings as any)?.playoffs;
  if (!league || league.state !== "in_season" || !playoffs?.champion || playoffs.sidePending) return false;
  // SP8: the final's recap goes out before the league leaves the season, or the recap sweep (in-season leagues only) never sends it.
  await recapBeforeClose(db, league, nowMs);
  try {
    await closeSeason(db, league, "system", await finalStandingsRows(db, league), { reason: "The playoffs are over.", nowMs, leaders: await closeLeaders(db, league) });
    report.closed.push(leagueId);
    return true;
  } catch (e: any) {
    report.skipped.push({ leagueId, week: 0, why: `season close: ${e?.code ?? e?.message ?? e}` });
    return false;
  }
}
