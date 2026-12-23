/**
 * The desktop Players tab's extra data on GET /fun/available,
 * kept out of the route so the route carries only a small hook:
 *
 *  - `range` (season | l30 | l14 | l7): for l*, each player's ytd, cats and
 *    points are ledger totals over the window (playersRange.ts). Rank and $ stay
 *    the season's Player Values.
 *  - `window7`, per player `g7`, and one top-level `teamSched7` keyed by club
 *    (playersSchedule.ts): the week is sent once per club on the board, not per
 *    player (a dynasty board is thousands of rows; per-player weeks added about
 *    1 MB of JSON). A player whose club key differs from his `team` string
 *    carries `schedTeam`. Minor leaguers get g7 null and no entry.
 *  - `capabilities`: what this server's endpoint supports, so the client can
 *    hide controls an older deploy would ignore.
 *  - Probable Pitchers: on a pitcher board each player carries
 *    `starts7` ([{date, opp, home}], his announced starts in window7) and `gs7`
 *    (their count), read from the same schedule games (the mirror stores
 *    statsapi's probablePitcher hydrate; no new source), with capability
 *    "probables". `probablesThrough` is the last day in the window that has a
 *    probable named anywhere: clubs announce about five days ahead.
 */
import type { HostedDb } from "../core/db";
import type { ScoringContext } from "@shared/hosted/scoringFormats";
import { leagueRangeTotals, leagueSeasonFloors, parseRange, rangeMeta, rangeStatsFor, type RangeMeta, type RangeTotals } from "./playersRange";
import { scheduleForWindow, teamWeeks, weekForTeam, window7, type SchedDay, type Window7 } from "./playersSchedule";
import { isVoidStatus, type ScheduleGame } from "./daySchedule";
import { abbrevFor, teamIdFor } from "./mlbTeams";

export const RANGE_CAPABILITIES = ["range:l30", "range:l14", "range:l7"] as const;
export const SCHEDULE_CAPABILITIES = ["g7", "schedule"] as const;
/** Every capability the endpoint serves for a stat board (dynasty, Playoff Draft). */
export const PLAYERS_CAPABILITIES: string[] = [...RANGE_CAPABILITIES, ...SCHEDULE_CAPABILITIES];

export interface PlayersMeta { rangeMeta: RangeMeta; window7: Window7; capabilities: string[]; /** Pitcher boards: the last date in window7 with any probable starter named, null when none is. */ probablesThrough?: string | null }

export interface ProbableStart { date: string; opp: string | null; home: boolean }

/** Each pitcher's announced starts in the window, by MLBAM id, in date order; postponed and cancelled games do not count. */
export function probableStarts(games: ScheduleGame[], w: Window7): { byMlbam: Map<number, ProbableStart[]>; through: string | null } {
  const byMlbam = new Map<number, ProbableStart[]>();
  let through: string | null = null;
  const sorted = games.slice().sort((a, b) => String(a.gameDate).localeCompare(String(b.gameDate)) || (a.startUtc ? new Date(a.startUtc).getTime() : 0) - (b.startUtc ? new Date(b.startUtc).getTime() : 0));
  for (const g of sorted) {
    const d = String(g.gameDate).slice(0, 10);
    if (d < w.from || d > w.to || isVoidStatus(String(g.status ?? ""))) continue;
    const sides: [number | null | undefined, boolean][] = [[g.homeProbableMlbam, true], [g.awayProbableMlbam, false]];
    for (const [id, home] of sides) {
      if (id == null) continue;
      if (!through || d > through) through = d;
      const opp = home ? (g.awayAbbrev ?? abbrevFor(g.awayTeamId)) : (g.homeAbbrev ?? abbrevFor(g.homeTeamId));
      const list = byMlbam.get(Number(id)) ?? [];
      list.push({ date: d, opp: opp ?? null, home });
      byMlbam.set(Number(id), list);
    }
  }
  return { byMlbam, through };
}

export interface PlayersExtras {
  meta: PlayersMeta;
  /** The player object with g7 added (and schedTeam when his club key is not his `team`), and ytd / cats / points replaced by the range line when a range is on. */
  decorate<T extends { id: string; team?: string | null }>(out: T, opts?: { minor?: boolean; /** His MLBAM id, for his probable starts on a pitcher board. */ mlbamId?: number | null }): T & { g7: number | null; schedTeam?: string; starts7?: ProbableStart[]; gs7?: number };
  /** Seven days per club for every club a decorated (non-minor) player is on. Call after decorating the board. */
  teamSched7(): Record<string, SchedDay[]>;
}

export interface PlayersExtrasInput {
  league: { id: string; settings: any; visibility?: string | null; mode?: string | null };
  /** The raw `range` query value. */
  range: unknown;
  /** The league's effective today (etDate(clockNow()), frozen for a sample league). */
  today: string;
  slot: "H" | "P";
  /** Category keys the season path puts in `cats`, in its order. */
  categories: string[];
  weights: Record<string, number>;
  ctx?: ScoringContext | null;
  /** False on boards whose stats are not ledger lines (Long Ball): the range is ignored and not advertised. */
  ranges?: boolean;
  /** The season the Season view's lines are from; the league's per-game floor is added over it. */
  statsSeason?: number;
  fetcher?: (from: string, to: string) => Promise<any>;
}

/** The response fields alone, for a board with no players to decorate (a Playoff Draft before its field is set). */
export function playersMeta(range: unknown, today: string): PlayersMeta {
  return { rangeMeta: rangeMeta(parseRange(range), today), window7: window7(today), capabilities: PLAYERS_CAPABILITIES.slice() };
}

/** Schedule and range data for one request: one schedule read (cached a minute) and at most one ledger read (cached per league, range and day). */
export async function playersExtras(db: HostedDb, input: PlayersExtrasInput): Promise<PlayersExtras> {
  const ranges = input.ranges !== false;
  const meta = rangeMeta(ranges ? parseRange(input.range) : "season", input.today);
  const w = window7(input.today);
  const [games, totals, seasonFloors] = await Promise.all([
    scheduleForWindow(db, w, input.fetcher).catch(() => []),
    ranges ? leagueRangeTotals(db, input.league, meta) : Promise.resolve(new Map<string, RangeTotals>()),
    ranges && meta.range === "season" && input.statsSeason ? leagueSeasonFloors(db, input.league, input.statsSeason, input.today) : Promise.resolve(new Map<string, number>()),
  ]);
  const weekOf = weekForTeam(teamWeeks(games, w), w);
  const on = meta.range !== "season";
  const sched: Record<string, SchedDay[]> = {};
  const keyOf = new Map<string, string | null>();
  const clubKey = (team: string | null | undefined): string | null => {
    const raw = String(team ?? "");
    if (keyOf.has(raw)) return keyOf.get(raw)!;
    const k = abbrevFor(teamIdFor(raw));
    keyOf.set(raw, k);
    return k;
  };
  const empty = on ? rangeStatsFor(undefined, input.slot, input.categories, input.weights, input.ctx) : null;
  const probables = input.slot === "P" ? probableStarts(games, w) : null;
  const caps = ranges ? PLAYERS_CAPABILITIES.slice() : [...SCHEDULE_CAPABILITIES];
  if (probables) caps.push("probables");
  return {
    meta: { rangeMeta: meta, window7: w, capabilities: caps, ...(probables ? { probablesThrough: probables.through } : {}) },
    decorate(out, opts = {}) {
      const wk = opts.minor ? null : weekOf(out.team);
      const res: any = { ...out, g7: wk ? wk.g7 : null };
      if (probables) {
        const starts = opts.mlbamId != null ? probables.byMlbam.get(Number(opts.mlbamId)) ?? [] : [];
        res.starts7 = starts; res.gs7 = starts.length;
      }
      if (wk) {
        const key = clubKey(out.team)!;
        if (!sched[key]) sched[key] = wk.sched7;
        if (key !== out.team) res.schedTeam = key;
      }
      if (on) {
        const t = totals.get(out.id);
        // Players without a ledger row in the window share one zero line (most of a dynasty universe).
        const st = t ? rangeStatsFor(t, input.slot, input.categories, input.weights, input.ctx) : empty!;
        res.ytd = { ...st.ytd }; res.cats = { ...st.cats }; res.points = st.points;
      } else if (seasonFloors.has(out.id)) {
        // The Season view's points come from his MLB line, which cannot see a game: the league's floor adds on here.
        res.points = Math.round((Number(res.points ?? 0) + seasonFloors.get(out.id)!) * 10) / 10;
      }
      return res;
    },
    teamSched7: () => sched,
  };
}
