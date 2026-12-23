/**
 * Wire shape of GET /api/players/page/:idOrSlug, the public player page's
 * first response (built by server/storage/playerPage.ts, read by
 * client/src/pages/PlayerDetail.tsx). Types only.
 */
import type { PlatformEligibilityView } from "./positionEligibility";
import type { PlayerComparison } from "../schema";
import type { PlayerBio } from "./playerBio";

/** One "Around Him" / "At His Position" row as NearbyCard renders it. */
export interface NearbyRow {
  id: string;
  name: string;
  team: string | null;
  positions: string[];
  rank: number;
  frv: number | null | undefined;
}

export interface NearbyList {
  rows: NearbyRow[];
  /** True when the rows come from the published staff board, false for the dynasty consensus fallback. */
  isStaff: boolean;
}

export interface PlayerSummary {
  /** First listed position, skipping DH/UTIL. */
  primaryPos: string;
  /** Rank among dynasty-consensus-ranked players at `primaryPos`, or null when he is not ranked. */
  posRank: number | null;
  /** Dynasty FRV, null when he has no rating row. */
  frv: number | null;
  /** Lifetime dynasty votes from the rating row (absent when there is no row). */
  totalVotes?: number | null;
  /** Share of rated players below his FRV (frvPercentileOf). */
  frvPercentile: number | null;
  /** FRV change over the last 30 days, one decimal; 0 when there is no history. */
  frvDelta30: number;
  /** Win rate over his most recent votes (all modes), whole percent; null with no votes. */
  winRate: number | null;
  overall: NearbyList;
  position: NearbyList;
  /** Header Redraft cell (server/storage/consensusHistory.ts redraftLiveOf). */
  redraftLive?: RedraftLive;
  /** Header Dynasty Consensus move pill; null without enough history. */
  dynastyMove?: DynastyMove | null;
}

/**
 * Redraft rank for the header: the median of the LIVE season-long boards that
 * actually rank him. Penalty rows for boards that leave him off are excluded,
 * so a few NR penalties cannot drag the number to #108 the way the consensus
 * average does. A board is live when its latest non-stale sample (the
 * staleness gap of /source-history) is within REDRAFT_LIVE_WINDOW_DAYS.
 */
export interface RedraftLive {
  /** Median rank, unrounded (21.5). Null when no live board ranks him. */
  median: number | null;
  /** The median as a display ordinal: Math.round, the rounding winsorizedAverage uses (21.5 -> 22). */
  rank: number | null;
  /** Live boards that rank him (the median's sample size). */
  boardsRanking: number;
  /** Every redraft board on his Rankings tab, ranked or not (comparison.seasonLongRankings). */
  boardsTotal: number;
  /** Best and worst rank among the live boards. */
  lo: number | null;
  hi: number | null;
}

/** One weekly point of the redraft Rank Over Time chart. */
export interface RedraftHistoryPoint {
  /** YYYY-MM-DD */
  date: string;
  median: number | null;
  lo: number | null;
  hi: number | null;
  boardsRanking: number;
  /** season_long consensus-history averageRank on that day (penalties included), null before the first snapshot. */
  average: number | null;
}

/** GET /api/players/:id/redraft-history */
export interface RedraftHistory {
  windowDays: number;
  points: RedraftHistoryPoint[];
}

/**
 * Dynasty consensus move for the header pill, on the average board rank
 * (consensus-history averageRank). Positive = moved up (a smaller rank).
 * basis "season_worst": from his worst point this calendar year, when that
 * point is within the last 180 days and he has climbed from it; otherwise
 * "30d": the change over the last 30 days.
 */
export interface DynastyMove {
  delta: number;
  sinceDate: string;
  basis: "season_worst" | "30d";
  from: number;
  to: number;
}

/** One live dynasty board in Board Moves. Ranks are null where the board leaves him off (a penalty row). */
export interface BoardMoveRow {
  sourceId: string;
  source: string;
  from: number | null;
  to: number | null;
  /** Dates of the two samples compared. fromDate is after `since` when the board started ranking him later. */
  fromDate: string;
  toDate: string;
  /** from - to; positive = moved up. Null when either side is unranked. */
  delta: number | null;
}

/** GET /api/players/:id/board-moves?mode=dynasty */
export interface BoardMoves {
  since: string;
  /** "il": since his current IL stint began; "30d": the last 30 days. */
  reason: "il" | "30d";
  rows: BoardMoveRow[];
  /** Dynasty average board rank (consensus history) at `since` and now. */
  average: { from: number | null; to: number | null; delta: number | null };
}

/** A dated value on a rank line: the raw value and its display ordinal (Math.round). */
export interface RankAt {
  value: number;
  rank: number;
  /** YYYY-MM-DD */
  date: string;
}

/** Latest, best (lowest) and worst (highest) value of a rank line this season (shared/baseball/playerPageRankings.ts seasonExtremesOf). */
export interface SeasonExtremes {
  now: RankAt | null;
  best: RankAt | null;
  worst: RankAt | null;
}

/** One board's line this season in GET /api/players/:id/board-history. */
export interface BoardHistoryLine {
  sourceId: string;
  source: string;
  /** Stale right now: the line ends at its last live sample. */
  stale: boolean;
  /** Counted by the consensus (active, not a draft, not excluded). */
  inConsensus: boolean;
  /** Ascending, one sample per day, opening with his rank on the season's first day when the board had one. Null = the board left him off (a penalty row). */
  history: { date: string; rank: number | null }[];
  extremes: SeasonExtremes;
}

/**
 * GET /api/players/:id/board-history?mode=dynasty|season_long|prospects: the
 * Rank Over Time and Every Board Over Time data for this calendar year
 * (server/storage/consensusHistory.ts boardHistoryOf).
 */
export interface BoardHistory {
  mode: "dynasty" | "season_long" | "prospects";
  /** YYYY-MM-DD: Jan 1 of this year and today. */
  start: string;
  end: string;
  /** A board counts in the weekly band and median while its latest sample is at most this many days old. */
  windowDays: number;
  /** Weekly: median, best and worst live board, live boards ranking him, consensus average board rank. */
  points: RedraftHistoryPoint[];
  /** The weekly consensus average board rank (penalties included). */
  average: SeasonExtremes;
  /** The weekly median of the live boards that rank him. */
  median: SeasonExtremes;
  /** Most live boards ranking him in any week this season (the latest such week). */
  boardsPeak: { count: number; date: string } | null;
  boards: BoardHistoryLine[];
}


/** One platform's rostered % on one day (GET /api/players/:id/ownership history). */
export interface OwnershipDataPoint {
  /** YYYY-MM-DD, Pacific. */
  date: string;
  /** The ownership source's name ("ESPN Ownership"). */
  sourceName: string;
  sourceId: string;
  percentOwned: number;
  percentStarted: number | null;
}

/** One platform's latest rostered %. */
export interface CurrentOwnership {
  sourceName: string;
  sourceId: string;
  percentOwned: number;
  percentStarted: number | null;
  percentChange: number | null;
}

/** GET /api/players/:id/ownership (server/storage/history.storage.ts getPlayerOwnership). */
export interface PlayerOwnership {
  current: CurrentOwnership[];
  history: OwnershipDataPoint[];
}
/** Current injured-list status from his MLB transactions (GET /api/players/:id/il-status). */
export interface PlayerIlStatus {
  onIl: boolean;
  /** "10-Day" | "15-Day" | "60-Day" | "7-Day"; null when off the IL or the list is not named. */
  list: string | null;
  /** The day the current stint counts from (the placement's retroactive date), null when off the IL. */
  since: string | null;
  /** The placement or transfer reason as MLB words it ("Strained right thumb"). */
  injury: string | null;
  /** Date of the latest IL transaction (placement, transfer or activation), null when none on record. */
  lastMoveDate: string | null;
}

/** One game of GET /api/players/:id/game-log (server/lib/playerGameLog.ts GameLogRow). */
export interface GameLogEntry {
  date: string;
  gamePk: number | null;
  opp: string | null;
  home: boolean;
  won: boolean | null;
  stats: Record<string, number>;
  /** MLB box summary ("2-4 | HR, 2 RBI"), null when MLB sends none. */
  summary?: string | null;
  /** Pitching only: W, L, SV, HLD or BS; null for no decision. */
  decision?: "W" | "L" | "SV" | "HLD" | "BS" | null;
}

/** Summed counting stats plus rates (hitters: avg obp slg ops; pitchers: era whip k9). */
export type GameLogTotals = Record<string, number | null>;

/** GET /api/players/:id/game-log?season=&group= */
export interface PlayerGameLog {
  season: number;
  group: "hitting" | "pitching";
  /** Newest first. */
  rows: GameLogEntry[];
  totals: { last10: GameLogTotals; last30: GameLogTotals; season: GameLogTotals };
}

/** The Game Log tab's ranges: the last 10 and 30 games (totals.last10 / last30 cover exactly these rows). */
export const GAME_LOG_RANGES = { last10: 10, last30: 30 } as const;

/** One of the viewer's synced baseball leagues (GET /api/players/:id/in-my-leagues, server/leagues/playerInMyLeagues.ts). */
export interface PlayerInLeagueRow {
  /** league_connections.id; the league page is /leagues/:leagueId. */
  leagueId: string;
  leagueName: string;
  /** Platform display name ("Yahoo", "Fantrax"). */
  platform: string;
  seasonYear: number;
  /** The team that rosters him; null = free agent in that league. */
  rosteredBy: { teamName: string; isYourTeam: boolean } | null;
  /** His board rank under the league's lens (see boardLabel); null when no board ranks him. */
  boardRank: number | null;
  /** The board the league prices on ("staff dynasty board", "consensus redraft board"). */
  boardLabel: string;
  /** Trade value under that lens (shared/rankValue.ts, one decimal): the League Hub's value scale. Null when the board does not rank him. */
  value: number | null;
  /** His place on the rostering team by that value, out of its matched players; null for a free agent. */
  rosterRank: { rank: number; of: number } | null;
}

/** GET /api/players/:id/in-my-leagues: leagues whose board ranks him first, then your team, other teams, free agent, then League Value (highest first). */
export interface PlayerInMyLeagues {
  /** At most three leagues. */
  leagues: PlayerInLeagueRow[];
  /** The viewer's active baseball leagues with synced rosters (rows cover at most three of them). */
  syncedLeagues: number;
}

/** A player one spot away on a list (staff board or position peers). */
export interface PlayerPageNeighbour {
  id: string;
  name: string;
  rank: number;
}

/** One trade partner in the rail's Build a Trade card. */
export interface PlayerTradeTarget {
  id: string;
  name: string;
  rank: number;
  /** His share of the two players' combined trade value (shared/rankValue.ts), whole percent. */
  selfShare: number;
}

/** One head-to-head page link in the rail's Compare Him card (server/compare.ts). */
export interface PlayerCompareLink {
  /** Canonical pair key: /compare/<key>. */
  key: string;
  otherName: string;
  /** Staff dynasty board ranks, null off the board. */
  selfRank: number | null;
  otherRank: number | null;
}

/**
 * The header card, tab counts and rail numbers on the baseball player page
 * (server/storage/playerSummary.ts buildPlayerHeader). Every number here is
 * computed on the server; the page only formats it.
 */
export interface PlayerPageHeader {
  /** His MLB 40-man status from statsapi, null when the feed has no row for him or is not in memory yet. */
  mlbStatus: { code: string; label: string; il: boolean } | null;
  dynasty: {
    /** Average board rank (the stored consensus value), one decimal. */
    averageRank: number | null;
    /** Highest and lowest rank across the boards that rank him. */
    range: { min: number; max: number } | null;
    /** Boards that rank him. */
    boards: number;
    /** Average board rank change since the first snapshot in the last 30 days (positive = moved up), one decimal. */
    move: { delta: number; since: string } | null;
    /** His rank among dynasty-consensus-ranked players at his primary position. */
    posRank?: number | null;
  };
  redraft: {
    /** Redraft boards that rank him. */
    boards: number;
    /** Median of the live redraft boards that rank him (filled by a later server change; absent until then). */
    redraftLiveMedian?: { median: number; liveBoards: number; totalBoards: number } | null;
    /** His rank among redraft-consensus-ranked players at his primary position (the season_long pool order). */
    posRank?: number | null;
  };
  /** His published staff dynasty rank against the dynasty consensus ordinal; null off the staff board. */
  staff: {
    rank: number;
    /** His rank on the staff board's list for his primary position; null when that list is not published. */
    posRank?: number | null;
    vsConsensus: { spots: number; direction: "above" | "below" | "even" } | null;
    /** The players one spot above and below him on the staff board. */
    above: PlayerPageNeighbour | null;
    below: PlayerPageNeighbour | null;
  } | null;
  /** Neighbours among dynasty-consensus-ranked players at his primary position (same list as posRank). */
  position: { above: PlayerPageNeighbour | null; below: PlayerPageNeighbour | null };
  /** Dynasty + redraft board rows, the Rankings tab count. */
  rankingsCount: number;
  /** Build a Trade: up to two players above and two below him on the Around Him list. */
  trade: { basis: "staff" | "consensus"; selfRank: number; targets: PlayerTradeTarget[] } | null;
  compare: PlayerCompareLink[];
}

export interface PlayerPageHistory {
  /** Consensus history per mode, the same rows as /consensus-history?mode=. */
  consensus: Partial<Record<"dynasty" | "season_long" | "prospects", { date: string; averageRank: number }[]>>;
  /** Dynasty FRV history, the same rows as /frv-history?mode=dynasty. */
  frv: { date: string; frv: number }[];
}

export interface PlayerPagePayload<TStaffTakes = unknown> {
  id: string;
  slug: string;
  comparison: PlayerComparison;
  /** Baseball only (football renders its own page from `comparison.player`); same body as /staff-takes?mode=dynasty. */
  staffTakes?: TStaffTakes;
  summary?: PlayerSummary;
  /** Baseball only: header, tab counts and rail numbers. */
  header?: PlayerPageHeader;
  /**
   * The trend series the chart draws on its first view: dynasty consensus and
   * dynasty FRV always; redraft (+ prospects for prospects) only when the
   * chart opens on the Rank tab, i.e. when he is on no staff board. Other
   * series still load when their tab is opened.
   */
  history?: PlayerPageHistory;
  /** Baseball only: positions per fantasy platform (player_position_eligibility, latest season); null when none. */
  platformEligibility?: PlatformEligibilityView | null;
  /**
   * Baseball only: YYYY-MM-DD (Pacific) his ranking data last refreshed, the
   * latest of the daily consensus snapshot, his staff board update and his
   * stat rows (server/storage/ranksUpdated.ts). The "Ranks Updated" line and
   * the JSON-LD dateModified; null when none is on record.
   */
  ranksUpdated?: string | null;
  /** Baseball only: his height, weight, bats and throws from MLB (server/baseball/playerBio.ts); null when MLB has none. */
  bio?: PlayerBio | null;
}
