/**
 * The Team tab's Schedule view on the server (Team Page Views wave B, Oct 30 2026): the seven days after the date for
 * each roster row. The games and probable starters come from the schedule the streamers read
 * (streamerEngine.fetchProbableGames); Matchup Ratings come from Frank's hitter and pitcher streamer boards, which
 * price today onward, so a day already played has no rating (a dash). shared/hosted/teamViewSchedule.ts owns the
 * days, the rating scale and the row's Games, Avg and Total.
 */
import { fetchProbableGames, getStreamerBoardForDate, type ProbableGame, getHitterBoard, getValueLines } from "../frankValues";
import { fetchWithTimeout } from "../../lib/http";
import { clockNow } from "../../lib/clock";
import { createBoundedCache } from "../../cache";
import { etDate } from "../scoring/statSync";
import { abbrevFor, teamIdFor } from "./mlbTeams";
import { countingRows } from "@shared/hosted/teamDayTotals";
import type { ViewCells } from "@shared/hosted/teamViewCells";
import { isStarterBy } from "@shared/hosted/teamViewTrends";
import {
  matchupRating, parseScheduleOpt, scheduleCells, scheduleDays, shortName, starterGames, startersPlaying,
  type SchedDay, type SchedGame,
} from "@shared/hosted/teamViewSchedule";
import type { CellViewInput, CellViewResult } from "./teamViewCells";

export interface Probable { name: string | null; hand: "L" | "R" | null }

export interface ScheduleDeps {
  games: (from: string, days: number, postseason: boolean) => Promise<ProbableGame[]>;
  probables: (mlbamIds: number[]) => Promise<Map<number, Probable>>;
  /** Stream Scores by `${mlbamId}|${date}` for the days given (today onward): hitters' days and pitchers' starts. */
  scores: (days: string[]) => Promise<{ hitters: Map<string, number>; pitchers: Map<string, number> }>;
  /** Each pitcher's starts this season (the season value lines' gs). */
  seasonStarts: (season: number) => Promise<Map<string, number>>;
  today: () => string;
}

const probableCache = createBoundedCache<Probable>({ name: "team-sched-probables", maxEntries: 2_000 });

async function loadProbables(ids: number[]): Promise<Map<number, Probable>> {
  const want = Array.from(new Set(ids)).filter((id) => !probableCache.has(String(id)));
  for (let i = 0; i < want.length; i += 100) {
    const chunk = want.slice(i, i + 100);
    const res = await fetchWithTimeout(`https://statsapi.mlb.com/api/v1/people?personIds=${chunk.join(",")}&fields=people,id,fullName,pitchHand,code`, { timeoutMs: 15_000 }).catch(() => null);
    const json: any = res?.ok ? await res.json().catch(() => null) : null;
    for (const p of json?.people ?? []) {
      const hand = p?.pitchHand?.code === "L" || p?.pitchHand?.code === "R" ? p.pitchHand.code : null;
      if (p?.id) probableCache.set(String(p.id), { name: p.fullName ?? null, hand }, 24 * 3600_000);
    }
  }
  const out = new Map<number, Probable>();
  for (const id of ids) { const v = probableCache.get(String(id)); if (v) out.set(id, v); }
  return out;
}

async function loadScores(days: string[]): Promise<{ hitters: Map<string, number>; pitchers: Map<string, number> }> {
  const hitters = new Map<string, number>(), pitchers = new Map<string, number>();
  if (!days.length) return { hitters, pitchers };
  const want = new Set(days);
  // The hitter board's seven days run from today; a doubleheader is one row, the hitter's whole day.
  const [board, starts] = await Promise.all([
    getHitterBoard(7).catch(() => null),
    Promise.all(days.map((d) => getStreamerBoardForDate(d).catch(() => []))),
  ]);
  for (const g of board?.games ?? []) if (want.has(g.date) && g.score != null) hitters.set(`${g.mlbamId}|${g.date}`, g.score);
  for (const s of starts.flat()) if (want.has(s.date) && s.score != null) pitchers.set(`${s.mlbamId}|${s.date}`, s.score);
  return { hitters, pitchers };
}

const defaultDeps: ScheduleDeps = {
  games: (from, days, postseason) => fetchProbableGames(from, days, { postseason }),
  probables: loadProbables,
  scores: loadScores,
  seasonStarts: async (season) => new Map((await getValueLines(season, "display")).pitchers.map((l) => [l.playerId, Number(l.stats.gs ?? 0)] as const)),
  today: () => etDate(clockNow()),
};

/** How far ahead the pitcher board prices a day (its route admits up to ten days out). */
const BOARD_DAYS_AHEAD = 10;

export async function scheduleView(input: CellViewInput, deps: ScheduleDeps = defaultDeps): Promise<CellViewResult> {
  const opt = parseScheduleOpt(input.opt);
  const days = scheduleDays(input.window.to);
  const games = await deps.games(days[0], days.length, input.league?.mode === "postseason").catch(() => [] as ProbableGame[]);
  const spIds = games.flatMap((g) => [g.homeProbable, g.awayProbable]).filter((id): id is number => id != null);
  const today = deps.today();
  const lastRated = new Date(Date.parse(`${today}T12:00:00Z`) + BOARD_DAYS_AHEAD * 86400_000).toISOString().slice(0, 10);
  const [probables, scores, seasonStarts] = await Promise.all([
    deps.probables(spIds),
    opt === "rate" ? deps.scores(days.filter((d) => d >= today && d <= lastRated)) : Promise.resolve({ hitters: new Map<string, number>(), pitchers: new Map<string, number>() }),
    deps.seasonStarts(input.window.season).catch(() => new Map<string, number>()),
  ]);
  const byTeamDay = new Map<string, ProbableGame[]>();
  for (const g of games) for (const t of [g.homeTeamId, g.awayTeamId]) {
    const k = `${t}|${g.date}`;
    byTeamDay.set(k, [...(byTeamDay.get(k) ?? []), g]);
  }

  const rows = new Map<string, ViewCells>();
  const playing: { slot: string | null; days: SchedDay[]; starter: boolean }[] = [];
  for (const r of input.rows) {
    const tid = teamIdFor(r.team ?? null);
    const dayGames = days.map((d) => (tid != null ? byTeamDay.get(`${tid}|${d}`) ?? [] : []));
    // A starter (outlined starts, Games as "2 GS", rated on his starts): a pitcher with more than a few starts this
    // season, or one listed to start this week.
    const startsThisWeek = dayGames.flat().some((g) => r.mlbamId != null && (g.homeTeamId === tid ? g.homeProbable : g.awayProbable) === r.mlbamId);
    const starter = r.pitcher && (isStarterBy(seasonStarts.get(r.playerId) ?? 0) || startsThisWeek);
    const schedDays: SchedDay[] = dayGames.map((list, i) => {
      if (!list.length) return r.il ? "IL" : "Off";
      return list.map((g): SchedGame => {
        const home = g.homeTeamId === tid;
        const opp = abbrevFor(home ? g.awayTeamId : g.homeTeamId) ?? "";
        const key = `${r.mlbamId}|${days[i]}`;
        if (r.pitcher) {
          const starts = r.mlbamId != null && (home ? g.homeProbable : g.awayProbable) === r.mlbamId;
          // The pitcher board rates starts; a reliever's games and a starter's off days have no rating.
          const dim = starter && !starts;
          return { opp, home, starts, ...(dim ? { dim } : {}), ...(opt === "rate" && !dim ? { r: starts ? matchupRating(scores.pitchers.get(key)) : null } : {}) };
        }
        const spId = home ? g.awayProbable : g.homeProbable;
        const sp = spId != null ? probables.get(spId) : undefined;
        return { opp, home, sp: shortName(sp?.name), hand: sp?.hand ?? null, ...(opt === "rate" ? { r: matchupRating(scores.hitters.get(key)) } : {}) };
      });
    });
    rows.set(r.playerId, scheduleCells(schedDays, { starter }));
    playing.push({ slot: r.slot, days: schedDays, starter });
  }
  const counted = (pitcher: boolean) => countingRows(input.rows.map((r, i) => ({ ...r, ...playing[i] })).filter((r) => r.pitcher === pitcher), input.startersOnly);
  return {
    rows,
    totals: { hitters: startersPlaying(counted(false)), pitchers: startersPlaying(counted(true)) },
    meta: { days, opt, today, starterGames: { H: starterGames(counted(false)), P: starterGames(counted(true)) } },
  };
}
