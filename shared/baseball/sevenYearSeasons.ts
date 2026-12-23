/**
 * One player's seven projected seasons, as GET /api/players/:id/seven-year returns them: the shape every screen that draws
 * his window reads. What the player page's Projections tab works out from it is ./sevenYear.ts.
 */
import { TWO_WAY_NAME_MARKERS } from "./twoWayPlayers";

export type SevenYearType = "hitter" | "pitcher";
export type SevenYearSource = "mlb" | "prospect" | "rank" | "comps" | "pedigree";

/** One projected season: the line if he plays, and dollars that include the chance he doesn't. */
export interface SevenYearSeason {
  season: number;
  yearsOut: number;
  age: number | null;
  /** Chance he holds a real MLB role that season (0..1). */
  pActive: number;
  /** Expected 12-team $260 5x5 auction value. */
  dollars: number;
  /** Middle half of what his comparables earned; null on the reviewed first season. */
  p25: number | null;
  p75: number | null;
  /**
   * His expected $ that season ranked against every player in the set, hitters and pitchers
   * together (1 = most); null when he projects $0. The projected twin of $ Earned's overall rank.
   */
  seasonRank?: number | null;
  /** Same, among players at his position (PlayerSevenYear.pos). */
  seasonPosRank?: number | null;
  /**
   * First season only, when Frank prices that season's line below $0 (the 12-team $260 5x5 board on /projections):
   * that price, with seasonRank and seasonPosRank then taken from the same board. `dollars` stays at the set's $0
   * floor, so the seven-year total and every sum over the seasons are unchanged. Read it through shownDollars.
   */
  seasonDollars?: number | null;
  /** Stat line if he plays, keyed like /api/players/:id/stats (pa, runs, hr, ... / ip, wins, saves, so, era, whip). May be empty for prospects. */
  stats: Record<string, number>;
  /**
   * Pedigree path only: chance of regular
   * at-bats (400+ PA; pitchers 100+ IP or a closer's role), chance of any MLB time, dollars if he
   * is a regular, the 10th and 90th percentiles of every comparable outcome, how many comparable
   * seasons and regulars the year rests on, and `thin` when it reused the previous year's estimate.
   */
  pRegular?: number | null;
  pAny?: number | null;
  dollarsIfRegular?: number | null;
  p10?: number | null;
  p90?: number | null;
  nComps?: number | null;
  nRegular?: number | null;
  thin?: boolean;
  /**
   * Which pedigree profile matched him: "full" = level, age for
   * the level and performance there were observed; "rankAge" = no level qualified, so rank, age
   * and the MLB track alone chose the comparables.
   */
  profile?: "full" | "rankAge";
  /**
   * Pitchers on the pedigree path: chance of a rotation spot and of a
   * closer role (pRegular is the regular rule, not their sum), and which path the stat line comes
   * from; null when neither path has a comparable season.
   */
  pRotation?: number | null;
  pCloser?: number | null;
  regularPath?: "rotation" | "closer" | null;
}

/** One of a pedigree player's comparables: a historical prospect-season and what he earned after it. */
export interface SevenYearComp {
  playerId: string | null;
  mlbamId: string;
  name: string;
  /** The comparable's base season (his prospect rank was taken from that preseason). */
  season: number;
  /** Consensus prospect rank that season. */
  rank: number;
  /** Age in his first projected season. */
  age: number | null;
  /** The level he was read at in his base season (Rk, A, A+, AA, AAA, MLB); null on rows written before v2. */
  level?: string | null;
  /** Pitchers: his dominant role over the seasons after (SP, CL, or RP without either); null when he never pitched 30 innings or on hitters. */
  role?: "SP" | "CL" | "RP" | null;
  /** 12-team roto $ earned 1..7 seasons after; null when the season has not happened. */
  out: (number | null)[];
  /** Playing time (PA or IP) in those seasons. */
  pt: (number | null)[];
}

/** What he actually earned in a past season (FanRanked $ Earned, 12-team roto). */
export interface SevenYearEarned {
  season: number;
  earned: number;
  rank: number | null;
  /** His fantasy position on that season's $ Earned list (fantasyPosGroup) and his rank among that position. */
  pos?: string | null;
  posRank?: number | null;
}

/** GET /api/players/:id/seven-year */
export type PlayerSevenYear =
  | { available: false }
  | {
      available: true;
      playerId: string;
      type: SevenYearType;
      source: SevenYearSource;
      model: string;
      asOf: string | null;
      /** Players in the live seven-year set (the "of N" in "Frank #16 of 2,692"). */
      universe: number;
      rank: number;
      total: number;
      nextTwo: number;
      winNowShare: number;
      peakSeason: number | null;
      years: SevenYearSeason[];
      earned: SevenYearEarned[];
      /** His fantasy position for the projected seasons' position ranks (fantasyPosGroup of his first listed position). */
      pos?: string | null;
      /** The 12 closest comparables, pedigree players only. */
      comps?: SevenYearComp[];
    };

/** "Kurtz" from "Nick Kurtz", "Tatis" from "Fernando Tatis Jr.", "Ohtani" from "Shohei Ohtani DH": a two-way record's
 *  side marker is not a surname. */
export function shortNameOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter((p) => !/^(jr\.?|sr\.?|ii|iii|iv|v)$/i.test(p));
  if (parts.length > 2 && TWO_WAY_NAME_MARKERS.has(parts[parts.length - 1])) parts.pop();
  return parts[parts.length - 1] ?? name;
}
