/**
 * The next seven days of each club's schedule for the desktop Players tab
 *: `g7` is how many MLB games a player's team plays from the
 * league's effective today through six days on (a doubleheader counts two), and
 * `sched7` is that week day by day. Read from the hosted_day_schedule mirror
 * (the fun worker keeps about ten days ahead); a date the mirror has no games
 * for is filled from the statsapi schedule (scheduleDaysAhead, cached six
 * hours) so a sample league frozen on an old date, or a gap in the worker,
 * still gets its week. Computed once per club and shared by every player on it.
 */
import { shiftIsoDay } from "@shared/hosted/etTime";
import type { HostedDb } from "../core/db";
import { gamesBetween, isVoidStatus, scheduleDaysAhead, fetchScheduleBlob, type ScheduleGame } from "./daySchedule";
import { abbrevFor, teamIdFor } from "./mlbTeams";

export interface Window7 { from: string; to: string }
export interface SchedDay { date: string; opp: string | null; home: boolean | null; games: number }
export interface TeamWeek { g7: number; sched7: SchedDay[] }

export function window7(today: string): Window7 {
  return { from: today, to: shiftIsoDay(today, 6) };
}

export function windowDates(w: Window7): string[] {
  const out: string[] = [];
  for (let d = w.from; d <= w.to; d = shiftIsoDay(d, 1)) out.push(d);
  return out;
}

const cache = new Map<string, { at: number; games: ScheduleGame[] }>();
const CACHE_MS = 60_000;
export function resetPlayersScheduleCache(): void { cache.clear(); }

/**
 * The window's games: one mirror read, plus a statsapi fill for the dates the
 * mirror has nothing on. Cached a minute (statuses move; the week does not).
 */
export async function scheduleForWindow(db: HostedDb, w: Window7, fetcher: (from: string, to: string) => Promise<any> = fetchScheduleBlob): Promise<ScheduleGame[]> {
  const key = `${w.from}|${w.to}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.games;
  let games: ScheduleGame[] = [];
  try { games = await gamesBetween(db, w.from, w.to); } catch { games = []; }
  const have = new Set(games.map((g) => String(g.gameDate).slice(0, 10)));
  const missing = windowDates(w).filter((d) => !have.has(d));
  if (missing.length) {
    const fill = await scheduleDaysAhead(missing[0], missing[missing.length - 1], fetcher).catch(() => [] as ScheduleGame[]);
    const want = new Set(missing);
    const seen = new Set(games.map((g) => g.gamePk));
    for (const g of fill) if (want.has(String(g.gameDate).slice(0, 10)) && !seen.has(g.gamePk)) { games.push(g); seen.add(g.gamePk); }
  }
  cache.set(key, { at: Date.now(), games });
  return games;
}

/** Each club's week: games per day (postponed and cancelled games do not count), the first game's opponent and side. */
export function teamWeeks(games: ScheduleGame[], w: Window7): Map<number, TeamWeek> {
  const dates = windowDates(w);
  const byTeamDay = new Map<string, ScheduleGame[]>();
  const teams = new Set<number>();
  for (const g of games) {
    if (isVoidStatus(String(g.status ?? ""))) continue;
    const d = String(g.gameDate).slice(0, 10);
    for (const tid of [g.homeTeamId, g.awayTeamId]) {
      teams.add(tid);
      const k = `${tid}|${d}`;
      const list = byTeamDay.get(k) ?? [];
      list.push(g);
      byTeamDay.set(k, list);
    }
  }
  const out = new Map<number, TeamWeek>();
  for (const tid of teams) {
    let g7 = 0;
    const sched7 = dates.map((date): SchedDay => {
      const list = (byTeamDay.get(`${tid}|${date}`) ?? []).slice().sort((a, b) => (a.startUtc ? new Date(a.startUtc).getTime() : 0) - (b.startUtc ? new Date(b.startUtc).getTime() : 0));
      g7 += list.length;
      const first = list[0];
      if (!first) return { date, opp: null, home: null, games: 0 };
      const home = first.homeTeamId === tid;
      const opp = home ? (first.awayAbbrev ?? abbrevFor(first.awayTeamId)) : (first.homeAbbrev ?? abbrevFor(first.homeTeamId));
      return { date, opp: opp ?? null, home, games: list.length };
    });
    out.set(tid, { g7, sched7 });
  }
  return out;
}

/** A per-team lookup: a club with no games in the window gets a week of off days; an unknown club (a free agent, a minor leaguer's affiliate) gets null. */
export function weekForTeam(weeks: Map<number, TeamWeek>, w: Window7): (team: string | null | undefined) => TeamWeek | null {
  const memo = new Map<string, TeamWeek | null>();
  const offWeek: TeamWeek = { g7: 0, sched7: windowDates(w).map((date) => ({ date, opp: null, home: null, games: 0 })) };
  return (team) => {
    const k = String(team ?? "").toUpperCase();
    if (memo.has(k)) return memo.get(k)!;
    const tid = teamIdFor(k);
    const v = tid == null ? null : weeks.get(tid) ?? offWeek;
    memo.set(k, v);
    return v;
  };
}
