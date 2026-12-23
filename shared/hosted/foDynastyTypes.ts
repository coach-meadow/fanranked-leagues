/**
 * The dynasty Front Office's shapes: what GET /front-office/dynasty sends and
 * what POST /front-office/dynasty/what-if takes and answers. A dynasty league (shared/hosted/frontOfficeKind.ts) keeps
 * every player, so the page reads each roster as assets: Frank's dollars for the next seven seasons, the roster's age,
 * its minor leaguers and its rookie picks. The sums are shared/hosted/foDynasty.ts; the page prints these fields.
 */
import type { FoDate, FoStrip, FoTile } from "./foShared";
import type { FoPicks } from "./foPicks";

/** Seasons the page covers, starting with next season: Frank's seven. */
export const DFO_SEASONS = 7;
/** How many of a team's players League Assets lists when the team is opened; the Team View lists every one. */
export const DFO_ROSTER_SHOWN = 12;

/** What the League Assets season columns can show. The last three are a salary league's. */
export type DfoMetric = "value" | "hit" | "pit" | "u25" | "old" | "salary" | "net";

/**
 * The league's rules as the page reads them, worked out once on the server. A piece the league does not have (a salary,
 * a cap, Minors spots, picks, a last season, Frank's dollars) is left off the page, never shown empty.
 */
export interface DfoShape {
  /** What carrying a player costs: nothing, or a salary that takes the league's yearly raise. No dynasty league charges a draft pick (keeperCost.keeperLeagueTypeProblem). */
  cost: "none" | "salary";
  /** The salaries sit under a team cap, so cap room prints. */
  cap: boolean;
  /** The cap blocks a move over it; false is a cap that is Shown Only. */
  capLimits: boolean;
  /** Every player stays at his new salary unless his team releases him by the deadline (keeperCost.keeperCutKind "releases"). */
  releases: boolean;
  /** Frank has dollars for someone on these rosters. */
  values: boolean;
  /** The league has Minors spots (or a player sits in one). */
  minors: boolean;
  /** The league has rookie picks on the board. */
  picks: boolean;
  /** Player Values has last season in this league's scoring. */
  earned: boolean;
  /** Last season's final places are on file. */
  lastSeason: boolean;
  /** A keeper league with no keeper count yet: every player carries over until the commissioner sets one. */
  noCount: boolean;
}

/** Where a team ranks in one season, 1 the best (the youngest for `age`); null without a figure. */
export interface DfoRanks { value: number | null; hit: number | null; pit: number | null; u25: number | null; old: number | null; n1: number | null; age: number | null; picks: number | null; pickValue: number | null; salary: number | null; net: number | null; room: number | null }
/** A what-if's change to a season's figures; a field is absent when it did not move. */
export type DfoChange = Partial<Record<keyof DfoRanks, number>>;

/** One team, one season. */
export interface DfoSeason {
  season: number;
  /** Frank's dollars on the roster, and the same dollars split by hitters and pitchers and by how old the players are now. */
  value: number; hit: number; pit: number; u25: number; mid: number; old: number;
  /** Players Frank projects for $1 or more. */
  n1: number;
  /** The roster's age that season, weighted by that season's dollars; null when nobody is projected. */
  age: number | null;
  /** Rookie picks held for that season's draft, how many are firsts, and the site's value for them; null where the board has no such season. */
  picks: number | null; firsts: number | null; pickValue: number | null;
  /** A salary league: salaries if every player stays, Frank's dollars less them, and the cap room left; null past the seasons the raise is projected for. */
  salary: number | null; net: number | null; room: number | null;
  /** The salaries run over the cap that season. */
  over: boolean;
  rank: DfoRanks;
  change?: DfoChange;
}

export interface DfoTeam {
  franchiseId: string; name: string; abbr: string; manager: string | null; mine: boolean;
  /** "3rd in 2026 · 85-70-7"; null without a last season on file. */
  lastLine: string | null;
  /** What the roster earned last season in this league's scoring; null without it. */
  earned: number | null;
  seasons: DfoSeason[];
  /** The seven seasons added up, by what the columns can show, and where each total ranks. */
  total: Record<DfoMetric, number | null>;
  totalRank: Record<DfoMetric, number | null>;
  /** The roster's age today weighted by seven-year dollars, and its rank from the youngest. */
  age: number | null; ageRank: number | null;
  /** Players in a Minors spot. */
  minors: number;
  /** Every rookie pick it holds on the board: how many of how many it started with, the firsts, the value and its rank. Null without picks. */
  picks: { held: number; of: number; firsts: number; value: number | null; valueRank: number | null } | null;
  /** Its players, the most seven-year dollars first (keys into the page's `players`). */
  roster: string[];
  /** The players past the first DFO_ROSTER_SHOWN of `roster`: how many, and their seven-year dollars added up. Null when the list shows everyone. */
  rest: { count: number; value: number | null } | null;
  /** The dot strips, one list a season. */
  strips: FoStrip[][];
}

export interface DfoPlayer {
  /** `franchiseId:playerId`: a league with copies may roster a player twice. */
  key: string;
  playerId: string; franchiseId: string;
  name: string; positions: string[]; mlbTeam: string | null;
  /** His age today, to the tenth. */
  age: number | null;
  side: "H" | "P";
  minors: boolean;
  /** How old he is now: 25 and under, 26 to 29, 30 and over; null without an age. */
  group: "u25" | "mid" | "old" | null;
  earned: number | null;
  /** Frank's dollars for each season; null where Frank has none. */
  values: (number | null)[];
  /** The seasons added up, and the last four of them; null for a player Frank does not project yet. */
  total: number | null; late: number | null;
  /** Drawn on Age Against Value: he has an age and is worth $1 or more over the seasons. */
  plotted: boolean;
  /** A salary league: his salary now, his salary each season he stays (after the raise), how next season's is reached, and next season's surplus. */
  salary: { now: string | null; seasons: (number | null)[]; raiseLine: string | null; surplus: number | null } | null;
}

/** A pick the trade what-if can move. */
export interface DfoTradePick {
  /** `season-round-slot`. */
  key: string;
  season: number; round: number;
  /** "2027 Round 1". */
  label: string;
  ownerId: string;
  /** "Own pick" or "From Northside Nine". */
  from: string;
  value: number | null;
  /** Listed in the Team View (rounds 1 and 2 of the first three drafts on the board). */
  listed: boolean;
}

export interface DynastyFrontOffice {
  kind: "dynasty";
  /** The season Earned describes; the page's seasons start the year after. */
  baseSeason: number;
  seasons: number[];
  /** How many of the seasons a salary is projected for (a salary league: four). */
  salarySeasons: number;
  /** The drafts the board holds picks for. */
  pickSeasons: number[];
  unit: string;
  shape: DfoShape;
  myFranchiseId: string | null;
  isCommissioner: boolean;
  dates: FoDate[];
  tiles: FoTile[];
  /** A line over the card: a keeper league with no count yet, or rosters Frank has no dollars for. */
  notes: string[];
  teams: DfoTeam[];
  /** The league's totals, one a season, then the seven seasons added up. */
  league: { seasons: Record<DfoMetric, (number | null)[]>; total: Record<DfoMetric, number | null>; earned: number | null; minors: number; picks: number | null; pickValue: number | null };
  players: DfoPlayer[];
  picks: FoPicks;
  tradePicks: DfoTradePick[];
  charts: {
    /** The most one team holds in one season: the scale of every bar and column. */
    max: number;
    band: { season: number; value: number; leader: { abbr: string; value: number } | null }[];
    /** Who holds each place, season by season. */
    ranks: { place: number; cells: ({ franchiseId: string; abbr: string; value: number } | null)[] }[];
    /** Age Against Value: the axes. */
    plot: { x0: number; x1: number; yMax: number; xTicks: number[]; yTicks: number[] };
  };
  /** Rank By (server/hosted/rankMetrics.ts); null when the read failed. */
  metrics: { options: { key: string; label: string; short: string; kind: "rank" | "dollars"; note?: string }[]; byPlayer: Record<string, Record<string, number>>; boardsUrl: string } | null;
  copy: { assetsNote: string; assetsFoot: string; playersNote: string; playersFoot: string; statementFoot: string; whatIfFoot: string; partnerPicks: string | null; runwayNote: string; plotFoot: string };
}

// ── The what-if ──────────────────────────────────────────────────────────────

/** A trade and cuts tried on one team. Player ids are the picked team's (`send`, `cut`) and the partner's (`get`); picks are DfoTradePick keys. */
export interface DfoScenario { partner?: string | null; send?: string[]; cut?: string[]; get?: string[]; sendPicks?: string[]; getPicks?: string[] }

export interface DfoLedgerRow {
  label: string;
  /** Who and what: "Bobby Witt Jr., 2027 Round 1"; "Nothing yet". */
  names: string;
  /** Frank's dollars by season, signed for the picked team; null when the row holds no player. */
  seasons: (number | null)[];
  total: number | null;
  pickValue: number | null;
}

export interface DfoWhatIf {
  /** How many moves the scenario holds. */
  moves: number;
  /** The picked team and its trade partner as they would stand, each season carrying its change. */
  team: DfoTeam;
  partner: DfoTeam | null;
  ledger: { sends: DfoLedgerRow; gets: DfoLedgerRow; net: DfoLedgerRow; cut: string | null };
  /** A salary league: what the moves do against the cap, in plain words; never a verdict on the trade. */
  capNotes: string[];
}

// ── The 7-Year Projections ──────────────────────────────

/** How many places count as contending: the top three. */
export const DFO_CONTEND_PLACES = 3;

/** One team, one season, as the 7-Year Projections draw it. */
export interface DfoWindowSeason {
  season: number;
  /** Frank's dollars on the counted roster, split by how old the players are now. */
  value: number; u25: number; mid: number; old: number;
  /** The same dollars split by hitters and pitchers. */
  hit: number; pit: number;
  /** The middle half of outcomes for the roster (shared/baseball/windowSeasons.ts sideWindow); null in Frank's first
   *  season, which is one projection with no range of its own. */
  lo: number | null; hi: number | null;
  /** The team's place in the league that season, 1 the most dollars, and whether that is in the top three. */
  place: number | null;
  top: boolean;
  /** The team's share of every counted dollar in the league that season, in percent. */
  share: number;
  /** How far the team sits from the top three: ahead of the 4th team when it is in them, behind the 3rd when it is not. */
  gap: { word: string; value: number } | null;
  /** The players who carry the season, the most dollars first (keys into the page's `players`). */
  carriers: string[];
}

export interface DfoWindowTeam {
  franchiseId: string; name: string; mine: boolean;
  seasons: DfoWindowSeason[];
  /** The seasons added up, and its place among the teams; null for a free member (one season only). */
  total: number | null; totalPlace: number | null;
  /** The seasons added up for its hitters and its pitchers; null for a free member. */
  sides: { hit: number | null; pit: number | null } | null;
  /** The roster's age today weighted by seven-year dollars, and its place from the youngest (dynastyPage's). */
  age: number | null; ageRank: number | null;
  /** The seasons the team is in the top three, in words ("2027 to 2032", "2027, 2029", "None"). */
  contention: { seasons: number[]; words: string };
  /** Its best place over the seasons and the seasons it holds it. */
  best: { place: number; seasons: number[] } | null;
  /** The first season it is out of the top three after being in them; null when it never falls out or never was in. */
  fallsOut: { season: number; place: number } | null;
  /** The last four seasons added up, and that total's place in the league. */
  late: { from: number; value: number; place: number | null } | null;
  /** Its counted players, the most seven-year dollars first. */
  roster: string[];
  /** Keepers mode: how many of its keepers it picked and how many are filled in as likely ones. */
  keepers: { picked: number; likely: number } | null;
  /** Players worth more later than they are next season, the biggest climb first, and the season they peak. */
  arriving: { key: string; season: number; value: number }[];
  /** Players who fall the most from the second season to the fifth. */
  fading: { key: string; from: number; to: number; change: number }[];
}

export interface DfoWindowPlayer {
  key: string; playerId: string; name: string; positions: string[]; mlbTeam: string | null; age: number | null; side: "H" | "P";
  /** Frank's dollars each season sent; null where Frank has none. */
  values: (number | null)[];
  total: number | null;
  /** Keepers mode: filled in as a likely keeper, not picked. */
  likely: boolean;
}

/** GET /api/leagues/:id/look/seven-year. */
export interface DfoWindow {
  /** Every season the page covers; a free member's numbers stop after the first (`shown`). */
  seasons: number[];
  /** How many seasons carry numbers: all seven with Pro, the first alone without it. */
  shown: number;
  locked: boolean;
  /** Who counts: each team's keepers (picked, filled with likely ones) or the whole roster. */
  counted: "keepers" | "all";
  /** The league's keeper count; null when the league has none, so there is no Keepers choice. */
  keeperCount: number | null;
  league: { sum: number[]; avg: number[]; third: number[]; avgShare: number[]; thirdShare: number[] };
  /** Every team, the most seven-year dollars first (a free member: the first season's place). */
  teams: DfoWindowTeam[];
  players: Record<string, DfoWindowPlayer>;
  /** The info hover's lines. */
  notes: string[];
}
