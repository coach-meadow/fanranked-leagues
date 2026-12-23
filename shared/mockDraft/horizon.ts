import { rosterless, totalRosterSpots, type DraftState, type PoolPlayer } from "./types";
import { isUserPick, teamPicks } from "./engine";
import { draftSeason } from "./dynastyPool";
import { WINDOW_SEASON_COUNT, type PlayerHorizon } from "./horizonValue";

/**
 * Value horizon for baseball dynasty mocks (Mock Draft Machine Phase 2): the
 * room's 1/3/5-season sort and the recap's three-season window (win now vs
 * later), read from the finished values on each pool player.
 *
 * The values themselves are computed on the server when the pool is built
 * (shared/mockDraft/horizonValue.ts, called by
 * server/baseball/dynastyMockPool.ts): Frank's seven-year projected dollars
 * for MLB players, the rank-based value for prospects until
 * their ETA. The Dynasty Window seasons count a prospect
 * as 0 before his ETA season; the 1/3/5 sort keeps his full
 * rank-based value. This module does no value math: it ranks,
 * sorts and sums the shipped numbers. A pool without them (redraft,
 * football, a dynasty draft saved before Oct 6 2026) has no horizon: the
 * sort chips and the recap card hide (`hasHorizon`). Pure and RNG-free.
 */

export type Horizon = 1 | 3 | 5;
export const HORIZONS: readonly Horizon[] = [1, 3, 5];
export const WINDOW_SEASONS = WINDOW_SEASON_COUNT;

type HorizonPlayer = Pick<PoolPlayer, "horizon">;

const KEY: Record<Horizon, "h1" | "h3" | "h5"> = { 1: "h1", 3: "h3", 5: "h5" };

/** True when the pool carries server-computed horizon values. */
export function hasHorizon(pool: readonly HorizonPlayer[]): boolean {
  return pool.some((p) => p.horizon != null);
}

/** The shipped Dynasty Window season values (zeros when none shipped). */
export function windowValues(p: HorizonPlayer): number[] {
  const w = p.horizon?.window ?? [];
  return Array.from({ length: WINDOW_SEASONS }, (_, k) => w[k] ?? 0);
}

/** The shipped value over a horizon (0 when none shipped). */
export function horizonValue(p: HorizonPlayer, horizon: Horizon): number {
  const h: PlayerHorizon | null | undefined = p.horizon;
  return h ? h[KEY[horizon]] : 0;
}

/** Rank (1 = most valuable) of every pool player over a horizon; ties by
 *  board order then id, so the order is stable. */
export function horizonRanks(pool: PoolPlayer[], horizon: Horizon): Map<string, number> {
  const scored = pool.map((p) => ({ id: p.id, v: horizonValue(p, horizon), adp: p.adp ?? Infinity }));
  scored.sort((a, b) => b.v - a.v || a.adp - b.adp || a.id.localeCompare(b.id));
  return new Map(scored.map((s, i) => [s.id, i + 1]));
}

/** The season the draft's values start at: the one the pool's values were
 *  built for, else the config's own, else the draft season of today. */
export function firstSeasonOf(state: Pick<DraftState, "config" | "pool">, now: Date = new Date()): number {
  const built = state.pool.find((p) => p.horizon != null)?.horizon?.season;
  return built ?? state.config.dynastySeason ?? draftSeason(now);
}

/** A team's drafted players. In a traded-pick prospect draft (`userPicks`)
 *  the human's roster is exactly the picks they controlled; the slot's other
 *  picks were the CPU's. */
export function rosterOf(state: DraftState, teamIndex: number): PoolPlayer[] {
  const human = state.config.userTeams.includes(teamIndex);
  if (!(state.config.userPicks && state.config.userPicks.length)) return teamPicks(state, teamIndex);
  const byId = new Map(state.pool.map((p) => [p.id, p]));
  return state.picks
    .filter((pk) => pk.teamIndex === teamIndex && isUserPick(state, pk) === human)
    .map((pk) => byId.get(pk.playerId)!)
    .filter(Boolean);
}

export interface WindowTeam {
  teamIndex: number;
  /** Strength per season: the sum of the team's best `starters` season values. */
  seasons: number[];
  /** Rank among the room per season (1 = best). */
  ranks: number[];
  /** Mean value per player over each horizon (1, 3, 5), whole roster. */
  horizons: Record<Horizon, number>;
}

export type WindowRead = "win-now" | "later" | "balanced";

export interface DynastyWindow {
  firstSeason: number;
  teams: WindowTeam[];
}

/**
 * Every team's strength for the next three seasons (best starters by that
 * season's shipped window value; a prospect counts 0 before his ETA season,
 * per horizonValue.ts) and its rank in the room, plus each roster's
 * horizon averages.
 */
export function dynastyWindow(state: DraftState, firstSeason: number): DynastyWindow {
  // Full rosters count their best starters; a prospect, first-year or
  // supplemental draft (no roster shape) counts everyone drafted.
  const starters = rosterless(state.config)
    ? Infinity
    : Math.max(1, totalRosterSpots(state.config.slots) - (state.config.slots.BN ?? 0));
  const teams: WindowTeam[] = [];
  for (let t = 0; t < state.config.teams; t++) {
    const roster = rosterOf(state, t).filter((p) => p.position !== "PICK");
    const values = roster.map(windowValues);
    const seasons: number[] = [];
    for (let k = 0; k < WINDOW_SEASONS; k++) {
      const best = values.map((v) => v[k]).sort((a, b) => b - a).slice(0, starters);
      seasons.push(Math.round(best.reduce((a, b) => a + b, 0) * 10) / 10);
    }
    const horizons = {} as Record<Horizon, number>;
    for (const h of HORIZONS) {
      const mean = roster.length ? roster.reduce((a, p) => a + horizonValue(p, h), 0) / roster.length : 0;
      horizons[h] = Math.round(mean * 100) / 100;
    }
    teams.push({ teamIndex: t, seasons, ranks: [], horizons });
  }
  for (let k = 0; k < WINDOW_SEASONS; k++) {
    const order = [...teams].sort((a, b) => b.seasons[k] - a.seasons[k] || a.teamIndex - b.teamIndex);
    order.forEach((team, i) => { team.ranks[k] = i + 1; });
  }
  return { firstSeason, teams };
}

/** Win now when the team ranks at least two places better this season than
 *  in season three; later for the reverse; balanced otherwise. */
export function windowRead(team: Pick<WindowTeam, "ranks">): WindowRead {
  const now = team.ranks[0];
  const later = team.ranks[WINDOW_SEASONS - 1];
  if (now + 2 <= later) return "win-now";
  if (later + 2 <= now) return "later";
  return "balanced";
}

export const WINDOW_READ_COPY: Record<WindowRead, string> = {
  "win-now": "Built to win now",
  later: "Built for later",
  balanced: "Balanced window",
};

/** A team's place in the room by roster value over a horizon (1 = best). */
export function horizonPlace(window: DynastyWindow, teamIndex: number, horizon: Horizon): number {
  const order = [...window.teams].sort((a, b) => b.horizons[horizon] - a.horizons[horizon] || a.teamIndex - b.teamIndex);
  return order.findIndex((t) => t.teamIndex === teamIndex) + 1;
}

/** A team's best players over a horizon, most valuable first. */
export function topByHorizon(state: DraftState, teamIndex: number, horizon: Horizon, n = 3): PoolPlayer[] {
  return rosterOf(state, teamIndex)
    .filter((p) => p.position !== "PICK")
    .map((p) => ({ p, v: horizonValue(p, horizon) }))
    .sort((a, b) => b.v - a.v || a.p.id.localeCompare(b.p.id))
    .slice(0, n)
    .map((x) => x.p);
}
