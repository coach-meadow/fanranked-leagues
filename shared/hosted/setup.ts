/**
 * League setup presets (on-ramp PRD, Sep 24 2026). The wizard on /leagues/new
 * opens every step on the FanRanked standard, and each setting can be changed;
 * the standards live here so the wizard, the create route and the checklist
 * agree on what a league gets when nobody changes anything. Pure module shared
 * by server and client.
 */
import { DEFAULT_POINTS_WEIGHTS, DEFAULT_ROTO_CATS, FANTRAX_POINTS_WEIGHTS, isH2HFormat, isPointsFormat, statShort, type CustomCat, type ScoringContext } from "./scoringFormats";
import { fmtIsoDay, hhmmToMinutes } from "./etTime";
import { DEFAULT_SLEEP } from "./funDraftClock";
import { DEFAULT_RUN_TIME, FAAB_BUDGET_DEFAULT } from "./waivers";
import { fmtMoney } from "./money";
import { fieldAt } from "./jsonRead";
import { rolloverRosterRule } from "./keeperRules";
import { NEW_LEAGUE_REVIEW, STANDARD_REVIEW_HOURS, DEFAULT_REVIEW_POLICY, REVIEW_MODE_LABELS } from "./transactions";
import { titleCase, sentenceCase } from "./titleCase";
import { andList } from "../words";
import { SLOT_LABELS, draftableCount, isPitcherSlot, leagueRosterSlotsOf, normalizeCustomSlots, type BuiltinSlotKey, type CustomSlot } from "./rosterSlots";
import type { SettingsHelpKey } from "./settingsHelp";
import type { PlacementMode } from "./bracket";
import { AUCTION_CLOCKS, AUCTION_BID_TOP_UP_SECONDS, MILB_AUCTION_BUDGET, STANDARD_AUCTION_BUDGET, STANDARD_AUCTION_BIDDING, type AuctionBidding } from "./auction";
import { DRAFT_ROUNDS_MAX, TEAM_COUNT_MIN, TEAM_COUNT_MAX, THIRD_ROUND, autopilotOffered, autopilotOptionsFor, minorsSpotCount, pickForAbsentOffered, storedReversal, teamsRangeProblem, type AutopilotChoice } from "./draftMath";
import { resolvePeriod } from "./scoringPeriods";

// ── League type ──────────────────────────────────────────────────────────────

export type LeagueTypeChoice = "dynasty" | "keeper" | "redraft" | "guillotine" | "best_ball" | "contract";
export const LEAGUE_TYPES: { key: LeagueTypeChoice; label: string; desc: string }[] = [
  { key: "dynasty", label: "Dynasty", desc: "Keep the whole roster every year. Rookie draft each spring, picks trade as assets." },
  { key: "keeper", label: "Keeper", desc: "Keep a few players every year and draft the rest again." },
  { key: "redraft", label: "Redraft", desc: "New rosters every year. The league, its history and its members carry over." },
  { key: "guillotine", label: "Guillotine", desc: "Redraft with a cut every period: the lowest team is out and its players go to waivers. The last team standing wins." },
  { key: "best_ball", label: "Best Ball", desc: "Draft and hold. Your best lineup is set for you every week (every day in head-to-head points), scored by points, with no adds, drops or trades." },
  { key: "contract", label: "Contract", desc: "Players sign contracts of one or more years at their auction price, under a team salary cap. When a contract runs out, the player goes back up for auction." },
];
export const isLeagueTypeChoice = (v: unknown): v is LeagueTypeChoice => LEAGUE_TYPES.some((t) => t.key === v);
/** Said wherever the league type is picked or named as settled: no settings write changes it after creation. */
export const LEAGUE_TYPE_FIXED = "A league's type is set when it is created.";
/**
 * The league_type a choice is saved as: a guillotine league is a redraft league with the guillotine
 * format fixed on at creation (settings.guillotine.enabled), so every redraft rule (rosters released, redraft values)
 * applies to it. A best ball league is saved the same way with settings.bestBallLeague.enabled.
 * leagueTypeChoiceOf in leagueType.ts reads the choice back.
 */
export const storedLeagueType = (t: LeagueTypeChoice): "dynasty" | "keeper" | "redraft" => (t === "guillotine" || t === "best_ball" ? "redraft" : t === "contract" ? "dynasty" : t);
/**
 * A contract league. It is saved as a dynasty
 * league with Contract Mode on in its keepers (settings.keepers.contracts.enabled, keeperSalaryCap.contractModeOn), so
 * no flag of its own is stored and a saved league never reads back as this choice (leagueTypeChoiceOf).
 */
export const contractType = (t: LeagueTypeChoice): boolean => t === "contract";
/** The league types a saved league reads back as (leagueType.ts leagueTypeChoiceOf): every choice but Contract, which reads back as the Dynasty league it is saved as. */
export type SavedLeagueTypeChoice = Exclude<LeagueTypeChoice, "contract">;
/**
 * The league type a create request names for a choice. Guillotine and Best Ball go by their own names and the server
 * turns their format on; a Contract league goes as the Dynasty league it is saved as, since its Contract Mode rides in
 * the keepers the request sends. So the Contract card sends exactly what Dynasty with Contract Mode on sent before.
 */
export const requestLeagueType = (t: LeagueTypeChoice): SavedLeagueTypeChoice => (t === "contract" ? "dynasty" : t);
/** A draft-and-hold league type: nobody adds, drops or trades, and every lineup is set for the team. Best Ball is the one. */
export const draftAndHoldType = (t: LeagueTypeChoice): boolean => t === "best_ball";
/** The scoring formats a guillotine league may use: each period is its own roto or points league. */
export const GUILLOTINE_FORMATS = ["roto_5x5", "points"] as const;
/** The scoring formats a best ball league may use. Season points is its standard. */
export const BEST_BALL_FORMATS = ["points", "h2h_points"] as const;
/** The scoring formats a league type may use, its standard first; every format for a type with no limit. */
export function formatsForLeagueType(t: LeagueTypeChoice): readonly ScoringFormat[] {
  if (t === "guillotine") return GUILLOTINE_FORMATS;
  if (t === "best_ball") return BEST_BALL_FORMATS;
  return SCORING_PRESETS.map((p) => p.key);
}

// ── Team count ───────────────────────────────────────────────────────────────

/** Team counts (one home, W058): any league 2 to 64 (draftMath.ts holds those two); a season-long (dynasty kind) league needs at least 4. */
export const DYNASTY_TEAM_COUNT_MIN = 4;
export { TEAM_COUNT_MIN, TEAM_COUNT_MAX, teamsRangeProblem };
/** The team counts a league may pick. A guillotine league passes its cap (guillotineMaxTeams). */
export function teamCountRange(kind: string | null | undefined, guillotineMax?: number | null): { min: number; max: number } {
  return { min: kind === "dynasty" ? DYNASTY_TEAM_COUNT_MIN : TEAM_COUNT_MIN, max: guillotineMax != null ? Math.min(TEAM_COUNT_MAX, guillotineMax) : TEAM_COUNT_MAX };
}

// ── Scoring ──────────────────────────────────────────────────────────────────

export type ScoringFormat = "roto_5x5" | "h2h_categories" | "h2h_points" | "points";
/** The one name of each scoring format (W087 SC2): the wizard cards, the rules summary, the assistant and the imports. */
export const SCORING_LABEL: Record<ScoringFormat, string> = { roto_5x5: "Rotisserie", h2h_categories: "Head-to-Head Categories", h2h_points: "Head-to-Head Points", points: "Season Points" };
/** The same names as a select value or a Review fragment, in sentence case: "Head-to-head categories". */
export const SCORING_VALUE_LABEL = Object.fromEntries(Object.entries(SCORING_LABEL).map(([k, v]) => [k, sentenceCase(v)])) as Record<ScoringFormat, string>;
/** Whether a league's scoring and roster spots are set: the wizard or an import wrote them, or both sections are there. */
export const rulesAreSet = (s: any): boolean => s?.setup?.via === "wizard" || !!s?.importedFrom || (!!s?.roster?.slots && !!s?.scoring?.format);
export interface ScoringSection {
  format: ScoringFormat; categories?: string[]; weights?: Record<string, number>; h2hMode?: "each_category" | "most_categories";
  /** Stats the commissioner built (settings.scoring.customCats), checked by validateCustomCats. */
  customCats?: CustomCat[];
  /** The built-in categories that win low, when the commissioner flipped any (replaces the default set). */
  lowerIsBetter?: string[];
  /** Head-to-head only: each week every team also plays the league median (settings.scoring.medianGame, scoringExtras). */
  medianGame?: boolean;
  /** Points leagues only: the floor under one player's single game (settings.scoring.minGamePoints, scoringExtras). */
  minGamePoints?: number;
  /** Head-to-head only: "skip" leaves a 0-0 result out of the record (settings.scoring.zeroZero, scoringExtras). */
  zeroZero?: "count" | "skip";
  /** Points and one-win leagues: what settles a tied regular-season matchup, in order (standings.ts MATCHUP_TIEBREAKERS). */
  matchupTiebreakers?: string[];
}
export const SCORING_PRESETS: { key: ScoringFormat; label: string; desc: string; scoring: ScoringSection }[] = [
  { key: "h2h_categories", label: SCORING_LABEL.h2h_categories, desc: "A weekly matchup. Each category is a win, a loss or a tie.", scoring: { format: "h2h_categories", categories: [...DEFAULT_ROTO_CATS], h2hMode: "each_category" } },
  { key: "roto_5x5", label: SCORING_LABEL.roto_5x5, desc: "Season-long standings in each category. Standard: R, HR, RBI, SB, AVG and W, SV, K, ERA, WHIP.", scoring: { format: "roto_5x5", categories: [...DEFAULT_ROTO_CATS] } },
  { key: "h2h_points", label: SCORING_LABEL.h2h_points, desc: "A weekly matchup on total points. Every stat has a point value.", scoring: { format: "h2h_points", weights: { ...DEFAULT_POINTS_WEIGHTS } } },
  { key: "points", label: SCORING_LABEL.points, desc: "Season-long standings on total points. No matchups.", scoring: { format: "points", weights: { ...DEFAULT_POINTS_WEIGHTS } } },
];
/**
 * The scoring cards a league type offers, its standard first (formatsForLeagueType). A best ball league scores on
 * Fantrax's points table, every other type on
 * FanRanked's.
 */
export function scoringPresetsForType(t: LeagueTypeChoice): typeof SCORING_PRESETS {
  return (SCORING_PRESETS_BY_TYPE[t] ??= formatsForLeagueType(t).map((k) => {
    const p = SCORING_PRESETS.find((x) => x.key === k)!;
    return t === "best_ball" && p.scoring.weights ? { ...p, scoring: { ...p.scoring, weights: { ...FANTRAX_POINTS_WEIGHTS } } } : p;
  }));
}
/** Each type's cards, built once: the wizard reads them on every change. Callers copy what they keep (scoringForFormat). */
const SCORING_PRESETS_BY_TYPE: Partial<Record<LeagueTypeChoice, typeof SCORING_PRESETS>> = {};
export const ALL_CATEGORIES = ["R", "HR", "RBI", "SB", "NSB", "AVG", "OBP", "SLG", "OPS", "H", "BB", "W", "SV", "HLD", "SVHD", "K_P", "ERA", "WHIP", "K9", "QS", "IP"];
export const CATEGORY_LABEL: Record<string, string> = { K_P: "K", K9: "K/9", NSB: "Net SB", SVHD: "SV+HD" };
/** A category as the review and the rules summary print it: the short forms above, a custom stat's label, the catalog short name, or the key. */
export const categoryLabel = (c: string, ctx?: ScoringContext | null) => CATEGORY_LABEL[c] ?? statShort(c, ctx);
/** The setup wizard's name for isH2HFormat (shared/hosted/scoringFormats), the one list of head-to-head formats. */
export const isH2h = isH2HFormat;
/**
 * Whether the league's own innings and starts minimums count: only where pitching rate categories are scored (not
 * points formats), and not in a guillotine league, whose engine uses its Innings per Week in their place.
 */
export const pitchingMinimumsApply = (format: string | null | undefined, guillotine = false): boolean => !guillotine && !isPointsFormat(format);
/** The weekly innings minimum a new head-to-head categories league starts with. */
export const STANDARD_H2H_IP_MINIMUM = 20;
/**
 * How many days one matchup lasts on a scoring period: 1 on Daily, 3.5 on Semi-Weekly (half a week), 7, 14 and about
 * 30 on Weekly, Bi-Weekly and Monthly. Custom periods are the commissioner's own date ranges, each its own length, so
 * the matchup is the typical one, the middle of the ranges' lengths in order: one long opening or All-Star Break range
 * does not decide it. Null for custom periods with no ranges saved. `period` is settings.schedule.period; none stored
 * is the Monday week.
 */
export function matchupDays(period: unknown): number | null {
  const p = resolvePeriod(period);
  if (p.kind === "custom") {
    if (!p.ranges.length) return null;
    const days = p.ranges.map((r) => Math.round((Date.parse(r.endsOn) - Date.parse(r.startsOn)) / 86_400_000) + 1).sort((a, b) => a - b);
    return days[Math.floor(days.length / 2)];
  }
  return { daily: 1, semiweekly: 3.5, weekly: 7, biweekly: 14, monthly: 30 }[p.kind];
}
/**
 * A scoring period whose matchups are shorter than a week.
 * The standard innings minimum is sized for a week, so a league on one of these starts with none (standardIpMinimum).
 * `period` is settings.schedule.period; none stored is the Monday week.
 */
export function shortMatchupPeriod(period: unknown): boolean {
  if (period == null) return false;
  const days = matchupDays(period);
  return days != null && days < 7;
}
/**
 * The innings minimum a new league starts with (rules.ipMinimum): 20 a matchup where a head-to-head matchup of a week
 * or longer scores pitching rates, so a thin staff's ERA and WHIP lose; none in roto, points or a guillotine league,
 * and none where the scoring period is Daily or Semi-Weekly (shortMatchupPeriod: no staff throws 20 innings in a day).
 * This is the one statement of the standard: the setup wizard reads it with the period picked on its Season step.
 */
export const standardIpMinimum = (t: LeagueTypeChoice, format: string | null | undefined, period?: unknown): number =>
  isH2h(format) && pitchingMinimumsApply(format, t === "guillotine") && !shortMatchupPeriod(period) ? STANDARD_H2H_IP_MINIMUM : 0;

// ── FanRanked Standard's two scorings ─────────────────────

/** Standard Roto's season innings maximum: 1,400 innings count, with no minimum. capPitching enforces it. */
export const STANDARD_ROTO_IP_MAX = 1400;
/**
 * The two ways FanRanked Standard scores: Head-to-Head Categories, the default, and Roto. Both score
 * the same ten categories (DEFAULT_ROTO_CATS); Roto adds the season innings maximum (STANDARD_ROTO_IP_MAX).
 */
export type StandardFormat = "h2h_categories" | "roto_5x5";
/** A line under each standard scoring card in the setup wizard, and one line that explains them (outsideContest.ts). */
export interface StandardScoringNotes { explainer: string; byFormat: Record<StandardFormat, { line: string; eligible: boolean }> }
export const STANDARD_FORMATS: readonly StandardFormat[] = ["h2h_categories", "roto_5x5"];
/** Whether a league type's Standard comes two ways: every type whose standard is Head-to-Head Categories (dynasty, keeper, redraft). */
export const standardComesTwoWays = (t: LeagueTypeChoice): boolean => formatsForLeagueType(t)[0] === "h2h_categories";
/**
 * The formats a type's Standard may score by, its default first: H2H Categories or Roto where Standard comes two ways;
 * every format a guillotine or best ball league may use otherwise, as before.
 */
export const standardFormatsFor = (t: LeagueTypeChoice): readonly ScoringFormat[] => (standardComesTwoWays(t) ? STANDARD_FORMATS : formatsForLeagueType(t));
/**
 * The season innings maximum a new league starts with (rules.ipMax): Standard Roto's 1,400 in a roto league of a type
 * whose Standard comes two ways; none elsewhere (a guillotine league counts its innings per period).
 */
export const standardIpMax = (t: LeagueTypeChoice, format: string | null | undefined): number =>
  format === "roto_5x5" && standardComesTwoWays(t) ? STANDARD_ROTO_IP_MAX : 0;
/** The Scoring step's words where Standard comes two ways. */
export const STANDARD_SCORING_INTRO = `Standard comes two ways. Both score ${andList(DEFAULT_ROTO_CATS.map((c) => CATEGORY_LABEL[c] ?? c))}.`;
/** Each Standard scoring card: its name, how it plays for a league of this size, and its innings rule. */
export function standardScoringCards(teamCount: number): { key: StandardFormat; label: string; desc: string; innings: string }[] {
  return [
    { key: "h2h_categories", label: SCORING_LABEL.h2h_categories, desc: "A weekly matchup. Each category is a win, a loss or a tie.", innings: `At least ${STANDARD_H2H_IP_MINIMUM} innings a week, or ERA and WHIP lose.` },
    { key: "roto_5x5", label: "Roto", desc: `Season-long standings. Teams are ranked 1 to ${teamCount} in each category, and the points add up.`, innings: `A ${STANDARD_ROTO_IP_MAX.toLocaleString("en-US")}-inning maximum for the season, no minimum.` },
  ];
}

// ── Rosters ──────────────────────────────────────────────────────────────────

export type RosterPresetKey = "standard" | "yahoo" | "deep" | "best_ball";
/**
 * The best ball roster: 24 starters (C, 1B, 2B, 3B,
 * SS, IF, six OF, three UTIL and nine P) and a 16-player bench, 40 in all. Nobody can make a move, so there are no IL
 * or minors spots and the bench is the depth. The public rooms play it too (publicRooms.ts).
 */
export const BEST_BALL_SLOTS: Readonly<Record<string, number>> = Object.freeze({ C: 1, "1B": 1, "2B": 1, "3B": 1, SS: 1, IF: 1, OF: 6, UTIL: 3, P: 9, BN: 16 });
export const ROSTER_PRESETS: { key: RosterPresetKey; label: string; desc: string; slots: Record<string, number> }[] = [
  // The FanRanked Default: 18 starters with an IF spot and four OF, five bench and two IL. Its minors
  // spots follow the league type (STANDARD_MINORS_SPOTS, rosterPresetsFor).
  { key: "standard", label: "Default", desc: "One catcher, an infield spot, four outfielders, four SP, two RP, five bench and two IL spots.", slots: { C: 1, "1B": 1, "2B": 1, "3B": 1, SS: 1, IF: 1, OF: 4, UTIL: 1, SP: 4, RP: 2, P: 1, BN: 5, IL: 2 } },
  { key: "yahoo", label: "Yahoo Classic", desc: "The Yahoo default lineup: two UTIL and four P.", slots: { C: 1, "1B": 1, "2B": 1, "3B": 1, SS: 1, OF: 3, UTIL: 2, SP: 2, RP: 2, P: 4, BN: 5, IL: 2 } },
  { key: "deep", label: "Deep Dynasty", desc: "CI, MI and five OF for deep leagues.", slots: { C: 1, "1B": 1, "2B": 1, "3B": 1, SS: 1, CI: 1, MI: 1, OF: 5, UTIL: 2, SP: 5, RP: 3, P: 2, BN: 7, IL: 5, MiLB: 10 } },
  { key: "best_ball", label: "Best Ball", desc: "40 players: 24 starters and a 16-player bench. Nobody can make a move, so the bench is the depth.", slots: { ...BEST_BALL_SLOTS } },
];
/**
 * Minors spots on the FanRanked Default roster by league type: ten in dynasty, five in keeper, and
 * none in a one-season league (redraft, guillotine, best ball), whose rosters go back to the pool every year. A
 * contract league is a dynasty league (storedLeagueType), so it has dynasty's ten.
 */
export const STANDARD_MINORS_SPOTS: Readonly<Record<LeagueTypeChoice, number>> = Object.freeze({ dynasty: 10, keeper: 5, redraft: 0, guillotine: 0, best_ball: 0, contract: 10 });
/**
 * The roster shapes the setup wizard offers a league type, its standard first: a best ball league only its own, and no Deep Dynasty for a one-season guillotine league (W083).
 */
export function rosterPresetsFor(t: LeagueTypeChoice): typeof ROSTER_PRESETS {
  return (ROSTER_PRESETS_BY_TYPE[t] ??= draftAndHoldType(t) ? ROSTER_PRESETS.filter((p) => p.key === "best_ball") : ROSTER_PRESETS
    .filter((p) => p.key !== "best_ball" && !(p.key === "deep" && t === "guillotine"))
    .map((p) => (p.key === "standard" && STANDARD_MINORS_SPOTS[t] ? withMinorsSpots(p, STANDARD_MINORS_SPOTS[t]) : p)));
}
/** Each type's shapes, built once: the wizard reads them on every change. Callers copy the slots they keep. */
const ROSTER_PRESETS_BY_TYPE: Partial<Record<LeagueTypeChoice, typeof ROSTER_PRESETS>> = {};
/** The FanRanked Default with a type's minors spots: "..., five bench, two IL and 10 minors spots." */
const withMinorsSpots = (p: (typeof ROSTER_PRESETS)[number], minors: number) =>
  ({ ...p, desc: p.desc.replace(/ and two IL spots\.$/, `, two IL and ${minors} minors spots.`), slots: { ...p.slots, MiLB: minors } });
/** A league type's roster preset by key (rosterPresetsFor), or undefined when the type does not offer it. */
export const rosterPresetFor = (t: LeagueTypeChoice, key: string) => rosterPresetsFor(t).find((p) => p.key === key);
/**
 * A league type's standard roster, a fresh copy: the first shape rosterPresetsFor offers it. The wizard starts on it
 * (standardSetup), and a league made from a plain template stores it, so every new full-season league has a roster shape.
 */
export const standardRosterSlots = (t: LeagueTypeChoice): Record<string, number> => ({ ...rosterPresetsFor(t)[0].slots });
/** Setup and League Settings slot keys (settings.roster.slots). IL60 is the 60-day IL spot, IR60 in the slot vocabulary. */
/** RES is the Reserve spot: any player, never scored, off the active roster by default. */
export const SLOT_ORDER = ["C", "1B", "2B", "3B", "SS", "CI", "MI", "IF", "LF", "CF", "RF", "OF", "DH", "UTIL", "SP", "RP", "P", "BN", "IL", "IL60", "NA", "TAXI", "MiLB", "RES"];
const RESERVE = new Set(["IL", "IL60", "NA", "TAXI", "MiLB", "RES"]);
/**
 * The Rosters step's slot counts as columns: hitters down one column, pitchers down the other,
 * bench and reserve spots under the pitchers. Each keeps SLOT_ORDER.
 */
export const SLOT_COLUMNS = {
  hitters: SLOT_ORDER.filter((k) => !isPitcherSlot(k) && k !== "BN" && !RESERVE.has(k)),
  pitchers: SLOT_ORDER.filter((k) => isPitcherSlot(k)),
  reserves: SLOT_ORDER.filter((k) => k === "BN" || RESERVE.has(k)),
};
/** A custom slot whose every eligible position is a pitching slot counts with the pitchers; any other starts with the hitters. */
export const customSlotIsPitching = (c: Pick<CustomSlot, "eligible">): boolean => c.eligible.length > 0 && c.eligible.every((e) => isPitcherSlot(e));
const customSpots = (custom: readonly CustomSlot[]) => custom.reduce((n, c) => n + Math.max(0, Number(c.count) || 0), 0);
/**
 * How many spots each column holds. Custom slots
 * land in Hitters or Pitchers by the positions that fit them.
 */
export function slotColumnTotals(slots: Record<string, number> | null | undefined, custom: readonly CustomSlot[] = []): { hitters: number; pitchers: number; reserves: number } {
  const sum = (keys: readonly string[]) => keys.reduce((n, k) => n + Math.max(0, Number(slots?.[k]) || 0), 0);
  const pitching = custom.filter(customSlotIsPitching);
  return { hitters: sum(SLOT_COLUMNS.hitters) + customSpots(custom.filter((c) => !customSlotIsPitching(c))), pitchers: sum(SLOT_COLUMNS.pitchers) + customSpots(pitching), reserves: sum(SLOT_COLUMNS.reserves) };
}

/** The info tip each bench and reserve slot carries on the Rosters step: who fits it. */
export const SLOT_HELP: Readonly<Record<string, SettingsHelpKey>> = { BN: "slotBench", IL: "slotIl", IL60: "slotIl60", NA: "slotNa", TAXI: "slotTaxi", MiLB: "slotMinors", RES: "slotReserve" };
/**
 * The reserve spots by their setup names (W087 R4 to R8), the same as their tips' labels: "IL Spots", "Minors Spots".
 * Each holds a player off the active roster, so each is named as a kind of spot, never "Injured List" or "Taxi Squad".
 */
export const RESERVE_SPOT_NAMES: Readonly<Record<string, string>> = { IL: "IL Spots", IL60: "60-Day IL Spots", NA: "NA Spots", TAXI: "Taxi Spots", MiLB: "Minors Spots", RES: "Reserve Spots" };
/** A slot's long name ("Catcher", "Corner Infield (1B or 3B)", "IL Spots"); setup's IL and IL60 are the slot vocabulary's IR and IR60. */
export const slotName = (k: string): string => RESERVE_SPOT_NAMES[k] ?? SLOT_LABELS[k as BuiltinSlotKey] ?? k;
/** A slot count's name ("Catcher spots", "IL Spots"), never "IL Spots spots". */
export const slotCountName = (k: string): string => RESERVE_SPOT_NAMES[k] ?? `${slotName(k)} spots`;
/** "C, 1B, 2B, 3B, SS, 3 OF, UTIL, 4 SP, 2 RP, P, 5 BN, 2 IL, 5 MiLB", custom slots by their labels after the built-in starters. */
export function slotLine(slots: Record<string, number> | null | undefined, custom: readonly CustomSlot[] = []): string {
  const one = (n: number, label: string) => (n > 1 ? `${n} ${label}` : label);
  const list = (keys: readonly string[]) => keys.filter((k) => Number(slots?.[k]) > 0).map((k) => one(Number(slots![k]), k));
  const own = custom.filter((c) => c.count > 0).map((c) => one(c.count, c.label));
  const starters = SLOT_ORDER.filter((k) => k !== "BN" && !RESERVE.has(k));
  return [...list(starters), ...own, ...list(SLOT_ORDER.filter((k) => !starters.includes(k)))].join(", ");
}
/** The preset whose slots a roster matches exactly, looked up in `presets` (every preset unless a league type's own list is given), else null. */
export function rosterPresetOf(slots: Record<string, number> | null | undefined, presets: readonly { key: RosterPresetKey; slots: Record<string, number> }[] = ROSTER_PRESETS): RosterPresetKey | null {
  for (const p of presets) {
    const keys = new Set([...Object.keys(p.slots), ...Object.keys(slots ?? {})]);
    if ([...keys].every((k) => (Number(p.slots[k]) || 0) === (Number(slots?.[k]) || 0))) return p.key;
  }
  return null;
}

// ── Roster deadline (Yahoo's three modes) ────────────────────────────────────

export type RosterDeadlineKey = "daily_today" | "daily_tomorrow" | "weekly";
/** A roster deadline card. `moves` says when a pickup lands, the one statement of it; the card's `desc` ends with it. */
export interface RosterDeadlineCard { key: RosterDeadlineKey; label: string; desc: string; moves: string }
const deadlineCard = (key: RosterDeadlineKey, label: string, lineups: string, moves: string): RosterDeadlineCard => ({ key, label, desc: `${lineups} ${moves}`, moves });
export const ROSTER_DEADLINES: RosterDeadlineCard[] = [
  deadlineCard("daily_today", "Daily, Today", "Lineups set per game day.", "A pickup counts before the player's game."),
  deadlineCard("daily_tomorrow", "Daily, Tomorrow", "Lineups set per game day.", "A pickup lands on tomorrow's roster."),
  deadlineCard("weekly", "Weekly", "The lineup set before the week's first game holds all week.", "Moves land the following week."),
];
export function rosterDeadlineSections(key: RosterDeadlineKey): { lineups: { cadence: "daily" | "weekly"; lock: string }; addEffective: "same_day" | "next_day" } {
  return { lineups: { cadence: key === "weekly" ? "weekly" : "daily", lock: "first_pitch" }, addEffective: key === "daily_tomorrow" ? "next_day" : "same_day" };
}
export function rosterDeadlineOf(cadence: string | undefined, addEffective: string | undefined): RosterDeadlineKey {
  if (cadence === "weekly" || cadence === "period") return "weekly";
  return addEffective === "next_day" ? "daily_tomorrow" : "daily_today";
}

// ── Transactions ─────────────────────────────────────────────────────────────

/** The window trade card's name for its hours: "24-Hour Window". */
export const windowTitle = (hours: number): string => `${hours}-Hour Window`;
/** The FAAB waiver card's name for its budget: "FAAB, $100", "FAAB, $1,000". */
export const faabTitle = (budget: number): string => `FAAB, ${fmtMoney(budget)}`;

export type WaiverPresetKey = "faab" | "rolling" | "reverse_standings" | "continual";
/**
 * Each waiver card's standard waivers section. What a card says is written from the answers, so the cards carry no fixed text.
 */
export const WAIVER_PRESETS: { key: WaiverPresetKey; label: string; waivers: Record<string, unknown>; faab?: { budget: number } }[] = [
  // Free agents add at once in the priority claim modes: only a player on waivers waits for the run.
  // FAAB claims every free agent at the run:
  // a FAAB league expects a bid on everyone. Leagues made before keep their own setting.
  { key: "faab", label: faabTitle(FAAB_BUDGET_DEFAULT), waivers: { mode: "faab", freeAgents: "claim", runTime: DEFAULT_RUN_TIME, postDropDays: 2, minBid: 0 }, faab: { budget: FAAB_BUDGET_DEFAULT } },
  { key: "rolling", label: "Rolling Priority", waivers: { mode: "rolling", freeAgents: "instant", runTime: DEFAULT_RUN_TIME, postDropDays: 2 } },
  { key: "reverse_standings", label: "Reverse Standings", waivers: { mode: "reverse_standings", freeAgents: "instant", runTime: DEFAULT_RUN_TIME, postDropDays: 2 } },
  { key: "continual", label: "First Come, First Served", waivers: { mode: "continual", freeAgents: "instant", postDropDays: 0 } },
];
/** The post-drop hold a waiver card brings: 2 days with claims, none for First Come. */
export const waiverPresetPostDropDays = (k: WaiverPresetKey): number => Number(WAIVER_PRESETS.find((p) => p.key === k)?.waivers.postDropDays ?? 0);
/** How many players a new keeper league keeps by standard. */
export const STANDARD_KEEPER_COUNT = 5;
/**
 * Keepers per team a league type starts on: a keeper league's STANDARD_KEEPER_COUNT, and 0 in a dynasty league, which
 * keeps every player.
 */
export const standardKeeperCount = (leagueType: string): number => (leagueType === "dynasty" ? 0 : STANDARD_KEEPER_COUNT);
/**
 * What a standard keeper costs: the pick in the round he was drafted, one round earlier for each
 * season he was already kept, and a 15th-round pick for a waiver or free-agent pickup. The rest is the keeper engine's
 * default (keeperCost.ts): a player whose cost would pass the first round can't be kept, and two keepers in the same
 * round take the next earlier open round. Each keeper takes that pick, so the draft fills the other spots.
 */
export const STANDARD_KEEPER_PICK_COST = Object.freeze({ model: "draft_round", escalation: 1, undrafted: Object.freeze({ kind: "fixed", round: 15 }) });
/**
 * The keeper cost a standard keeper league is sent (settings.keepers): the pick cost beside a snake draft, and free
 * keepers beside an auction, which has no rounds to cost (keeperDraftProblem).
 */
export function standardKeeperCost(draft: DraftKind | null): { costType: "pick"; cost: { model: string; escalation: number; undrafted: { kind: string; round: number } } } | { costType: "none" } {
  return draft === "auction" ? { costType: "none" } : { costType: "pick", cost: { ...STANDARD_KEEPER_PICK_COST, undrafted: { ...STANDARD_KEEPER_PICK_COST.undrafted } } };
}
export type TradePresetKey = "window" | "commissioner" | "vote" | "none";
/**
 * Each trade card's standard trades section, built from the review constants (transactions.ts); tradesOf spreads it
 * and overrides only the answered fields. The names are the review's own (REVIEW_MODE_LABELS, in Title Case); what a
 * card says is written from the answers (reviewPolicySummary), so the cards carry no fixed text.
 */
export const TRADE_PRESETS: { key: TradePresetKey; label: string; trades: Record<string, unknown> }[] = [
  { key: "window", label: windowTitle(STANDARD_REVIEW_HOURS.window), trades: { ...NEW_LEAGUE_REVIEW } },
  { key: "commissioner", label: titleCase(REVIEW_MODE_LABELS.commissioner), trades: { review: "commissioner", reviewHours: STANDARD_REVIEW_HOURS.commissioner } },
  { key: "vote", label: titleCase(REVIEW_MODE_LABELS.vote), trades: { review: "vote", votesToVeto: DEFAULT_REVIEW_POLICY.votesToVeto, windowHours: STANDARD_REVIEW_HOURS.vote } },
  { key: "none", label: titleCase(REVIEW_MODE_LABELS.none), trades: { review: "none" } },
];

// ── Draft plan (created after the league, in a second request) ───────────────

export type DraftPlanKey = "slow_snake" | "live_snake" | "auction" | "manual" | "later";
export const DRAFT_PLANS: { key: DraftPlanKey; label: string; desc: string }[] = [
  { key: "slow_snake", label: "Slow Snake", desc: "Hours per pick over days or weeks. The clock pauses each day." },
  { key: "live_snake", label: "Live Snake", desc: "Everyone at once, minutes per pick." },
  { key: "auction", label: "Live Auction", desc: "Everyone at once. Teams nominate players and bid." },
  { key: "manual", label: "I Will Enter Rosters Myself", desc: "No draft here. Fill each team from the Edit a Roster tool, then open the season." },
  { key: "later", label: "Decide Later", desc: "Schedule the draft from the League tab when the league is full." },
];
export interface DraftPlan {
  key: DraftPlanKey;
  rounds: number;
  /** ISO time or null for "open the room by hand". */
  startsAt: string | null;
  randomize: boolean;
  clockMinutes: number;
  clockHours: number;
  overnight: boolean;
  thirdRoundReversal: boolean;
  /** Reversal at Any Round: the round the order repeats at, null for none. Unset (a plan saved before it) reads thirdRoundReversal. */
  reversalRound?: number | null;
  /** Skip the Pick When the Clock Expires: a snake draft's missed clock leaves the pick owed instead of autopicking. */
  skipOnExpiry?: boolean;
  /** Equal Roster Size After the Draft: a snake startup draft ends with one player per round on every team. */
  equalRosters?: boolean;
  /** Auto-Draft After Missed Picks, a snake draft: Never or a count. Unset is the standard, which stores nothing. */
  autopilot?: AutopilotChoice;
  /** Pick at Once for Managers Not in the Room, a live snake draft that does not skip picks. Unset is off. */
  pickForAbsent?: boolean;
  budget: number;
  minBid: number;
  /**
   * An auction held in person: the room opens no lot and runs no clock, and the commissioner enters
   * each player's team and winning bid. Sent as an offline auction; unset is an online auction.
   */
  inPerson?: boolean;
  /** Advanced (draft room parity, Sep 26 2026): all optional, so a plan saved before them still reads. */
  order?: "snake" | "linear";
  /** Early rounds on their own clock: rounds 1..throughRound use `clock` (hours slow, minutes live). */
  roundClock?: { throughRound: number; clock: number } | null;
  /** Slow drafts: the daily pause window, HH:MM in `timezone`. */
  pauseFrom?: string;
  pauseTo?: string;
  timezone?: string;
  /** Slow snake drafts: whole weekdays the clock never runs, 0 = Sunday. */
  daysOff?: number[];
  /** Unset = STANDARD_AUCTION_BIDDING (open). */
  bidding?: AuctionBidding;
  increment?: number;
  /** The live auction's clocks in seconds (W006: a wizard auction is live). Unset = AUCTION_CLOCKS.live. */
  nominationClockSeconds?: number;
  bidClockSeconds?: number;
  /** Seconds a late price change puts the bid clock back to. Unset = AUCTION_BID_TOP_UP_SECONDS. */
  bidTopUpSeconds?: number;
  /**
   * Separate MLB and MiLB drafts: the draft leaves out every minors-eligible player, and a second
   * MiLB draft of just those players fills the minors spots. Only sent when the roster has minors spots.
   */
  splitMinors?: boolean;
  /** The MiLB draft's rounds; unset = one per minors spot. */
  minorsRounds?: number | null;
  /**
   * The MiLB draft's own style: a slow or live snake draft, or a live auction on a budget of its own.
   * Unset = a snake draft on the startup draft's style and clock (a slow one beside an auction), as before.
   */
  minors?: MinorsDraftPlan | null;
}
export type MinorsDraftKey = "slow_snake" | "live_snake" | "auction";
export const MINORS_DRAFT_PLANS: { key: MinorsDraftKey; label: string }[] = [
  { key: "slow_snake", label: "Slow Snake" },
  { key: "live_snake", label: "Live Snake" },
  { key: "auction", label: "Live Auction" },
];
/** Unset fields read from the plan: the clocks from the startup draft's, the budget $50 (MILB_AUCTION_BUDGET), the minimum bid $1. */
export interface MinorsDraftPlan { key: MinorsDraftKey; clockHours?: number; clockMinutes?: number; budget?: number; minBid?: number }
/** The MiLB draft's style with every default filled in. */
export function minorsPlanOf(plan: Pick<DraftPlan, "key" | "clockHours" | "clockMinutes" | "minors">): Required<MinorsDraftPlan> {
  const m = plan.minors ?? null;
  const key: MinorsDraftKey = m?.key ?? (plan.key === "live_snake" ? "live_snake" : "slow_snake");
  return { key, clockHours: m?.clockHours ?? plan.clockHours, clockMinutes: m?.clockMinutes ?? plan.clockMinutes, budget: m?.budget ?? MILB_AUCTION_BUDGET, minBid: m?.minBid ?? 1 };
}
/** The plan's MiLB draft style with one change; the first change pins the type the form showed. */
export function withMinorsPlan(plan: Pick<DraftPlan, "key" | "clockHours" | "clockMinutes" | "minors">, patch: Partial<MinorsDraftPlan>): MinorsDraftPlan {
  return { ...(plan.minors ?? { key: minorsPlanOf(plan).key }), ...patch };
}
/** The large league's auction start: a league of more than `teamsOver` teams starts at `budget` (defaultAuctionBudget);
 *  a smaller one starts at STANDARD_AUCTION_BUDGET (auction.ts). */
export const LARGE_LEAGUE_AUCTION = { teamsOver: 12, budget: 1000 } as const;
/**
 * The auction budget a new league starts with: $1,000 for more than 12 teams, where a deeper
 * pool puts most of the bench at the $1 minimum on $260; the classic $260 otherwise. Always editable.
 */
export const defaultAuctionBudget = (teamCount: number) => (Number(teamCount) > LARGE_LEAGUE_AUCTION.teamsOver ? LARGE_LEAGUE_AUCTION.budget : STANDARD_AUCTION_BUDGET);
/** Plans that create a draft room: every plan but "manual" (rosters entered by hand) and "later" (draft set up later). */
export const draftMakesRoom = (key: DraftPlanKey) => key !== "manual" && key !== "later";
/** The last round a clock by round may cover: one short of the draft, so at least one round uses the main clock. */
export const roundClockThroughMax = (rounds: number) => Math.max(1, rounds - 1);
/** A snake plan's clock by round when it applies (rounds 1 to throughRound, short of the last round, a clock set), else null. */
export function activeRoundClock(plan: Pick<DraftPlan, "key" | "rounds" | "roundClock">): { throughRound: number; clock: number } | null {
  const rc = plan.roundClock;
  return plan.key !== "auction" && rc && rc.throughRound >= 1 && rc.throughRound < plan.rounds && rc.clock > 0 ? rc : null;
}
/** The draft rounds a roster calls for: one per draftable spot (23 before the roster has any), never past the rounds limit. */
export function roundsForRoster(slots: Record<string, number> | null | undefined, custom: readonly CustomSlot[] = []): number {
  return Math.min(DRAFT_ROUNDS_MAX, draftableCount(slots, custom) || 23);
}
/**
 * A saved league's startup draft rounds (DS8): one per draftable spot of its roster and custom spots, as the create
 * wizard sets them. The Draft tab's Schedule form starts there, and so does the server when a request sends no rounds.
 */
export function leagueStartupRounds(settings: unknown): number {
  return roundsForRoster(leagueRosterSlotsOf(settings) as Record<string, number> | null, normalizeCustomSlots(fieldAt(settings, "roster", "customSlots") ?? fieldAt(settings, "customSlots")));
}
/** The most teams a standard live draft takes: a bigger league drafts slow, since a live room that size runs for hours. */
export const LIVE_DRAFT_TEAMS_MAX = 16;
/**
 * The standard draft for a league type and size: a redraft-like league of at most LIVE_DRAFT_TEAMS_MAX teams drafts
 * live, every other league slow. A contract league starts with the live auction, the one draft it can run
 * (keeperSalaryCap.keeperDraftProblem).
 */
export function standardDraftKey(leagueType: LeagueTypeChoice, teamCount: number): "live_snake" | "slow_snake" | "auction" {
  if (contractType(leagueType)) return "auction";
  return storedLeagueType(leagueType) === "redraft" && teamCount <= LIVE_DRAFT_TEAMS_MAX ? "live_snake" : "slow_snake";
}
/** Whether a league type's standard draft runs separate MLB and MiLB drafts: a dynasty startup does, a contract league's with it. */
export const standardSplitMinors = (leagueType: LeagueTypeChoice): boolean => storedLeagueType(leagueType) === "dynasty";
export function defaultDraftPlan(leagueType: LeagueTypeChoice, slots: Record<string, number> | null | undefined, teamCount = 12): DraftPlan {
  // The split needs minors spots to fill (mlbOnlyProblem), so a roster without any drafts once.
  const splitMinors = standardSplitMinors(leagueType) && minorsSpotCount({ roster: { slots: slots ?? {} } }) > 0;
  return { key: standardDraftKey(leagueType, teamCount), rounds: roundsForRoster(slots), startsAt: null, randomize: true, clockMinutes: 2, clockHours: 8, overnight: true, thirdRoundReversal: false, budget: STANDARD_AUCTION_BUDGET, minBid: 1, splitMinors };
}
/** A plan's reversal round: its own, else the third round when a plan saved before it has the old switch on. */
export function planReversalRound(plan: Pick<DraftPlan, "reversalRound" | "thirdRoundReversal">): number | null {
  return plan.reversalRound !== undefined ? plan.reversalRound : plan.thirdRoundReversal ? THIRD_ROUND : null;
}
/** A draft's kind as the keeper rules and the Keeper Preview see it: an auction, or a snake (linear included). */
export type DraftKind = "auction" | "snake";
/** Auction or snake from a draft request body (what POST /api/hosted/leagues/:id/drafts takes), or null when no draft is made. */
export function draftKindOf(req: { format?: unknown } | null | undefined): DraftKind | null {
  if (!req) return null;
  return req.format === "auction" ? "auction" : "snake";
}
/** A wizard auction's clocks: the plan's own, else the standard live ones. */
export function auctionClocksOf(plan: Pick<DraftPlan, "nominationClockSeconds" | "bidClockSeconds">): { nominationClockSeconds: number; bidClockSeconds: number } {
  return {
    nominationClockSeconds: plan.nominationClockSeconds ?? AUCTION_CLOCKS.live.nominationClockSeconds,
    bidClockSeconds: plan.bidClockSeconds ?? AUCTION_CLOCKS.live.bidClockSeconds,
  };
}
/** A wizard auction's bid top-up in seconds: the plan's own, else the standard. */
export function auctionTopUpOf(plan: Pick<DraftPlan, "bidTopUpSeconds">): number {
  return plan.bidTopUpSeconds ?? AUCTION_BID_TOP_UP_SECONDS;
}
/**
 * A startup draft's setup as plain values, from the wizard's draft request (draftRequestOf: what POST
 * /api/hosted/leagues/:id/drafts takes) or a hosted_drafts row (its options and MLB-only flag in pool_filter).
 */
export interface StartupSetup {
  format: string;
  mode: string;
  rounds: number;
  thirdRoundReversal: boolean;
  options: { order?: unknown; reversalRound?: unknown; skipOnExpiry?: unknown; equalRosters?: unknown } | null;
  mlbOnly: boolean;
}
/** A draft request body or a hosted_drafts row (with `poolFilter`, or its options and mlbOnly read out) as a StartupSetup; null for nothing. */
export function startupSetupOf(d: any): StartupSetup | null {
  if (!d || typeof d !== "object") return null;
  const options = d.options ?? d.poolFilter?.options ?? null;
  return {
    format: d.format === "auction" ? "auction" : "snake",
    mode: String(d.mode ?? "slow"),
    rounds: Number(d.rounds) || 0,
    thirdRoundReversal: d.thirdRoundReversal === true,
    options: options && typeof options === "object" ? options : null,
    mlbOnly: (d.mlbOnly ?? d.poolFilter?.mlbOnly) === true,
  };
}
/** A slow draft's nightly pause in minutes of the day, where the plan sleeps; a live draft has none. */
const overnightPauseOf = (plan: DraftPlan, mode: string): { pauseStartMinutes: number | null; pauseEndMinutes: number | null } =>
  mode === "slow" && plan.overnight
    ? { pauseStartMinutes: hhmmToMinutes(plan.pauseFrom ?? "") ?? DEFAULT_SLEEP.start, pauseEndMinutes: hhmmToMinutes(plan.pauseTo ?? "") ?? DEFAULT_SLEEP.end }
    : { pauseStartMinutes: null, pauseEndMinutes: null };

/** The body POST /api/hosted/leagues/:id/drafts expects for a plan. Null when no draft is created. */
export function draftRequestOf(plan: DraftPlan): Record<string, unknown> | null {
  if (!draftMakesRoom(plan.key)) return null;
  // Held in person: an offline auction with the budget and minimum bid as its rules, no start time and no clocks.
  if (plan.key === "auction" && plan.inPerson) {
    return {
      mode: "offline", type: "startup", rounds: plan.rounds, format: "auction", thirdRoundReversal: false, randomizeOrder: plan.randomize, scheduledAt: null,
      auction: { budget: plan.budget, minBid: plan.minBid },
      ...(plan.timezone ? { timezone: plan.timezone } : {}),
      ...(plan.splitMinors ? { mlbOnly: true } : {}),
    };
  }
  // Only a slow snake draft runs slow: an auction from the wizard is a live auction.
  const mode = plan.key === "slow_snake" ? "slow" : "live";
  const format = plan.key === "auction" ? "auction" : "snake";
  const linear = format === "snake" && plan.order === "linear";
  const unit = mode === "slow" ? 3600 : 60;
  const rc = activeRoundClock(plan);
  const days = mode === "slow" && format === "snake" ? Array.from(new Set((plan.daysOff ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))).sort((a, b) => a - b) : [];
  const options: Record<string, unknown> = {};
  if (linear) options.order = "linear";
  const reversal = storedReversal(format === "snake" && !linear ? planReversalRound(plan) : null);
  if (reversal.reversalRound != null) options.reversalRound = reversal.reversalRound;
  if (format === "snake" && plan.skipOnExpiry) options.skipOnExpiry = true;
  if (format === "snake" && plan.equalRosters) options.equalRosters = true;
  // The two missed-clock choices ride only where the draft offers them and only off the standard, as
  // Schedule the Draft sends them (draftMath.ts autopilotOptionsFor; Pick at Once never goes with a skipped pick).
  if (autopilotOffered({ mode }, format === "auction")) {
    const chosen = autopilotOptionsFor(plan.autopilot ?? "standard");
    if (chosen.autopilotAfterMisses != null) options.autopilotAfterMisses = chosen.autopilotAfterMisses;
    if (chosen.autopilotNever) options.autopilotNever = true;
  }
  if (pickForAbsentOffered({ mode }, format === "auction") && plan.pickForAbsent && !plan.skipOnExpiry) options.pickForAbsent = true;
  if (rc) options.roundClocks = [{ throughRound: rc.throughRound, seconds: rc.clock * unit }];
  if (days.length) options.pauseDays = days;
  const out: Record<string, unknown> = {
    mode, type: "startup", rounds: plan.rounds, format,
    // An auction's pick clock is its bid clock, as the server saves it.
    pickClockSeconds: format === "auction" ? auctionClocksOf(plan).bidClockSeconds : mode === "slow" ? plan.clockHours * 3600 : plan.clockMinutes * 60,
    ...overnightPauseOf(plan, mode),
    thirdRoundReversal: reversal.thirdRoundReversal,
    randomizeOrder: plan.randomize,
    scheduledAt: plan.startsAt,
    auction: format === "auction" ? {
      budget: plan.budget, minBid: plan.minBid, ...auctionClocksOf(plan),
      ...(auctionTopUpOf(plan) !== AUCTION_BID_TOP_UP_SECONDS ? { bidTopUpSeconds: auctionTopUpOf(plan) } : {}),
      ...(plan.bidding && plan.bidding !== STANDARD_AUCTION_BIDDING ? { bidding: plan.bidding } : {}), ...(plan.increment && plan.increment > 0 && plan.increment !== 1 ? { increment: plan.increment } : {}),
    } : undefined,
  };
  if (plan.timezone) out.timezone = plan.timezone;
  if (Object.keys(options).length) out.options = options;
  if (plan.splitMinors) out.mlbOnly = true;
  return out;
}
/** The MiLB draft's rounds for a plan: the rounds picked, else one per minors spot. */
export const minorsRoundsOf = (plan: Pick<DraftPlan, "minorsRounds">, minorsSpots: number): number =>
  plan.minorsRounds != null && plan.minorsRounds > 0 ? plan.minorsRounds : minorsSpots;
/**
 * The MiLB draft's request body beside an MLB-only startup draft, or null when the plan makes no
 * draft, is not split, or the roster has no minors spots. Its style is the plan's MiLB draft type:
 * a slow or live snake draft, or a live auction on its own budget; unset, a snake draft on the startup draft's style and
 * clock. Opened by hand once the startup draft is done; the server gives it the startup draft's order.
 */
export function minorsDraftRequestOf(plan: DraftPlan, minorsSpots: number): Record<string, unknown> | null {
  const main = draftRequestOf(plan);
  if (!main || !plan.splitMinors || minorsSpots <= 0) return null;
  const m = minorsPlanOf(plan);
  const auction = m.key === "auction";
  // A MiLB auction is live on the standard clocks; the wizard has no MiLB clock fields.
  const mode = m.key === "slow_snake" ? "slow" : "live";
  // A snake MiLB draft keeps the startup snake draft's order kind, and its days off when both run slow; a clock by
  // round and a reversal round do not carry over (the rounds differ), and nothing carries from a startup auction. The
  // missed-clock choices are the startup draft's own (the MiLB draft may run on another clock): it keeps the standard.
  const { roundClocks: _early, reversalRound: _reversal, skipOnExpiry: _skip, equalRosters: _equal, autopilotAfterMisses: _misses, autopilotNever: _never, pickForAbsent: _absent, pauseDays, ...rest } = (main.options ?? {}) as Record<string, unknown>;
  const options: Record<string, unknown> = auction ? {} : { ...rest, ...(mode === "slow" && main.mode === "slow" && pauseDays ? { pauseDays } : {}) };
  const out: Record<string, unknown> = {
    mode, type: "reserve", format: auction ? "auction" : "snake", rounds: minorsRoundsOf(plan, minorsSpots),
    // An auction's pick clock is its bid clock (the server sets it); a snake MiLB draft reads its own clock, else the plan's.
    pickClockSeconds: auction ? AUCTION_CLOCKS.live.bidClockSeconds : mode === "slow" ? m.clockHours * 3600 : m.clockMinutes * 60,
    ...overnightPauseOf(plan, mode),
    thirdRoundReversal: false,
    randomizeOrder: plan.randomize,
    scheduledAt: null,
  };
  if (auction) out.auction = { budget: m.budget, minBid: m.minBid, ...AUCTION_CLOCKS.live };
  if (plan.timezone) out.timezone = plan.timezone;
  if (Object.keys(options).length) out.options = options;
  return out;
}

// ── Season ───────────────────────────────────────────────────────────────────

export interface PlayoffsSection { teams: number; weeksPerRound: number; reseed: boolean; consolation: boolean; divisionWinnersFirst: boolean; /** What settles a tied playoff matchup, in order; unset, the higher seed (standings.ts MATCHUP_TIEBREAKERS). */ tiebreakers?: string[]; /** Weeks per round, round 1 first; unset rounds use weeksPerRound. */ roundWeeks?: number[]; /** Side brackets. */ toiletBowl?: boolean; placement?: PlacementMode }
/** The standard bracket's side options: reseeded each round, no consolation bracket, seeds by record. */
export const STANDARD_PLAYOFF_SIDES = { reseed: true, consolation: false, divisionWinnersFirst: false } as const;
export function defaultPlayoffs(teamCount: number, format: ScoringFormat): PlayoffsSection {
  const teams = !isH2h(format) ? 0 : teamCount >= 12 ? 6 : teamCount >= 8 ? 4 : 2;
  return { teams, weeksPerRound: 1, ...STANDARD_PLAYOFF_SIDES };
}
// ── The payload the create route accepts ─────────────────────────────────────

/**
 * The settings sections a setup may send. `guillotine` carries only a guillotine league's Innings per Week; the league
 * type turns a guillotine on. `legality` carries only Allow Illegal Moves and `season` only the two offseason switches
 *: League Settings saves those through their own routes, and the create route runs the same owners'
 * checks on them (server/hosted/leagueSetup.ts settingsFromSetup).
 */
export const SETUP_SECTIONS = ["scoring", "roster", "rules", "waivers", "faab", "trades", "keepers", "playoffs", "divisions", "tiebreakers", "calendar", "draft", "dues", "cap", "pool", "schedule", "membership", "autoStart", "guillotine", "legality", "season"] as const;
export type SetupSection = (typeof SETUP_SECTIONS)[number];
export type RostersPlan = "draft" | "manual" | "later";
/**
 * How a league fills its rosters, as the setup checklist reads it (CRE-13): the plan the wizard saved, else a draft.
 * A league brought over from a host whose teams already hold players is not a hand-entered league ready to open
 * (F3, Dec 3 2026: one press opened an imported league's season in December); its next step is carryOverStepOf's. Pure.
 */
export function rostersPlanOf(settings: unknown): RostersPlan {
  const saved = fieldAt(settings, "setup", "rosters");
  return saved === "manual" || saved === "later" || saved === "draft" ? saved : "draft";
}

/**
 * What a league brought over from a host (Fantrax, Yahoo, ESPN, CBS, a connection: settings.importedFrom) does next
 * when its teams already hold players (F3, Dec 3 2026), by league type: a dynasty league keeps every player and may
 * hold a rookie draft (`rookie_draft`, which it may skip); a keeper league's managers declare keepers by the deadline
 * and then the league drafts (`keepers_then_draft`); a redraft or best ball league drafts (`draft`). Null for every
 * other league (made here, empty teams, or a commissioner who chose to enter rosters by hand), which keeps
 * rostersPlanOf's rows. The checklist, the created email, the draft nudges, the join page and the keeper deadline
 * all read it. Pure.
 */
export type CarryOverStep = "rookie_draft" | "keepers_then_draft" | "draft";
export function carryOverStepOf(league: { leagueType?: string | null; settings?: unknown }, teamsHoldPlayers: boolean): CarryOverStep | null {
  const s = league.settings;
  if (!fieldAt(s, "importedFrom") || !teamsHoldPlayers || fieldAt(s, "setup", "rosters") === "manual") return null;
  return league.leagueType === "dynasty" ? "rookie_draft" : league.leagueType === "keeper" ? "keepers_then_draft" : "draft";
}
/**
 * The same next step for a league that rolled over here (settings.history.lastRollover) and kept its players: the season it rolled into has no draft yet, and last season's draft is not this one's. A league that keeps
 * every player (dynasty, contracts) may hold a rookie draft and opens its season on the rosters it holds; a keeper
 * league declares keepers, then drafts (keeperRules.rolloverRosterRule decides). Null for a redraft league, whose
 * rosters went back to the pool, for empty teams and for hand-entered rosters (the checklist's own rows serve those).
 */
export function rolledOverStepOf(league: { kind?: string | null; leagueType?: string | null; settings?: unknown }, teamsHoldPlayers: boolean): CarryOverStep | null {
  const s = league.settings;
  if (!fieldAt(s, "history", "lastRollover") || !teamsHoldPlayers || fieldAt(s, "setup", "rosters") === "manual") return null;
  const rule = rolloverRosterRule(league);
  return rule === "keeper_cut" ? "keepers_then_draft" : rule === "keep_all" ? "rookie_draft" : null;
}
/** A carry-over step read back from a stored notice. */
export const isCarryOverStep = (v: unknown): v is CarryOverStep => v === "rookie_draft" || v === "keepers_then_draft" || v === "draft";
/** The carry-over step's checklist row label. */
export const CARRY_OVER_STEP_LABELS: Readonly<Record<CarryOverStep, string>> = { rookie_draft: "Rookie Draft", keepers_then_draft: "Declare Keepers, Then Draft", draft: "Draft" };
/**
 * The carry-over step's checklist line while no draft is set up. `keeperDeadline` is the league's (ISO). A keeper
 * league's players who are not kept leave the night after the deadline (keeperCuts.runKeeperDeadlineCuts), not when the
 * draft starts (KE5, Dec 4 2026); once this season's keepers are locked (`keepersLocked`) the row says so.
 */
export function carryOverStepLine(step: CarryOverStep, keeperDeadline: string | null | undefined, opts: { keepersLocked?: boolean } = {}): string {
  if (step === "rookie_draft") return "Optional. Schedule the rookie draft from the League tab; the league's pick board and draft order feed it. Skip it if your league does not hold one.";
  if (step === "keepers_then_draft" && opts.keepersLocked) return "Keepers are locked. Schedule the draft from the League tab.";
  if (step === "keepers_then_draft") return `Managers declare their keepers by ${keeperDeadline ? fmtIsoDay(keeperDeadline, true) : "the keeper deadline"}. Players not kept go back to the pool that night. Then schedule the draft from the League tab.`;
  return "Schedule the draft from the League tab. Players already on a roster are off the board.";
}
/**
 * The Open the Season row of a carry-over league. Before openSeasonFrom it is not the next step: the line says when
 * it opens. A dynasty league that skips its rookie draft opens its season here; any other drafts, and the season opens
 * when the draft finishes.
 */
export function carryOverOpenLine(step: CarryOverStep, o: { from: string; open: boolean; hasDraft: boolean }): string {
  if (o.hasDraft) return "The season opens when the draft finishes.";
  if (!o.open) return `Opens from ${fmtIsoDay(o.from, true)}, two weeks before Opening Day. Until then every team keeps the roster it has.${step === "rookie_draft" ? " If you hold a rookie draft, the season opens when it finishes." : ""}`;
  return step === "rookie_draft" ? "Open the season on the rosters every team holds now." : "Optional. Skip the draft and open the season on the rosters every team holds now.";
}
/** The carry-over Open the Season row's label: a dynasty league's own last step; for any other league, the way to skip its draft. */
export const carryOverOpenLabel = (step: CarryOverStep): string => (step === "rookie_draft" ? "Open the Season" : "Open the Season Without a Draft");

/** The setup checklist's Run the Fantrax Helper line (F3, Dec 3 2026): what the Helper brings that Fantrax's public league info leaves out, and what the league uses until then. */
export const FANTRAX_HELPER_LINE = "About a minute on a computer. Brings Fantrax's own waiver and trade rules, manager names, earlier seasons, weekly scores and every move. Until it runs the league uses the standard waiver and trade rules.";

/** What decides whether a league may open its season on the rosters its teams hold (openSeasonProblem). */
export interface OpenSeasonFacts {
  /** Names of the teams with no player. */
  emptyTeams: readonly string[];
  /** Teams with no manager. */
  unclaimed: number;
  /** A head-to-head format, which needs its schedule first. */
  h2h: boolean;
  /** Weeks of this season's schedule already built. */
  scheduleWeeks: number;
}
export const OPEN_SEASON_NEEDS_SCHEDULE = "Build the schedule first: a head-to-head league needs its matchups before the season opens.";
/**
 * Why a league cannot open its season on the rosters its teams hold, or null (F3, Dec 3 2026): every team has a player,
 * a head-to-head league has its schedule (F27), and every team has a manager unless the commissioner confirmed opening
 * with open teams. The server refuses on it, so a stale page or another client cannot skip a step. Pure.
 */
export function openSeasonProblem(f: OpenSeasonFacts, opts: { confirmUnclaimed?: boolean } = {}): string | null {
  const empty = f.emptyTeams.length;
  if (empty) return `${empty === 1 ? `${f.emptyTeams[0]} has` : `${empty} teams have`} no players yet`;
  if (f.h2h && f.scheduleWeeks <= 0) return OPEN_SEASON_NEEDS_SCHEDULE;
  const n = f.unclaimed;
  if (n > 0 && !opts.confirmUnclaimed) return `${n === 1 ? "One team has" : `${n} teams have`} no manager yet. Invite ${n === 1 ? "its manager" : "their managers"} first, or confirm that the season opens with ${n === 1 ? "an open team" : "open teams"}.`;
  return null;
}
/** The confirm dialog in front of Open the Season (F3): it cannot be undone, the league can no longer be deleted, and in-season rules start now. */
export const OPEN_SEASON_CONFIRM = {
  title: "Open the Season Now?",
  lines: ["This cannot be undone.", "Once the season is open, the league can no longer be deleted.", "In-season rules start today: roster limits apply and lineups lock at first pitch."],
  go: "Open the season",
  keep: "Not yet",
} as const;
/** The confirm dialog's line for teams with no manager yet, ticked to open anyway. */
export const openWithUnclaimedLine = (n: number): string => `Open the season with ${n === 1 ? "1 team" : `${n} teams`} that ${n === 1 ? "has" : "have"} no manager yet`;

/**
 * What the commissioner's league-created email says comes next (F25): the carry-over step when the league came over
 * with its rosters, else the invite link and the draft. Fantrax leagues also hear about the Helper. Pure; the email
 * worker adds the invite link itself.
 */
export function leagueCreatedLead(step: CarryOverStep | null, opts: { fantrax?: boolean } = {}): string {
  const checklist = "The setup checklist on the League tab tracks what is left.";
  const helper = opts.fantrax ? " Run the Fantrax Helper from Settings, Import Past Seasons, to bring over the waiver and trade rules, managers, earlier seasons, scores and moves." : "";
  if (step === "rookie_draft") return `Your teams came over with their players. Next: send the invite link so your leaguemates claim their teams. A rookie draft is optional; schedule it from the League tab if your league holds one. Open the season from the checklist close to Opening Day. ${checklist}${helper}`;
  if (step === "keepers_then_draft") return `Your teams came over with their players. Next: send the invite link so your leaguemates claim their teams, and each manager declares keepers by the keeper deadline. Players not kept go back to the pool the night after it. Then schedule the draft from the League tab. ${checklist}${helper}`;
  if (step === "draft") return `Your teams came over with their players. Next: send the invite link so your leaguemates claim their teams, then schedule the draft from the League tab. Players already on a roster are off the board. ${checklist}${helper}`;
  return `Next: send the invite link so managers claim their teams, then schedule the draft from the League tab. ${checklist}${helper}`;
}

/**
 * How many "schedule your draft" reminders a league gets (F25): a dynasty league that came over with its rosters gets
 * none (its rookie draft is optional), a keeper league one (its draft waits for the keeper deadline), any other league
 * `standard`.
 */
export function unscheduledDraftNudges(step: CarryOverStep | null, standard: number): number {
  return step === "rookie_draft" ? 0 : step === "keepers_then_draft" ? Math.min(1, standard) : standard;
}
export type SetupPayload = Partial<Record<SetupSection, any>> & { rosters?: RostersPlan };

/**
 * The setup checklist's state as a manager (not the commissioner) reads it, on the League tab and in the app (onboarding gap 1).
 * Only the steps setup waits on are counted. `commissionerName` is the commissioner's team name where he has a
 * team, so it reads as a label beside "The commissioner", not as the one doing the work.
 */
export function setupStateLine(commissionerName: string | null | undefined, items: readonly { done: boolean; optional?: boolean }[], complete: boolean): string {
  if (complete) return "Setup is complete; the season opens when the draft finishes.";
  const required = items.filter((i) => !i.optional);
  return `The commissioner${commissionerName ? ` (${commissionerName})` : ""} is still setting the league up: ${required.filter((i) => i.done).length} of ${required.length} steps done.`;
}

/**
 * What a league gets when the commissioner takes the standard answer on every step. `format` picks Standard's other
 * scoring: "roto_5x5" is Standard Roto, the same league scored as season-long roto over the same ten
 * categories with a 1,400-inning season maximum and no innings minimum. A type whose Standard does not come two ways
 * (guillotine, best ball) ignores it.
 */
export function standardSetup(leagueType: LeagueTypeChoice, teamCount: number, format: StandardFormat = "h2h_categories"): SetupPayload {
  // A guillotine league has no matchups and a best ball league scores by points, so each starts on the first format it
  // may use (Rotisserie, Season Points) and a best ball league on the Best Ball roster.
  const presets = scoringPresetsForType(leagueType);
  const scoring = (standardComesTwoWays(leagueType) ? presets.find((p) => p.key === format) : null)?.scoring ?? presets[0].scoring;
  const roster = standardRosterSlots(leagueType);
  const ipMinimum = standardIpMinimum(leagueType, scoring.format);
  const ipMax = standardIpMax(leagueType, scoring.format);
  const deadline = rosterDeadlineSections("daily_today");
  // A draft-and-hold league makes no moves (W018), so it gets no waiver, FAAB or trade answers.
  const moves = draftAndHoldType(leagueType) ? {} : {
    waivers: { ...WAIVER_PRESETS[0].waivers, addEffective: deadline.addEffective },
    faab: { budget: WAIVER_PRESETS[0].faab!.budget },
    trades: { ...TRADE_PRESETS[0].trades },
  };
  const out: SetupPayload = {
    scoring: { ...scoring, ...(scoring.weights ? { weights: { ...scoring.weights } } : {}) },
    roster: { slots: { ...roster } },
    rules: { lineups: deadline.lineups, ...(ipMinimum ? { ipMinimum } : {}), ...(ipMax ? { ipMax } : {}), ...standardTypeRules(leagueType) },
    ...moves,
    playoffs: defaultPlayoffs(teamCount, scoring.format),
    rosters: "draft",
  };
  // Keeper and Dynasty leagues both send their keepers: a dynasty league keeps every player. A
  // contract league's keepers (Contract Mode, the team salary cap) are built by the keeper owners, which this module
  // does not load: keeperTemplates.contractLeagueKeepers, sent by the wizard. So none are written here for it.
  if (leagueType === "keeper") out.keepers = { count: standardKeeperCount(leagueType), prospectSpots: 0, ...standardKeeperCost(draftKindOf(draftRequestOf(defaultDraftPlan(leagueType, roster, teamCount)))) };
  else if (leagueType === "dynasty") out.keepers = { count: standardKeeperCount(leagueType), prospectSpots: 0 };
  return out;
}
/**
 * The rules a league type starts with beyond every new league's (newLeagueRules): a best ball league plays One
 * Position per Player, so each player fills only his first position.
 */
export function standardTypeRules(t: LeagueTypeChoice): { eligibility?: { primaryOnly: true } } {
  return draftAndHoldType(t) ? { eligibility: { primaryOnly: true } } : {};
}
