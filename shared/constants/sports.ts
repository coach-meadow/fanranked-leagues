import { POSITION_PAGES, type PositionPageDef } from "./positionPages";
import { DEFAULT_PICK_CURVE, DEFAULT_FOOTBALL_PICK_CURVE, type PickCurve } from "./pickValues";
import { MLB_TEAM_COLORS, NFL_TEAM_COLORS, type TeamColor } from "./teamColors";
import { SLEEPER_SPORT_COLUMN_TRUSTED } from "./sleeperBaseball";
import { POSITION_BOARD_MODES, isPositionBoardMode } from "./rankingModes";

// The sport registry: every per-sport constant lives here, keyed by Sport.
// Baseball's values mirror the legacy constants exactly (positionPages.ts,
// staleness.ts season months, BaseScraper suffix tokens, the Position union in
// shared/schema.ts) — sports.test.ts pins that parity. Consumers migrate to
// this registry incrementally; until a consumer imports from here it keeps its
// legacy constant, so adding this file changes no behavior.
//
// Football pages live under /football/*; baseball keeps its unprefixed URLs.
//
// POSITION LISTS: this file is the single source of truth. Do not restate a
// sport's position codes as an array literal anywhere else — read
// SPORTS[sport].positions / rosterPositions / dedicatedPositions (or the
// tuple consts below when you need the literal type). Subsets with a
// different meaning (hitters only, lineup slots, filter chips with a
// deliberate omission) stay local to their caller.

export type Sport = "baseball" | "football";

export const DEFAULT_SPORT: Sport = "baseball";

export interface SportDef {
  id: Sport;
  /** Display noun — "Baseball". Also the schema.org JSON-LD `sport` value. */
  label: string;
  /** Product-phrase label — "Dynasty Fantasy Baseball". */
  fantasyLabel: string;
  /** URL prefix for the sport's public routes ("" = legacy unprefixed). */
  routePrefix: string;
  /** The sport's home page ("/" for baseball, "/football" for football). */
  homePath: string;
  /**
   * Player-page path prefix: baseball's legacy "/player/<slug>", football's
   * "/football/players/<slug>". Slug appended by getPlayerUrl (client) and
   * the UUID→slug 301 (server).
   */
  playerPathPrefix: string;
  /** The sport's trade calculator route ("/trade" vs "/football/trade-calculator"). */
  tradeCalculatorPath: string;
  /**
   * The sport's Go Pro page ("/supporter" vs "/football/supporter"): where
   * Stripe Checkout returns to (server/billing/returnPath.ts).
   */
  supporterPath: string;
  /**
   * Where the header's Go Pro button points: the page that shows every Pro
   * tool ("/pro", baseball only) or the sport's Go Pro page when it has none.
   */
  goProPath: string;
  /** Canonical position codes, display order. Stored on players.positions. */
  positions: readonly string[];
  /**
   * Real (non-slot) positions in roster display order — how depth charts,
   * lineup pickers, and roster tables list a team. Baseball: hitters, then
   * DH, then pitchers. Excludes composite slots (UTIL / MI / CI / P).
   */
  rosterPositions: readonly string[];
  /**
   * Positions a player can be ASSIGNED to — the ones with a dedicated lineup
   * seat in every standard league. Baseball drops DH (a slot, not a
   * position: letting it compete stole real-position players in the depth
   * chart, see client/src/lib/positionAssignment.ts) and UTIL. Football: all
   * six real positions.
   */
  dedicatedPositions: readonly string[];
  /**
   * The position a player shows when his record lists none (a drafted player the draft room's pool no longer
   * carries): the composite slot most players can fill. Baseball UTIL, football FLEX.
   */
  fallbackPosition: string;
  /**
   * Lowercase position tokens scrapers strip from the tail of scraped player
   * names ("Bobby Witt Jr. SS" → "Bobby Witt Jr."). Superset of `positions`:
   * includes shorthand sources use that we never store (ut, p, def).
   */
  positionSuffixTokens: readonly string[];
  /** Position SEO landing pages (/rankings/<slug> shape). */
  positionPages: readonly PositionPageDef[];
  /**
   * Every position the ranking surfaces group/route by, with labels — the
   * positionPages set plus positions that resolve without a staff page
   * (baseball: DH keeps the consensus treatment). Display order. Excludes
   * pure roster slots (UTIL).
   */
  rankedPositions: readonly PositionPageDef[];
  /** In-season window, month-level, 0-indexed, inclusive. May wrap the year
   *  boundary (football: Sep–Jan). */
  seasonStartMonth: number;
  seasonEndMonth: number;
  /**
   * Wider than the in-season window above: the days on which game-day
   * background work (lineup warming, streamer scoring, league syncs) can
   * matter at all, so spring training, the postseason and preseason drafts
   * are inside. "MM-DD", UTC, inclusive; an end before the start wraps the
   * year. Read through isActiveSeason().
   */
  activeSeason: { start: string; end: string };
  /**
   * The ranking modes (board types) this sport owns — the values stored on
   * ranking_entries.mode, votes.mode, etc. Modes are globally unique across
   * sports so a mode string alone identifies its sport (sportForMode).
   */
  modes: readonly string[];
  /**
   * Team abbreviation → badge colors (official primaries; provider aliases
   * included). Tables live in shared/constants/teamColors.ts; read them
   * through getTeamColors() on the client.
   */
  teamColors: Readonly<Record<string, TeamColor>>;
  /**
   * CSS class the sport's page wrapper carries so components reading
   * --primary pick up the sport's palette (client/src/index.css). Baseball
   * is the unthemed default and carries NO class; football pages wrap in
   * .sport-football.
   */
  themeClass: string;
  /**
   * Class stamped on <html> by useSportTheme() so portaled UI (Radix
   * dialogs/toasts mount on body, outside the page wrapper) themes too.
   * Baseball: none (the <html> element stays as index.html ships it).
   */
  rootThemeClass: string;
  /** Provider lineup-slot vocabulary for the sport (see LineupSlotVocab). */
  lineupSlots: LineupSlotVocab;
  /**
   * The sport's default rookie-pick value curve (round/slot → equivalent
   * staff-board rank at 12 teams + out-year discount). Baseball's is the
   * admin-editable default; football's is calibrated to FantasyCalc market
   * data. Both live in shared/constants/pickValues.ts.
   */
  pickCurve: PickCurve;
  /**
   * Whether the sport's boards take fan votes (head-to-head and Power 5
   * ballots that feed FRV). Football has no fan voting (AGENTS.md); read it
   * through VOTING_MODES / isVotingMode.
   */
  fanVoting: boolean;
}

/**
 * How a sport's lineup slots are spelled and filled. Each provider writes its
 * own slot strings (Yahoo Util, ESPN UTIL/DH/OP, Fantrax UT, CBS U, Sleeper
 * SUPER_FLEX ...); `aliases` folds those onto canonical starter slots, with
 * null meaning bench / reserve / out-of-scope. `slotEligibility` lists the
 * positions that can fill a composite slot (MI, CI, IF, OF sub-slots, FLEX,
 * SFLEX); a slot absent from it accepts only its own position code. The
 * per-sport optimizers (server/leagues/lineupSlots.ts and
 * footballLineupSlots.ts) read these tables and keep their own fill logic
 * (baseball's UTIL takes any hitter; football's IDP slots read as bench).
 */
export interface LineupSlotVocab {
  /** Canonical starter slot codes, most- to least-restrictive. */
  starterSlots: readonly string[];
  /** Provider slot label (UPPERCASE) → canonical slot, or null for bench/reserve. */
  aliases: Readonly<Record<string, string | null>>;
  /** Composite slot → positions eligible to fill it. */
  slotEligibility: Readonly<Record<string, readonly string[]>>;
}

/**
 * Position code tuples (`as const`) so types can derive from the registry:
 * shared/schema.ts `Position` is `(typeof BASEBALL_POSITION_CODES)[number]`.
 * Read positions through SPORTS[sport].* unless you need the literal type.
 */
export const BASEBALL_POSITION_CODES = ["C", "1B", "2B", "3B", "SS", "OF", "SP", "RP", "DH", "UTIL"] as const;
export const FOOTBALL_POSITION_CODES = ["QB", "RB", "WR", "TE", "K", "DST"] as const;

/**
 * Canonical lineup starter slots per sport (`as const` so the optimizers can
 * derive their slot union types). Baseball lists hitter slots in greedy fill
 * order (single-position first, flex after) and then the pitcher slots;
 * football is the six positions plus the two flex seats.
 */
export const BASEBALL_HITTER_SLOTS = ["C", "SS", "2B", "3B", "1B", "LF", "CF", "RF", "OF", "MI", "CI", "IF", "UTIL"] as const;
export const BASEBALL_PITCHER_SLOTS = ["SP", "RP", "P"] as const;
export const FOOTBALL_STARTER_SLOTS = ["QB", "RB", "WR", "TE", "K", "DST", "FLEX", "SFLEX"] as const;

const BASEBALL_LINEUP_SLOTS: LineupSlotVocab = {
  starterSlots: [...BASEBALL_HITTER_SLOTS, ...BASEBALL_PITCHER_SLOTS],
  // LF/CF/RF stay distinct so a league that fields them shows the real slot
  // (a generic-OF league only ever produces "OF"); any OF-eligible bat can
  // fill an OF sub-slot, so lineup feasibility is unchanged. Bench/IL/NA
  // labels map to null.
  aliases: {
    C: "C", "1B": "1B", "2B": "2B", "3B": "3B", SS: "SS",
    OF: "OF", LF: "LF", CF: "CF", RF: "RF",
    MI: "MI", CI: "CI", IF: "IF", INF: "IF",
    UTIL: "UTIL", UT: "UTIL", U: "UTIL", DH: "UTIL", UTILITY: "UTIL",
    SP: "SP", RP: "RP", P: "P", PITCHER: "P",
    BN: null, BE: null, IL: null, "IL+": null, IL10: null, IL15: null, IL60: null, DL: null,
    NA: null, IR: null, RES: null, RESERVE: null, MIN: null, MINORS: null,
  },
  slotEligibility: {
    MI: ["2B", "SS"],
    CI: ["1B", "3B"],
    IF: ["1B", "2B", "3B", "SS", "C"],
    OF: ["OF", "LF", "CF", "RF"],
    // A specific outfield slot: the player must be eligible there, but generic
    // "OF" eligibility covers every outfield spot (as it does on the provider).
    LF: ["LF", "OF"],
    CF: ["CF", "OF"],
    RF: ["RF", "OF"],
  },
};

const FOOTBALL_LINEUP_SLOTS: LineupSlotVocab = {
  starterSlots: FOOTBALL_STARTER_SLOTS,
  // Sleeper's roster_positions is the reference vocabulary; ESPN spells its
  // flex slots as position unions and Fantrax reverses some. Individual
  // defensive players are out of scope: their slots read as bench so IDP
  // leagues still import and the skill positions still fit-check.
  aliases: {
    QB: "QB",
    TQB: "QB", // ESPN team-QB slot
    RB: "RB",
    WR: "WR",
    TE: "TE",
    K: "K",
    DEF: "DST",
    DST: "DST",
    "D/ST": "DST",
    FLEX: "FLEX", // RB/WR/TE
    WRRB_FLEX: "FLEX",
    REC_FLEX: "FLEX", // WR/TE — folded into FLEX for need math
    "RB/WR": "FLEX",
    "WR/RB": "FLEX",
    "WR/TE": "FLEX",
    "TE/WR": "FLEX",
    "RB/WR/TE": "FLEX",
    "TE/WR/RB": "FLEX",
    "W/R": "FLEX",
    "W/T": "FLEX",
    "W/R/T": "FLEX",
    SUPER_FLEX: "SFLEX", // QB/RB/WR/TE
    SFLEX: "SFLEX",
    SUPERFLEX: "SFLEX", // Fantrax / CBS spelling
    "SUPER FLEX": "SFLEX",
    OP: "SFLEX", // ESPN "offensive player" — any offensive position incl. QB
    "Q/W/R/T": "SFLEX",
    "QB/RB/WR/TE": "SFLEX",
    "RB/WR/TE/QB": "SFLEX",
    // hyphen and short spellings (CBS / Fantrax lineup labels)
    "WR/RB/TE": "FLEX",
    "RB-WR": "FLEX",
    "WR-RB": "FLEX",
    "RB-WR-TE": "FLEX",
    "W-R": "FLEX",
    "W-T": "FLEX",
    "W-R-T": "FLEX",
    FLX: "FLEX",
    BN: null,
    BE: null, // ESPN bench label
    RES: null, // CBS / Fantrax reserve label
    RESERVE: null,
    INJURED_RESERVE: null,
    IR: null,
    TAXI: null,
    HC: null, // ESPN head-coach slot
    P: null, // punter — not a position we rank
    ER: null,
    IDP_FLEX: null,
    DL: null,
    LB: null,
    DB: null,
    DT: null,
    DE: null,
    CB: null,
    S: null,
    DP: null,
  },
  slotEligibility: {
    FLEX: ["RB", "WR", "TE"],
    SFLEX: ["QB", "RB", "WR", "TE"],
  },
};

const BASEBALL: SportDef = {
  id: "baseball",
  label: "Baseball",
  fantasyLabel: "Dynasty Fantasy Baseball",
  routePrefix: "",
  homePath: "/",
  playerPathPrefix: "/player",
  tradeCalculatorPath: "/trade",
  supporterPath: "/supporter",
  goProPath: "/pro",
  positions: BASEBALL_POSITION_CODES,
  rosterPositions: ["C", "1B", "2B", "3B", "SS", "OF", "DH", "SP", "RP"],
  dedicatedPositions: ["C", "1B", "2B", "3B", "SS", "OF", "SP", "RP"],
  fallbackPosition: "UTIL",
  positionSuffixTokens: ["sp", "rp", "dh", "c", "1b", "2b", "3b", "ss", "of", "util", "ut", "p"],
  positionPages: POSITION_PAGES,
  rankedPositions: [
    ...POSITION_PAGES,
    { slug: "dh", pos: "DH", label: "Designated Hitter", plural: "Designated Hitters" },
  ],
  seasonStartMonth: 3, // April
  seasonEndMonth: 9, // October
  // Spring training through the latest possible World Series game.
  activeSeason: { start: "03-01", end: "11-05" },
  // Legacy unprefixed modes — baseball had them first.
  modes: ["season_long", "dynasty", "prospects", ...POSITION_BOARD_MODES],
  teamColors: MLB_TEAM_COLORS,
  themeClass: "",
  rootThemeClass: "",
  lineupSlots: BASEBALL_LINEUP_SLOTS,
  pickCurve: DEFAULT_PICK_CURVE,
  fanVoting: true,
};

// K and DST carry too few rankable dynasty players for standalone pages (the
// DH precedent), so the page set stops at TE.
const FOOTBALL_POSITION_PAGES: PositionPageDef[] = [
  { slug: "qb", pos: "QB", label: "Quarterback", plural: "Quarterbacks" },
  { slug: "rb", pos: "RB", label: "Running Back", plural: "Running Backs" },
  { slug: "wr", pos: "WR", label: "Wide Receiver", plural: "Wide Receivers" },
  { slug: "te", pos: "TE", label: "Tight End", plural: "Tight Ends" },
];

const FOOTBALL: SportDef = {
  id: "football",
  label: "Football",
  fantasyLabel: "Dynasty Fantasy Football",
  routePrefix: "/football",
  homePath: "/football",
  playerPathPrefix: "/football/players",
  tradeCalculatorPath: "/football/trade-calculator",
  supporterPath: "/football/supporter",
  goProPath: "/football/supporter",
  positions: FOOTBALL_POSITION_CODES,
  rosterPositions: FOOTBALL_POSITION_CODES,
  dedicatedPositions: FOOTBALL_POSITION_CODES,
  fallbackPosition: "FLEX",
  positionSuffixTokens: ["qb", "rb", "wr", "te", "k", "dst", "def"],
  positionPages: FOOTBALL_POSITION_PAGES,
  rankedPositions: [
    ...FOOTBALL_POSITION_PAGES,
    { slug: "k", pos: "K", label: "Kicker", plural: "Kickers" },
    { slug: "dst", pos: "DST", label: "Team Defense", plural: "Team Defenses" },
  ],
  seasonStartMonth: 8, // September
  seasonEndMonth: 0, // January (wraps the year boundary)
  // Preseason drafts through the Super Bowl.
  activeSeason: { start: "08-01", end: "02-15" },
  // Both dynasty and redraft are format-aware in football — superflex
  // leagues value QBs so differently that 1QB and SF are separate consensus
  // boards in each. Rookie is the dynasty rookie-class board.
  modes: ["football_dynasty", "football_dynasty_sf", "football_redraft", "football_redraft_sf", "football_rookie"],
  teamColors: NFL_TEAM_COLORS,
  themeClass: "sport-football",
  rootThemeClass: "sport-football-mode",
  lineupSlots: FOOTBALL_LINEUP_SLOTS,
  pickCurve: DEFAULT_FOOTBALL_PICK_CURVE,
  fanVoting: false,
};

export const SPORTS: Record<Sport, SportDef> = {
  baseball: BASEBALL,
  football: FOOTBALL,
};

/**
 * Registry misses fall back to the default sport (baseball) on purpose — the
 * silent half of that design is what bit us. Every fallback
 * from a NON-EMPTY unknown key now logs once per distinct key so a typo'd
 * mode string or an unmapped provider shows up in the logs instead of
 * quietly scoping football work to the baseball player pool. Null /
 * undefined / "" stay silent: those are the documented legacy "no sport
 * given" path. Return values are unchanged.
 */
const warnedKeys = new Set<string>();
function warnFallback(helper: string, key: string): void {
  if (warnedKeys.has(`${helper}:${key}`)) return;
  warnedKeys.add(`${helper}:${key}`);
  console.warn(`[sports] ${helper}: unknown key ${JSON.stringify(key)}, falling back to ${DEFAULT_SPORT}`);
}

export function getSportDef(sport: Sport | string | null | undefined): SportDef {
  const def = SPORTS[(sport as Sport) ?? DEFAULT_SPORT];
  if (def) return def;
  if (sport) warnFallback("getSportDef", sport);
  return SPORTS[DEFAULT_SPORT];
}

/** Ranking modes that accept fan votes: the modes of every sport with
 *  `fanVoting`. The vote and matchup endpoints (server/routes/voting.*)
 *  accept only these. */
export const VOTING_MODES: readonly string[] = Object.values(SPORTS)
  .filter((s) => s.fanVoting)
  .flatMap((s) => s.modes)
  // A position board is built from experts' lists only; nobody votes on one.
  .filter((m) => !isPositionBoardMode(m));

export function isVotingMode(mode: string | null | undefined): boolean {
  return VOTING_MODES.includes(mode ?? "");
}

const SPORT_BY_MODE = new Map<string, Sport>(
  Object.values(SPORTS).flatMap((s) => s.modes.map((m) => [m, s.id] as const)),
);

/** The sport a ranking mode belongs to. Unknown modes resolve to the default
 *  sport so legacy call sites (and bad input) keep baseball behavior. */
export function sportForMode(mode: string | null | undefined): Sport {
  const sport = SPORT_BY_MODE.get(mode ?? "");
  if (sport) return sport;
  if (mode) warnFallback("sportForMode", mode);
  return DEFAULT_SPORT;
}

/**
 * Providers whose league connections are football leagues whatever the row
 * says: Sleeper, Fleaflicker, and MFL. (Fleaflicker technically hosts MLB too, but
 * FanRanked's integration is NFL-only in v1, and its imports also pin
 * sport='football' on the row.) Dual-sport providers (Fantrax, ESPN)
 * instead write an explicit `sport` on the connection row at import
 * (migration 0038), which connectionSport reads first. Every sport check on
 * a league connection routes through connectionSport, so this is the single
 * place that knows the mapping.
 *
 * Sleeper runs fantasy baseball too (Nov 2026). Once its rows' sport can be
 * believed (SLEEPER_SPORT_COLUMN_TRUSTED, after migration 0128), a Sleeper
 * row that says 'baseball' is a baseball league; every other Sleeper row
 * stays football.
 */
export const FOOTBALL_PROVIDERS: ReadonlySet<string> = new Set(["sleeper", "fleaflicker", "mfl"]);


/** Every league-sync provider FanRanked integrates (the `provider` column
 *  on league_connections). Baseball unless in FOOTBALL_PROVIDERS or the
 *  connection row carries an explicit `sport`.
 */
export const LEAGUE_PROVIDERS = ["yahoo", "espn", "fantrax", "cbs", "rtsports", "sleeper", "mfl", "fleaflicker", "nfc", "ottoneu", "fanranked"] as const;
export type LeagueProvider = (typeof LEAGUE_PROVIDERS)[number];

const KNOWN_PROVIDERS: ReadonlySet<string> = new Set(LEAGUE_PROVIDERS);

/**
 * The sport of a league connection. The connection's own `sport` column wins
 * when present (dual-sport providers write it at import); otherwise the
 * provider decides (sleeper → football, everything else → baseball), so
 * pre-0038 rows and single-sport providers keep working with zero backfill.
 * The canonical helper for war-room/server code deciding baseball vs
 * football behavior — do not compare `provider === "sleeper"` inline as a
 * SPORT check anywhere else. (Provider dispatch — "call Sleeper's API for a
 * Sleeper league" in the sync worker, trade importer, playoff odds — is a
 * different question and stays a provider comparison: Fleaflicker and MFL
 * are football too and must not be routed to Sleeper endpoints.)
 */
export function connectionSport(
  connection: { provider?: string | null; sport?: string | null } | null | undefined,
  /** Tests only: the Sleeper switch, in place of the constant. */
  opts?: { sleeperSportTrusted?: boolean },
): Sport {
  const explicit = connection?.sport;
  const provider = connection?.provider ?? "";
  // Sleeper hosts both sports. Its rows' sport is believed only after the
  // data fix (migration 0128): before it, 'baseball' on a Sleeper row is the
  // column default on a football league.
  const sleeperTrusted = (opts && typeof opts === "object" ? opts.sleeperSportTrusted : undefined) ?? SLEEPER_SPORT_COLUMN_TRUSTED;
  if (provider === "sleeper" && sleeperTrusted && explicit === "baseball") return "baseball";
  // Football-only providers (Sleeper, Fleaflicker, MFL) can never be a
  // baseball league; a stored 'baseball' on such a row is the 0038 column
  // default leaking through an import that forgot to set sport, not a fact.
  // Provider wins for them so a mislabeled row still renders as football.
  if (FOOTBALL_PROVIDERS.has(provider)) return "football";
  if (explicit === "football" || explicit === "baseball") return explicit;
  if (explicit) warnFallback("connectionSport.sport", explicit);
  if (provider && !KNOWN_PROVIDERS.has(provider)) warnFallback("connectionSport.provider", provider);
  return "baseball";
}

/**
 * The hosts connectionSport reads as football whatever a row's `sport` says, for SQL that has to answer what
 * connectionSport answers: "a baseball league" is `sport <> 'football' and provider not in (these)`. Derived from
 * connectionSport, not restated, so Sleeper leaves the list on its own once its rows' sport is believed and a Sleeper
 * baseball league then counts as baseball.
 */
export function footballOnlyProviders(opts?: { sleeperSportTrusted?: boolean }): string[] {
  return LEAGUE_PROVIDERS.filter((provider) => connectionSport({ provider, sport: "baseball" }, opts) === "football");
}

/** Whether `date` falls inside `sport`'s season window. Handles windows that
 *  wrap the year boundary (football Sep–Jan). Month-level, UTC, inclusive. */
export function isInSeasonForSport(sport: Sport | string | null | undefined, date: Date = new Date()): boolean {
  const { seasonStartMonth: start, seasonEndMonth: end } = getSportDef(sport);
  const m = date.getUTCMonth();
  return start <= end ? m >= start && m <= end : m >= start || m <= end;
}

/**
 * Whether `date` falls inside `sport`'s active season (SportDef.activeSeason):
 * the window in which game-day background jobs can matter. Day-level, UTC,
 * inclusive, wraps the year boundary.
 */
export function isActiveSeason(sport: Sport | string | null | undefined, date: Date = new Date()): boolean {
  const { start, end } = getSportDef(sport).activeSeason;
  const md = date.toISOString().slice(5, 10);
  return start <= end ? md >= start && md <= end : md >= start || md <= end;
}

/**
 * The season year `sport` is in on `date`: the year a league's `seasonYear`
 * carries while that season is the current one. Derived from
 * SportDef.activeSeason, same day-level UTC reading as isActiveSeason.
 *
 * - A sport whose active season wraps the year boundary (football, Aug 1 to
 *   Feb 15) is still in the PREVIOUS calendar year's season until that window
 *   ends: Jan 1 2027 and Feb 15 2027 are the 2026 season, Feb 16 2027 is 2027.
 * - A sport whose active season sits inside one calendar year (baseball)
 *   rolls on Jan 1: Dec 31 2026 is 2026, Jan 1 2027 is 2027.
 *
 * The one home for "which season is it" on league connections; do not read
 * `new Date().getFullYear()` as a season.
 */
export function currentSeasonYear(sport: Sport | string | null | undefined, date: Date = new Date()): number {
  const { start, end } = getSportDef(sport).activeSeason;
  const year = date.getUTCFullYear();
  const wrapsYear = start > end;
  return wrapsYear && date.toISOString().slice(5, 10) <= end ? year - 1 : year;
}

/**
 * The season people are preparing for on `date`: the year a draft held that
 * day is for, and the year page copy means by "this season" or "2027
 * rankings".
 *
 * - A sport whose season wraps the year boundary (football) is already
 *   aimed at its current season: same as currentSeasonYear, so the 2026
 *   season runs through Feb 15 2027 and Feb 16 2027 is 2027.
 * - Baseball turns to next year on October 1 (UTC): the fantasy season ends
 *   with the regular season in late September, so October is draft prep for
 *   the next one.
 */
export function upcomingSeasonYear(sport: Sport | string | null | undefined, date: Date = new Date()): number {
  const { start, end } = getSportDef(sport).activeSeason;
  if (start > end) return currentSeasonYear(sport, date);
  return date.getUTCMonth() >= 9 ? date.getUTCFullYear() + 1 : date.getUTCFullYear();
}

/** The sport a site path belongs to: the sport whose route prefix the path
 *  sits under ("/football/..."), else the default sport. */
export function sportForPath(path: string): Sport {
  for (const def of Object.values(SPORTS)) {
    if (def.routePrefix && (path === def.routePrefix || path.startsWith(`${def.routePrefix}/`))) return def.id;
  }
  return DEFAULT_SPORT;
}
