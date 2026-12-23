/**
 * The settings section checks a hosted league's settings write runs (task A3), moved here from
 * server/hosted/leagueSettings.ts so the setup wizard can show the same problems on the step where they
 * happen instead of the create request refusing them at the end. Pure: every check takes a section and returns a
 * message or null. The server adds the sections whose checks need server modules (fun-format game and membership,
 * the draft poll, auto-start, the marketplace's profanity screen).
 */
import { validateCalendar } from "./calendar";
import { validateRules } from "./rules";
import { validateReviewPolicy } from "./transactions";
import { validateWaiverSettings, FAAB_BUDGET_MAX } from "./waivers";
import { validateDivisions, validateMatchupTiebreakers, validateTiebreakers, H2H_MODES } from "./standings";
import { validateCostSettings } from "./salaryCost";
import { validateEnforcement } from "./capEnforcement";
import { validateWizardVersion } from "./capWizard";
import { validateCapTables } from "./contracts";
import { validateMilbScoring } from "./milbScoring";
import { validatePayouts } from "./payouts";
import { validateDuesCollection } from "./duesCollection";
import { validatePrizes } from "./prizes";
import { validateDiscordSettings } from "./discord";
import { validateKeeperExtras } from "./keeperCost";
import { validateWaiverBidSource } from "./keeperSalaryCap";
import { validateFaabByFinish } from "./faabByFinish";
import { validatePoolSettings } from "./playerPool";
import { slotCountName, TEAM_COUNT_MAX } from "./setup";
import { validatePeriod, validateRoundWeeks, MAX_WEEKS_PER_ROUND } from "./scoringPeriods";
import { PLACEMENT_MODES, TOILET_BOWL_FORMATS } from "./bracket";
import { DRAFT_ORDER_BASES } from "./draftOrderBasis";
import { validateSeasonPlan } from "./seasonPlan";
import { validateCustomSlots, validateReserveRoster } from "./rosterSlots";
import { validateRosterColumns } from "./rosterColumns";
import { MAX_CATEGORIES, MAX_WEIGHT_ENTRIES, validateCustomCats, validateLowerIsBetter } from "./scoringFormats";
import { validateExcludeGames, validateMinGamePoints, validateZeroZero, MEDIAN_MODE_LABELS } from "./scoringExtras";
import { validatePickSeasons } from "./trades";
import { validateGuillotine } from "./guillotine";
import { roundsProblem } from "./draftMath";
import { wholeNumberProblem } from "./wholeNumber";

// ── Limits (one home for the numbers the checks and the setup wizard's inputs share) ──

/** Most spots of one slot: the bench, minors and Reserve go to 40 (Fantrax dynasty leagues carry 30 minors spots), the rest 25. */
export const slotCountMax = (slot: string): number => (slot === "MiLB" || slot === "BN" || slot === "RES" ? 40 : 25);
export const DUES_MAX = 100_000;
/**
 * Division Weeks at the End and several opponents a period cannot go together (the schedule build refuses the pair).
 * Read on a schedule section: the patch's own values here, the merged section on a save. Pure.
 */
export function divisionWeeksPairProblem(schedule: { opponentsPerPeriod?: unknown; divisionWeeks?: unknown } | null | undefined): string | null {
  return Number(schedule?.opponentsPerPeriod) > 1 && Number(schedule?.divisionWeeks) > 0 ? "Division Weeks at the End need one opponent per scoring period." : null;
}

/** Most weeks at the end of a head-to-head schedule played inside the division. */
export const DIVISION_WEEKS_MAX = 20;
export const KEEPER_COUNT_MAX = 60;
export const CAP_AMOUNT_MAX = 100_000;

const FORMATS: ReadonlySet<unknown> = new Set(["roto_5x5", "h2h_categories", "h2h_points", "points"]);

/** A settings section as saved: an object whose fields no schema has checked yet. */
export type SettingsSection = Record<string, unknown>;

export const SHARED_SECTION_VALIDATORS: Record<string, (v: SettingsSection) => string | null> = {
  calendar(v) {
    return validateCalendar(v);
  },
  rollover(v) {
    if (typeof v !== "object" || Array.isArray(v)) return "rollover must be an object";
    if (v.auto != null && typeof v.auto !== "boolean") return "Roll Over Automatically must be on or off.";
    return null;
  },
  rules(v) {
    return validateRules(v);
  },
  draft(v) {
    if (v.projectedOrder != null && v.projectedOrder !== "worst_first" && v.projectedOrder !== "best_first") return "draft.projectedOrder must be worst_first or best_first";
    if (v.orderBasis != null && !(DRAFT_ORDER_BASES as readonly unknown[]).includes(v.orderBasis)) return "Rookie and MiLB Draft Order must be reverse standings or non-playoff bracket, then playoff finish";
    return v.rounds != null ? roundsProblem(v.rounds) : null;
  },
  waivers(v) {
    return validateWaiverSettings(v);
  },
  // Guillotine leagues; the checks that need the league run on the merged settings (guillotineProblem).
  guillotine(v) {
    return validateGuillotine(v);
  },
  divisions(v) {
    return validateDivisions(v);
  },
  tiebreakers(v) {
    return validateTiebreakers(v);
  },
  schedule(v) {
    const weeks = wholeNumberProblem("Division Weeks at the End", v.divisionWeeks, 0, DIVISION_WEEKS_MAX);
    if (weeks) return weeks;
    const opponents = wholeNumberProblem("Opponents per Scoring Period", v.opponentsPerPeriod, 1, TEAM_COUNT_MAX - 1);
    if (opponents) return opponents;
    const pair = divisionWeeksPairProblem(v);
    if (pair) return pair;
    // The season plan's shape; its dates against the league's season are checked where the year is known.
    return validateSeasonPlan(v.plan) ?? validatePeriod(v.period);
  },
  scoring(v) {
    if (v.format != null && !FORMATS.has(v.format)) return `unknown scoring format ${v.format}`;
    if (v.h2hMode != null && !(H2H_MODES as readonly unknown[]).includes(v.h2hMode)) return "Head-to-Head Record must be one of the listed choices.";
    if (v.categories != null) {
      if (!Array.isArray(v.categories) || v.categories.length < 1) return "Pick at least one category.";
      if (v.categories.length > MAX_CATEGORIES) return `Pick ${MAX_CATEGORIES} categories or fewer.`;
      if (v.categories.some((c: unknown) => typeof c !== "string" || !c || c.length > 12)) return "bad category name";
      if (new Set(v.categories).size !== v.categories.length) return "duplicate category";
    }
    if (v.weights != null) {
      const entries = Object.entries(v.weights);
      if (entries.length > MAX_WEIGHT_ENTRIES) return `Points can count up to ${MAX_WEIGHT_ENTRIES} stats. This league lists ${entries.length}, counting stats worth 0.`;
      if (entries.some(([k, w]) => !k || k.length > 12 || typeof w !== "number" || !Number.isFinite(w))) {
        return "weights must map stat names to finite numbers";
      }
    }
    // Custom categories: commissioner formulas and the per-category direction.
    const custom = validateCustomCats(v.customCats);
    if (custom) return custom;
    const lower = validateLowerIsBetter(v.lowerIsBetter);
    if (lower) return lower;
    const milb = validateMilbScoring(v.milb);
    if (milb) return milb;
    // Scoring extras: the league median game and excluded games or dates.
    if (v.medianGame != null && typeof v.medianGame !== "boolean") return "League Median Game must be on or off.";
    if (v.medianMode != null && v.medianMode !== "total" && v.medianMode !== "each") return `Median Game Counts As must be ${MEDIAN_MODE_LABELS.total.toLowerCase()} or ${MEDIAN_MODE_LABELS.each.toLowerCase()}.`;
    const ex = validateExcludeGames(v.excludeGames);
    if (ex) return ex;
    const floor = validateMinGamePoints(v.minGamePoints);
    if (floor) return floor;
    const zero = validateZeroZero(v.zeroZero);
    if (zero) return zero;
    const matchupTb = validateMatchupTiebreakers(v.matchupTiebreakers, "Matchup Tie-Breakers");
    if (matchupTb) return matchupTb;
    return null;
  },
  roster(v) {
    if (v.slots != null) {
      const entries = Object.entries(v.slots);
      if (entries.length > 30) return "too many slot types";
      for (const [name, count] of entries) {
        if (!name || name.length > 8) return `bad slot name ${name}`;
        const max = slotCountMax(name);
        // A listed slot needs a count: null is refused here, where wholeNumberProblem would let it pass.
        const spots = wholeNumberProblem(slotCountName(name), count ?? NaN, 1, max);
        if (spots) return spots;
      }
    }
    // Specialized and custom slots: commissioner-defined starting slots and extra roster columns.
    const cs = validateCustomSlots(v.customSlots); if (cs) return cs;
    const cols = validateRosterColumns(v.columns); if (cols) return cols;
    // Counts As Reserve Roster: the spot types the league counts off the active roster.
    const rr = validateReserveRoster(v.reserveRoster); if (rr) return rr;
    return null;
  },
  faab(v) {
    return wholeNumberProblem("FAAB Budget", v.budget, 0, FAAB_BUDGET_MAX, "dollars") ?? validateWaiverBidSource(v.from) ?? validateFaabByFinish(v.byFinish);
  },
  cap(v) {
    if (v.enabled != null && typeof v.enabled !== "boolean") return "cap.enabled must be boolean";
    if (v.total != null && (typeof v.total !== "number" || v.total <= 0 || v.total > CAP_AMOUNT_MAX)) {
      return "Salary Cap Amount must be more than $0.";
    }
    if (v.draftSalary != null && (typeof v.draftSalary !== "number" || v.draftSalary < 0)) {
      return "draft salary must be >= 0";
    }
    // The old cap section (read by keeperSalaryCap.resolveSalaryCap when a league has no keepers.salaryCap); a turn-on is refused by the settings write.
    if (v.capAmount != null && (typeof v.capAmount !== "number" || v.capAmount <= 0 || v.capAmount > CAP_AMOUNT_MAX)) return "Salary Cap Amount must be more than $0.";
    if (v.capFloor != null && (typeof v.capFloor !== "number" || v.capFloor < 0)) return "cap floor must be >= 0";
    const cost = validateCostSettings(v); if (cost) return cost;
    const enf = validateEnforcement(v.enforcement); if (enf) return enf;
    const tables = validateCapTables(v); if (tables) return tables;
    const wv = validateWizardVersion(v.wizardVersion); if (wv) return wv;
    if (v.cutPenaltyTiers != null) {
      if (!Array.isArray(v.cutPenaltyTiers) || v.cutPenaltyTiers.length < 1 || v.cutPenaltyTiers.length > 6) {
        return "cut penalty tiers must be 1-6 fractions";
      }
      if (v.cutPenaltyTiers.some((t: unknown) => typeof t !== "number" || t < 0 || t > 1)) {
        return "each tier must be between 0 and 1";
      }
    }
    return null;
  },
  keepers(v) {
    const count = v.count;
    if (count != null && (typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > KEEPER_COUNT_MAX)) {
      return "Keepers per Team must be a whole number from 0 to 60.";
    }
    if (v.raisePct != null && !(typeof v.raisePct === "number" && v.raisePct >= 0 && v.raisePct <= 100)) return "Yearly Raise must be from 0 to 100 percent.";
    if (v.minorsFree != null && typeof v.minorsFree !== "boolean") return "Minors Players Keep Free must be on or off.";
    if (v.minorsExempt != null && typeof v.minorsExempt !== "boolean") return "Minors Keepers Skip Raises and Season Limits must be on or off.";
    const prospectSpots = v.prospectSpots;
    if (prospectSpots != null && (typeof prospectSpots !== "number" || !Number.isInteger(prospectSpots) || prospectSpots < 0 || prospectSpots > KEEPER_COUNT_MAX)) return "Prospect Keeper Spots must be a whole number from 0 to 60.";
    if (prospectSpots != null && count != null && prospectSpots > count) return "Prospect Keeper Spots cannot be more than Keepers per Team.";
    // Keeper customization: min, caps, cost model, inflation, years, visibility, late policy.
    return validateKeeperExtras(v);
  },
  trades(v) {
    // Pick horizon; the review policy check covers the pick condition kinds.
    const ps = validatePickSeasons(v.pickSeasons); if (ps) return ps;
    return validateReviewPolicy(v);
  },
  dues(v) {
    if (v.stripeAccountId != null && (typeof v.stripeAccountId !== "string" || !/^acct_[A-Za-z0-9]+$/.test(v.stripeAccountId))) {
      return "stripeAccountId must be a Stripe Connect account id (acct_...)";
    }
    if (v.amount != null && !(typeof v.amount === "number" && v.amount >= 0 && v.amount <= DUES_MAX)) return "Dues per Team must be from $0 to $100,000.";
    const c = validateDuesCollection(v);
    if (c) return c;
    const p = validatePayouts(v.payouts);
    if (p) return p;
    // Places pay the final finish in a league made from Oct 2026 on. No screen writes it: the create
    // path stamps it (newLeagueDues) and the Settings form echoes it back with the rest of the dues section.
    if (v.placesPay != null && v.placesPay !== "finish") return "dues.placesPay can only be finish";
    if (v.perTeam != null) {
      if (typeof v.perTeam !== "object" || Array.isArray(v.perTeam)) return "Team Amounts must map teams to amounts.";
      for (const n of Object.values(v.perTeam)) if (!(typeof n === "number" && n >= 0 && n <= DUES_MAX)) return "Each Team Amount must be from $0 to $100,000.";
    }
    return null;
  },
  // Prize pools: { list: Prize[] }.
  prizes(v) {
    return validatePrizes(v.list);
  },
  // Discord posting (plan 7.3): webhook + event toggles.
  discord: validateDiscordSettings,
  // Player pool: AL only, NL only or a custom set of clubs, plus the cross-league rule.
  pool: validatePoolSettings,
  // On-ramp PRD: the wizard and the import review write their own marks here.
  setup(v) {
    for (const k of ["importReviewed"]) if (v[k] != null && typeof v[k] !== "boolean") return `setup.${k} must be true or false`;
    if (v.via != null && typeof v.via !== "string") return "setup.via must be text";
    // The import card's Works Differently Here notes the commissioner acknowledged, by their stored words.
    if (v.importAcknowledged != null && !(Array.isArray(v.importAcknowledged) && v.importAcknowledged.length <= 200 && v.importAcknowledged.every((n: unknown) => typeof n === "string" && n.length <= 1000))) return "setup.importAcknowledged must be a list of notes";
    if (v.rosters != null && !(["draft", "manual", "later"] as unknown[]).includes(v.rosters)) return "setup.rosters must be draft, manual or later";
    return null;
  },
  playoffs(v) {
    // 0 turns the playoffs off (No Playoffs on the settings page); the engine and the nightly job skip a league below 2.
    const teams = v.teams;
    if (teams != null && (typeof teams !== "number" || !Number.isInteger(teams) || teams === 1 || teams < 0 || teams > 32)) {
      return "Playoff Teams must be 0 (no playoffs) or a whole number from 2 to 32.";
    }
    const weeksPerRound = v.weeksPerRound;
    if (weeksPerRound != null && (typeof weeksPerRound !== "number" || !Number.isInteger(weeksPerRound) || weeksPerRound < 1 || weeksPerRound > MAX_WEEKS_PER_ROUND)) {
      return `Weeks per Playoff Round must be a whole number from 1 to ${MAX_WEEKS_PER_ROUND}.`;
    }
    { const bad = validateRoundWeeks(v.roundWeeks); if (bad) return bad; }
    { const bad = validateMatchupTiebreakers(v.tiebreakers, "Playoff Tie-Breakers"); if (bad) return bad; }
    if (v.reseed != null && typeof v.reseed !== "boolean") return "reseed must be boolean";
    if (v.consolation != null && typeof v.consolation !== "boolean") return "consolation must be boolean";
    if (v.divisionWinnersFirst != null && typeof v.divisionWinnersFirst !== "boolean") return "divisionWinnersFirst must be boolean";
    // Side brackets: a toilet bowl for the teams that miss, and placement games.
    if (v.toiletBowl != null && typeof v.toiletBowl !== "boolean") return "toiletBowl must be boolean";
    if (v.toiletBowlFormat != null && !(TOILET_BOWL_FORMATS as readonly unknown[]).includes(v.toiletBowlFormat)) return "Toilet Bowl Format must be loser moves on or winner moves on";
    if (v.placement != null && !(PLACEMENT_MODES as readonly unknown[]).includes(v.placement)) return "Placement Games must be none, a third-place game or every place";
    if (v.placement === "all" && v.consolation === true) return "Placement Games for every place and a Consolation Bracket both use the first-round losers; pick one";
    // seeds/champions are engine-managed; reject direct writes.
    if (v.seeds !== undefined || v.champion !== undefined || v.runnerUp !== undefined || v.consolationChampion !== undefined || v.toiletBowlLoser !== undefined || v.places !== undefined || v.placeGroups !== undefined || v.toiletSeeds !== undefined || v.sidePending !== undefined || v.toiletPlaces !== undefined || v.finish !== undefined) {
      return "seeds and champions are set by the playoff engine";
    }
    return null;
  },
};

/** The first problem in one settings section, or null; a section the shared checks do not know is not judged here. */
export function sectionProblem(section: string, value: unknown): string | null {
  const validate = SHARED_SECTION_VALIDATORS[section];
  if (!validate) return null;
  if (typeof value !== "object" || value == null) return `section ${section} must be an object`;
  return validate(value as SettingsSection);
}
