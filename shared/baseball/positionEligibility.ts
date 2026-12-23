import { siteName, onNameChange } from "../../league-site/identity";
/**
 * Baseball position eligibility from games played, one rule set per fantasy
 * platform. Pure: no database, no network. The
 * games come from player_position_games (server/players/syncPositionGames.ts) or
 * straight from the MLB Stats API (server/scripts/validatePositionEligibility.ts).
 *
 * Eligibility season E reads two seasons of games: the prior season (E - 1)
 * and the current season (E, empty before Opening Day). Each profile sets a
 * prior and a current threshold; a position qualifies on either.
 *
 * Order of precedence:
 *   1. position_overrides (a locked list wins over everything)
 *   2. positions earned from games under the profile's thresholds (last
 *      season's minor-league games count toward the prior-season line, see
 *      priorIncludesMinors; Ottoneu has its own 20-game minors rule instead)
 *   3. fallback chain when nothing qualifies:
 *        most MLB games last season (this season for a rookie with no prior line)
 *        -> most minor-league games (prior + current)
 *        -> MLB primaryPosition (generic P split into SP/RP by GS ratio)
 *        -> the manual list (players.positions as it stands)
 *
 * Output: primary (most games) first. Displayed positions never carry LF, CF
 * or RF (they combine to OF; the raw split stays in player_position_games),
 * UTIL, or a generic P.
 */

/** ROK = Rookie ball (Stats API sportId 16: DSL, ACL, FCL); a minor-league level like the rest. */
export const GAME_LEVELS = ["MLB", "AAA", "AA", "A+", "A", "ROK"] as const;
export type GameLevel = (typeof GAME_LEVELS)[number];

/** Raw positions as the Stats API reports them (fielding splits + pitching). */
export const RAW_POSITIONS = ["C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "DH", "P"] as const;
export type RawPosition = (typeof RAW_POSITIONS)[number];

/** Positions a resolved eligibility list may contain. */
export const DISPLAY_POSITIONS = ["C", "1B", "2B", "3B", "SS", "OF", "DH", "SP", "RP"] as const;
export type DisplayPosition = (typeof DISPLAY_POSITIONS)[number];

const FIELD_POSITIONS: DisplayPosition[] = ["C", "1B", "2B", "3B", "SS", "OF"];

/** One row of player_position_games. */
export interface PositionGameRow {
  season: number;
  level: GameLevel;
  position: RawPosition;
  games: number;
  gamesStarted: number;
  /** Pitching rows only: appearances that were not starts. */
  reliefAppearances?: number | null;
}

export interface EligibilityInput {
  /** The eligibility season (2027 = based on 2026 games, plus 2027 games once they exist). */
  season: number;
  games: readonly PositionGameRow[];
  /** MLB people.primaryPosition.abbreviation ("C", "P", "TWP", "LF", ...). */
  mlbPrimaryPosition?: string | null;
  /** Two-way routing: the DH entity only reads hitter positions, the SP entity only pitcher ones. */
  side?: "hitter" | "pitcher" | null;
  /** position_overrides.positions, when the player has a lock. */
  override?: readonly string[] | null;
  /** Last-resort list (players.positions as it stands). */
  manual?: readonly string[] | null;
}

export type EligibilityBasis =
  | "games"
  /** Earned only once last season's minor-league games are counted. */
  | "games_milb"
  | "fallback_most_games"
  | "fallback_milb"
  | "fallback_mlb_primary"
  | "fallback_manual"
  | "override"
  | "none";

export interface EligibilityResult {
  positions: DisplayPosition[];
  primary: DisplayPosition | null;
  basis: EligibilityBasis;
}

interface SeasonRule {
  /** Games at the position. */
  games: number;
  /** Or games started at the position (0 = not used). */
  starts?: number;
  /** Or this share of all games played (ESPN), with a floor of shareMin games. */
  sharePct?: number;
  shareMin?: number;
}

export interface EligibilityProfile {
  /** "league" = a hosted league's own rules (profileFromLeagueRules). */
  key: ProfileKey | "league";
  label: string;
  hitterPrior: SeasonRule;
  hitterCurrent: SeasonRule;
  /** True: DH qualifies like any other position. False: DH only when no field position qualifies. */
  dhIsPosition: boolean;
  /** Games started for SP, prior / current season (0 = that season does not earn SP). */
  sp: { prior: number; current: number };
  /** Relief appearances for RP, prior / current season (0 = that season does not earn RP). */
  rp: { prior: number; current: number };
  /** CBS: the position with the most games last season always stays. */
  keepPrimary: boolean;
  /** Ottoneu: games at a position in the minors (all levels, either season). */
  minorsGames: number | null;
  /**
   * Prior-season minor-league games (all levels) count with MLB games toward
   * the prior-season threshold. Current-season thresholds read MLB games only.
   * Tuned Oct 9 2026 against synced Yahoo, ESPN and Fantrax rosters: all three
   * grant positions from last season's minor-league games (Jett Williams
   * 2B/OF/SS, Luis Pena 2B/SS) but not from this season's.
   */
  priorIncludesMinors: boolean;
  /**
   * One position per player, fixed all season (Best Ball 40 rooms, F6): the first position the profile gives from
   * last season's games alone, so this season's games never move it. A league's own rules only (profileFromLeagueRules).
   */
  primaryOnly?: boolean;
}

export const PROFILE_KEYS = ["standard", "espn", "nfbc", "fantrax", "cbs", "yahoo", "ottoneu"] as const;
export type ProfileKey = (typeof PROFILE_KEYS)[number];

const STD_PITCH = { sp: { prior: 5, current: 3 }, rp: { prior: 8, current: 5 } };

export let PROFILES: Readonly<Record<ProfileKey, EligibilityProfile>> = {
  standard: {
    key: "standard", label: `${siteName()}`,
    hitterPrior: { games: 20 }, hitterCurrent: { games: 10 },
    dhIsPosition: false, ...STD_PITCH, keepPrimary: false, minorsGames: null, priorIncludesMinors: true,
  },
  espn: {
    key: "espn", label: "ESPN",
    hitterPrior: { games: 20, sharePct: 0.25, shareMin: 5 }, hitterCurrent: { games: 10 },
    dhIsPosition: true, ...STD_PITCH, keepPrimary: false, minorsGames: null, priorIncludesMinors: true,
  },
  nfbc: {
    key: "nfbc", label: "NFBC",
    hitterPrior: { games: 20 }, hitterCurrent: { games: 10 },
    dhIsPosition: false, ...STD_PITCH, keepPrimary: false, minorsGames: null, priorIncludesMinors: true,
  },
  fantrax: {
    key: "fantrax", label: "Fantrax",
    hitterPrior: { games: 20 }, hitterCurrent: { games: 10 },
    dhIsPosition: false, ...STD_PITCH, keepPrimary: false, minorsGames: null, priorIncludesMinors: true,
  },
  cbs: {
    key: "cbs", label: "CBS",
    hitterPrior: { games: 20 }, hitterCurrent: { games: 5 },
    dhIsPosition: false, ...STD_PITCH, keepPrimary: true, minorsGames: null, priorIncludesMinors: true,
  },
  yahoo: {
    key: "yahoo", label: "Yahoo",
    hitterPrior: { games: 10, starts: 5 }, hitterCurrent: { games: 10, starts: 5 },
    dhIsPosition: false, sp: { prior: 3, current: 3 }, rp: { prior: 5, current: 5 }, keepPrimary: false, minorsGames: null, priorIncludesMinors: true,
  },
  ottoneu: {
    key: "ottoneu", label: "Ottoneu",
    hitterPrior: { games: 10, starts: 5 }, hitterCurrent: { games: 10, starts: 5 },
    dhIsPosition: false, sp: { prior: 5, current: 5 }, rp: { prior: 10, current: 10 }, keepPrimary: false, minorsGames: 20, priorIncludesMinors: false,
  },
}; onNameChange(() => { PROFILES = {
  standard: {
    key: "standard", label: `${siteName()}`,
    hitterPrior: { games: 20 }, hitterCurrent: { games: 10 },
    dhIsPosition: false, ...STD_PITCH, keepPrimary: false, minorsGames: null, priorIncludesMinors: true,
  },
  espn: {
    key: "espn", label: "ESPN",
    hitterPrior: { games: 20, sharePct: 0.25, shareMin: 5 }, hitterCurrent: { games: 10 },
    dhIsPosition: true, ...STD_PITCH, keepPrimary: false, minorsGames: null, priorIncludesMinors: true,
  },
  nfbc: {
    key: "nfbc", label: "NFBC",
    hitterPrior: { games: 20 }, hitterCurrent: { games: 10 },
    dhIsPosition: false, ...STD_PITCH, keepPrimary: false, minorsGames: null, priorIncludesMinors: true,
  },
  fantrax: {
    key: "fantrax", label: "Fantrax",
    hitterPrior: { games: 20 }, hitterCurrent: { games: 10 },
    dhIsPosition: false, ...STD_PITCH, keepPrimary: false, minorsGames: null, priorIncludesMinors: true,
  },
  cbs: {
    key: "cbs", label: "CBS",
    hitterPrior: { games: 20 }, hitterCurrent: { games: 5 },
    dhIsPosition: false, ...STD_PITCH, keepPrimary: true, minorsGames: null, priorIncludesMinors: true,
  },
  yahoo: {
    key: "yahoo", label: "Yahoo",
    hitterPrior: { games: 10, starts: 5 }, hitterCurrent: { games: 10, starts: 5 },
    dhIsPosition: false, sp: { prior: 3, current: 3 }, rp: { prior: 5, current: 5 }, keepPrimary: false, minorsGames: null, priorIncludesMinors: true,
  },
  ottoneu: {
    key: "ottoneu", label: "Ottoneu",
    hitterPrior: { games: 10, starts: 5 }, hitterCurrent: { games: 10, starts: 5 },
    dhIsPosition: false, sp: { prior: 5, current: 5 }, rp: { prior: 10, current: 10 }, keepPrimary: false, minorsGames: 20, priorIncludesMinors: false,
  },
}; });

// ── Helpers ────────────────────────────────────────────────────────────────

/** LF/CF/RF -> OF; anything else upper-cased. */
export function foldPosition(pos: string): string {
  const p = String(pos ?? "").trim().toUpperCase();
  return p === "LF" || p === "CF" || p === "RF" ? "OF" : p;
}

/**
 * A list as it may be displayed: LF/CF/RF folded to OF, UTIL/UT/P and any
 * unknown code dropped, duplicates removed, order kept.
 */
export function sanitizeDisplayPositions(list: readonly string[] | null | undefined): DisplayPosition[] {
  const out: DisplayPosition[] = [];
  for (const raw of list ?? []) {
    const p = foldPosition(raw);
    if ((DISPLAY_POSITIONS as readonly string[]).includes(p) && !out.includes(p as DisplayPosition)) out.push(p as DisplayPosition);
  }
  return out;
}

interface Tally { g: number; gs: number; relief: number }
type SeasonTally = Map<string, Tally>;

function add(m: SeasonTally, key: string, g: number, gs: number, relief: number) {
  const t = m.get(key) ?? { g: 0, gs: 0, relief: 0 };
  t.g += g; t.gs += gs; t.relief += relief;
  m.set(key, t);
}

/** Fold one season + level group of rows into display keys (OF combined, P kept as P). */
export function tally(rows: readonly PositionGameRow[], fold = true): SeasonTally {
  const m: SeasonTally = new Map();
  for (const r of rows) {
    const g = Math.max(0, Number(r.games) || 0);
    const gs = Math.max(0, Number(r.gamesStarted) || 0);
    const relief = r.position === "P" ? Math.max(0, r.reliefAppearances ?? g - gs) : 0;
    add(m, fold ? foldPosition(r.position) : String(r.position).toUpperCase(), g, gs, relief);
  }
  return m;
}

export const get = (m: SeasonTally, k: string): Tally => m.get(k) ?? { g: 0, gs: 0, relief: 0 };

function meets(t: Tally, rule: SeasonRule, totalGames: number): boolean {
  if (rule.games > 0 && t.g >= rule.games) return true;
  if (rule.starts && rule.starts > 0 && t.gs >= rule.starts) return true;
  if (rule.sharePct && totalGames > 0 && t.g >= (rule.shareMin ?? 1) && t.g / totalGames >= rule.sharePct) return true;
  return false;
}

/** SP or RP for a generic pitcher line: GS / G >= 0.5 is a starter. */
function pitcherRole(t: Tally): DisplayPosition {
  return t.g > 0 && t.gs / t.g >= 0.5 ? "SP" : t.g > 0 ? "RP" : "SP";
}

/** Hitter games across positions (the ESPN share denominator). Pitching excluded. */
function hitterTotal(m: SeasonTally): number {
  let n = 0;
  m.forEach((t, k) => { if (k !== "P") n += t.g; });
  return n;
}

/**
 * The single position with the most games in a tally. A generic P is split
 * into SP/RP by the GS ratio of `pitching` (every pitching line on hand), so
 * a starter who made three starts in an injured season stays a starter.
 */
function mostGames(m: SeasonTally, pitching: Tally): DisplayPosition | null {
  let best: string | null = null, bestG = 0;
  const order = [...FIELD_POSITIONS, "DH", "P"];
  for (const k of order) {
    const g = get(m, k).g;
    if (g > bestG) { best = k; bestG = g; }
  }
  if (!best) return null;
  return best === "P" ? pitcherRole(pitching) : (best as DisplayPosition);
}

function mergeTallies(...ms: SeasonTally[]): SeasonTally {
  const out: SeasonTally = new Map();
  for (const m of ms) m.forEach((t, k) => add(out, k, t.g, t.gs, t.relief));
  return out;
}

/** Stats API numeric position codes ("1" = P ... "10" = DH, "O" = OF, "Y" = TWP). */
const NUMERIC_CODES: Record<string, string> = {
  "1": "P", "2": "C", "3": "1B", "4": "2B", "5": "3B", "6": "SS", "7": "LF", "8": "CF", "9": "RF", "10": "DH", O: "OF", Y: "TWP",
};

/**
 * One raw position code -> display positions. Covers the MLB primaryPosition
 * abbreviations and the codes ranking sources and scraped lists use:
 * LF/CF/RF/OF -> OF; IF/INF -> SS; generic P (and RHP/LHP) -> SP or RP by the
 * GS ratio of `pitching` (SP when nothing is known); TWP by side (both DH and
 * SP when the side is unknown, so a pitcher hint and a hitter hint both match
 * a two-way prospect). UT/UTIL and unknown codes give nothing.
 */
function fromRawCode(code: string | null | undefined, side: EligibilityInput["side"], pitching: Tally): DisplayPosition[] {
  let p = String(code ?? "").trim().toUpperCase();
  p = NUMERIC_CODES[p] ?? p;
  if (!p) return [];
  if (p === "TWP" || p === "TWO-WAY") return side === "pitcher" ? ["SP"] : side === "hitter" ? ["DH"] : ["DH", "SP"];
  if (p === "P" || p === "RHP" || p === "LHP" || p === "PITCHER") return [pitcherRole(pitching)];
  if (p === "SP" || p === "RP") return [p];
  if (p === "IF" || p === "INF") return ["SS"];
  const f = foldPosition(p);
  return (DISPLAY_POSITIONS as readonly string[]).includes(f) ? [f as DisplayPosition] : [];
}

/** MLB primaryPosition -> display positions (the engine's fallback_mlb_primary rule). */
function fromMlbPrimary(code: string | null | undefined, side: EligibilityInput["side"], pitching: Tally): DisplayPosition[] {
  return fromRawCode(code, side, pitching);
}

/**
 * The positions a NEW players row starts with, before the eligibility engine
 * has games for it. Every writer that creates or seeds players.positions uses
 * this one helper (MiLB roster sync, MLB actives backfill, draftee add,
 * import scripts) so a fresh row never carries P, UT, UTIL, LF/CF/RF or IF.
 *
 * `raw` is a Stats API primaryPosition abbreviation ("SS", "P", "TWP", "LF",
 * "4") or a scraped list ("SS/2B", "RHP", "OF, 1B", ["2B", "SS"]). Generic P
 * splits into SP/RP by gamesStarted / games when given (the engine's
 * fallback_mlb_primary rule), else SP. When nothing maps (UT, UTIL, blank)
 * it returns `fallback` (default []).
 */
export function initialPositions(
  raw: string | readonly string[] | null | undefined,
  opts: { gamesStarted?: number | null; games?: number | null; side?: EligibilityInput["side"]; fallback?: readonly DisplayPosition[] } = {},
): DisplayPosition[] {
  const parts = (Array.isArray(raw) ? raw : [raw as string | null | undefined])
    .flatMap((x) => String(x ?? "").split(/[,/\s]+/))
    .filter(Boolean);
  const g = Math.max(0, Number(opts.games) || 0);
  const pitching: Tally = { g, gs: Math.min(g, Math.max(0, Number(opts.gamesStarted) || 0)), relief: 0 };
  const out: DisplayPosition[] = [];
  for (const part of parts) {
    for (const pos of fromRawCode(part, opts.side ?? null, pitching)) if (!out.includes(pos)) out.push(pos);
  }
  return out.length ? out : [...(opts.fallback ?? [])];
}

// ── Resolver ───────────────────────────────────────────────────────────────

export function resolveEligibility(input: EligibilityInput, profileOrKey: EligibilityProfile | ProfileKey = "standard"): EligibilityResult {
  const profile = typeof profileOrKey === "string" ? PROFILES[profileOrKey] : profileOrKey;

  const override = sanitizeDisplayPositions(input.override);
  if (override.length) return { positions: profile.primaryOnly ? override.slice(0, 1) : override, primary: override[0], basis: "override" };
  // One position, fixed all season: resolve on last season and earlier alone (most games first, then the fallbacks
  // a rookie needs: last season's minor-league games, the feed, the manual list), and keep the first.
  if (profile.primaryOnly) {
    const r = resolveEligibility({ ...input, games: input.games.filter((g) => g.season < input.season) }, { ...profile, primaryOnly: false });
    return { positions: r.positions.slice(0, 1), primary: r.primary, basis: r.basis };
  }

  const prior = input.season - 1, current = input.season;
  const side = input.side ?? null;
  const rows = input.games.filter((r) => {
    if (side === "hitter") return r.position !== "P";
    if (side === "pitcher") return r.position === "P";
    return true;
  });
  const pick = (season: number, mlb: boolean) =>
    tally(rows.filter((r) => r.season === season && (mlb ? r.level === "MLB" : r.level !== "MLB")));
  const mlbPrior = pick(prior, true), mlbCur = pick(current, true);
  const milbPrior = pick(prior, false), milbCur = pick(current, false);

  /** Positions earned from one pair of season tallies under this profile. */
  const earnedFrom = (pT: SeasonTally, cT: SeasonTally, minorsRule: boolean): Set<DisplayPosition> => {
    const set = new Set<DisplayPosition>();
    const totalP = hitterTotal(pT), totalC = hitterTotal(cT);
    const qualifies = (pos: string) =>
      meets(get(pT, pos), profile.hitterPrior, totalP) ||
      meets(get(cT, pos), profile.hitterCurrent, totalC) ||
      (minorsRule && profile.minorsGames != null && (get(milbPrior, pos).g >= profile.minorsGames || get(milbCur, pos).g >= profile.minorsGames));
    for (const pos of FIELD_POSITIONS) if (qualifies(pos)) set.add(pos);
    const anyField = set.size > 0;
    if (qualifies("DH") && (profile.dhIsPosition || !anyField)) set.add("DH");
    const pP = get(pT, "P"), pC = get(cT, "P");
    if ((profile.sp.prior > 0 && pP.gs >= profile.sp.prior) || (profile.sp.current > 0 && pC.gs >= profile.sp.current)) set.add("SP");
    if ((profile.rp.prior > 0 && pP.relief >= profile.rp.prior) || (profile.rp.current > 0 && pC.relief >= profile.rp.current)) set.add("RP");
    return set;
  };

  // MLB games alone first; prior-season minor-league games then add to it.
  const mlbOnly = earnedFrom(mlbPrior, mlbCur, false);
  const earned = earnedFrom(profile.priorIncludesMinors ? mergeTallies(mlbPrior, milbPrior) : mlbPrior, mlbCur, true);
  const basis: EligibilityBasis = mlbOnly.size > 0 ? "games" : "games_milb";

  // Every pitching line on hand (older seasons and the minors included) decides SP vs RP in the fallbacks.
  const allPitching = get(tally(rows.filter((r) => r.position === "P")), "P");

  // Most games last season (this season for a rookie with no prior MLB line).
  const mlbMost = mostGames(mlbPrior, allPitching) ?? mostGames(mlbCur, allPitching);
  if (profile.keepPrimary && mlbMost && earned.size > 0) earned.add(mlbMost);

  // Order: most games first (all levels, both seasons; MLB breaks a tie, then canonical order).
  const mlbBoth = mergeTallies(mlbPrior, mlbCur);
  const milbBoth = mergeTallies(milbPrior, milbCur);
  const allBoth = mergeTallies(mlbBoth, milbBoth);
  const weight = (pos: DisplayPosition, m: SeasonTally) =>
    pos === "SP" ? get(m, "P").gs : pos === "RP" ? get(m, "P").relief : get(m, pos).g;
  const ordered = (list: Iterable<DisplayPosition>): DisplayPosition[] =>
    Array.from(list).sort((a, b) =>
      (weight(b, allBoth) - weight(a, allBoth)) ||
      (weight(b, mlbBoth) - weight(a, mlbBoth)) ||
      (DISPLAY_POSITIONS.indexOf(a) - DISPLAY_POSITIONS.indexOf(b)));

  if (earned.size) {
    const positions = ordered(earned);
    return { positions, primary: positions[0], basis };
  }

  if (mlbMost) return { positions: [mlbMost], primary: mlbMost, basis: "fallback_most_games" };

  const milbMost = mostGames(milbBoth, allPitching);
  if (milbMost) return { positions: [milbMost], primary: milbMost, basis: "fallback_milb" };

  const fromPrimary = fromMlbPrimary(input.mlbPrimaryPosition, side, allPitching);
  if (fromPrimary.length) return { positions: fromPrimary, primary: fromPrimary[0], basis: "fallback_mlb_primary" };

  const manual = sanitizeDisplayPositions(input.manual);
  if (manual.length) return { positions: manual, primary: manual[0], basis: "fallback_manual" };

  return { positions: [], primary: null, basis: "none" };
}

// ── Hosted leagues: a league's own rules ───────────────────────────────────

/**
 * A hosted league's Position Eligibility rules (settings.rules.eligibility,
 * read through shared/hosted/rules.ts resolveRules). Every league starts from
 * FanRanked Standard; each number is a threshold and 0 turns that season off.
 */
export interface LeagueEligibilityRules {
  /** Games at a position last season that earn it (with countMinors, minor-league games count too). */
  hitterPrior: number;
  /** MLB games at a position this season that earn it. */
  hitterCurrent: number;
  spPrior: number;
  spCurrent: number;
  rpPrior: number;
  rpCurrent: number;
  /** Last season's minor-league games count toward the last-season numbers. */
  countMinors: boolean;
  /** On: games at DH earn DH like any position. Off: DH only when no field position qualifies. */
  dhNeedsGames: boolean;
  /** One position per player, from last season's games and fixed all season (Best Ball 40 rooms, Oct 15 2026). */
  primaryOnly: boolean;
}

export const LEAGUE_ELIGIBILITY_NUMBERS = ["hitterPrior", "hitterCurrent", "spPrior", "spCurrent", "rpPrior", "rpCurrent"] as const;
export const LEAGUE_ELIGIBILITY_FLAGS = ["countMinors", "dhNeedsGames", "primaryOnly"] as const;
export const LEAGUE_ELIGIBILITY_KEYS = [...LEAGUE_ELIGIBILITY_NUMBERS, ...LEAGUE_ELIGIBILITY_FLAGS] as const;
export type LeagueEligibilityKey = (typeof LEAGUE_ELIGIBILITY_KEYS)[number];

/** FanRanked Standard (the sitewide positions) as league rules: what every hosted league starts from. */
export let STANDARD_LEAGUE_ELIGIBILITY: Readonly<LeagueEligibilityRules> = Object.freeze({
  hitterPrior: PROFILES.standard.hitterPrior.games,
  hitterCurrent: PROFILES.standard.hitterCurrent.games,
  spPrior: PROFILES.standard.sp.prior,
  spCurrent: PROFILES.standard.sp.current,
  rpPrior: PROFILES.standard.rp.prior,
  rpCurrent: PROFILES.standard.rp.current,
  countMinors: PROFILES.standard.priorIncludesMinors,
  dhNeedsGames: PROFILES.standard.dhIsPosition,
  primaryOnly: false,
}); onNameChange(() => { STANDARD_LEAGUE_ELIGIBILITY = Object.freeze({
  hitterPrior: PROFILES.standard.hitterPrior.games,
  hitterCurrent: PROFILES.standard.hitterCurrent.games,
  spPrior: PROFILES.standard.sp.prior,
  spCurrent: PROFILES.standard.sp.current,
  rpPrior: PROFILES.standard.rp.prior,
  rpCurrent: PROFILES.standard.rp.current,
  countMinors: PROFILES.standard.priorIncludesMinors,
  dhNeedsGames: PROFILES.standard.dhIsPosition,
  primaryOnly: false,
}); });

/** The settings that differ from FanRanked Standard, in display order. */
export function leagueEligibilityChanges(e: LeagueEligibilityRules): LeagueEligibilityKey[] {
  return LEAGUE_ELIGIBILITY_KEYS.filter((k) => e[k] !== STANDARD_LEAGUE_ELIGIBILITY[k]);
}

/** True when a league's rules are FanRanked Standard, so its positions are the sitewide ones. */
export function isStandardLeagueEligibility(e: LeagueEligibilityRules): boolean {
  return leagueEligibilityChanges(e).length === 0;
}

/** A league's rules as an engine profile (FanRanked Standard with the league's numbers). */
export function profileFromLeagueRules(e: LeagueEligibilityRules): EligibilityProfile {
  return {
    ...PROFILES.standard,
    key: "league",
    label: "League",
    hitterPrior: { games: e.hitterPrior },
    hitterCurrent: { games: e.hitterCurrent },
    sp: { prior: e.spPrior, current: e.spCurrent },
    rp: { prior: e.rpPrior, current: e.rpCurrent },
    priorIncludesMinors: e.countMinors,
    dhIsPosition: e.dhNeedsGames,
    primaryOnly: e.primaryOnly,
  };
}

export const SPLIT_OUTFIELD = ["LF", "CF", "RF"] as const;
export type SplitOutfield = (typeof SPLIT_OUTFIELD)[number];

/**
 * LF / CF / RF earned from games at each spot under a profile's hitter
 * thresholds (same season rules as any position), for leagues with LF, CF or
 * RF slots. OF itself still comes from the combined games.
 */
export function splitOutfieldEarned(input: EligibilityInput, profile: EligibilityProfile): SplitOutfield[] {
  const prior = input.season - 1, current = input.season;
  const rows = input.side === "pitcher" ? [] : input.games.filter((r) => r.position !== "P");
  const priorRows = rows.filter((r) => r.season === prior && (r.level === "MLB" || profile.priorIncludesMinors));
  const pT = tally(priorRows, false), cT = tally(rows.filter((r) => r.season === current && r.level === "MLB"), false);
  const totalP = hitterTotal(pT), totalC = hitterTotal(cT);
  return SPLIT_OUTFIELD.filter((pos) => meets(get(pT, pos), profile.hitterPrior, totalP) || meets(get(cT, pos), profile.hitterCurrent, totalC));
}

/** `positions` with the earned LF / CF / RF placed right after OF (only when the list holds OF). */
export function withSplitOutfield(positions: readonly string[], split: readonly SplitOutfield[]): string[] {
  const out: string[] = [];
  for (const p of positions) {
    if (!out.includes(p)) out.push(p);
    if (p === "OF") for (const s of split) if (!out.includes(s)) out.push(s);
  }
  return out;
}

/**
 * One player's positions in a hosted league with its own rules: the engine
 * under profileFromLeagueRules, plus LF / CF / RF when the league has those
 * slots. A FanRanked Standard league does not need this: its positions are
 * players.positions (server/hosted/eligibility.ts short-circuits).
 */
export function leaguePositions(input: EligibilityInput, rules: LeagueEligibilityRules, opts: { splitOutfield?: boolean } = {}): string[] {
  const profile = profileFromLeagueRules(rules);
  const base = resolveEligibility(input, profile).positions;
  // One position per player keeps OF as it is: LF, CF and RF would add a second.
  return opts.splitOutfield && !rules.primaryOnly ? withSplitOutfield(base, splitOutfieldEarned(input, profile)) : [...base];
}

/** One player in the Who Changes preview. */
export interface PositionDiffPlayer {
  name: string;
  team: string | null;
  /** The sitewide (FanRanked Standard) positions. */
  everywhere: string[];
  /** The positions under the league's proposed rules. */
  inLeague: string[];
  /** MLB games last season (every position line plus the pitching line), the sort key. */
  mlbGames: number;
}

export interface PositionDiffRow extends PositionDiffPlayer {
  /** Pitcher-only everywhere else (every position SP or RP): the Pitchers filter. */
  pitcher: boolean;
  gains: string[];
  losses: string[];
}

export interface PositionDiff {
  /** Players compared. */
  total: number;
  /** Players whose positions differ in this league. */
  changed: number;
  gain: number;
  loss: number;
  /** Changed players, most MLB games last season first. */
  rows: PositionDiffRow[];
}

/** Who Changes as the settings page shows it: the diff, the eligibility season, and which players it compared. */
export interface EligibilityPreview extends PositionDiff {
  season: number;
  /** "rostered" = the league's rostered players; "pool" = everyone with MLB games last season (no rosters yet). */
  universe: "rostered" | "pool";
}

/** Who Changes: every player whose league positions differ from the sitewide ones, as sets. */
export function diffLeaguePositions(players: readonly PositionDiffPlayer[]): PositionDiff {
  const rows: PositionDiffRow[] = [];
  let gain = 0, loss = 0;
  for (const p of players) {
    const gains = p.inLeague.filter((x) => !p.everywhere.includes(x));
    const losses = p.everywhere.filter((x) => !p.inLeague.includes(x));
    if (!gains.length && !losses.length) continue;
    if (gains.length) gain++;
    if (losses.length) loss++;
    const pitcher = p.everywhere.length > 0 && p.everywhere.every((x) => x === "SP" || x === "RP");
    rows.push({ ...p, pitcher, gains, losses });
  }
  rows.sort((a, b) => b.mlbGames - a.mlbGames || a.name.localeCompare(b.name));
  return { total: players.length, changed: rows.length, gain, loss, rows };
}

/** MLB games in one season across every position line and the pitching line (the Who Changes sort key). */
export function mlbGamesIn(games: readonly PositionGameRow[], season: number): number {
  let n = 0;
  for (const r of games) if (r.season === season && r.level === "MLB") n += Math.max(0, Number(r.games) || 0);
  return n;
}

// ── Player page: per-platform eligibility ──────────────────────────────────

export interface PlatformEligibilityView {
  /** The eligibility season the rows belong to. */
  season: number;
  /** True when every listed platform has the same positions as the standard (sitewide) list. */
  sameOnAll: boolean;
  /** Every position any listed platform grants, in position display order: the grid's rows. */
  positions: string[];
  platforms: { profile: string; label: string; positions: string[] }[];
}
