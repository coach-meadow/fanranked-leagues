/**
 * Every stat a hosted league can score (custom scoring categories, Fantrax
 * Premium parity). One list for the settings picker, the labels, the
 * hitter/pitcher split and the default direction.
 *
 *   source "feed"    ingested per player per game from the statsapi box score
 *                    (server/hosted/scoring/ingest.ts) and stored in the ledger
 *   source "derived" computed from summed components at aggregation time
 *                    (derivedStat in scoringFormats.ts), never stored, so it
 *                    works for every game already in the ledger
 *
 * `short` is what a table header or chip prints; `name` is the Title Case
 * long name the pickers show. Keys are the ledger stat names and never
 * change; imports (Yahoo, Fantrax, connections) map onto the same keys.
 */

export const HITTING_GROUPS = ["Counting", "Speed", "Rates", "Outs and Mistakes", "Fielding", "Game Feats"] as const;
export const PITCHING_GROUPS = ["Results", "Relief", "Workload", "Strikeouts and Walks", "Run Prevention", "Running Game", "Batted Balls", "Game Feats"] as const;
export type StatGroup = typeof HITTING_GROUPS[number] | typeof PITCHING_GROUPS[number];

export type StatFormat = "count" | "rate3" | "rate2" | "pct" | "ip";

export interface StatDef {
  key: string;
  short: string;
  name: string;
  pitcher: boolean;
  source: "feed" | "derived";
  format: StatFormat;
  /** Lower wins by default (a league can override per category). */
  lower?: boolean;
  /** Offered as a scoring category in the picker (a few components, like OUTS, are weights only). */
  category?: boolean;
  /** The picker group within the stat's side (HITTING_GROUPS / PITCHING_GROUPS). */
  group: StatGroup;
  /**
   * First season a league may score this stat. Stats read from box score
   * fields the ingest only records for 2027 games and later carry 2027;
   * everything else is available in every season.
   */
  fromSeason?: number;
}

/**
 * First season whose games the ingest records the extended box score (ground and air outs, pickoffs,
 * fielding chances, inherited runners, strikes...) and the game feats for. The stats read from them carry this as their fromSeason, and
 * server/hosted/scoring/ingest.ts records them only for games of this season or later.
 */
export const EXTENDED_BOX_FROM_SEASON = 2027;
export const recordsExtendedBox = (season: number): boolean => season >= EXTENDED_BOX_FROM_SEASON;

/** Picker group for each built-in key. */
const grp = (group: StatGroup, ...keys: string[]): Record<string, StatGroup> => Object.fromEntries(keys.map((k) => [k, group]));
const GROUP_OF: Record<string, StatGroup> = {
  ...grp("Counting", "R", "H", "2B", "3B", "HR", "RBI", "BB", "IBB", "HBP", "AB", "PA", "SF", "SAC", "1B", "TB", "XBH", "RPROD", "TOB"),
  ...grp("Game Feats", "MHG", "CYC", "GSH", "WOH", "RW", "NH", "PG"),
  ...grp("Speed", "SB", "CS_B", "NSB", "SB_PCT"),
  ...grp("Rates", "AVG", "OBP", "SLG", "OPS", "ISO", "BABIP", "KPCT", "BBPCT", "BB_PER_K", "AB_PER_HR", "RC", "WOBA"),
  ...grp("Outs and Mistakes", "K_B", "GIDP", "LOB", "GO_B", "AO_B", "PKO_B", "GOAO_B"),
  ...grp("Fielding", "E", "A", "PO", "FPCT", "CH", "CS_C", "PB", "SB_C", "CS_PCT_C"),
  ...grp("Results", "W", "L", "QS", "QA", "QA3", "CG", "SHO", "NW", "WQS", "WIN_PCT"),
  ...grp("Relief", "SV", "BS", "HLD", "SVO", "GF", "SVHD", "NSV", "NSVH", "SV_PCT", "IR", "IRS", "IRS_PCT"),
  ...grp("Workload", "OUTS", "G_P", "GS", "TBF", "PC", "IP", "PC_PER_IP", "STR", "AB_P"),
  ...grp("Strikeouts and Walks", "K_P", "BB_P", "IBB_P", "HBP_P", "K9", "BB9", "KBB", "K_MINUS_BB", "KPCT_P", "BBPCT_P", "KBBPCT_P", "STR_PCT"),
  ...grp("Run Prevention", "ER", "R_P", "H_P", "HR_P", "ERA", "WHIP", "H9", "HR9", "OOBP", "FIP", "OAVG", "2B_P", "3B_P", "TB_P"),
  ...grp("Running Game", "WP", "BK", "SB_P", "CS_P", "PKO_P"),
  ...grp("Batted Balls", "GO_P", "AO_P", "GOAO_P", "GIDP_P"),
};

const d = (key: string, short: string, name: string, pitcher: boolean, source: "feed" | "derived", format: StatFormat = "count", extra: Partial<StatDef> = {}): StatDef =>
  ({ key, short, name, pitcher, source, format, category: true, group: GROUP_OF[key], ...extra });

const from2027 = (defs: StatDef[]): StatDef[] => defs.map((x) => ({ ...x, fromSeason: EXTENDED_BOX_FROM_SEASON }));

export const STAT_CATALOG: StatDef[] = [
  // ── Hitting, from the box score ──
  d("R", "R", "Runs", false, "feed"),
  d("H", "H", "Hits", false, "feed"),
  d("2B", "2B", "Doubles", false, "feed"),
  d("3B", "3B", "Triples", false, "feed"),
  d("HR", "HR", "Home Runs", false, "feed"),
  d("RBI", "RBI", "Runs Batted In", false, "feed"),
  d("SB", "SB", "Stolen Bases", false, "feed"),
  d("CS_B", "CS", "Caught Stealing", false, "feed", "count", { lower: true }),
  d("BB", "BB", "Walks", false, "feed"),
  d("IBB", "IBB", "Intentional Walks", false, "feed"),
  d("HBP", "HBP", "Hit by Pitch", false, "feed"),
  d("K_B", "K", "Strikeouts (Batting)", false, "feed", "count", { lower: true }),
  d("AB", "AB", "At Bats", false, "feed"),
  d("PA", "PA", "Plate Appearances", false, "feed"),
  d("SF", "SF", "Sacrifice Flies", false, "feed"),
  d("SAC", "SAC", "Sacrifice Hits", false, "feed"),
  d("GIDP", "GIDP", "Grounded Into Double Plays", false, "feed", "count", { lower: true }),
  d("LOB", "LOB", "Left on Base", false, "feed", "count", { lower: true }),
  d("E", "E", "Errors", false, "feed", "count", { lower: true }),
  d("A", "A", "Assists", false, "feed"),
  d("PO", "PO", "Putouts", false, "feed"),
  // ── Hitting, derived ──
  d("1B", "1B", "Singles", false, "derived"),
  d("TB", "TB", "Total Bases", false, "derived"),
  d("XBH", "XBH", "Extra-Base Hits", false, "derived"),
  d("NSB", "NSB", "Net Stolen Bases", false, "derived"),
  d("AVG", "AVG", "Batting Average", false, "derived", "rate3"),
  d("OBP", "OBP", "On-Base Percentage", false, "derived", "rate3"),
  d("SLG", "SLG", "Slugging Percentage", false, "derived", "rate3"),
  d("OPS", "OPS", "On-Base Plus Slugging", false, "derived", "rate3"),
  d("ISO", "ISO", "Isolated Power", false, "derived", "rate3"),
  d("BABIP", "BABIP", "Batting Average on Balls in Play", false, "derived", "rate3"),
  d("KPCT", "K%", "Strikeout Rate (Batting)", false, "derived", "pct", { lower: true }),
  d("BBPCT", "BB%", "Walk Rate (Batting)", false, "derived", "pct"),
  // Oct 5 2026: more stats from the same components (formulas in derivedStat).
  d("RPROD", "RProd", "Runs Produced", false, "derived"),
  d("TOB", "TOB", "Times on Base", false, "derived"),
  d("SB_PCT", "SB%", "Stolen Base Success Rate", false, "derived", "pct"),
  d("BB_PER_K", "BB/K", "Walk-to-Strikeout Ratio", false, "derived", "rate2"),
  d("AB_PER_HR", "AB/HR", "At Bats per Home Run", false, "derived", "rate2", { lower: true }),
  d("RC", "RC", "Runs Created", false, "derived"),
  d("WOBA", "wOBA", "Weighted On-Base Average", false, "derived", "rate3"),
  d("FPCT", "FPCT", "Fielding Percentage", false, "derived", "rate3"),
  // ── Hitting, 2027 games and later (extended box score and game feats) ──
  ...from2027([
    d("GO_B", "GO", "Ground Outs (Batting)", false, "feed"),
    d("AO_B", "AO", "Fly Outs (Batting)", false, "feed"),
    d("PKO_B", "PKO", "Picked Off", false, "feed", "count", { lower: true }),
    d("CH", "CH", "Fielding Chances", false, "feed"),
    d("CS_C", "CS", "Caught Stealing (Catching)", false, "feed"),
    d("PB", "PB", "Passed Balls", false, "feed", "count", { lower: true }),
    // Dec 4 2026: steals against a catcher come from the box score; his caught stealing rate is read from them.
    d("SB_C", "SBA", "Stolen Bases Allowed (Catching)", false, "feed", "count", { lower: true }),
    d("CS_PCT_C", "CS%", "Caught Stealing Percentage (Catching)", false, "derived", "pct"),
    d("GOAO_B", "GO/AO", "Ground Out to Fly Out Ratio (Batting)", false, "derived", "rate2"),
    d("MHG", "MHG", "Multi-Hit Games", false, "feed"),
    d("CYC", "CYC", "Hit for the Cycle", false, "feed"),
    d("GSH", "GSH", "Grand Slams", false, "feed"),
    d("WOH", "WOH", "Walk-Off Hits", false, "feed"),
  ]),
  // ── Pitching, from the box score ──
  d("OUTS", "Outs", "Outs Recorded", true, "feed", "count", { category: false }),
  d("W", "W", "Wins", true, "feed"),
  d("L", "L", "Losses", true, "feed", "count", { lower: true }),
  d("SV", "SV", "Saves", true, "feed"),
  d("BS", "BS", "Blown Saves", true, "feed", "count", { lower: true }),
  d("HLD", "HLD", "Holds", true, "feed"),
  d("SVO", "SVO", "Save Opportunities", true, "feed"),
  d("QS", "QS", "Quality Starts", true, "feed"),
  d("K_P", "K", "Strikeouts (Pitching)", true, "feed"),
  d("G_P", "G", "Appearances", true, "feed"),
  d("GS", "GS", "Games Started", true, "feed"),
  d("GF", "GF", "Games Finished", true, "feed"),
  d("CG", "CG", "Complete Games", true, "feed"),
  d("SHO", "SHO", "Shutouts", true, "feed"),
  d("ER", "ER", "Earned Runs", true, "feed", "count", { lower: true }),
  d("R_P", "RA", "Runs Allowed", true, "feed", "count", { lower: true }),
  d("H_P", "HA", "Hits Allowed", true, "feed", "count", { lower: true }),
  d("BB_P", "BBA", "Walks Allowed", true, "feed", "count", { lower: true }),
  d("IBB_P", "IBBA", "Intentional Walks Allowed", true, "feed", "count", { lower: true }),
  d("HBP_P", "HB", "Hit Batters", true, "feed", "count", { lower: true }),
  d("HR_P", "HRA", "Home Runs Allowed", true, "feed", "count", { lower: true }),
  d("WP", "WP", "Wild Pitches", true, "feed", "count", { lower: true }),
  d("BK", "BK", "Balks", true, "feed", "count", { lower: true }),
  d("TBF", "TBF", "Batters Faced", true, "feed"),
  d("PC", "PC", "Pitches Thrown", true, "feed"),
  // ── Pitching, derived ──
  d("IP", "IP", "Innings Pitched", true, "derived", "ip"),
  d("ERA", "ERA", "Earned Run Average", true, "derived", "rate2", { lower: true }),
  d("WHIP", "WHIP", "Walks Plus Hits per Inning", true, "derived", "rate2", { lower: true }),
  d("K9", "K/9", "Strikeouts per Nine", true, "derived", "rate2"),
  d("H9", "H/9", "Hits per Nine", true, "derived", "rate2", { lower: true }),
  d("BB9", "BB/9", "Walks per Nine", true, "derived", "rate2", { lower: true }),
  d("HR9", "HR/9", "Home Runs per Nine", true, "derived", "rate2", { lower: true }),
  d("KBB", "K/BB", "Strikeout-to-Walk Ratio", true, "derived", "rate2"),
  d("SVHD", "SV+HLD", "Saves Plus Holds", true, "derived"),
  d("NSV", "NSV", "Net Saves", true, "derived"),
  d("NSVH", "NSVH", "Net Saves Plus Holds", true, "derived"),
  d("NW", "NW", "Net Wins", true, "derived"),
  d("WQS", "W+QS", "Wins Plus Quality Starts", true, "derived"),
  // Oct 5 2026: more stats from the same components (formulas in derivedStat).
  d("WIN_PCT", "W%", "Win Percentage", true, "derived", "rate3"),
  d("SV_PCT", "SV%", "Save Percentage", true, "derived", "pct"),
  d("PC_PER_IP", "P/IP", "Pitches per Inning", true, "derived", "rate2", { lower: true }),
  d("K_MINUS_BB", "K-BB", "Strikeouts Minus Walks", true, "derived"),
  d("KPCT_P", "K%", "Strikeout Rate (Pitching)", true, "derived", "pct"),
  d("BBPCT_P", "BB%", "Walk Rate (Pitching)", true, "derived", "pct", { lower: true }),
  d("KBBPCT_P", "K-BB%", "Strikeout Minus Walk Rate", true, "derived", "pct"),
  d("OOBP", "OBPA", "Opponent On-Base Percentage", true, "derived", "rate3", { lower: true }),
  d("FIP", "FIP", "Fielding Independent Pitching", true, "derived", "rate2", { lower: true }),
  // ── Pitching, 2027 games and later (extended box score and game feats) ──
  ...from2027([
    d("IR", "IR", "Inherited Runners", true, "feed"),
    d("IRS", "IRS", "Inherited Runners Scored", true, "feed", "count", { lower: true }),
    d("SB_P", "SBA", "Stolen Bases Allowed", true, "feed", "count", { lower: true }),
    d("CS_P", "CS", "Caught Stealing (Pitching)", true, "feed"),
    d("PKO_P", "PKO", "Pickoffs", true, "feed"),
    d("GO_P", "GO", "Ground Outs (Pitching)", true, "feed"),
    d("AO_P", "AO", "Fly Outs (Pitching)", true, "feed"),
    d("STR", "STR", "Strikes Thrown", true, "feed"),
    d("AB_P", "ABA", "At Bats Against", true, "feed"),
    d("GOAO_P", "GO/AO", "Ground Out to Fly Out Ratio (Pitching)", true, "derived", "rate2"),
    d("IRS_PCT", "IRS%", "Inherited Runners Scored Percentage", true, "derived", "pct", { lower: true }),
    d("STR_PCT", "STR%", "Strike Percentage", true, "derived", "pct"),
    d("OAVG", "BAA", "Opponent Batting Average", true, "derived", "rate3", { lower: true }),
    d("RW", "RW", "Relief Wins", true, "feed"),
    d("NH", "NH", "No-Hitters", true, "feed"),
    d("PG", "PG", "Perfect Games", true, "feed"),
    // Dec 4 2026: set at ingest from the game line, like the feats (gameFeats.ts qualityAppearance).
    d("QA", "QA", "Quality Appearances", true, "feed"),
    d("QA3", "QA3", "Five-Inning Quality Appearances", true, "feed"),
    // Dec 4 2026: doubles and triples allowed come from the box score; total bases allowed is summed from them.
    d("2B_P", "2BA", "Doubles Allowed", true, "feed", "count", { lower: true }),
    d("3B_P", "3BA", "Triples Allowed", true, "feed", "count", { lower: true }),
    d("TB_P", "TBA", "Total Bases Allowed", true, "derived", "count", { lower: true }),
    // Dec 4 2026: read from the play-by-play (gameFeats.ts playFeats); the box score's pitching line has no double plays.
    d("GIDP_P", "GIDP", "Grounded Into Double Plays (Pitching)", true, "feed"),
  ]),
];

export const STAT_BY_KEY: ReadonlyMap<string, StatDef> = new Map(STAT_CATALOG.map((s) => [s.key, s]));
/** The fielding stats (PO, A, E, and from 2027 CH, CS_C, PB, SB_C): a day with only these is not a game played (seasonEngine playedGames). */
/**
 * Bonus scoring (the League Feature Map's SC11): the game feats a league can score on top of the box score, a cycle, a
 * no-hitter, a perfect game, a grand slam, plus the complete game and the shutout. The Game Feats group and CG, SHO.
 */
export const BONUS_STAT_KEYS: ReadonlySet<string> = new Set([...STAT_CATALOG.filter((s) => s.group === "Game Feats").map((s) => s.key), "CG", "SHO"]);
export const FIELDING_KEYS: ReadonlySet<string> = new Set(STAT_CATALOG.filter((s) => s.group === "Fielding").map((s) => s.key));

/**
 * Built-in keys added after custom categories shipped. A league could have saved a custom
 * category under one of these keys before the catalog took it; that category keeps its own formula
 * (scoringContext). Every older built-in key was refused as a custom key from the start.
 */
export const KEYS_AFTER_CUSTOM_CATS: ReadonlySet<string> = new Set([
  // Oct 5 2026
  "RPROD", "TOB", "SB_PCT", "BB_PER_K", "AB_PER_HR", "RC", "WOBA", "FPCT",
  "WIN_PCT", "SV_PCT", "PC_PER_IP", "K_MINUS_BB", "KPCT_P", "BBPCT_P", "KBBPCT_P", "OOBP", "FIP",
  // Oct 5 2026, 2027 games and later
  "GO_B", "AO_B", "PKO_B", "CH", "CS_C", "PB", "GOAO_B", "MHG", "CYC", "GSH", "WOH",
  "IR", "IRS", "SB_P", "CS_P", "PKO_P", "GO_P", "AO_P", "STR", "AB_P", "GOAO_P", "IRS_PCT", "STR_PCT", "OAVG", "RW", "NH", "PG",
  // Dec 4 2026
  "QA", "QA3", "2B_P", "3B_P", "TB_P", "SB_C", "CS_PCT_C", "GIDP_P",
]);

/** Per-HR distance slots the Long Ball feed writes, longest first. Four HRs in a game is the MLB record; eight leaves room. */
export const HR_SLOTS = ["HR_D1", "HR_D2", "HR_D3", "HR_D4", "HR_D5", "HR_D6", "HR_D7", "HR_D8"] as const;

/**
 * Every Statcast key the Long Ball feed writes (server/hosted/scoring/statcastAdapter.ts reads this list as its
 * STATCAST_STATS): the one home for that schema fact. Scoreable as raw stats, and never a custom category key.
 */
export const STATCAST_KEYS: readonly string[] = ["HR_DIST", "HR_MAX", "HR_N", "HR_UNTRACKED", ...HR_SLOTS];

/** How a Statcast key reads to a manager. Feet are Statcast distance, before any round multiplier or minimum. */
export const STATCAST_LABELS: Readonly<Record<string, string>> = { HR_DIST: "HR Feet", HR_MAX: "Longest HR", HR_N: "HR" };

export const isKnownStat = (key: string) => STAT_BY_KEY.has(key) || STATCAST_KEYS.includes(key);

/** Whether a league playing `season` may score `key` (stats with a fromSeason wait for it). Unknown keys answer false. */
export function isStatAvailable(key: string, season: number | null | undefined): boolean {
  if (STATCAST_KEYS.includes(key)) return true;
  const def = STAT_BY_KEY.get(key);
  if (!def) return false;
  return def.fromSeason == null || season == null || season >= def.fromSeason;
}

/** Default lower-wins set, from the catalog. */
export const DEFAULT_LOWER_KEYS: ReadonlySet<string> = new Set(STAT_CATALOG.filter((s) => s.lower).map((s) => s.key));

/**
 * A fixed example line for the custom category editor's preview: roughly a
 * team's week, hitters and pitchers together.
 */
export const SAMPLE_STAT_LINE: Record<string, number> = {
  AB: 220, PA: 250, H: 60, "2B": 12, "3B": 2, HR: 10, R: 34, RBI: 32, BB: 22, IBB: 2, HBP: 3, SB: 6, CS_B: 2, K_B: 52, SF: 3, SAC: 2, GIDP: 5, LOB: 40, E: 2, A: 30, PO: 90,
  OUTS: 180, W: 4, L: 2, SV: 3, BS: 1, HLD: 4, SVO: 4, QS: 3, K_P: 62, G_P: 18, GS: 7, GF: 6, CG: 0, SHO: 0, ER: 22, R_P: 25, H_P: 52, BB_P: 18, IBB_P: 1, HBP_P: 2, HR_P: 7, WP: 2, BK: 0, TBF: 250, PC: 960,
  // 2027 games and later
  GO_B: 60, AO_B: 55, PKO_B: 0, CH: 125, CS_C: 1, PB: 0, MHG: 5, CYC: 0, GSH: 0, WOH: 0,
  IR: 6, IRS: 2, SB_P: 3, CS_P: 1, PKO_P: 0, GO_P: 70, AO_P: 60, STR: 620, AB_P: 225, RW: 1, NH: 0, PG: 0, QA: 9, QA3: 4, "2B_P": 10, "3B_P": 1, SB_C: 2, GIDP_P: 5,
};
