import { isIlSlot, isIl60Slot, ACTIVE_SLOTS, MAX_PER_SLOT, slotCount, matchSeats, isCustomSlotKey, isNonScoringSlot, isPitcherSeat, slotEligible, type CustomSlot } from "./rosterSlots";
import { rookieStatus, underRookieLimits } from "./milbScoring";
import { isH2h, pitchingMinimumsApply } from "./setup";
import { periodOf, periodUnit, periodWindowOf, periodResetNote, periodLimitReached, playoffRoundCount, roundWeeksOf } from "./scoringPeriods";
import { resolveCalendar, type LeagueCalendar } from "./calendar";
import { DAY_NAMES, fmtHhmm, etWallMs, daysBetween, daysInSpan, isoWeekday } from "./etTime";
import { mlbStatusClass } from "./mlbRosterStatus";
import { STAT_CATALOG, STAT_BY_KEY, FIELDING_KEYS } from "./statCatalog";
import { wholeNumberProblem } from "./wholeNumber";
import { GAME_FLOOR_KEY, isPitcherStat, pointsScoreRaw, type ScoringContext } from "./scoringFormats";
import { GAMES_KEY, GAME_FLOOR_PITCH_KEY, settingsOn, wholeMinimum, type PerGameRead } from "./scoringExtras";
import type { FormulaNode } from "./scoringFormula";
import { NO_SEASON_STATES } from "./seasonView";
import { fieldAt } from "./jsonRead";
import { LINEUP_VISIBILITY, LINEUP_VISIBILITY_LABELS, type LineupVisibility } from "./lineupVisibility";
import { STANDARD_LEAGUE_ELIGIBILITY, LEAGUE_ELIGIBILITY_KEYS, LEAGUE_ELIGIBILITY_NUMBERS, LEAGUE_ELIGIBILITY_FLAGS, type LeagueEligibilityRules } from "../baseball/positionEligibility";
import { andList } from "../words";
/**
 * League rules engine v1 (dynasty build plan 1.3, Sep 2 2026). One place
 * that answers the questions every roster and scoring rule asks:
 *   - the league's Position Eligibility numbers (the engine that applies them
 *     is shared/baseball/positionEligibility.ts),
 *   - when lineups lock (first pitch, or a fixed Eastern hour),
 *   - how many games a slot may score (games-played caps) and how many
 *     innings a pitching staff needs before rate stats count,
 *   - whether the league runs best ball (the best legal lineup is chosen for
 *     you each day).
 * Stored at settings.rules; anything unset falls back to the defaults a
 * Fantrax commissioner would expect. Pure module shared by server and client.
 */

/**
 * Position Eligibility: FanRanked Standard numbers a league may
 * change. The engine is shared/baseball/positionEligibility.ts; this module
 * only reads and validates the stored shape.
 */
export type EligibilityRules = LeagueEligibilityRules;
/**
 * daily: set per game day. weekly: one lock a week (the league's week). period: one lock per
 * scoring period, so a bi-weekly, semi-weekly or monthly league locks once per matchup.
 */
export type LineupCadence = "daily" | "weekly" | "period";
export const LINEUP_CADENCES: readonly LineupCadence[] = ["daily", "weekly", "period"];
/** Each Roster Deadline choice as League Settings names it. */
export const LINEUP_CADENCE_LABELS: Record<LineupCadence, string> = { daily: "Daily", weekly: "Weekly", period: "Once per scoring period" };
/**
 * Who a first pitch lock covers. player: each player at his own first game, of the day in a daily league
 * and of the week or period in a weekly or per-period one. first_game: every spot at once, when the first game of the
 * day (or of the week or period) starts.
 */
export type LineupLockScope = "player" | "first_game";
export const LINEUP_LOCK_SCOPES: readonly LineupLockScope[] = ["player", "first_game"];
export interface LineupRules {
  cadence: LineupCadence;
  /** "first_pitch" or an Eastern clock time "HH:MM" that locks every slot at once. */
  lock: string;
  /** Per-weekday override of `lock`, keyed "0" (Sunday) to "6": "first_pitch" or "HH:MM". */
  lockByDay?: Record<string, string>;
  /**
   * Stored only when the league picked the choice it did not always have (lockScopeOf reads it): "first_game" in a
   * daily league, "player" in a weekly or per-period one. Left out, the league locks as it always has.
   */
  lockScope?: LineupLockScope;
  /**
   * Daily Lineup Changes, a weekly or per-period league only: adds, drops and trades still land once per
   * week or period, and the lineup is set day by day from the players on the roster (dailyLineupChanges reads it).
   * Stored only when on. Left out, the lineup locks with the week as it always has.
   */
  dailyChanges?: boolean;
  /**
   * Extra Lock Days, a weekly Roster Deadline only: weekdays, 0 = Sunday, the week is cut on for more
   * lineup locks beside the week's own start, so a Monday week with [5] locks Monday to Thursday and Friday to Sunday, and
   * with [3, 5] Monday, Wednesday and Friday. The matchup stays the week; adds, drops and trades made after a lock land
   * at the next one (server/hosted/weeklyRoster.ts lockWindows). Stored only when set. Left out, the lineup locks once a
   * week as it always has.
   */
  lockDays?: number[];
}
/** Which MLB IL stints qualify for the league's IL slot. */
export const IL_QUALIFIES = ["any", "il10", "il60"] as const;
export type IlQualifies = (typeof IL_QUALIFIES)[number];
/** The choice as the wizard and League Settings show it (a value, so sentence case). */
export const IL_QUALIFIES_LABELS: Record<IlQualifies, string> = { any: "Any IL stint", il10: "10-day IL or longer", il60: "60-day IL only" };
/** The options a refused rule names, quoted as the select shows them: "A" or "B", "A", "B" or "C". */
const optionList = (labels: readonly string[]): string => {
  const q = labels.map((l) => `"${l}"`);
  return q.length <= 2 ? q.join(" or ") : `${q.slice(0, -1).join(", ")} or ${q[q.length - 1]}`;
};
export interface IlRules {
  /** Which MLB IL stints qualify for the league's IL slot. */
  qualifies: IlQualifies;
  /** Days a healthy player may stay parked before the engine activates him. */
  graceDays: number;
  /** Off = managers activate when they like (the slot just stops counting as IL). */
  forceActivation: boolean;
  /** Plan 5.3: a player who lands on the IL moves to an open IL slot on his own. */
  autoPark: boolean;
  /** Extra roster spots a team may carry while a player sits on the IL. 0 = none. */
  replacementSpots: number;
}
/** Who fits a minors spot (W087 R13): the select, the Rules tab and the summary say these words. Values, so sentence case. */
export const MINORS_RULES = ["either", "prospect", "stats"] as const;
export type MinorsRule = (typeof MINORS_RULES)[number];
/** "Prospect flag or stats", not "or career stats": the select must show its whole value in a one-column field (W101). */
export const MINORS_RULE_LABELS: Record<MinorsRule, string> = { either: "Prospect flag or stats", prospect: "Prospect flag only", stats: "Career stats only" };
/**
 * How a two-way player is rostered (W087 R32). "two": a separate hitter and a separate pitcher, the rule a new league
 * starts on. "one": one player, both stat lines (server/hosted/twoWay.ts). A league picks it when it is made and may change it until the draft (twoWayStateLock), and never while
 * a team holds a two-way player (server/hosted/twoWay.ts twoWayChangeProblem). The same words on League Settings, the
 * help and the Rules tab.
 */
export const TWO_WAY_MODES = ["one", "two"] as const;
export const TWO_WAY_LABELS: Record<(typeof TWO_WAY_MODES)[number], string> = { one: "One player, scores both ways", two: "Separate hitter and pitcher" };
/** The rule sentence a league shows for its two-way rule (Rules tab, League Settings, the app's settings catalog). */
export const TWO_WAY_RULE_TEXT: Record<(typeof TWO_WAY_MODES)[number], string> = {
  two: "Two-way players like Shohei Ohtani are listed as a separate hitter and a separate pitcher. Each takes his own roster spot and counts only his own stats.",
  one: "Two-way players like Shohei Ohtani are listed as one player: one roster spot, both stat lines count from a hitter spot, and only his pitching counts from a pitcher spot.",
};
/** Why Two-Way Players cannot change in League Settings or the app once the draft is near or done (twoWayStateLock). */
export const TWO_WAY_STATE_LOCK = "Two-Way Players can change only before the draft.";
/** The league states Two-Way Players may change in: before the draft, when no team holds a player yet. */
const TWO_WAY_EDITABLE_STATES: ReadonlySet<string> = NO_SEASON_STATES;
/** Why Two-Way Players cannot change in this league state, or null when it can. A league not made yet (no state) can. */
export const twoWayStateLock = (state: string | null | undefined): string | null => (state == null || TWO_WAY_EDITABLE_STATES.has(state) ? null : TWO_WAY_STATE_LOCK);
export interface MinorsRules {
  /** How minors eligibility is earned: the feed's prospect flag, career AB / IP, or either. */
  rule: "prospect" | "stats" | "either";
  abMax: number;
  ipMax: number;
  /** A player over the thresholds loses the slot (rookie graduation). */
  autoGraduate: boolean;
  /** Plan 5.4: players on the league's overseas board count as prospects once linked. */
  international: boolean;
  /** Reserve spot rule: days a graduated player may stay in a MiLB spot (and a lapsed NA or TAXI player in his) before enforcement starts. */
  graceDays: number;
  /** Roster rules: a player over this age is never minors-eligible. 0 = no limit. */
  ageMax: number;
  /** Career MLB games played at or past this end minors eligibility. 0 = no limit. With pitcherGamesMax set, games as a
   *  hitter only. */
  gamesMax: number;
  /** Career MLB games pitched at or past this end minors eligibility. 0 = no separate limit: gamesMax counts both.
   */
  pitcherGamesMax: number;
  /** Days on the team's roster (from the roster history) past which the minors spot ends. 0 = no limit. */
  daysOnRosterMax: number;
  /** Being on a minor-league affiliate alone fits the minors spot (the pre-Sep 26 behavior). Off = the thresholds decide. */
  affiliateCounts: boolean;
  /** Lock Players in Minors Slots: a player in a minors spot stays until he graduates. */
  locked: boolean;
}
/** Rookie roster rule: how many rookies a team must and may carry. 0 = no rule. */
export interface RookieRules { min: number; max: number }
/**
 * Who fits a TAXI spot. rookie_status: the Sep 26 rule, rookie status by rookieStatus (minor-league
 * play this season or a prospect flag) when rookiesOnly is on. called_up_rookie: on the active MLB roster and under
 * the MLB rookie limits (130 career at-bats and 50 innings), wherever he played this season.
 */
export type TaxiFits = "rookie_status" | "called_up_rookie";
export const TAXI_FITS: readonly TaxiFits[] = ["called_up_rookie", "rookie_status"];
/** The choice as League Settings shows it (a value, so sentence case). */
export const TAXI_FITS_LABELS: Record<TaxiFits, string> = { called_up_rookie: "Called-up rookies", rookie_status: "Rookie status (older rule)" };
/** Taxi squad: who may sit in a TAXI spot. The spot holds a player without scoring him. */
export interface TaxiRules {
  /** Which test decides who fits. Existing leagues resolve to rookie_status; new leagues are created with called_up_rookie. */
  fits: TaxiFits;
  /** rookie_status only: only players with rookie status (MLB rookie limits, per rookieStatus) fit. Off = anyone under the age limit. */
  rookiesOnly: boolean;
  /** A player over this age never fits. 0 = no limit. */
  ageMax: number;
}
/**
 * Who fits an NA spot. off_active_roster: the Sep 26 rule, anyone not on an active MLB roster (in the
 * minors, on a non-IL list, unsigned or a free agent). inactive_list: only a player on a 40-man whose live status is an
 * inactive list that is not the injured list (bereavement, paternity, restricted, suspended and the like).
 */
export type NaFits = "off_active_roster" | "inactive_list";
export const NA_FITS: readonly NaFits[] = ["inactive_list", "off_active_roster"];
export const NA_FITS_LABELS: Record<NaFits, string> = { inactive_list: "Non-IL inactive list", off_active_roster: "Off an active roster (older rule)" };
export interface NaRules {
  /** Existing leagues resolve to off_active_roster; new leagues are created with inactive_list. */
  fits: NaFits;
}
export interface OffseasonRules {
  /** Roster ceiling between rollover and cut-down day. 0 = same as in season. */
  expandedMax: number;
  /** After cut-down day a team over the limit is flagged and cannot add. */
  enforceCutDown: boolean;
}
/** Plan 7.9: a two-way player (Ohtani) as one roster record that scores both ways, or the site's two records kept apart. */
export type TwoWayRule = "one" | "two";
export interface RosterRules {
  il: IlRules; minors: MinorsRules; offseason: OffseasonRules; twoWay: TwoWayRule;
  rookies: RookieRules;
  taxi: TaxiRules;
  na: NaRules;
  /** Starters a lineup must have per slot at lock, e.g. { C: 1, SP: 3 }. Slots not listed have no minimum. */
  minActive: Record<string, number>;
  /** Max Players From One MLB Team: every roster spot counted. 0 = no limit. */
  mlbTeamMax: number;
  /** Hide Rosters Until the Deadline: who sees a lineup before it locks. */
  lineupVisibility: LineupVisibility;
}
export interface TransactionRules {
  /** Adds (free agent or waiver award) a team may make per scoring period (a week unless the league scores by another period). 0 = no limit. */
  weeklyLimit: number;
  /** Adds per season, opening day to season end. 0 = no limit. */
  seasonLimit: number;
  /** Free agent adds, beside the limits above: moves that need no waiver run. 0 = no limit. */
  faWeeklyLimit: number;
  faSeasonLimit: number;
  /** Waiver claims won, beside the limits above: anything the run decides. 0 = no limit. */
  claimWeeklyLimit: number;
  claimSeasonLimit: number;
}

export interface LeagueRules {
  eligibility: EligibilityRules;
  roster: RosterRules;
  transactions: TransactionRules;
  /** Games-played cap per starting slot (roto). 0 = no cap. */
  gamesCapPerSlot: number;
  /** Innings a staff needs before ERA / WHIP / K9 count: over the season in roto, over the week in head-to-head. 0 = none. */
  ipMinimum: number;
  /** Per-position games caps, slot key to games. A slot not listed falls back to gamesCapPerSlot. */
  gamesCapBySlot: Record<string, number>;
  /** Most pitcher starts (GS) that count per scoring period: the week in head-to-head, the season otherwise. 0 = no cap. */
  startsMax: number;
  /** Most innings that count per scoring period. 0 = no cap. */
  ipMax: number;
  /** Starts a staff needs in the period before ERA / WHIP / K9 count, beside the innings minimum. 0 = none. */
  gsMinimum: number;
  /** Hitter games a team needs before AVG / OBP / SLG count: over the season in roto, over the matchup in head-to-head. 0 = none. */
  gamesMinimum: number;
  lineups: LineupRules;
  /** Best ball: the best legal lineup is chosen for every team each day. */
  bestBall: boolean;
}

export const DEFAULT_RULES: LeagueRules = {
  eligibility: { ...STANDARD_LEAGUE_ELIGIBILITY },
  gamesCapPerSlot: 0,
  ipMinimum: 0,
  gamesCapBySlot: {},
  startsMax: 0,
  ipMax: 0,
  gsMinimum: 0,
  gamesMinimum: 0,
  lineups: { cadence: "daily", lock: "first_pitch" },
  bestBall: false,
  roster: {
    il: { qualifies: "any", graceDays: 2, forceActivation: true, replacementSpots: 0, autoPark: false },
    minors: { rule: "either", abMax: 130, ipMax: 50, autoGraduate: true, graceDays: 3, international: true, ageMax: 0, gamesMax: 0, pitcherGamesMax: 0, daysOnRosterMax: 0, affiliateCounts: true, locked: false },
    twoWay: "one",
    offseason: { expandedMax: 0, enforceCutDown: true },
    rookies: { min: 0, max: 0 },
    // The defaults keep the Sep 26 2026 reserve rules, so an existing league resolves as it always has. A new league
    // gets NEW_LEAGUE_RESERVE_RULES written at creation (newLeagueRules).
    taxi: { fits: "rookie_status", rookiesOnly: true, ageMax: 0 },
    na: { fits: "off_active_roster" },
    minActive: {},
    mlbTeamMax: 0,
    lineupVisibility: "all",
  },
  transactions: { weeklyLimit: 0, seasonLimit: 0, faWeeklyLimit: 0, faSeasonLimit: 0, claimWeeklyLimit: 0, claimSeasonLimit: 0 },
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Rules as stored in settings.rules: any part may be missing, down to single roster fields. */
export type SavedRules = Partial<Omit<LeagueRules, "roster" | "transactions">> & { transactions?: Partial<TransactionRules>; roster?: { [K in keyof RosterRules]?: RosterRules[K] extends object ? Partial<RosterRules[K]> : RosterRules[K] } };

/** Highest value each eligibility number accepts (games in a season, starts, relief outings). */
export const ELIGIBILITY_MAX: Readonly<Record<(typeof LEAGUE_ELIGIBILITY_NUMBERS)[number], number>> = {
  hitterPrior: 162, hitterCurrent: 162, spPrior: 40, spCurrent: 40, rpPrior: 80, rpCurrent: 80,
};

/** Each eligibility number's field and season column (PositionEligibilityEditor), for the validator's messages. */
const ELIGIBILITY_FIELD_LABELS: Readonly<Record<(typeof LEAGUE_ELIGIBILITY_NUMBERS)[number], string>> = {
  hitterPrior: "Hitter Games (Last Season)", hitterCurrent: "Hitter Games (This Season)", spPrior: "Starts for SP (Last Season)",
  spCurrent: "Starts for SP (This Season)", rpPrior: "Relief Appearances for RP (Last Season)", rpCurrent: "Relief Appearances for RP (This Season)",
};

/** The shape stored before Oct 9 2026, and the default every league got then. */
const OLD_ELIGIBILITY_DEFAULT = { gamesThisSeason: 5, gamesLastSeason: 20, spStarts: 3, rpAppearances: 5, keepFeedPositions: true } as const;
const OLD_ELIGIBILITY_KEYS = Object.keys(OLD_ELIGIBILITY_DEFAULT) as (keyof typeof OLD_ELIGIBILITY_DEFAULT)[];

/**
 * settings.rules.eligibility as stored -> the league's rules. Absent, or the
 * old default ({5, 20, 3, 5, true}) -> FanRanked Standard. Any other old
 * shape maps last season's games -> hitterPrior, this season's -> hitterCurrent,
 * starts -> spCurrent, relief appearances -> rpCurrent, keeps Standard for the
 * rest and drops keepFeedPositions. New keys win over old ones when both exist.
 */
export function resolveEligibilityRules(saved: unknown): EligibilityRules {
  const std = STANDARD_LEAGUE_ELIGIBILITY;
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return { ...std };
  const s = saved as Record<string, unknown>;
  const num = (v: unknown, fallback: number) => (v == null || !Number.isFinite(Number(v)) ? fallback : Math.max(0, Math.floor(Number(v))));
  const hasNew = LEAGUE_ELIGIBILITY_KEYS.some((k) => s[k] !== undefined);
  if (!hasNew && OLD_ELIGIBILITY_KEYS.some((k) => s[k] !== undefined)) {
    const old = { ...OLD_ELIGIBILITY_DEFAULT, ...s } as Record<string, unknown>;
    if (OLD_ELIGIBILITY_KEYS.every((k) => old[k] === OLD_ELIGIBILITY_DEFAULT[k])) return { ...std };
    return {
      ...std,
      hitterPrior: num(old.gamesLastSeason, OLD_ELIGIBILITY_DEFAULT.gamesLastSeason),
      hitterCurrent: num(old.gamesThisSeason, OLD_ELIGIBILITY_DEFAULT.gamesThisSeason),
      spCurrent: num(old.spStarts, OLD_ELIGIBILITY_DEFAULT.spStarts),
      rpCurrent: num(old.rpAppearances, OLD_ELIGIBILITY_DEFAULT.rpAppearances),
    };
  }
  const out = { ...std };
  for (const k of LEAGUE_ELIGIBILITY_NUMBERS) out[k] = num(s[k], std[k]);
  for (const k of LEAGUE_ELIGIBILITY_FLAGS) out[k] = typeof s[k] === "boolean" ? (s[k] as boolean) : std[k];
  return out;
}

/** A weekly or per-period Roster Deadline: adds, drops and trades land once per window. */
const windowCadence = (l: Pick<LineupRules, "cadence">): boolean => l.cadence === "weekly" || l.cadence === "period";
/**
 * What a first pitch lock covers when the league stores no choice: each player where the lineup is set by the day (a
 * daily league, or a weekly one with Daily Lineup Changes), the whole lineup at the first game where it is set once per
 * week or period.
 */
const defaultLockScope = (l: Pick<LineupRules, "cadence" | "dailyChanges">): LineupLockScope => (windowCadence(l) && l.dailyChanges !== true ? "first_game" : "player");

/**
 * settings.rules.lineups as stored -> the league's lineup rules. A league that stores no lockScope resolves with none,
 * exactly as before the key existed. A stored one is kept only where it says something: the league lock is first pitch
 * (a fixed time locks every spot at once, so there is nothing to choose) and the choice is not the one the Roster
 * Deadline already has. So switching the Roster Deadline or the lock never carries a stale choice along. dailyChanges
 * is kept only when it is on in a weekly or per-period league: a daily league already sets its lineup by the day.
 */
function resolveLineups(saved: Partial<LineupRules> | null | undefined): LineupRules {
  const l: LineupRules = { ...DEFAULT_RULES.lineups, ...(saved ?? {}) };
  if ("dailyChanges" in l && (l.dailyChanges !== true || !windowCadence(l))) delete l.dailyChanges;
  if ("lockDays" in l) {
    const days = l.cadence === "weekly" && Array.isArray(l.lockDays) ? [...new Set(l.lockDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b) : [];
    if (days.length) l.lockDays = days; else delete l.lockDays;
  }
  if ("lockScope" in l && (!LINEUP_LOCK_SCOPES.includes(l.lockScope as LineupLockScope) || l.lock !== "first_pitch" || l.lockScope === defaultLockScope(l))) delete l.lockScope;
  return l;
}

export function resolveRules(saved: SavedRules | null | undefined): LeagueRules {
  return {
    eligibility: resolveEligibilityRules(saved?.eligibility),
    gamesCapPerSlot: Number(saved?.gamesCapPerSlot ?? DEFAULT_RULES.gamesCapPerSlot) || 0,
    ipMinimum: Number(saved?.ipMinimum ?? DEFAULT_RULES.ipMinimum) || 0,
    gamesCapBySlot: normalizeSlotCaps(saved?.gamesCapBySlot),
    startsMax: Math.max(0, Math.floor(Number(saved?.startsMax ?? 0) || 0)),
    ipMax: Math.max(0, Number(saved?.ipMax ?? 0) || 0),
    gsMinimum: Math.max(0, Math.floor(Number(saved?.gsMinimum ?? 0) || 0)),
    gamesMinimum: wholeMinimum(saved?.gamesMinimum),
    lineups: resolveLineups(saved?.lineups),
    bestBall: !!saved?.bestBall,
    roster: {
      il: { ...DEFAULT_RULES.roster.il, ...(saved?.roster?.il ?? {}) },
      minors: { ...DEFAULT_RULES.roster.minors, ...(saved?.roster?.minors ?? {}) },
      offseason: { ...DEFAULT_RULES.roster.offseason, ...(saved?.roster?.offseason ?? {}) },
      twoWay: saved?.roster?.twoWay === "two" ? "two" : "one",
      rookies: { ...DEFAULT_RULES.roster.rookies, ...(saved?.roster?.rookies ?? {}) },
      taxi: { ...DEFAULT_RULES.roster.taxi, ...(saved?.roster?.taxi ?? {}) },
      na: { ...DEFAULT_RULES.roster.na, ...(saved?.roster?.na ?? {}) },
      minActive: normalizeMinActive(saved?.roster?.minActive),
      mlbTeamMax: Math.max(0, Math.floor(Number(saved?.roster?.mlbTeamMax ?? 0) || 0)),
      lineupVisibility: saved?.roster?.lineupVisibility === "own" ? "own" : "all",
    },
    transactions: { ...DEFAULT_RULES.transactions, ...(saved?.transactions ?? {}) },
  };
}

/** The most each number under Rules > Limits may be set to; every one's lowest is 0. */
export const RULE_LIMITS_MAX = { gamesCapPerSlot: 200, ipMinimum: 3000, startsMax: 200, ipMax: 3000, gsMinimum: 200, gamesCapBySlot: 200, gamesMinimum: 3000 } as const;
/**
 * The most each roster rule number may be set to (every one's lowest is 0): the editor's inputs, the validator and the
 * app's settings catalog read these, so a limit changes in one place.
 */
export const ROSTER_RULE_MAX = {
  ilGraceDays: 60, ilReplacementSpots: 5, minorsGraceDays: 60, minorsAbMax: 2000, minorsIpMax: 1000, minorsAgeMax: 50,
  minorsGamesMax: 3000, minorsPitcherGamesMax: 3000, minorsDaysOnRosterMax: 730, expandedMax: 80, taxiAgeMax: 50, addLimit: 500,
} as const;
/** The most rookies a roster rule may require or allow (Rookies Minimum and Rookies Maximum). */
export const ROOKIE_LIMIT = 40;
/** The most Max Players From One MLB Team may be set to. */
export const MLB_TEAM_LIMIT = 40;
/** The most Rookie Minimum may be: the Rookie Maximum when one is set (0 means no maximum), else the rule's limit. */
export function rookieMinimumCap(rookies: Partial<RookieRules> | null | undefined): number {
  const max = Number(rookies?.max);
  return max > 0 ? max : ROOKIE_LIMIT;
}

/** A stored object whose fields are not checked yet. */
type Loose = Record<string, unknown>;

export function validateRules(v: unknown): string | null {
  { const tw = fieldAt(v, "roster", "twoWay"); if (tw != null && tw !== "one" && tw !== "two") return `Two-Way Players must be ${optionList(TWO_WAY_MODES.map((k) => TWO_WAY_LABELS[k]))}.`; }
  if (v == null) return null;
  if (typeof v !== "object" || Array.isArray(v)) return "rules must be an object";
  const r = v as Loose;
  // W087 O1: a number out of range names the field by its label, in F19's form (wholeNumber.ts).
  const int = (x: unknown, lo: number, hi: number, label: string) => wholeNumberProblem(label, x, lo, hi);
  if (r.eligibility != null) {
    if (typeof r.eligibility !== "object" || Array.isArray(r.eligibility)) return "rules.eligibility must be an object";
    const el = r.eligibility as Loose;
    for (const k of LEAGUE_ELIGIBILITY_NUMBERS) {
      const bad = int(el[k], 0, ELIGIBILITY_MAX[k], ELIGIBILITY_FIELD_LABELS[k]); if (bad) return bad;
    }
    for (const k of LEAGUE_ELIGIBILITY_FLAGS) if (el[k] != null && typeof el[k] !== "boolean") return `rules.eligibility.${k} must be boolean`;
  }
  const c = int(r.gamesCapPerSlot, 0, RULE_LIMITS_MAX.gamesCapPerSlot, "Hitter Games Cap"); if (c) return c;
  const ip = int(r.ipMinimum, 0, RULE_LIMITS_MAX.ipMinimum, "Innings Minimum"); if (ip) return ip;
  for (const [k, lo, hi, label] of [["startsMax", 0, RULE_LIMITS_MAX.startsMax, "Starts Maximum"], ["ipMax", 0, RULE_LIMITS_MAX.ipMax, "Innings Maximum"], ["gsMinimum", 0, RULE_LIMITS_MAX.gsMinimum, "Starts Minimum"], ["gamesMinimum", 0, RULE_LIMITS_MAX.gamesMinimum, "Games Minimum"]] as const) {
    const bad = int(r[k], lo, hi, label); if (bad) return bad;
  }
  if (r.gamesCapBySlot != null) {
    if (typeof r.gamesCapBySlot !== "object" || Array.isArray(r.gamesCapBySlot)) return "rules.gamesCapBySlot must be an object";
    for (const [k, v] of Object.entries(r.gamesCapBySlot as Loose)) {
      if (!/^[A-Za-z0-9_]{1,12}$/.test(k)) return `rules.gamesCapBySlot.${k} is not a slot`;
      const bad = int(v, 0, RULE_LIMITS_MAX.gamesCapBySlot, `Games Cap for ${k}`); if (bad) return bad;
    }
  }
  if (r.lineups != null) {
    if (typeof r.lineups !== "object") return "rules.lineups must be an object";
    const lu = r.lineups as Loose;
    if (lu.cadence != null && !(LINEUP_CADENCES as readonly string[]).includes(lu.cadence as string)) return "Roster Deadline must be daily, weekly or once per scoring period.";
    if (lu.lock != null && lu.lock !== "first_pitch" && !TIME.test(String(lu.lock))) return "Lineup Lock must be first pitch or a time (HH:MM).";
    if (lu.dailyChanges != null && typeof lu.dailyChanges !== "boolean") return "Daily Lineup Changes must be on or off.";
    if (lu.lockDays != null && !(Array.isArray(lu.lockDays) && lu.lockDays.every((d: unknown) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6))) return "Extra Lock Days must be days of the week.";
    if (lu.lockScope != null && !(LINEUP_LOCK_SCOPES as readonly string[]).includes(lu.lockScope as string)) return `First Pitch Locks must be ${optionList(LINEUP_LOCK_SCOPES.map((k) => lockScopeLabel(k, lu.dailyChanges === true || !(LINEUP_CADENCES as readonly string[]).includes(lu.cadence as string) ? "daily" : (lu.cadence as LineupCadence))))}.`;
    if (lu.lockByDay != null) {
      if (typeof lu.lockByDay !== "object" || Array.isArray(lu.lockByDay)) return "rules.lineups.lockByDay must be an object";
      for (const [k, v] of Object.entries(lu.lockByDay as Loose)) {
        if (!/^[0-6]$/.test(k)) return "rules.lineups.lockByDay keys are weekdays 0-6";
        if (v !== "first_pitch" && !TIME.test(String(v))) return `rules.lineups.lockByDay.${k} must be first_pitch or HH:MM`;
      }
    }
  }
  if (r.bestBall != null && typeof r.bestBall !== "boolean") return "rules.bestBall must be boolean";
  if (r.transactions != null) {
    if (typeof r.transactions !== "object") return "rules.transactions must be an object";
    const tx = r.transactions as Loose;
    for (const [label, v] of [["Adds per Week", tx.weeklyLimit], ["Adds per Season", tx.seasonLimit], ["Free Agent Adds per Week", tx.faWeeklyLimit], ["Free Agent Adds per Season", tx.faSeasonLimit], ["Waiver Claims per Week", tx.claimWeeklyLimit], ["Waiver Claims per Season", tx.claimSeasonLimit]] as const) {
      const bad = int(v, 0, ROSTER_RULE_MAX.addLimit, label); if (bad) return bad;
    }
  }
  if (r.roster != null) {
    if (typeof r.roster !== "object") return "rules.roster must be an object";
    const ro = r.roster as Loose;
    const il = (ro.il ?? {}) as Loose, mi = (ro.minors ?? {}) as Loose, off = (ro.offseason ?? {}) as Loose;
    if (il.qualifies != null && !(IL_QUALIFIES as readonly string[]).includes(il.qualifies as string)) return `Who Fits an IL Spot must be ${optionList(IL_QUALIFIES.map((k) => IL_QUALIFIES_LABELS[k]))}.`;
    const rk = (ro.rookies ?? {}) as Loose;
    const taxi = (ro.taxi ?? {}) as Loose;
    if (taxi.rookiesOnly != null && typeof taxi.rookiesOnly !== "boolean") return "rules.roster.taxi.rookiesOnly must be boolean";
    if (taxi.fits != null && !(TAXI_FITS as readonly string[]).includes(taxi.fits as string)) return `Who Fits a Taxi Spot must be ${optionList(TAXI_FITS.map((k) => TAXI_FITS_LABELS[k]))}.`;
    const na = ro.na as Loose | null | undefined;
    if (na != null && (typeof na !== "object" || Array.isArray(na))) return "rules.roster.na must be an object";
    if (na?.fits != null && !(NA_FITS as readonly string[]).includes(na.fits as string)) return `Who Fits an NA Spot must be ${optionList(NA_FITS.map((k) => NA_FITS_LABELS[k]))}.`;
    for (const [label, lo, hi, v] of [["IL Grace Days", 0, ROSTER_RULE_MAX.ilGraceDays, il.graceDays], ["Minors, NA and Taxi Grace Days", 0, ROSTER_RULE_MAX.minorsGraceDays, mi.graceDays], ["IL Replacement Spots", 0, ROSTER_RULE_MAX.ilReplacementSpots, il.replacementSpots], ["Minors Career At-Bats Limit", 0, ROSTER_RULE_MAX.minorsAbMax, mi.abMax], ["Minors Career Innings Limit", 0, ROSTER_RULE_MAX.minorsIpMax, mi.ipMax], ["Minors Age Limit", 0, ROSTER_RULE_MAX.minorsAgeMax, mi.ageMax], ["Minors Career Games Limit", 0, ROSTER_RULE_MAX.minorsGamesMax, mi.gamesMax], ["Minors Pitcher Games Limit", 0, ROSTER_RULE_MAX.minorsPitcherGamesMax, mi.pitcherGamesMax], ["Minors Days on Roster Limit", 0, ROSTER_RULE_MAX.minorsDaysOnRosterMax, mi.daysOnRosterMax], ["Expanded Roster Max", 0, ROSTER_RULE_MAX.expandedMax, off.expandedMax], ["Rookie Minimum", 0, ROOKIE_LIMIT, rk.min], ["Rookie Maximum", 0, ROOKIE_LIMIT, rk.max], ["Taxi Squad Age Limit", 0, ROSTER_RULE_MAX.taxiAgeMax, taxi.ageMax]] as const) {
      const bad = int(v, lo, hi, label); if (bad) return bad;
    }
    if ((rk.min as number) > 0 && (rk.max as number) > 0 && (rk.min as number) > (rk.max as number)) return "Rookie Minimum cannot be above Rookie Maximum.";
    { const bad = int(ro.mlbTeamMax, 0, MLB_TEAM_LIMIT, "Max Players From One MLB Team"); if (bad) return bad; }
    if (ro.lineupVisibility != null && !(LINEUP_VISIBILITY as readonly string[]).includes(ro.lineupVisibility as string)) return `Hide Rosters Until the Deadline must be ${optionList(LINEUP_VISIBILITY.map((k) => LINEUP_VISIBILITY_LABELS[k]))}.`;
    if (mi.locked != null && typeof mi.locked !== "boolean") return "rules.roster.minors.locked must be boolean";
    if (mi.rule != null && !(MINORS_RULES as readonly string[]).includes(mi.rule as string)) return `Who Fits a Minors Spot must be ${optionList(MINORS_RULES.map((k) => MINORS_RULE_LABELS[k]))}.`;
    for (const [k, v] of [["il.forceActivation", il.forceActivation], ["il.autoPark", il.autoPark], ["minors.autoGraduate", mi.autoGraduate], ["minors.international", mi.international], ["minors.affiliateCounts", mi.affiliateCounts], ["offseason.enforceCutDown", off.enforceCutDown]] as const) {
      if (v != null && typeof v !== "boolean") return `rules.roster.${k} must be boolean`;
    }
    if (ro.minActive != null) {
      if (typeof ro.minActive !== "object" || Array.isArray(ro.minActive)) return "rules.roster.minActive must be an object";
      for (const [k, v] of Object.entries(ro.minActive as Loose)) {
        if (!(ACTIVE_SLOTS as readonly string[]).includes(k)) return `rules.roster.minActive.${k} is not a starting slot`;
        const bad = int(v, 0, MAX_PER_SLOT, `Minimum Starters at ${k}`); if (bad) return bad;
      }
    }
  }
  return null;
}

/** Per-slot games caps as a clean map: whole numbers above zero only. */
export function normalizeSlotCaps(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    const n = Number(raw);
    if (/^[A-Za-z0-9_]{1,12}$/.test(k) && Number.isFinite(n) && n > 0) out[k] = Math.min(RULE_LIMITS_MAX.gamesCapBySlot, Math.floor(n));
  }
  return out;
}

/** Starting-slot minimums as a clean map: known slots only, whole numbers, zeros dropped. */
export function normalizeMinActive(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const k of ACTIVE_SLOTS) {
    const n = Number((v as Record<string, unknown>)[k]);
    if (Number.isFinite(n) && n > 0) out[k] = Math.min(MAX_PER_SLOT, Math.floor(n));
  }
  return out;
}

export function normalizeRules(v: unknown): Partial<LeagueRules> {
  const r = resolveRules(v as SavedRules | null | undefined);
  return r;
}

// ── IL, minors, offseason rosters (plan 2.1) ────────────────────────────────

export interface IlStatus { code: string | null; description: string | null; il: boolean }

/** The length of an IL stint from its code or description ("D60", "15-Day Injured List"); 0 when neither says. */
export function ilStintDays(s: Pick<IlStatus, "code" | "description"> | null | undefined): number {
  const text = `${s?.code ?? ""} ${s?.description ?? ""}`;
  return /60/.test(text) ? 60 : /15/.test(text) ? 15 : /10/.test(text) ? 10 : /7/.test(text) ? 7 : 0;
}

/** Does an MLB IL stint qualify for this league's IL slot? */
export function ilQualifies(s: IlStatus | null | undefined, rules: LeagueRules): boolean {
  if (!s || !s.il) return false;
  const q = rules.roster.il.qualifies;
  if (q === "any") return true;
  const days = ilStintDays(s);
  return q === "il60" ? days >= 60 : days >= 10;
}

/**
 * Does an MLB IL stint fit this injured-list spot? A 60-day IL spot (IR60 / IL60 / il60) takes
 * only a player on the 60-day IL, whatever the league's Injured List setting says; the regular spot keeps ilQualifies.
 */
export function ilQualifiesForSlot(s: IlStatus | null | undefined, rules: LeagueRules, slot: string | null | undefined): boolean {
  if (isIl60Slot(slot)) return !!s?.il && ilStintDays(s) >= 60;
  return ilQualifies(s, rules);
}

export interface MinorsCandidate {
  prospect: boolean;
  careerAb: number | null;
  careerIp: number | null;
  /** Career MLB games played, when known (the larger of games as a hitter and games pitched). */
  careerGames?: number | null;
  /** Career MLB games as a hitter and games pitched, when known (read only when the league sets pitcherGamesMax). */
  careerHitGames?: number | null;
  careerPitchGames?: number | null;
  age?: number | null;
  /** Days on the current team's roster, when the roster history knows. */
  daysOnRoster?: number | null;
  /** On a minor-league affiliate right now (optioned, reassigned, or on an affiliate roster). */
  onAffiliate?: boolean;
}

/**
 * The hard caps on a minors spot: age, career games and days on
 * the roster. A player past any of them is never minors-eligible, affiliate or not.
 * Unknown values do not cap.
 */
export function minorsCapsOk(p: Pick<MinorsCandidate, "careerGames" | "careerHitGames" | "careerPitchGames" | "age" | "daysOnRoster">, rules: LeagueRules): boolean {
  const m = rules.roster.minors;
  if (m.ageMax > 0 && p.age != null && p.age > m.ageMax) return false;
  if (m.pitcherGamesMax > 0) {
    // Hitters and pitchers apart: games as a hitter against gamesMax, games pitched against pitcherGamesMax.
    if (m.gamesMax > 0 && p.careerHitGames != null && p.careerHitGames >= m.gamesMax) return false;
    if (p.careerPitchGames != null && p.careerPitchGames >= m.pitcherGamesMax) return false;
  } else if (m.gamesMax > 0 && p.careerGames != null && p.careerGames >= m.gamesMax) return false;
  if (m.daysOnRosterMax > 0 && p.daysOnRoster != null && p.daysOnRoster > m.daysOnRosterMax) return false;
  return true;
}

/** The career games caps in words: "under 25 career games as a hitter, under
 *  10 career games as a pitcher", or one "under 25 career games" when hitters and pitchers share a limit. */
export function minorsGamesCapText(m: Pick<MinorsRules, "gamesMax" | "pitcherGamesMax">): string[] {
  if (!(m.pitcherGamesMax > 0)) return m.gamesMax > 0 ? [`under ${m.gamesMax} career games`] : [];
  return [m.gamesMax > 0 ? `under ${m.gamesMax} career games as a hitter` : "", `under ${m.pitcherGamesMax} career games as a pitcher`].filter(Boolean);
}

/** Every minors cap a league set, in words: age, career games, days on the roster. */
export function minorsCapsText(m: Pick<MinorsRules, "ageMax" | "gamesMax" | "pitcherGamesMax" | "daysOnRosterMax">): string[] {
  return [m.ageMax > 0 ? `age ${m.ageMax} or under` : "", ...minorsGamesCapText(m), m.daysOnRosterMax > 0 ? `${m.daysOnRosterMax} days on the roster at most` : ""].filter(Boolean);
}

/**
 * Minors eligibility by prospect flag, career AB / IP, or either. Unknown careers
 * fall back to the flag. With affiliateCounts (the default) a player on a
 * minor-league affiliate fits whatever his career line says; off, the thresholds
 * decide. The caps in minorsCapsOk apply either way.
 */
export function minorsQualifies(p: MinorsCandidate, rules: LeagueRules): boolean {
  const m = rules.roster.minors;
  if (!minorsCapsOk(p, rules)) return false;
  if (p.onAffiliate && m.affiliateCounts !== false) return true;
  const known = p.careerAb != null || p.careerIp != null;
  const under = (p.careerAb ?? 0) < m.abMax && (p.careerIp ?? 0) < m.ipMax;
  if (m.rule === "prospect") return p.prospect && (!m.autoGraduate || !known || under);
  if (m.rule === "stats") return known ? under : p.prospect;
  return (known && under) || (p.prospect && (!m.autoGraduate || !known));
}

/**
 * Is he past the league's minors limits, whatever Graduate Players says? That is graduation for Lock Players in Minors
 * Slots: with Graduate Players off a passed player may stay, but the lock no longer holds him there.
 */
export function minorsPastLimits(p: MinorsCandidate, rules: LeagueRules): boolean {
  return !minorsQualifies(p, { ...rules, roster: { ...rules.roster, minors: { ...rules.roster.minors, autoGraduate: true } } });
}

// ── NA and taxi spots ─────────

export interface TaxiCandidate {
  /** Rookie status by rookieStatus (rookie_status mode). */
  rookie: boolean;
  age?: number | null;
  /** statsapi 40-man status code, or null when he is on no 40-man (called_up_rookie mode). */
  liveCode?: string | null;
  careerAb?: number | null;
  careerIp?: number | null;
  /** He sits in a taxi spot now. */
  parked?: boolean;
  /** The live status feed or the career lines could not be read this run (called_up_rookie mode). */
  dataMissing?: boolean;
}

/**
 * Taxi squad eligibility. At or under the age limit when one is set (an unknown age does not cap), then by the
 * league's mode. rookie_status: rookie status when rookiesOnly asks for it (the same rookieStatus test
 * the rookie count uses), else anyone. called_up_rookie: on the active MLB roster today and under
 * the MLB rookie limits (underRookieLimits); no minor-league play or prospect flag needed.
 */
export function taxiQualifies(p: TaxiCandidate, rules: LeagueRules): boolean {
  const t = rules.roster.taxi;
  if (t.ageMax > 0 && p.age != null && p.age > t.ageMax) return false;
  if (t.fits === "called_up_rookie") {
    // Without the live feed or the career lines nothing can be judged: a parked player keeps his spot and nobody new
    // moves in, rather than every taxi player starting his grace days on a bad fetch.
    if (p.dataMissing) return !!p.parked;
    return mlbStatusClass(p.liveCode) === "active" && underRookieLimits({ careerAb: p.careerAb ?? null, careerIp: p.careerIp ?? null });
  }
  return t.rookiesOnly ? p.rookie : true;
}

export interface NaCandidate {
  /** statsapi 40-man status code, or null when he is on no 40-man. */
  liveCode: string | null;
  /** On an MLB injured list right now (the live feed, else the injury text). An IL stint belongs in IR, not NA. */
  il: boolean;
  /** Off the live feed, the facts that read as not active: on a minor-league roster, a minor-league line this season, no MLB club. */
  offMlbByFacts: boolean;
  /** He sits in an NA spot now. */
  parked?: boolean;
  /** The live status feed could not be read this run (inactive_list mode). */
  feedDown?: boolean;
}

/**
 * NA eligibility by the league's mode. off_active_roster: on a 40-man, any status but active ("A") or
 * the IL; off every 40-man, the facts decide. inactive_list: only a player on a 40-man whose status
 * is a non-IL inactive list (mlbRosterStatus.ts).
 */
export function naQualifies(p: NaCandidate, rules: LeagueRules): boolean {
  if (p.il) return false;
  if (rules.roster.na.fits === "inactive_list") {
    // Feed down: a parked player keeps his NA spot until it is back; nobody new moves in.
    if (p.feedDown) return !!p.parked;
    return mlbStatusClass(p.liveCode) === "inactive_list";
  }
  return p.liveCode ? p.liveCode !== "A" : p.offMlbByFacts;
}

/** What a new league is created with. Existing leagues keep DEFAULT_RULES until a commissioner switches. */
export const NEW_LEAGUE_RESERVE_RULES: { na: NaRules; taxi: Pick<TaxiRules, "fits"> } = {
  na: { fits: "inactive_list" },
  taxi: { fits: "called_up_rookie" },
};
/**
 * The Two-Way Players rule a new league starts on when its payload picks none: Ohtani is two players,
 * a hitter and a pitcher. A payload may pick "one". Leagues made before Oct 26 2026 with no value
 * stored read as DEFAULT_RULES' one player.
 */
export const NEW_LEAGUE_TWO_WAY: TwoWayRule = "two";

/**
 * The Two-Way Players rule a settings save may store. `changeable` (twoWayStateLock is null and, on the server, no team
 * holds a two-way player) lets a save's "one" or "two" through. Otherwise the rule in `next` is put back to the one the
 * league holds in `prev`, stored or missing, whatever the save sent: a resolved echo of a missing value ("one") cannot
 * write a rule the league never picked. Only touches `next.roster` when the save sends a roster part.
 */
export function keepTwoWayRule<T extends SavedRules | Partial<LeagueRules> | null | undefined>(prev: SavedRules | Partial<LeagueRules> | null | undefined, next: T, changeable = false): T {
  if (!next || typeof next !== "object" || !next.roster || typeof next.roster !== "object") return next;
  const sent = (next.roster as { twoWay?: unknown }).twoWay;
  const held = (prev as SavedRules | null | undefined)?.roster?.twoWay;
  const roster: Record<string, unknown> = { ...next.roster };
  if (changeable && (sent === "one" || sent === "two")) roster.twoWay = sent;
  else if (held === "one" || held === "two") roster.twoWay = held;
  else delete roster.twoWay;
  return { ...next, roster } as T;
}

/** Does this league list a two-way player as one player? */
export function twoWayIsOnePlayer(rules: Pick<LeagueRules, "roster">): boolean {
  return rules.roster.twoWay === "one";
}

/**
 * Saved rules for a league being created: the new NA and taxi modes filled in wherever the payload does not set them,
 * and the Two-Way Players rule the payload picked, else a separate hitter and pitcher. A create path that makes a
 * brand-new league runs its rules through this before they are normalized or stored.
 */
export function newLeagueRules(saved: SavedRules | null | undefined): SavedRules {
  const s: SavedRules = saved && typeof saved === "object" ? saved : {};
  const roster = s.roster ?? {};
  return {
    ...s,
    roster: {
      ...roster,
      na: { ...NEW_LEAGUE_RESERVE_RULES.na, ...(roster.na ?? {}) },
      taxi: { ...NEW_LEAGUE_RESERVE_RULES.taxi, ...(roster.taxi ?? {}) },
      twoWay: roster.twoWay === "one" || roster.twoWay === "two" ? roster.twoWay : NEW_LEAGUE_TWO_WAY,
    },
  };
}

// ── Rookie roster rule ────────────────────────────────────

/** Rookie for the roster rule: under the MLB rookie limits (130 AB, 50 IP) with minor-league play this season or a prospect flag. Same test rosterStatus runs. */
export const isRookie = rookieStatus;

/** Is the rookie rule switched on at all? */
export function rookieRuleOn(rules: LeagueRules): boolean {
  return rules.roster.rookies.min > 0 || rules.roster.rookies.max > 0;
}

/** Why a roster with `after` rookies breaks the rule, or null when it fits. */
export function rookieCountProblem(rules: LeagueRules, after: number, before?: number): string | null {
  const r = rules.roster.rookies;
  const word = (n: number) => `${n} rookie${n === 1 ? "" : "s"}`;
  // A team already out of range may make any move that does not take it further out (e.g. a team under the
  // minimum adds a rookie, or a team over the maximum drops one); otherwise it could never get back in range.
  if (r.max > 0 && after > r.max && (before == null || after > before)) return `That would put the roster at ${word(after)}; the league allows ${r.max}.`;
  if (r.min > 0 && after < r.min && (before == null || after < before)) return `That would leave the roster with ${word(after)}; the league requires at least ${r.min}.`;
  return null;
}

/**
 * The rookie rule's refusal for one add and/or drop, from the team's roster ids and which players are rookies: the
 * roster without the drop and with the add, against the roster before. The move guard (dynastyMoves.ts) and the drop
 * preview (server/hosted/dropRules.ts) both ask it.
 */
export function rookieMoveCountProblem(rules: LeagueRules, rosterIds: readonly string[], rookies: ReadonlySet<string>, add: string | null, drop: string | null): string | null {
  const after = rosterIds.filter((id) => id !== drop).concat(add && !rosterIds.includes(add) ? [add] : []);
  return rookieCountProblem(rules, after.filter((id) => rookies.has(id)).length, rosterIds.filter((id) => rookies.has(id)).length);
}

// ── Minimum starters per slot ─────────────────────────────

export interface MinActiveShortfall { slot: string; want: number; have: number }

/** Slots seated below the league's minimum, given how many starters each slot holds. */
export function minActiveShortfalls(rules: { roster: Pick<RosterRules, "minActive"> }, seated: Record<string, number>): MinActiveShortfall[] {
  const out: MinActiveShortfall[] = [];
  for (const [slot, want] of Object.entries(rules.roster.minActive)) {
    const have = Number(seated[slot] ?? 0);
    if (want > 0 && have < want) out.push({ slot, want, have });
  }
  return out;
}

/**
 * A Minimum Starters per Spot value the roster cannot meet (W122): a minimum for a slot the roster lacks, or one above
 * that slot's count, left behind when the roster shape changed. Every lineup would be short every night, so the
 * wizard, league creation and League Settings refuse it until it is cleared. Null when `slots` is absent (a league
 * with no roster section) or every minimum fits. Built on minActiveShortfalls with each slot's roster count as `have`.
 */
export function minActiveProblem(rules: { roster: Pick<RosterRules, "minActive"> }, slots: Record<string, number> | null | undefined): string | null {
  if (!slots) return null;
  const counts = Object.fromEntries(ACTIVE_SLOTS.map((k) => [k, slotCount(slots, k)]));
  const first = minActiveShortfalls(rules, counts)[0];
  if (!first) return null;
  const { slot, want, have } = first;
  if (have === 0) return `Minimum Starters per Spot asks for ${want} ${slot}, but the roster has no ${slot} spot.`;
  return `Minimum Starters per Spot asks for ${want} ${slot}, but the roster has ${have} ${slot} spot${have === 1 ? "" : "s"}.`;
}

/** One plain line per shortfall: "SP needs 3 starters; you have 2." */
export function minActiveLine(s: MinActiveShortfall): string {
  return `${s.slot} needs ${s.want} starter${s.want === 1 ? "" : "s"}; you have ${s.have}.`;
}

/** True once a healthy player parked on the IL has used up the grace period. */
export function activationDue(clearedOn: string | null, today: string, rules: LeagueRules): boolean {
  if (!rules.roster.il.forceActivation) return false;
  if (!clearedOn) return rules.roster.il.graceDays <= 0;
  const days = daysBetween(clearedOn, today);
  return days >= rules.roster.il.graceDays;
}

/** The activation clock of a healthy player parked in an IL spot (ilActivationClock). */
export interface IlActivationClock {
  /** False while roster rules are paused (Offseason Mode): nothing counts down and nobody is due. */
  running: boolean;
  /** The day the grace counts from; null while the clock is not running. */
  since: string | null;
  /** The stored date is from before this season started, so the clock restarts on the season's first day. */
  restarted: boolean;
  due: boolean;
  graceLeft: number | null;
}

/**
 * The activation clock for a healthy player parked in an IL spot under Force Activation. `season` is the
 * league's Season Mode facts, or null for a league the modes do not cover (its clock always runs).
 *
 *   Offseason Mode   roster rules are paused, so the clock does not run: no date is stored, nothing counts down,
 *                    nobody is due, whatever date an earlier read left behind.
 *   Season Mode      the grace counts from the later of the day he came off the injured list and the day the season
 *                    started, the start the reserve spot rule already uses (legality.ts reserveLapsesFrom). A date left
 *                    from the offseason never makes him due on the season's first day.
 */
export function ilActivationClock(storedClearedOn: string | null, today: string, rules: LeagueRules, season: { rosterRulesOn: boolean; seasonStartedOn: string | null } | null): IlActivationClock {
  if (season && !season.rosterRulesOn) return { running: false, since: null, restarted: false, due: false, graceLeft: null };
  const start = season?.seasonStartedOn ?? null;
  const restarted = !!storedClearedOn && !!start && storedClearedOn < start;
  const since = restarted ? start! : storedClearedOn ?? today;
  const days = daysBetween(since, today);
  return { running: true, since, restarted, due: activationDue(since, today, rules), graceLeft: Math.max(0, rules.roster.il.graceDays - days) };
}

/** The league chat line when a parked player comes off the injured list and his grace starts. shared/hosted/activityView.ts reads it back. */
export function ilClearedLine(name: string | null | undefined, days: number, sixty: boolean): string {
  return `${name || "A player"} is off the ${sixty ? "60-day " : ""}injured list. ${days} day${days === 1 ? "" : "s"} to activate him, or he moves to the bench.`;
}

/**
 * Roster ceiling for a phase: the offseason may expand it; cut-down day brings it back. With
 * Enforce Cut-Down Day off the preseason keeps the expanded size until Opening Day. `pastCutDown`: today is on or after
 * the league's cut-down day.
 */
export function rosterLimitFor(base: number, phase: string | null | undefined, rules: LeagueRules, pastCutDown = false): number {
  const x = rules.roster.offseason.expandedMax;
  const off = phase === "offseason" || (phase === "preseason" && !(pastCutDown && rules.roster.offseason.enforceCutDown));
  return off && x > base ? x : base;
}

/** The roster-ceiling refusal, one sentence for the engine and the confirm sheet. */
export const rosterFullMessage = (count: number, max: number): string => `Your roster is full (${count} of ${max}). Drop a player to add one.`;

/** The roster count once a move lands: one in for each add, one out for each drop (the confirm sheet and the move tray). */
export const rosterCountAfter = (count: number, adds: number, drops: number): number => count + adds - drops;

/**
 * Players a team must cut after cut-down day (0 when legal or not enforced). Enforce Cut-Down Day covers only the days
 * from cut-down to Opening Day; once the season is on (any phase past the preseason) the limit always holds.
 */
export function mustCut(count: number, limit: number, pastCutDown: boolean, rules: LeagueRules, phase?: string | null): number {
  if (!pastCutDown) return 0;
  const seasonOn = phase != null && phase !== "preseason" && phase !== "offseason";
  if (!seasonOn && !rules.roster.offseason.enforceCutDown) return 0;
  return Math.max(0, count - limit);
}

// ── Transaction limits (plan 2.5) ───────────────────────────────────────────

/**
 * The move-limit window (ISO dates) containing a date: Monday to Sunday by default, or the
 * league's scoring period (settings.schedule.period) when a league is passed.
 */
export function weekWindowOf(dateIso: string, league?: { settings?: unknown; seasonYear?: number | null; mode?: string | null } | null): { from: string; to: string } {
  if (league) {
    const cal = league.seasonYear ? resolveCalendar(fieldAt(league.settings, "calendar") as LeagueCalendar | null | undefined, league.seasonYear, league.mode === "postseason" ? "postseason" : "season") : null;
    return periodWindowOf(dateIso, periodOf(league.settings), cal);
  }
  const d = new Date(`${dateIso}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  const mon = new Date(d); mon.setUTCDate(d.getUTCDate() - dow);
  const sun = new Date(mon); sun.setUTCDate(mon.getUTCDate() + 6);
  return { from: mon.toISOString().slice(0, 10), to: sun.toISOString().slice(0, 10) };
}

/**
 * May a team make one more add given what it has used? `period` is the league's scoring period
 * (settings.schedule.period), which the refusal names; none is the
 * Monday week. `tradedAdds` moves this team's season limit by the adds it got or sent in trades (tradedAdds.ts).
 */
export function moveAllowance(rules: LeagueRules, weekUsed: number, seasonUsed: number, resetNote = "Moves reset Monday.", period?: unknown, tradedAdds = 0): { ok: boolean; reason: string | null; weekLeft: number | null; seasonLeft: number | null } {
  const t = rules.transactions;
  const weekLeft = t.weeklyLimit > 0 ? Math.max(0, t.weeklyLimit - weekUsed) : null;
  const seasonLimit = t.seasonLimit + tradedAdds;
  const seasonLeft = t.seasonLimit > 0 ? Math.max(0, seasonLimit - seasonUsed) : null;
  if (weekLeft === 0) return { ok: false, reason: `${periodLimitReached("move", t.weeklyLimit, period)} ${resetNote}`, weekLeft, seasonLeft };
  if (seasonLeft === 0) return { ok: false, reason: `Season move limit reached (${seasonLimit}).`, weekLeft, seasonLeft };
  return { ok: true, reason: null, weekLeft, seasonLeft };
}

/** Which separate limit an add answers to: a free agent add needs no run, a waiver claim is whatever the run decides. */
export type AddKind = "free_agent" | "claim";

/** The refusal once a team has used up the separate limit for this kind of add, or null. They work beside moveAllowance, and name the period the same way. */
export function addKindLimitProblem(rules: LeagueRules, kind: AddKind, weekUsed: number, seasonUsed: number, resetNote = "Moves reset Monday.", period?: unknown): string | null {
  const t = rules.transactions;
  const [week, season, word] = kind === "claim" ? [t.claimWeeklyLimit, t.claimSeasonLimit, "waiver claim"] : [t.faWeeklyLimit, t.faSeasonLimit, "free agent add"];
  if (week > 0 && weekUsed >= week) return `${periodLimitReached(word, week, period)} ${resetNote}`;
  if (season > 0 && seasonUsed >= season) return `Season ${word} limit reached (${season}).`;
  return null;
}

/**
 * A team's move budget as the server sends it (server/hosted/legality.ts moveBudget): the counts, and the period under
 * way in words (scoringPeriods.ts thisPeriodPhrase). A budget from before the phrase was sent reads as the week.
 */
export interface MoveBudgetCounts { weekUsed: number; weeklyLimit: number; seasonUsed: number; seasonLimit: number; /** 0 with a limit of 0: a team that traded every add away. Null: no limit. */ seasonLeft?: number | null; thisPeriod?: string }
/**
 * The move budget in words, each limit the league sets:
 * "2 of 7 this week, 10 of 60 this season", or with `used` "2 of 7 moves used today, 10 of 60 this season". Null with
 * no limit set. The callers add their own head and full stop.
 */
export function moveBudgetLine(b: MoveBudgetCounts | null | undefined, used?: "moves" | "adds"): string | null {
  if (!b) return null;
  const season = b.seasonLimit > 0 || b.seasonLeft === 0;
  if (!(b.weeklyLimit > 0 || season)) return null;
  return [
    b.weeklyLimit > 0 ? `${b.weekUsed} of ${b.weeklyLimit}${used ? ` ${used} used` : ""} ${b.thisPeriod ?? "this week"}` : null,
    season ? `${b.seasonUsed} of ${b.seasonLimit} this season` : null,
  ].filter(Boolean).join(", ");
}
/** The adds count as a short label: "0 of 7 Adds Used" on the
 *  period's limit, else the season's; null with no limit set. moveBudgetLine has the long words.
 */
export function addsUsedLabel(b: MoveBudgetCounts | null | undefined): string | null {
  if (!b) return null;
  if (b.weeklyLimit > 0) return `${b.weekUsed} of ${b.weeklyLimit} Adds Used`;
  if (b.seasonLimit > 0 || b.seasonLeft === 0) return `${b.seasonUsed} of ${b.seasonLimit} Adds Used`;
  return null;
}
/** The board's head over the period count: "Adds this week", "Adds today", "Adds this scoring period". */
export const addsThisPeriodLabel = (b: Pick<MoveBudgetCounts, "thisPeriod"> | null | undefined): string => `Adds ${b?.thisPeriod ?? "this week"}`;

// ── Lineup lock ─────────────────────────────────────────────────────────────

/** The lock that applies on a date: the weekday's own lock when lockByDay sets one, else the league lock. */
export function lockFor(rules: LeagueRules, dateIso: string): string {
  const own = rules.lineups.lockByDay?.[String(isoWeekday(dateIso))];
  if (own === "first_pitch" || (own && TIME.test(own))) return own;
  return rules.lineups.lock;
}

/** The league's fixed lock time on a day as the refusals print it, "7:05 PM ET"; null where the day locks at first pitch. */
export function fixedLockWords(rules: LeagueRules, dateIso: string): string | null {
  const t = lockFor(rules, dateIso);
  return TIME.test(t) ? `${fmtHhmm(t)} ET` : null;
}

/**
 * Adds, drops and trades land once per window (weekly or per scoring period) rather than by the day: the week lock
 * (server/hosted/weeklyRoster.ts weekLock). The lineup locks with it too, unless Daily Lineup Changes is on
 * (lineupLocksPerWindow).
 */
export const locksPerWindow = (rules: LeagueRules) => windowCadence(rules.lineups);

/** Daily Lineup Changes: a weekly or per-period league whose lineup is set by the day while its moves stay weekly. */
export const dailyLineupChanges = (rules: LeagueRules): boolean => locksPerWindow(rules) && rules.lineups.dailyChanges === true;

/** The lineup itself locks once per window: a weekly or per-period league without Daily Lineup Changes. */
export const lineupLocksPerWindow = (rules: LeagueRules): boolean => locksPerWindow(rules) && !dailyLineupChanges(rules);

/** The Roster Deadline the lineup's lock is worded by: daily where the lineup is set by the day, else the league's own. */
export const lineupCadenceOf = (rules: LeagueRules): LineupCadence => (dailyLineupChanges(rules) ? "daily" : rules.lineups.cadence);

/**
 * Who a first pitch lock covers in this league: the stored choice, else what the league has always done (each player
 * at his own game in a daily league, the whole lineup at the first game in a weekly or per-period one).
 */
export const lockScopeOf = (rules: LeagueRules): LineupLockScope => rules.lineups.lockScope ?? defaultLockScope(rules.lineups);

/** Is First Pitch Locks a choice in this league? Only with a first pitch lock: a fixed time locks every spot at once. */
export const lockScopeOffered = (rules: LeagueRules): boolean => rules.lineups.lock === "first_pitch";

/** Each First Pitch Locks choice as League Settings names it for a Roster Deadline (a value, so sentence case). Pass lineupCadenceOf(rules): a league with Daily Lineup Changes words it as a daily league. */
export function lockScopeLabel(scope: LineupLockScope, cadence: LineupCadence): string {
  if (cadence === "daily") return scope === "player" ? "Each player at his own game" : "Everyone at the day's first game";
  const unit = cadence === "weekly" ? "week" : "period";
  return scope === "player" ? `Each player at his first game of the ${unit}` : `Everyone at the ${unit}'s first game`;
}

/** The First Pitch Locks hint for a choice, the sentence under the select. */
export function lockScopeHint(scope: LineupLockScope, cadence: LineupCadence): string {
  if (cadence === "daily") return scope === "player" ? "A player can move until his own game starts." : "Every spot locks when the first MLB game of the day starts. From then on, adds wait until tomorrow and drops land tomorrow.";
  const unit = cadence === "weekly" ? "week" : "period";
  return scope === "player"
    ? `A player can move until his club's first game of the ${unit} starts, then stays put until the next ${unit}. Adds, drops and trades still land the next ${unit}.`
    : `The whole lineup locks when the ${unit}'s first game starts and holds all ${unit}.`;
}

/** A weekly or per-period league whose players lock one by one, each at his own first game of the window. */
export const playerWindowLock = (rules: LeagueRules): boolean => lineupLocksPerWindow(rules) && lockScopeOffered(rules) && lockScopeOf(rules) === "player";
/** A league that sets its lineup by the day whose every spot locks when the day's first game starts. */
export const firstGameDayLock = (rules: LeagueRules): boolean => !lineupLocksPerWindow(rules) && lockScopeOffered(rules) && lockScopeOf(rules) === "first_game";

/**
 * How one day's lock works where the lock is read by the day (lockedPlayerIds: a daily lineup, and the game-under-way
 * check every add, drop, claim and trade makes). time: every spot at the day's fixed Eastern time, and before it each
 * player at his own game (lockAtMs). first_game: every
 * spot when the day's first game starts (a daily league that chose it). player: each player at his own game. A weekly
 * or per-period lineup reads the day player by player whatever it chose: its choice is about the week's lock.
 */
export type DayLockMode = "player" | "first_game" | "time";
export function dayLockMode(rules: LeagueRules, dateIso: string): DayLockMode {
  if (lockFor(rules, dateIso) !== "first_pitch") return "time";
  return lineupLocksPerWindow(rules) ? "player" : lockScopeOf(rules);
}

/**
 * The day's lock as it stands at a moment, for its words: a fixed-time day locks each player at his own game until its
 * hour (lockAtMs, RS-07), so before the hour a locked player is locked because his game started.
 */
export function dayLockModeAt(rules: LeagueRules, dateIso: string, nowMs: number): DayLockMode {
  const mode = dayLockMode(rules, dateIso);
  if (mode !== "time") return mode;
  const at = lockAtMs(rules, dateIso, null);
  return at != null && nowMs < at ? "player" : "time";
}

/** The morning auto-start pass (server/hosted/fun/startActive.ts runAutoStart) runs only for daily lineups. */
export const autoStartRuns = (rules: LeagueRules): boolean => !lineupLocksPerWindow(rules);
/** Whether a league is offered the Auto-Start setting (W069): only where the pass runs, and not when the best lineup is set for every team (best ball), which makes it moot. */
export const autoStartOffered = (rules: LeagueRules): boolean => !rules.bestBall && autoStartRuns(rules);
/** The Auto-Start toggle's hint, the same in the setup wizard and League Settings. */
export const AUTO_START_HINT = "Each morning before the first game, open spots fill and starters without a game sit for bench players who have one. Each manager can turn it off for their own team.";

/** What one lineup lock covers for a league: "week", "month" or "period". */
/**
 * The weekdays a weekly lineup locks on beside the week's own start, in week order
 * from `startDay`; empty where it locks once a week. The start day itself cuts nothing, so it is left out. `startDay` is
 * the league's Week Starts On (scoringPeriods.ts periodOf).
 */
export function lockDaysOf(rules: LeagueRules, startDay: number): number[] {
  const days = rules.lineups.cadence === "weekly" ? (rules.lineups.lockDays ?? []) : [];
  return days.filter((d) => d !== startDay).sort((a, b) => ((a - startDay + 7) % 7) - ((b - startDay + 7) % 7));
}

/** "Monday to Thursday and Friday to Sunday": the lineup periods of a week cut on its extra lock days (lockDaysOf). */
export function weekLockPeriods(startDay: number, extra: readonly number[]): string {
  const starts = [startDay, ...extra];
  const parts = starts.map((from, i) => {
    const last = (starts[(i + 1) % starts.length] + 6) % 7;
    return last === from ? DAY_NAMES[from] : `${DAY_NAMES[from]} to ${DAY_NAMES[last]}`;
  });
  return andList(parts);
}

/** "Twice a week" or "3 times a week": how often a weekly lineup with extra lock days locks. */
export const timesAWeek = (n: number): string => (n === 2 ? "Twice a week" : `${n} times a week`);

/** The hint under Extra Lock Days, in the wizard and League Settings. */
export const lockDaysHint = (startDay: number, extra: readonly number[]): string =>
  extra.length ? `${extra.length + 1} lineup periods a week: ${weekLockPeriods(startDay, extra)}.` : "Lineups lock once a week.";

export function lockUnit(rules: LeagueRules, settings: unknown): string {
  if (lockDaysOf(rules, periodOf(settings).startDay).length) return "period";
  if (rules.lineups.cadence !== "period") return "week";
  return periodUnit(periodOf(settings));
}

/** What a weekly or period lock covers, or null for a daily league. */
export const windowLockUnit = (rules: LeagueRules, settings: unknown): string | null => (locksPerWindow(rules) ? lockUnit(rules, settings) : null);

/** Plain lines for the lineup rule on summaries: a short value and a sentence. Null for the daily and weekly rules the callers already word. */
export function periodLineupLines(rules: LeagueRules, settings: unknown): { short: string; text: string } | null {
  const days = Object.keys(rules.lineups.lockByDay ?? {}).length > 0 ? " Some days lock at their own time." : "";
  if (rules.lineups.cadence !== "period") return days ? { short: rules.lineups.cadence === "weekly" ? "Weekly, lock varies by day" : "Daily, lock varies by day", text: "" } : null;
  const u = lockUnit(rules, settings);
  const at = rules.lineups.lock === "first_pitch" ? "the first pitch" : `${fmtHhmm(rules.lineups.lock)} Eastern`;
  const short = `Once per scoring ${u === "period" ? "period" : u}`;
  if (dailyLineupChanges(rules)) return { short: `${short}, daily lineup changes`, text: `${dailyChangesText(`scoring ${u}`, u, rules)}${days}` };
  if (playerWindowLock(rules)) return { short: `${short}, each player locks at his first game`, text: `Set once per scoring ${u}. ${playerWindowText(u)}${days}` };
  return { short, text: `Set once per scoring ${u}. The lineup locks at ${at} on the ${u}'s first game day and holds all ${u}; adds, drops and trades made during the ${u} land the following ${u}.${days}` };
}

/** A daily lineup's lock as a sentence: each spot at its own first pitch, every spot at the day's first game, or every spot at the fixed time. */
const dailyLockSentence = (rules: LeagueRules): string => (firstGameDayLock(rules) ? "Every spot locks when the day's first game starts." : rules.lineups.lock === "first_pitch" ? "Each spot locks at its first pitch." : `Every spot locks at ${fmtHhmm(rules.lineups.lock)} Eastern.`);
/** Daily Lineup Changes as sentences: the moves land once per `per` ("week", "scoring month"), the lineup is set daily. */
const dailyChangesText = (per: string, u: string, rules: LeagueRules): string => `Adds, drops and trades land once per ${per}: one made after the ${u} locks takes effect the following ${u}. The lineup is set daily from the players on the roster. ${dailyLockSentence(rules)}`;

/** The player-by-player window lock as a sentence, after "Set weekly." or "Set once per scoring month.". */
const playerWindowText = (u: string): string => `Each player locks at his club's first game of the ${u} and stays where he sits until the next ${u}; a player whose club has not played yet can still move. Adds, drops and trades made after the ${u}'s first game land the following ${u}.`;

/**
 * The lineup rule in words, as the Rules page shows it: a short value ("Daily, lock at first pitch", "Weekly, lock at
 * 1:05 PM ET", "Once per scoring month") and its sentence. The rules book and the app's league meta both read it here.
 */
export function lineupRuleWords(rules: LeagueRules, settings: unknown): { short: string; text: string } {
  const first = rules.lineups.lock === "first_pitch";
  // The two choices a league did not always have get their own words; every other league reads as before.
  const dayFirst = firstGameDayLock(rules), byPlayer = playerWindowLock(rules);
  const baseText = rules.lineups.cadence === "daily"
    ? (dayFirst ? "Set daily. Every spot locks when the day's first game starts." : first ? "Set daily. Each spot locks at its first pitch." : `Set daily. Every spot locks at ${fmtHhmm(rules.lineups.lock)} Eastern.`)
    : (byPlayer ? `Set weekly. ${playerWindowText("week")}` : first ? "Set weekly. The lineup locks at the week's first pitch and holds all week; adds, drops and trades made during the week land the following week." : `Set weekly. The lineup locks at ${fmtHhmm(rules.lineups.lock)} Eastern on the week's first game day and holds all week; moves made during the week land the following week.`);
  const base = rules.lineups.cadence === "daily"
    ? (dayFirst ? "Daily, lock at the day's first game" : first ? "Daily, lock at first pitch" : `Daily, lock at ${fmtHhmm(rules.lineups.lock)} ET`)
    : (byPlayer ? "Weekly, each player locks at his first game" : first ? "Weekly, lock at first pitch" : `Weekly, lock at ${fmtHhmm(rules.lineups.lock)} ET`);
  // Custom lineup periods: a per-period lock and per-day lock times get their own words.
  const period = periodLineupLines(rules, settings);
  // Extra Lock Days: several lineup periods inside the week's matchup.
  const startDay = periodOf(settings).startDay, extra = lockDaysOf(rules, startDay);
  if (extra.length) {
    const times = timesAWeek(extra.length + 1);
    const halves = `Set ${times.toLowerCase()}, ${weekLockPeriods(startDay, extra)}.`;
    const days = andList([startDay, ...extra].map((d) => DAY_NAMES[d].slice(0, 3)));
    const varies = Object.keys(rules.lineups.lockByDay ?? {}).length > 0 ? " Some days lock at their own time." : "";
    if (dailyLineupChanges(rules)) return { short: `${times}, ${days}, daily lineup changes`, text: `${halves} ${dailyChangesText("period", "period", rules)}${varies}` };
    if (byPlayer) return { short: `${times}, ${days}, each player locks at his first game`, text: `${halves} ${playerWindowText("period")}${varies}` };
    const at = first ? "lock at first pitch" : `lock at ${fmtHhmm(rules.lineups.lock)} ET`;
    const sentence = first
      ? "The lineup locks at each period's first pitch and holds all period; adds, drops and trades made during a period land the following period."
      : `The lineup locks at ${fmtHhmm(rules.lineups.lock)} Eastern on each period's first game day and holds all period; moves made during a period land the following period.`;
    return { short: `${times}, ${days}, ${at}`, text: `${halves} ${sentence}${varies}` };
  }
  // Daily Lineup Changes in a weekly league: weekly moves, a lineup set by the day.
  if (rules.lineups.cadence === "weekly" && dailyLineupChanges(rules)) {
    const lock = dayFirst ? "lock at the day's first game" : first ? "lock at first pitch" : `lock at ${fmtHhmm(rules.lineups.lock)} ET`;
    return { short: period?.short ?? `Weekly, daily lineup changes, ${lock}`, text: dailyChangesText("week", "week", rules) };
  }
  return { short: period?.short ?? base, text: period?.text || baseText };
}

/**
 * A playoff round longer than a week in a league whose lineup or moves lock by the week: the round runs like back-to-back weeks (server/hosted/weeklyRoster.ts lockWindows).
 * The sentence the Playoffs rules add, or null in a daily league, one set once per longer period, or one whose rounds
 * are all a week.
 */
export function longRoundLockLine(rules: LeagueRules, settings: unknown): string | null {
  if (!locksPerWindow(rules) || lockUnit(rules, settings) !== "week") return null;
  const rounds = Math.max(1, playoffRoundCount(Number(fieldAt(settings, "playoffs", "teams") ?? 0)));
  if (!Array.from({ length: rounds }, (_, i) => roundWeeksOf(fieldAt(settings, "playoffs") as Parameters<typeof roundWeeksOf>[0], i + 1)).some((w) => w > 1)) return null;
  const lineup = dailyLineupChanges(rules) ? "" : "the lineup locks again at the start of each week, and ";
  return `A round longer than a week runs like back-to-back weeks: ${lineup}adds, drops and trades made during a week land the next week. The round's score is all its weeks added together.`;
}

/** The "limit reached" reset line for a league's scoring period. */
export const moveResetNote = (settings: unknown) => periodResetNote(periodOf(settings));

/**
 * When a player's lineup spot locks on a date: at first pitch by default, or
 * at the league's fixed Eastern hour, or his first pitch when that comes sooner
 * (RS-07, Dec 26 2026: a game played before the lock time can no longer be
 * benched or added after the fact). Returns ms since epoch, or null when there
 * is nothing to lock (no game and no fixed hour). Pass null for the fixed hour alone.
 */
export function lockAtMs(rules: LeagueRules, dateIso: string, firstPitchMs: number | null): number | null {
  const lock = lockFor(rules, dateIso);
  if (lock && lock !== "first_pitch" && TIME.test(lock)) {
    // The Eastern wall time through the time zone, so the daylight-saving change lands on its real date.
    const [hh, mm] = lock.split(":").map(Number);
    const fixed = etWallMs(dateIso, `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`);
    return firstPitchMs != null && firstPitchMs < fixed ? firstPitchMs : fixed;
  }
  return firstPitchMs;
}

// ── Games-played caps and innings minimums ──────────────────────────────────

/** Plain code-point order, the same on every machine (localeCompare is not). */
const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * One player's line on one day. `firstPitch` is when his game started (ms since epoch; a doubleheader's earliest game),
 * `order` his place in that day's lineup (slot display order, then seat), `key` his player id. capCountOrder reads
 * them, in that order, to place lines within a day.
 */
export interface DayLine { date: string; games: number; line: Record<string, number>; firstPitch?: number | null; order?: number; key?: string }

/** What capCountOrder reads from a line. */
export interface CapOrderKey { date: string; firstPitch?: number | null; order?: number; key?: string }

/**
 * Date, then first pitch within the day. A line whose
 * start is unknown (no schedule row for its game) sorts after every line of that day with a known start, so a known
 * early game is never pushed out by a game we cannot place. A start that is not a finite number counts as unknown.
 */
function byDateThenStart(a: CapOrderKey, b: CapOrderKey): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const sa = Number.isFinite(a.firstPitch) ? (a.firstPitch as number) : null;
  const sb = Number.isFinite(b.firstPitch) ? (b.firstPitch as number) : null;
  if (sa === sb) return 0;
  if (sa === null) return 1;
  if (sb === null) return -1;
  return sa - sb;
}

/**
 * The order the games caps count lines in: date, then
 * first pitch within a day, so when a cap fills partway through a day the earlier game counts. Lineup order (the
 * day's slot display order, then the seat inside the slot) breaks a tie (same start, or no start known), then player
 * id (code-unit order, the same on every machine) for two lines in one seat or a lineup with no seats. Which line
 * counts never depends on database row order. A line without `order` sorts as the first seat.
 */
export function capCountOrder(a: CapOrderKey, b: CapOrderKey): number {
  const t = byDateThenStart(a, b);
  if (t !== 0) return t;
  const oa = a.order ?? 0, ob = b.order ?? 0;
  if (oa !== ob) return oa - ob;
  return byId(String(a.key ?? ""), String(b.key ?? ""));
}

/**
 * Apply a games cap: lines count in date order, then in the order their games start within a day (capCountOrder),
 * until the cap is reached; the game that crosses the cap and everything after it is dropped.
 */
export function capByGames<T extends DayLine>(lines: T[], cap: number): { line: Record<string, number>; games: number; capped: boolean; /** The lines the cap left out. */ left: T[] } {
  const sorted = [...lines].sort(capCountOrder);
  const total: Record<string, number> = {};
  let games = 0;
  for (let i = 0; i < sorted.length; i++) {
    const l = sorted[i];
    if (cap > 0 && games + l.games > cap) return { line: total, games, capped: true, left: sorted.slice(i) };
    games += l.games;
    for (const [k, v] of Object.entries(l.line)) total[k] = (total[k] ?? 0) + v;
  }
  return { line: total, games, capped: false, left: [] };
}

/** Per-slot games cap (hardening plan 3.3): each slot's games count in capCountOrder (date, then first pitch) until that slot reaches the cap. */
export function capBySlot<T extends DayLine & { slot: string }>(lines: T[], cap: number | ((slot: string) => number)): { line: Record<string, number>; games: Record<string, number>; /** The lines each slot's cap left out. */ left: T[] } {
  const capOf = typeof cap === "function" ? cap : () => cap;
  const bySlot = new Map<string, T[]>();
  for (const l of lines) { const list = bySlot.get(l.slot) ?? []; list.push(l); bySlot.set(l.slot, list); }
  const total: Record<string, number> = {};
  const games: Record<string, number> = {};
  const left: T[] = [];
  for (const [slot, list] of bySlot) {
    const r = capByGames(list, capOf(slot));
    games[slot] = r.games;
    left.push(...r.left);
    for (const [k, v] of Object.entries(r.line)) total[k] = (total[k] ?? 0) + v;
  }
  return { line: total, games, left };
}

/** Extra active spots a team may use right now: one per player parked on the IL (either IL spot), up to the rule's replacement spots (hardening plan 3.3). */
export function replacementSpotsFor(rules: LeagueRules, rows: { slot: string | null }[]): number {
  const spots = Number(rules.roster.il.replacementSpots ?? 0);
  if (spots <= 0) return 0;
  return Math.min(spots, rows.filter((r) => isIlSlot(r.slot)).length);
}

/**
 * The window the stat caps and the pitching minimums count over: a head-to-head matchup, a guillotine cut period
 * or the season. The engines: seasonEngine.ts weekTotalsFor (matchups), windowTotals (guillotine periods, read by
 * guillotineEngine.ts) and the season standings, where points formats never read the minimums.
 */
export type CapWindow = "matchup" | "period" | "season";
/** The window in words, as the editors and summaries print it ("per matchup"). */
export const CAP_WINDOW_WORD: Record<CapWindow, string> = { matchup: "matchup", period: "cut period", season: "season" };
/** A guillotine league counts per cut period; head-to-head formats per matchup; the rest per season. */
export const capWindowOf = (format: string | null | undefined, guillotine = false): CapWindow => (guillotine ? "period" : isH2h(format) ? "matchup" : "season");
/** Whether the league's own innings and starts minimums count (setup.ts owns it beside the standard innings minimum). */
export { pitchingMinimumsApply };

/**
 * Where a period's totals stand against the minimums: innings (outs over three, plus any stated innings), starts and
 * hitter games (GAMES_KEY, which a read counts only where the Games Minimum was ever set). underIpMinimum and
 * underGamesMinimum read these, and a matchup screen shows them beside the need.
 */
export function minimumProgress(totals: Record<string, number>): { innings: number; starts: number; games: number } {
  return { innings: (totals.OUTS ?? 0) / 3 + (totals.IP ?? 0), starts: Number(totals.GS ?? 0), games: Number(totals[GAMES_KEY] ?? 0) };
}

/** Below the innings minimum (or the starts minimum), pitching rate stats rank last in roto and lose in head-to-head. */
export function underIpMinimum(totals: Record<string, number>, rules: LeagueRules): boolean {
  const { innings, starts } = minimumProgress(totals);
  const gsMin = Number(rules.gsMinimum ?? 0);
  if (gsMin > 0 && starts < gsMin) return true;
  if (!rules.ipMinimum) return false;
  return innings < rules.ipMinimum;
}

/** Below the Games Minimum, hitting rate stats rank last in roto and lose in head-to-head: the innings minimum's rule, for hitters. */
export function underGamesMinimum(totals: Record<string, number>, rules: LeagueRules): boolean {
  return rules.gamesMinimum > 0 && minimumProgress(totals).games < rules.gamesMinimum;
}

/**
 * The categories a team reads null in for a period's totals: every pitching rate category (ratePitchingCats) when its
 * staff is under the innings or starts minimum (underIpMinimum), every hitting rate category (rateHittingCats) when its
 * hitters are under the Games Minimum, else none. Week scoring, roto standings, the guillotine and Lineup Grade read
 * this, so a team never loses its rates in one place and keeps them in another. Roto standings read it only for the
 * final standings (seasonEngine.ts seasonStandings, SC9): mid-season a season-long minimum voids nothing.
 */
export function minimumVoids(totals: Record<string, number>, rules: LeagueRules, ctx?: ScoringContext | null): readonly string[] | undefined {
  const pitching = underIpMinimum(totals, rules) ? ratePitchingCats(ctx) : undefined;
  if (!underGamesMinimum(totals, rules)) return pitching;
  return pitching ? [...pitching, ...rateHittingCats(ctx)] : rateHittingCats(ctx);
}

/** The league's rules for a window ending on `day`: an option a finished day keeps reads as it stood then (settingsOn). */
export const rulesOn = (settings: unknown, day: string): LeagueRules => resolveRules(fieldAt(settingsOn(settings, day), "rules") as SavedRules | null | undefined);

/** A regular period's length in days by kind: the span that keeps the per-matchup numbers as set, and the base a longer or shorter matchup scales from. */
const PERIOD_DAYS: Record<string, { min: number; max: number; base: number }> = {
  daily: { min: 1, max: 1, base: 1 },
  semiweekly: { min: 3, max: 4, base: 3.5 },
  weekly: { min: 7, max: 7, base: 7 },
  biweekly: { min: 14, max: 14, base: 14 },
  monthly: { min: 28, max: 31, base: 365.25 / 12 },
};

/** How much a matchup of `days` days scales the per-matchup caps and minimums by (matchupRules): 1 for a regular period or a custom schedule. */
export function matchupScale(periodKind: string, days: number): number {
  const p = PERIOD_DAYS[periodKind];
  if (!p || !(days > 0) || (days >= p.min && days <= p.max)) return 1;
  return days / p.base;
}

/**
 * SC10: a head-to-head league's per-matchup caps and minimums for one matchup, scaled to its length as
 * the guillotine scales its innings (periodIpMinimum). A matchup of the league's usual length (a week in a weekly
 * league, a day in a daily one, either half of a semi-weekly week, a calendar month) keeps the numbers as set; a short
 * opening week, a joined All-Star week or a two-week playoff round gets them in proportion to its days. A number set
 * above 0 never scales to 0 (off). Week scoring reads it for the caps (weekTotalsFor) and the minimums (computeWeekResults).
 */
export function matchupRules(rules: LeagueRules, settings: unknown, startsOn: string, endsOn: string): LeagueRules {
  const days = daysInSpan(startsOn, endsOn);
  const f = matchupScale(periodOf(settings).kind, days);
  if (f === 1) return rules;
  const scale = (v: number) => (v > 0 ? Math.max(1, Math.round(v * f)) : v);
  return {
    ...rules,
    gamesCapPerSlot: scale(rules.gamesCapPerSlot),
    gamesCapBySlot: Object.fromEntries(Object.entries(rules.gamesCapBySlot ?? {}).map(([k, v]) => [k, scale(Number(v))])),
    startsMax: scale(rules.startsMax),
    ipMax: scale(rules.ipMax),
    ipMinimum: scale(rules.ipMinimum),
    gsMinimum: scale(rules.gsMinimum),
    gamesMinimum: scale(rules.gamesMinimum),
  };
}

/** A player's single game counts as a game played for a hitter: any hitting stat, fielding aside (a defensive sub's line is no game, as playedGames reads it). */
export function hitterGamePlayed(line: Record<string, number>): boolean {
  return Object.entries(line).some(([k, v]) => Number(v) !== 0 && !isPitcherStat(k) && !FIELDING_KEYS.has(k));
}

/**
 * What one player's single game on `day` adds to a line under the league's per-game read; null for nothing. A game
 * under the league's floor adds the points that lift it to the floor, worked out on the whole line (a hitter seat) and
 * on its pitching alone (a pitcher seat, seatedLine), so the seat that counts the game gets the floor it counts.
 */
export function perGameAdd(line: Record<string, number>, day: string, read: PerGameRead): Record<string, number> | null {
  const add: Record<string, number> = {};
  if (read.games && hitterGamePlayed(line)) add[GAMES_KEY] = 1;
  const floor = read.floor?.on(day);
  if (read.floor && floor != null) {
    const { weights, ctx } = read.floor;
    const lift = (l: Record<string, number>) => Math.max(0, floor - pointsScoreRaw(l, weights, ctx));
    const whole = lift(line), pitching = lift(seatedLine(line, true));
    if (whole > 0) add[GAME_FLOOR_KEY] = whole;
    if (pitching > 0) add[GAME_FLOOR_PITCH_KEY] = pitching;
  }
  return Object.keys(add).length ? add : null;
}

/** The games cap for one slot: its own cap when set, else the league-wide cap for hitter slots. Pitcher slots cap only when listed. */
export function slotCapOf(rules: LeagueRules, slot: string, pitcherSlot: boolean): number {
  const own = Number(rules.gamesCapBySlot?.[slot] ?? 0);
  if (own > 0) return own;
  return pitcherSlot ? 0 : rules.gamesCapPerSlot;
}

/**
 * What a seated line counts: from a
 * pitcher seat (SP, RP, P or a pitchers-only custom slot, rosterSlots.isPitcherSeat) only the pitching stats count,
 * plus fielding, which a pitcher records on the mound; his hitting counts zero, a two-way player's included. From a
 * hitter seat the whole line counts, so a two-way player's pitching from UTIL or DH still scores (help twoWayPlayers),
 * through the starts and innings caps. Stats are sided by the catalog (isPitcherStat), not by the player's record.
 */
export function seatedLine(line: Record<string, number>, pitcherSeat: boolean): Record<string, number> {
  if (!pitcherSeat) return line;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(line)) if (isPitcherStat(k) || FIELDING_KEYS.has(k)) out[k] = v;
  // A per-game floor follows what the seat counts (perGameAdd); a hitter seat's lift is the whole line's.
  const lift = line[GAME_FLOOR_PITCH_KEY];
  if (lift) { out[GAME_FLOOR_KEY] = lift; out[GAME_FLOOR_PITCH_KEY] = lift; }
  return out;
}

/** Any games, starts or innings cap in force: scoring then counts day by day in date order. */
export function capsOn(rules: LeagueRules): boolean {
  return rules.gamesCapPerSlot > 0 || Object.keys(rules.gamesCapBySlot ?? {}).length > 0 || rules.startsMax > 0 || rules.ipMax > 0;
}

/**
 * One pitching line on one day. `firstPitch` (ms since epoch, a doubleheader's earliest game) places it within the day
 * for every pitching cap; `order` places it in the day's lineup for a pitcher seat's games cap only (capCountOrder).
 */
export interface PitchDay { date: string; line: Record<string, number>; key?: string; order?: number; firstPitch?: number | null }

/** The outs a pitching line counts toward the innings cap: its OUTS plus its IP in thirds (the one home for the sum). */
export const outsOf = (line: Readonly<Record<string, number | undefined>>): number => Number(line.OUTS ?? 0) + Math.round(Number(line.IP ?? 0) * 3);

/**
 * Pitcher caps, mirroring capByGames: pitching lines count in date order, then by first pitch within a
 * day, then player id (code-unit order; the starts and
 * innings caps are the staff's, not a seat's, so lineup order does not apply). A start (GS > 0) past the starts cap
 * does not count; relief outings still do. Once the innings cap would be passed by an outing that counts, that outing
 * and every one after it do not count (a start the starts cap already left out never passes it). 0 turns a cap off.
 */
export function capPitching<T extends PitchDay>(lines: T[], caps: { startsMax: number; ipMax: number }): { line: Record<string, number>; starts: number; outs: number; capped: boolean; /** The outings the caps left out. */ left: T[] } {
  const sorted = [...lines].sort((a, b) => byDateThenStart(a, b) || byId(String(a.key ?? ""), String(b.key ?? "")));
  const total: Record<string, number> = {};
  const left: T[] = [];
  let starts = 0, outs = 0, capped = false;
  const outsCap = caps.ipMax > 0 ? Math.round(caps.ipMax * 3) : 0;
  for (let i = 0; i < sorted.length; i++) {
    const l = sorted[i];
    const gs = Number(l.line.GS ?? 0);
    const o = outsOf(l.line);
    // The starts cap first: a start past it does not score, so its innings never count toward the innings cap
    // (replay R3: checked the other way round, an over-max start crossing the innings cap stopped later relief).
    if (gs > 0 && caps.startsMax > 0 && starts + gs > caps.startsMax) { capped = true; left.push(l); continue; }
    if (outsCap > 0 && outs + o > outsCap) { capped = true; left.push(...sorted.slice(i)); break; }
    starts += gs; outs += o;
    for (const [k, v] of Object.entries(l.line)) total[k] = (total[k] ?? 0) + v;
  }
  return { line: total, starts, outs, capped, left };
}

/**
 * What a box score row says about a player's lines a cap left out: the matchup's score counts
 * through the caps, so a start past the starts cap scores nothing, and the row says so rather than adding it in.
 * `starts`: starts left out; `outings`: other pitching outings left out (the innings cap, or a pitcher spot's appearance
 * cap); `games`: hitter games a games cap left out. Null when nothing was left out.
 */
export function capLeftOutNote(left: { starts: number; outings: number; games: number }, caps: Pick<LeagueRules, "startsMax">): string | null {
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const parts = [
    left.starts > 0 ? `${count(left.starts, "start")} past the ${caps.startsMax > 0 ? `${caps.startsMax} start ` : ""}cap` : null,
    left.outings > 0 ? `${count(left.outings, "outing")} past the innings or appearances cap` : null,
    left.games > 0 ? `${count(left.games, "game")} past the games cap` : null,
  ].filter(Boolean);
  return parts.length ? `Did not count: ${parts.join(", ")}.` : null;
}
/**
 * The built-in pitching rate categories the innings and starts minimums void: every pitcher stat the catalog shows as
 * a rate or a percentage (ERA, WHIP, K/9, BB/9, H/9, HR/9, K/BB, FIP, K%, BAA...). Before Oct 12 2026 only ERA, WHIP
 * and K/9 were voided, so one perfect inning could still win the other rates.
 */
export const RATE_PITCHING: readonly string[] = STAT_CATALOG
  .filter((s) => s.pitcher && (s.format === "rate2" || s.format === "rate3" || s.format === "pct"))
  .map((s) => s.key);
const RATE_PITCHING_SET: ReadonlySet<string> = new Set(RATE_PITCHING);

/** Does a formula divide, or read one of `rates` (its own side's built-in rates)? Then it is a rate and the minimums void it. */
function formulaIsRate(node: FormulaNode, rates: ReadonlySet<string>): boolean {
  if (node.t === "key") return rates.has(node.k);
  if (node.t === "neg") return formulaIsRate(node.a, rates);
  if (node.t === "op") return node.op === "/" || formulaIsRate(node.a, rates) || formulaIsRate(node.b, rates);
  return false;
}

/**
 * The categories a staff under the innings or starts minimum (underIpMinimum) reads null in: the built-in pitching
 * rates plus the league's own pitcher categories whose formula is a rate. A custom category keyed like a built-in
 * rate follows its own definition.
 */
export function ratePitchingCats(ctx?: ScoringContext | null): readonly string[] {
  if (!ctx?.custom.size) return RATE_PITCHING;
  const out = RATE_PITCHING.filter((k) => !ctx.custom.has(k));
  for (const [key, { def, node }] of ctx.custom) if (def.pitcher === true && formulaIsRate(node, RATE_PITCHING_SET)) out.push(key);
  return out;
}

/** The built-in hitting rate categories the Games Minimum voids: every hitter stat the catalog shows as a rate or a percentage (AVG, OBP, SLG, OPS, K%...). */
export const RATE_HITTING: readonly string[] = STAT_CATALOG
  .filter((s) => !s.pitcher && (s.format === "rate2" || s.format === "rate3" || s.format === "pct"))
  .map((s) => s.key);
const RATE_HITTING_SET: ReadonlySet<string> = new Set(RATE_HITTING);

/** The categories a team under the Games Minimum reads null in: the built-in hitting rates plus the league's own hitter categories that divide. A custom category keyed like a built-in rate follows its own definition. */
export function rateHittingCats(ctx?: ScoringContext | null): readonly string[] {
  if (!ctx?.custom.size) return RATE_HITTING;
  const out = RATE_HITTING.filter((k) => !ctx.custom.has(k));
  for (const [key, { def, node }] of ctx.custom) if (def.pitcher !== true && formulaIsRate(node, RATE_HITTING_SET)) out.push(key);
  return out;
}

/**
 * Is a category a rate (AVG, ERA, WHIP, K%, a league's own formula that divides), which a longer window does not
 * grow, rather than a count that does? Win Lines stretches a count to the week's end and holds a rate where it is.
 */
export function isRateCategory(cat: string, ctx?: ScoringContext | null): boolean {
  const custom = ctx?.custom.get(cat);
  if (custom) return formulaIsRate(custom.node, custom.def.pitcher === true ? RATE_PITCHING_SET : RATE_HITTING_SET);
  const f = STAT_BY_KEY.get(cat)?.format;
  return f === "rate2" || f === "rate3" || f === "pct" || cat.toUpperCase() === "K/9";
}

// ── Best ball ───────────────────────────────────────────────────────────────

/** `pitcherSeatValue`: what the player is worth in a pitcher seat, where only his pitching counts (R8); omitted, the same as `value`. */
export interface BestBallPlayer { id: string; positions: readonly string[]; value: number; pitcherSeatValue?: number }


/**
 * Best legal lineup: the set of players with the highest total value that can all start at once, each in a seat he
 * fits (FINDINGS R1, Oct 17 2026; it was greedy by slot width before, which could seat 10 where 19 fit). A player is
 * worth the same in any seat of one kind (hitter or pitcher seat, R8), and a player who fits both kinds with a different
 * worth in each is tried on each side in turn; with each side fixed, a maximum-weight assignment of players to seats is exact by trying players best
 * first and keeping each one a seat can still be found for, moving earlier players along an augmenting path
 * (rosterSlots.matchSeats; the sets that can all be seated form a matroid). Players worth 0 or less never start.
 * Equal values go to the lower player id, so the pick never depends on input order. Each starter takes the first
 * seat he fits, strict positions before the flexes, UTIL, DH and P, unless a better lineup needs him moved.
 * `slots` is the starting shape only (BN and the reserve spots never start).
 */
export function bestBallLineup(players: BestBallPlayer[], slots: Record<string, number>, custom: readonly CustomSlot[] = []): { starters: string[]; bySlot: Record<string, string[]> } {
  const open: Record<string, number> = {};
  // Bench and the reserve spots (IR, NA, TAXI, MiLB) never start.
  for (const [k, n] of Object.entries(slots)) if (n > 0 && !isNonScoringSlot(k) && k !== "MILB" && !isCustomSlotKey(k)) open[k] = n;
  for (const c of custom) if (c.count > 0) open[c.key] = c.count;
  // Seat order: strict positions first, the infield flexes next, UTIL, DH and P last. A custom slot sits by how wide
  // it is: one that takes UTIL or P goes with the widest, one built from a few positions just ahead of OF and IF.
  const customWidth = (k: string) => { const c = custom.find((x) => x.key === k); return c && c.eligible.some((e) => e === "UTIL" || e === "DH" || e === "P") ? 2.5 : 1.5; };
  const width = (k: string) => (k === "UTIL" || k === "DH" || k === "P" ? 3 : isCustomSlotKey(k) ? customWidth(k) : k === "IF" || k === "OF" ? 2 : k === "CI" || k === "MI" ? 1 : 0);
  const seats: string[] = [];
  for (const k of Object.keys(open).sort((a, b) => width(a) - width(b) || byId(a, b))) for (let i = 0; i < open[k]; i++) seats.push(k);
  const byValue = (a: { id: string; value: number }, b: { id: string; value: number }) => b.value - a.value || byId(a.id, b.id);
  const seen = new Set<string>();
  const pool = [...players].sort(byValue).filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
  // R8: a pitcher seat counts only a line's pitching (seatedLine), so a player can be worth less there. One who fits
  // pitcher seats only is worth his pitcherSeatValue; one who fits both kinds (a two-way player) is tried on each side.
  const keys = Object.keys(open);
  const fitsSide = (p: BestBallPlayer, pitcher: boolean) => keys.some((k) => isPitcherSeat(k, custom) === pitcher && slotEligible(p, k, custom));
  type Side = "any" | "hit" | "pitch";
  const fixed: { p: BestBallPlayer; value: number; side: Side }[] = [];
  const split: BestBallPlayer[] = [];
  for (const p of pool) {
    const pv = p.pitcherSeatValue;
    if (pv == null || pv === p.value) fixed.push({ p, value: p.value, side: "any" });
    else if (fitsSide(p, false) && fitsSide(p, true)) split.push(p);
    else fixed.push({ p, value: fitsSide(p, true) ? pv : p.value, side: "any" });
  }
  const run = (cands: { p: BestBallPlayer; value: number; side: Side }[]) => {
    const ranked = cands.filter((c) => c.value > 0).sort((a, b) => byValue({ id: a.p.id, value: a.value }, { id: b.p.id, value: b.value }));
    const allow = (i: number, s: string) => ranked[i].side === "any" || (ranked[i].side === "pitch") === isPitcherSeat(s, custom);
    const seatOf = matchSeats(ranked.map((c) => c.p), seats, custom, { order: ranked.map((_, i) => i), freeFirst: true, allow });
    const bySlot: Record<string, string[]> = {};
    const starters: string[] = [];
    let total = 0;
    ranked.forEach((c, i) => {
      const j = seatOf[i];
      if (j == null) return;
      (bySlot[seats[j]] ??= []).push(c.p.id); starters.push(c.p.id); total += c.value;
    });
    return { starters, bySlot, total };
  };
  // Each split player on the hitter side first, then every mix (a team has one or two); the best total wins, ties
  // go to the earlier mix. Past eight, the rest stay on the hitter side.
  const k = Math.min(split.length, 8);
  let best: ReturnType<typeof run> | null = null;
  for (let mask = 0; mask < 1 << k; mask++) {
    const r = run([...fixed, ...split.map((p, i) => (i < k && (mask >> i) & 1 ? { p, value: p.pitcherSeatValue!, side: "pitch" as const } : { p, value: p.value, side: "hit" as const }))]);
    if (!best || r.total > best.total + 1e-9) best = r;
  }
  return { starters: best!.starters, bySlot: best!.bySlot };
}
