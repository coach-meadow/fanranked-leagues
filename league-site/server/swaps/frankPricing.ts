/**
 * server/hosted/frankPricing.ts on a site without Frank: nothing is priced. `valuate` answers no players, so every
 * dollar, rank and category score built on it is absent, the way a player outside the priced pool already is. What is
 * left is the shape of a league's settings, not a value.
 */
export interface StatLine { playerId: string; name?: string; team?: string | null; positions?: string[]; stats: Record<string, number | null | undefined> }

export interface CategoryDef {
  key: string;
  label: string;
  kind: "counting" | "rate";
  ptKey?: string;
  scoring?: string;
  negative?: boolean;
  weights?: Record<string, number>;
}

export interface ValuationConfig {
  teams: number;
  budget: number;
  rosterHitters: number;
  rosterPitchers: number;
  hitterSplit: number;
  mode: "categories" | "points";
  hitterCats: string[];
  pitcherCats: string[];
  pointsWeights?: { hitters: Record<string, number>; pitchers: Record<string, number> };
  customCats?: { hitters: CategoryDef[]; pitchers: CategoryDef[] };
}

interface ValuedPlayer {
  playerId: string; name?: string; team?: string | null; positions?: string[];
  value: number;
  dollars: number;
  catValues: Record<string, number>;
  stats: Record<string, number | null | undefined>;
}
interface Priced { hitters: ValuedPlayer[]; pitchers: ValuedPlayer[]; scaled?: { hitters: ValuedPlayer[]; pitchers: ValuedPlayer[] } }
interface Lines { hitters: StatLine[]; pitchers: StatLine[] }

export function valuate(_hitters: StatLine[], _pitchers: StatLine[], _cfg?: ValuationConfig, _opts?: object): Priced {
  return { hitters: [], pitchers: [] };
}

/** The league a config starts from before its own settings go over it. */
export const DEFAULT_VALUATION_CONFIG: ValuationConfig = {
  teams: 12, budget: 260, rosterHitters: 14, rosterPitchers: 9, hitterSplit: 0.67,
  mode: "categories",
  hitterCats: ["runs", "hr", "rbi", "sb", "avg"],
  pitcherCats: ["wins", "saves", "so", "era", "whip"],
};

/** Teams times roster depth: arithmetic on the league, so it stays. */
export function poolSizes(cfg: Pick<ValuationConfig, "teams" | "rosterHitters" | "rosterPitchers">): { hitters: number; pitchers: number } {
  return { hitters: Math.round(cfg.teams * cfg.rosterHitters), pitchers: Math.round(cfg.teams * cfg.rosterPitchers) };
}

/** No category is priced, so the note on how rate categories are weighted has none to list. */
export const HITTER_CATEGORIES: CategoryDef[] = [];
export const PITCHER_CATEGORIES: CategoryDef[] = [];

// The rest only prepares lines for `valuate` or adjusts what it answered, so none of it reaches a screen here.
export const H2H_RATE_NOISE_WEIGHT = 1;
/** No innings are enough for a pace that does not exist. */
export const PACE_SHOW_IP = Infinity;
export const paceToFullSeason = (_lines: StatLine[], _type: "hitter" | "pitcher", _opts?: object): StatLine[] => [];
export const scaleCounts = (line: StatLine, _type: "hitter" | "pitcher", _factor: number): StatLine => line;
export const calendarShare = (_date: string, _start: string, _end: string): number => 1;
export const seasonShare = (type: "hitter" | "pitcher", stats: Record<string, unknown>): { full: number; played: number; share: number } =>
  ({ full: 0, played: Number((type === "hitter" ? stats.pa : stats.ip) ?? 0), share: 0 });
/** Asked only of a projected line, and there are none. */
export const isStarter = (_stats: Record<string, unknown>): boolean => false;
export const missedTimeFloor = (_pacedDollars: number | null | undefined, _slotValue: number, _share: number): number => 0;
export const replacementFilled = (lines: Lines, _raw: Lines, _cfg?: ValuationConfig, _hitterPtKey?: "games" | "pa"): Lines => lines;
