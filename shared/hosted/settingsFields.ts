/**
 * League Settings one setting at a time (App API phase 2, stage 7c, Nov 14 2026): every setting the commissioner can
 * change with a single value, the section League Settings files it under, its kind, choices and limits, when it shows
 * for a league, and when it is locked and why. The iPhone app's settings catalog and its per-setting save read this
 * module; the website's page draws the same settings from the same owners (settingsForm.ts, rules.ts, waivers.ts,
 * transactions.ts ...), so a choice list or a limit changes in one place.
 *
 * What is not here stays on the website's League Settings page: tables and lists edited whole (categories, points per
 * stat, Your Stats, excluded games, custom spots, roster columns, games caps and minimum starters by spot, lock times
 * by day, divisions and their teams, tie-breakers, payouts), the playoff bracket and the season plan, keepers, the
 * player pool's clubs, the trade desk's verdict settings, every tool that acts on a button, and the League Calendar's
 * dates (the app edits those through its key dates route).
 *
 * Mid-season changes are allowed on FanRanked (every save is validated and logged); what locks is what the website
 * locks: a league type set at creation (best ball, guillotine), Copies of Each Player once the draft has run, and the
 * scoring format, which the app leaves to the website because the categories or points table changes with it. Pure.
 */
import { seasonAddLimit } from "./tradedAdds";
import { SETTINGS_HELP, type SettingsHelpKey } from "./settingsHelp";
import { SETTINGS_GROUPS, SETTINGS_SECTIONS, draftGroupOrder, type SettingsGroupKey, type SettingsSectionKey } from "./settingsCatalog";
import { ELIGIBILITY_FIELDS, PATH_HELP, planAssistantSettings, settingLabel, type SettingChange } from "./assistantApply";
import { sameValue } from "./settingsDiff";
import { DRAFT_ORDER_BASES, DRAFT_ORDER_BASIS_LABELS, draftOrderBasisOf } from "./draftOrderBasis";
import { FAAB_BY_FINISH_METHODS, FAAB_BY_FINISH_METHOD_LABELS, FINISH_BASES, FINISH_BASIS_LABELS, FINISH_PCT_MAX, resolveFaabByFinish, type FaabByFinishMethod } from "./faabByFinish";
import { PAGE_SLOT_KEYS, PROJECTED_ORDER_LABELS, pageSlotCounts, projectedOrderOf, scoringFormatChoices } from "./settingsForm";
import { slotCountMax, DIVISION_WEEKS_MAX, DUES_MAX } from "./settingsValidation";
import {
  resolveRules, autoStartOffered, pitchingMinimumsApply, ELIGIBILITY_MAX, IL_QUALIFIES, IL_QUALIFIES_LABELS, LINEUP_CADENCES, LINEUP_CADENCE_LABELS,
  LINEUP_LOCK_SCOPES, lockScopeLabel, lockScopeOf, lockScopeOffered, dailyLineupChanges, lineupCadenceOf, locksPerWindow, lockDaysOf,
  MINORS_RULES, MINORS_RULE_LABELS, MLB_TEAM_LIMIT, NA_FITS, NA_FITS_LABELS, ROOKIE_LIMIT, ROSTER_RULE_MAX, RULE_LIMITS_MAX, TAXI_FITS, TAXI_FITS_LABELS,
  TWO_WAY_LABELS, TWO_WAY_MODES, rookieMinimumCap, twoWayStateLock, type LeagueRules,
} from "./rules";
import { LINEUP_VISIBILITY, LINEUP_VISIBILITY_LABELS } from "./lineupVisibility";
import {
  resolveWaiverSettings, faabBudgetOf, ADD_EFFECTIVE, ADD_EFFECTIVE_LABELS, FAAB_BUDGET_MAX, FREE_AGENT_MODES, FREE_AGENT_MODE_LABELS, INJURED_CLAIM_BLOCKS,
  INJURED_CLAIM_BLOCK_LABELS, MINORS_CLAIM_BLOCKS, MINORS_CLAIM_BLOCK_LABELS, PENDING_CLAIM_VIEWERS, PENDING_CLAIM_VIEWER_LABELS, POST_DROP_DAYS_MAX, WAIVER_MODES, WAIVER_MODE_LABELS, type WaiverSettings,
  FREE_AGENT_SYSTEMS, FREE_AGENT_SYSTEM_LABELS, OPEN_UNTIL, OPEN_UNTIL_LABELS, openPickupsOn, usesFaab, WAIVER_WINNER_PAYS, WAIVER_WINNER_PAYS_LABELS, BID_TIE_BREAKS, BID_TIE_BREAK_LABELS, GROUP_ORDERS, GROUP_ORDER_LABELS,
} from "./waivers";
import {
  resolveReviewPolicy, resolveTradeLimits, offerExpiryHours, votesToVetoMax, windowHoursOnPick, CAP_SPACE_SEASONS_MAX, CAP_SPACE_LIMIT_MAX, capSpaceLimitOf, OFFER_EXPIRY_HOURS, REVIEW_MODES,
  REVIEW_MODE_LABELS, REVIEW_WINDOW_HOURS_MAX, TRADE_LIMITS, type ReviewMode, type ReviewPolicy,
} from "./transactions";
import { futurePickSeasons, pickSeasonsOf, shopToManyOn, PICK_SEASONS_MAX, DEFAULT_ASSET_RULES } from "./trades";
import { CONDITION_KINDS, CONDITION_LABELS, offeredConditionKinds, resolveConditionKinds } from "./pickConditions";
import { H2H_MODES, H2H_MODE_LABELS, resolveDivisions } from "./standings";
import { MEDIAN_MODE_LABELS, MIN_GAME_POINTS_HIGHEST, MIN_GAME_POINTS_LOWEST, ZERO_ZERO_LABELS, ZERO_ZERO_MODES } from "./scoringExtras";
import { MILB_LEVELS, MILB_WEIGHT_MAX, MILB_WEIGHT_MIN, resolveMilbScoring } from "./milbScoring";
import { isPointsFormat } from "./scoringFormats";
import { DEFAULT_IP_PER_WEEK, GUILLOTINE_IP_PER_WEEK_MAX, guillotineOn } from "./guillotine";
import { autoSetLineupOffered, bestBallLeagueOn, bestBallSlotKeys } from "./bestBallLeague";
import { reserveSpotsOn } from "./reserveSpots";
import { salaryCapOn, resolveSalaryCap, contractModeOn, contractModeLockText, keeperCostTypeOf, waiverBidsFromCapRoom, waiverBidSourceOffered, waiverBidSourceLock, WAIVER_BID_SOURCES, WAIVER_BID_SOURCE_LABELS } from "./keeperSalaryCap";
import { copiesStateLock, resolveCopies, MAX_COPIES } from "./playerPool";
import { keepersUseDraftPicks, keepersUseDraftPicksAsked } from "./keeperCost";
import { RESERVE_SPOT_NAMES, SLOT_HELP } from "./setup";
import { periodOf } from "./scoringPeriods";
import { RESERVE_ROSTER_KINDS, RESERVE_ROSTER_LABELS, reserveRosterOf } from "./rosterSlots";
import { DAY_NAMES, DAY_SHORT } from "./etTime";
import { fmtMoney } from "./money";

// ── Kinds and values ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * How a setting is set. `number`: a number between min and max (whole unless `step` is below 1; `nullable` takes
 * null for "none"). `boolean`: on or off. `choice`: one of `options`. `multi`: a list of `options` values. `time`: an
 * Eastern clock time, "HH:MM". `lock`: "first_pitch" or an Eastern clock time "HH:MM".
 */
export const SETTING_FIELD_KINDS = ["number", "boolean", "choice", "multi", "time", "lock"] as const;
export type SettingFieldKind = (typeof SETTING_FIELD_KINDS)[number];
export type SettingValue = number | boolean | string | (string | number)[] | null;
export interface SettingOption { value: string | number; label: string }

/** Why a setting is locked: the league's type was set at creation, the league's state, or the app leaves it to the website. */
export type SettingLockKind = "league_type" | "season" | "website";
export interface SettingLock { kind: SettingLockKind; reason: string }

/** The league a catalog is read for: its row's fields and its settings as stored. */
export interface SettingsLeague {
  kind?: string | null;
  leagueType?: string | null;
  state?: string | null;
  teamCount: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the settings jsonb is untyped
  settings: any;
}

/** What decides which settings show and how: read once per league. */
export interface SettingsFacts {
  league: SettingsLeague;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the settings jsonb is untyped
  s: any;
  format: string;
  isPoints: boolean;
  /** A head-to-head format: matchups, the median game, 0-0 results. */
  weekly: boolean;
  /** A best ball league (the type picked at creation): no lineups to set and no moves. */
  bestBall: boolean;
  guillotine: boolean;
  rules: LeagueRules;
  waivers: WaiverSettings;
  faabMode: boolean;
  review: ReviewPolicy;
  slots: Record<string, number>;
  slotKeys: readonly string[];
  reserve: { il: boolean; minors: boolean; na: boolean; taxi: boolean };
  futurePicks: boolean;
  capOn: boolean;
  teamCount: number;
}

export function settingsFacts(league: SettingsLeague): SettingsFacts {
  const s = league.settings ?? {};
  const format = String(s.scoring?.format ?? "h2h_categories");
  const bestBall = bestBallLeagueOn(s);
  const slots = pageSlotCounts(s);
  const pickLeague = { kind: league.kind, leagueType: league.leagueType, settings: s };
  const waivers = resolveWaiverSettings(s, "dynasty");
  return {
    league, s, format, isPoints: isPointsFormat(format), weekly: format === "h2h_categories" || format === "h2h_points", bestBall, guillotine: guillotineOn(s),
    rules: resolveRules(s.rules), waivers, faabMode: usesFaab(waivers), review: resolveReviewPolicy(s), slots,
    slotKeys: bestBall ? bestBallSlotKeys(PAGE_SLOT_KEYS, s.roster?.slots) : PAGE_SLOT_KEYS,
    reserve: reserveSpotsOn(slots), futurePicks: futurePickSeasons(pickLeague) > 0, capOn: salaryCapOn(s), teamCount: league.teamCount,
  };
}

// ── The fields ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface SettingFieldSpec {
  /** The dotted settings path the field writes, and the key the app sends. */
  key: string;
  section: SettingsSectionKey;
  kind: SettingFieldKind;
  /** The help entry that names it, when its path has none in PATH_HELP. */
  help?: SettingsHelpKey;
  /** A label of its own, when no help entry names it as the page does. */
  label?: string;
  read: (f: SettingsFacts) => SettingValue;
  shown?: (f: SettingsFacts) => boolean;
  options?: (f: SettingsFacts) => SettingOption[];
  min?: number;
  max?: number | ((f: SettingsFacts) => number);
  step?: number;
  nullable?: boolean;
  /** 0 means no limit, as the website's hint under the field says ("0 = no limit"): its help says so, and 0 reads `zeroText`. */
  zeroIsNoLimit?: boolean;
  /** The word a 0 prints as: "No limit" for a cap or limit, "None" for a minimum (or for dues, where 0 means none). */
  zeroText?: typeof NO_LIMIT_TEXT | typeof NONE_TEXT | typeof SAME_AS_SEASON_TEXT;
  /** Dollars: the value prints as money ("$200"). */
  money?: boolean;
  lock?: (f: SettingsFacts) => SettingLock | null;
}

/**
 * What a no-limit 0 reads as: "No limit" for a cap or a limit, "None" for a minimum, where "No limit" reads oddly. And
 * the sentence a no-limit field's help ends with when its help does not say so already.
 */
export const NO_LIMIT_TEXT = "No limit";
export const NONE_TEXT = "None";
/** Expanded Roster Max at 0: no expansion, so the offseason roster is the in-season one, as the Rules tab says. It read "0", as if no player were allowed. */
export const SAME_AS_SEASON_TEXT = "Same as in season";
export const NO_LIMIT_HELP = "0 means no limit.";
/** A cap or limit whose 0 means no limit. */
const noLimit = { zeroIsNoLimit: true, zeroText: NO_LIMIT_TEXT } as const;
/** A minimum whose 0 means no limit: 0 reads "None". */
const noMinimum = { zeroIsNoLimit: true, zeroText: NONE_TEXT } as const;

const opts = <K extends string>(keys: readonly K[], labels: Readonly<Record<K, string>>): SettingOption[] => keys.map((k) => ({ value: k, label: labels[k] }));
const get = (o: unknown, path: string): unknown => path.split(".").reduce<unknown>((x, k) => (x != null && typeof x === "object" ? (x as Record<string, unknown>)[k] : undefined), o);
const rule = (path: string) => (f: SettingsFacts) => get(f.rules, path) as SettingValue;
const wv = (k: keyof WaiverSettings) => (f: SettingsFacts) => f.waivers[k] as SettingValue;
/** Shown everywhere but a best ball league, which makes no moves (W018). */
const moves = (f: SettingsFacts) => !f.bestBall;
const claims = (f: SettingsFacts) => moves(f) && f.waivers.mode !== "continual";
/** Free agents wait for the run: the league can give them their own system, and open pickups after a run. */
const freeAgentRun = (f: SettingsFacts) => claims(f) && f.waivers.freeAgents === "claim";
const openPickups = (f: SettingsFacts) => moves(f) && openPickupsOn(f.waivers);
/** The league bids from a FAAB budget of its own: FAAB Budget and Extra FAAB by Finish show. */
const budgetMode = (f: SettingsFacts) => moves(f) && f.faabMode && !waiverBidsFromCapRoom(f.s);
/** Extra FAAB by Finish is set to one of `methods`. */
const byFinish = (...methods: FaabByFinishMethod[]) => (f: SettingsFacts) => budgetMode(f) && methods.includes(resolveFaabByFinish(f.s).method);
const dayOptions = (days: readonly number[]): SettingOption[] => days.map((value) => ({ value, label: DAY_SHORT[value] }));
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const dayNameOptions = (days: readonly number[]): SettingOption[] => days.map((value) => ({ value, label: DAY_NAMES[value] }));

/** The scoring format is left to the website: its categories or points per stat change with it. */
export const FORMAT_LOCK_WEBSITE = "Change the scoring format on the website, where the categories or the points per stat change with it.";
export const FORMAT_LOCK_BEST_BALL = "A best ball league scores by points, set when the league was created.";

const RULE_FIELDS: SettingFieldSpec[] = [
  // Lineups (none to set in a best ball league)
  { key: "rules.lineups.cadence", section: "lineups", kind: "choice", read: rule("lineups.cadence"), shown: moves, options: () => opts(LINEUP_CADENCES, LINEUP_CADENCE_LABELS) },
  // Daily Lineup Changes: a weekly or per-period league's lineup set by the day, its moves still weekly.
  { key: "rules.lineups.dailyChanges", section: "lineups", kind: "boolean", read: (f) => dailyLineupChanges(f.rules), shown: (f) => moves(f) && !f.rules.bestBall && locksPerWindow(f.rules) },
  { key: "rules.lineups.lock", section: "lineups", kind: "lock", read: rule("lineups.lock"), shown: moves },
  // Extra Lock Days: a weekly league's further lineup locks, any days but the week's start.
  { key: "rules.lineups.lockDays", section: "lineups", kind: "multi", help: "lockDays", read: (f) => lockDaysOf(f.rules, periodOf(f.s).startDay).sort((a, b) => a - b), shown: (f) => moves(f) && !f.rules.bestBall && f.rules.lineups.cadence === "weekly", options: (f) => dayNameOptions(EVERY_DAY.filter((d) => d !== periodOf(f.s).startDay)) },
  // Who a first pitch lock covers: a choice only with a first pitch lock, its words by the Roster Deadline.
  { key: "rules.lineups.lockScope", section: "lineups", kind: "choice", read: (f) => lockScopeOf(f.rules), shown: (f) => moves(f) && !f.rules.bestBall && lockScopeOffered(f.rules), options: (f) => LINEUP_LOCK_SCOPES.map((k) => ({ value: k, label: lockScopeLabel(k, lineupCadenceOf(f.rules)) })) },
  { key: "rules.roster.lineupVisibility", section: "lineups", kind: "choice", read: rule("roster.lineupVisibility"), shown: (f) => moves(f) && !f.rules.bestBall, options: () => opts(LINEUP_VISIBILITY, LINEUP_VISIBILITY_LABELS) },
  { key: "rules.bestBall", section: "lineups", kind: "boolean", read: rule("bestBall"), shown: (f) => autoSetLineupOffered(f.format, f.bestBall) },
  { key: "autoStart.default", section: "lineups", kind: "boolean", help: "autoStartDefault", read: (f) => f.s.autoStart?.default === true, shown: (f) => autoStartOffered(f.rules) },
  { key: "rules.gamesCapPerSlot", section: "lineups", kind: "number", read: rule("gamesCapPerSlot"), min: 0, max: RULE_LIMITS_MAX.gamesCapPerSlot, ...noLimit },
  { key: "rules.ipMinimum", section: "lineups", kind: "number", read: rule("ipMinimum"), shown: (f) => pitchingMinimumsApply(f.format, f.guillotine), min: 0, max: RULE_LIMITS_MAX.ipMinimum, ...noMinimum },
  { key: "rules.gsMinimum", section: "lineups", kind: "number", read: rule("gsMinimum"), shown: (f) => pitchingMinimumsApply(f.format, f.guillotine), min: 0, max: RULE_LIMITS_MAX.gsMinimum, ...noMinimum },
  { key: "rules.gamesMinimum", section: "lineups", kind: "number", read: rule("gamesMinimum"), shown: (f) => pitchingMinimumsApply(f.format, f.guillotine), min: 0, max: RULE_LIMITS_MAX.gamesMinimum, ...noMinimum },
  { key: "rules.startsMax", section: "lineups", kind: "number", read: rule("startsMax"), min: 0, max: RULE_LIMITS_MAX.startsMax, ...noLimit },
  { key: "rules.ipMax", section: "lineups", kind: "number", read: rule("ipMax"), min: 0, max: RULE_LIMITS_MAX.ipMax, ...noLimit },
  // Position eligibility
  ...(["hitterPrior", "hitterCurrent", "spPrior", "spCurrent", "rpPrior", "rpCurrent"] as const).map((k): SettingFieldSpec => ({ key: `rules.eligibility.${k}`, section: "eligibility", kind: "number", label: settingLabel(`rules.eligibility.${k}`), help: ELIGIBILITY_FIELDS[k][0], read: rule(`eligibility.${k}`), min: 0, max: ELIGIBILITY_MAX[k] })),
  ...(["countMinors", "dhNeedsGames", "primaryOnly"] as const).map((k): SettingFieldSpec => ({ key: `rules.eligibility.${k}`, section: "eligibility", kind: "boolean", read: (f) => get(f.rules, `eligibility.${k}`) === true })),
  // Two-Way Players: one player or a separate hitter and pitcher, changed only before the draft.
  { key: "rules.roster.twoWay", section: "eligibility", kind: "choice", read: rule("roster.twoWay"), options: () => opts(TWO_WAY_MODES, TWO_WAY_LABELS), lock: (f) => { const reason = twoWayStateLock(f.league.state); return reason ? { kind: "season", reason } : null; } },
  // Injured list (when the roster has IL spots)
  ...([
    { key: "rules.roster.il.qualifies", kind: "choice", options: () => opts(IL_QUALIFIES, IL_QUALIFIES_LABELS) },
    { key: "rules.roster.il.graceDays", kind: "number", min: 0, max: ROSTER_RULE_MAX.ilGraceDays },
    { key: "rules.roster.il.replacementSpots", kind: "number", min: 0, max: ROSTER_RULE_MAX.ilReplacementSpots },
    { key: "rules.roster.il.forceActivation", kind: "boolean" },
    { key: "rules.roster.il.autoPark", kind: "boolean" },
  ] as const).map((x): SettingFieldSpec => ({ ...x, section: "il", read: (f) => { const v = get(f.rules, x.key.slice("rules.".length)); return x.kind === "boolean" ? !!v : (v as SettingValue); }, shown: (f) => moves(f) && f.reserve.il })),
  // Minors spots (when the roster has them)
  ...([
    { key: "rules.roster.minors.rule", kind: "choice", options: () => opts(MINORS_RULES, MINORS_RULE_LABELS) },
    { key: "rules.roster.minors.abMax", kind: "number", min: 0, max: ROSTER_RULE_MAX.minorsAbMax },
    { key: "rules.roster.minors.ipMax", kind: "number", min: 0, max: ROSTER_RULE_MAX.minorsIpMax },
    { key: "rules.roster.minors.ageMax", kind: "number", min: 0, max: ROSTER_RULE_MAX.minorsAgeMax, ...noLimit },
    { key: "rules.roster.minors.gamesMax", kind: "number", min: 0, max: ROSTER_RULE_MAX.minorsGamesMax, ...noLimit },
    { key: "rules.roster.minors.pitcherGamesMax", kind: "number", min: 0, max: ROSTER_RULE_MAX.minorsPitcherGamesMax },
    { key: "rules.roster.minors.daysOnRosterMax", kind: "number", min: 0, max: ROSTER_RULE_MAX.minorsDaysOnRosterMax, ...noLimit },
    { key: "rules.roster.minors.autoGraduate", kind: "boolean" },
    { key: "rules.roster.minors.locked", kind: "boolean" },
    { key: "rules.roster.minors.affiliateCounts", kind: "boolean" },
    { key: "rules.roster.minors.international", kind: "boolean" },
  ] as const).map((x): SettingFieldSpec => ({ ...x, section: "minors", read: (f) => { const v = get(f.rules, x.key.slice("rules.".length)); return x.kind !== "boolean" ? (v as SettingValue) : x.key.endsWith(".affiliateCounts") || x.key.endsWith(".international") ? v !== false : !!v; }, shown: (f) => moves(f) && f.reserve.minors })),
  // Minors, NA and Taxi Grace Days covers all three: with the minors spots when the roster has them, else with the rookies.
  { key: "rules.roster.minors.graceDays", section: "minors", kind: "number", read: (f) => f.rules.roster.minors.graceDays ?? 3, shown: (f) => moves(f) && (f.reserve.minors || f.reserve.na || f.reserve.taxi), min: 0, max: ROSTER_RULE_MAX.minorsGraceDays },
  // Rookies and starters
  { key: "rules.roster.mlbTeamMax", section: "rookies", kind: "number", read: rule("roster.mlbTeamMax"), shown: moves, min: 0, max: MLB_TEAM_LIMIT, ...noLimit },
  { key: "rules.roster.rookies.min", section: "rookies", kind: "number", read: rule("roster.rookies.min"), shown: moves, min: 0, max: (f) => rookieMinimumCap(f.rules.roster.rookies), ...noMinimum },
  { key: "rules.roster.rookies.max", section: "rookies", kind: "number", read: rule("roster.rookies.max"), shown: moves, min: 0, max: ROOKIE_LIMIT, ...noLimit },
  { key: "rules.roster.taxi.ageMax", section: "rookies", kind: "number", read: rule("roster.taxi.ageMax"), shown: (f) => moves(f) && f.reserve.taxi, min: 0, max: ROSTER_RULE_MAX.taxiAgeMax, ...noLimit },
  { key: "rules.roster.taxi.fits", section: "rookies", kind: "choice", read: rule("roster.taxi.fits"), shown: (f) => moves(f) && f.reserve.taxi, options: () => opts(TAXI_FITS, TAXI_FITS_LABELS) },
  { key: "rules.roster.na.fits", section: "rookies", kind: "choice", read: rule("roster.na.fits"), shown: (f) => moves(f) && f.reserve.na, options: () => opts(NA_FITS, NA_FITS_LABELS) },
  { key: "rules.roster.taxi.rookiesOnly", section: "rookies", kind: "boolean", read: rule("roster.taxi.rookiesOnly"), shown: (f) => moves(f) && f.reserve.taxi && f.rules.roster.taxi.fits === "rookie_status" },
  // Offseason rosters
  { key: "rules.roster.offseason.expandedMax", section: "offseason", kind: "number", read: rule("roster.offseason.expandedMax"), shown: moves, min: 0, max: ROSTER_RULE_MAX.expandedMax, zeroText: SAME_AS_SEASON_TEXT },
  { key: "rules.roster.offseason.enforceCutDown", section: "offseason", kind: "boolean", read: rule("roster.offseason.enforceCutDown"), shown: moves },
  // Add limits
  ...(["weeklyLimit", "seasonLimit", "faWeeklyLimit", "faSeasonLimit", "claimWeeklyLimit", "claimSeasonLimit"] as const).map((k): SettingFieldSpec => ({ key: `rules.transactions.${k}`, section: "limits", kind: "number", read: rule(`transactions.${k}`), shown: moves, min: 0, max: ROSTER_RULE_MAX.addLimit, ...noLimit })),
];

/** Every setting the app edits one at a time, in League Settings' order within each section. */
export const SETTING_FIELDS: readonly SettingFieldSpec[] = [
  // Draft
  { key: "draft.orderBasis", section: "draftOrder", kind: "choice", help: "draftOrderBasis", read: (f) => draftOrderBasisOf(f.s), options: () => opts(DRAFT_ORDER_BASES, DRAFT_ORDER_BASIS_LABELS) },
  { key: "draft.projectedOrder", section: "draftOrder", kind: "choice", help: "projectedOrder", read: (f) => projectedOrderOf(f.s), options: () => opts(Object.keys(PROJECTED_ORDER_LABELS) as (keyof typeof PROJECTED_ORDER_LABELS)[], PROJECTED_ORDER_LABELS) },
  // Scoring
  {
    key: "scoring.format", section: "format", kind: "choice", read: (f) => f.format,
    options: (f) => scoringFormatChoices(f.s).map(([value, label]) => ({ value, label })),
    lock: (f) => (f.bestBall ? { kind: "league_type", reason: FORMAT_LOCK_BEST_BALL } : { kind: "website", reason: FORMAT_LOCK_WEBSITE }),
  },
  { key: "scoring.h2hMode", section: "format", kind: "choice", read: (f) => f.s.scoring?.h2hMode ?? "each_category", shown: (f) => f.format === "h2h_categories", options: () => opts(H2H_MODES, H2H_MODE_LABELS) },
  { key: "guillotine.ipPerWeek", section: "guillotine", kind: "number", help: "guillotineIpPerWeek", read: (f) => Number(f.s.guillotine?.ipPerWeek ?? DEFAULT_IP_PER_WEEK), shown: (f) => f.guillotine && !f.isPoints, min: 0, max: GUILLOTINE_IP_PER_WEEK_MAX, ...noMinimum },
  { key: "scoring.medianGame", section: "median", kind: "boolean", read: (f) => f.s.scoring?.medianGame === true, shown: (f) => f.weekly },
  {
    key: "scoring.medianMode", section: "median", kind: "choice",
    read: (f) => (f.s.scoring?.medianMode === "total" || f.s.scoring?.medianMode === "each" ? f.s.scoring.medianMode : f.s.scoring?.h2hMode === "most_categories" ? "total" : "each"),
    shown: (f) => f.weekly && f.s.scoring?.medianGame === true && f.format === "h2h_categories", options: () => opts(["total", "each"] as const, MEDIAN_MODE_LABELS),
  },
  { key: "scoring.zeroZero", section: "zeroZero", kind: "choice", read: (f) => (f.s.scoring?.zeroZero === "skip" ? "skip" : "count"), shown: (f) => f.weekly, options: () => opts(ZERO_ZERO_MODES, ZERO_ZERO_LABELS) },
  { key: "scoring.minGamePoints", section: "gameFloor", kind: "number", read: (f) => (typeof f.s.scoring?.minGamePoints === "number" ? f.s.scoring.minGamePoints : null), shown: (f) => f.isPoints, min: MIN_GAME_POINTS_LOWEST, max: MIN_GAME_POINTS_HIGHEST, step: 0.1, nullable: true },
  { key: "scoring.milb.enabled", section: "milb", kind: "boolean", help: "milbScoring", read: (f) => resolveMilbScoring(f.s).enabled },
  { key: "scoring.milb.levels", section: "milb", kind: "multi", read: (f) => [...resolveMilbScoring(f.s).levels], shown: (f) => resolveMilbScoring(f.s).enabled, options: () => MILB_LEVELS.map((l) => ({ value: l, label: l })) },
  { key: "scoring.milb.weight", section: "milb", kind: "number", read: (f) => resolveMilbScoring(f.s).weight, shown: (f) => resolveMilbScoring(f.s).enabled, min: MILB_WEIGHT_MIN, max: MILB_WEIGHT_MAX, step: 0.01 },
  // Rosters
  ...PAGE_SLOT_KEYS.map((k): SettingFieldSpec => ({
    key: `roster.slots.${k}`, section: "slots", kind: "number", label: RESERVE_SPOT_NAMES[k] ?? settingLabel(`roster.slots.${k}`), help: SLOT_HELP[k] ?? "rosterSlots",
    read: (f) => f.slots[k] ?? 0, shown: (f) => f.slotKeys.includes(k), min: 0, max: slotCountMax(k),
  })),
  // Counts As Reserve Roster: which non-scoring spot types sit off the active roster. A best ball league
  // makes no moves and has no Active Roster Cap, so it keeps the standard.
  { key: "roster.reserveRoster", section: "slots", kind: "multi", help: "reserveRoster", read: (f) => [...reserveRosterOf(f.s)], shown: (f) => !f.bestBall, options: () => RESERVE_ROSTER_KINDS.map((k) => ({ value: k, label: RESERVE_ROSTER_LABELS[k] })) },
  { key: "pool.copies", section: "pool", kind: "number", help: "copiesOfPlayer", read: (f) => resolveCopies(f.s), min: 1, max: MAX_COPIES, lock: (f) => { const reason = copiesStateLock(f.league.state); return reason ? { kind: "season", reason } : null; } },
  ...RULE_FIELDS,
  // Transactions (a best ball league makes no moves)
  { key: "trades.review", section: "trades", kind: "choice", read: (f) => f.review.mode, shown: moves, options: () => opts(REVIEW_MODES, REVIEW_MODE_LABELS) },
  { key: "trades.votesToVeto", section: "trades", kind: "number", read: (f) => f.review.votesToVeto, shown: (f) => moves(f) && f.review.mode === "vote", min: 1, max: (f) => votesToVetoMax(f.teamCount) },
  { key: "trades.windowHours", section: "trades", kind: "number", read: (f) => f.review.windowHours, shown: (f) => moves(f) && (f.review.mode === "vote" || f.review.mode === "window"), min: 1, max: REVIEW_WINDOW_HOURS_MAX },
  { key: "trades.reviewHours", section: "trades", kind: "number", help: "reviewWindow", read: (f) => f.review.reviewHours, shown: (f) => moves(f) && f.review.mode === "commissioner", min: 1, max: REVIEW_WINDOW_HOURS_MAX },
  { key: "trades.expiryHours", section: "trades", kind: "number", read: (f) => offerExpiryHours(f.s), shown: moves, min: OFFER_EXPIRY_HOURS.min, max: OFFER_EXPIRY_HOURS.max },
  { key: "trades.reversalDays", section: "trades", kind: "number", read: (f) => resolveTradeLimits(f.s).reversalDays, shown: moves, min: 0, max: TRADE_LIMITS.reversalDays },
  { key: "trades.perSeasonLimit", section: "trades", kind: "number", read: (f) => resolveTradeLimits(f.s).perSeasonLimit, shown: moves, min: 0, max: TRADE_LIMITS.perSeasonLimit, ...noLimit },
  { key: "trades.perPairLimit", section: "trades", kind: "number", read: (f) => resolveTradeLimits(f.s).perPairLimit, shown: moves, min: 0, max: TRADE_LIMITS.perPairLimit, ...noLimit },
  { key: "trades.capSpaceSeasons", section: "trades", kind: "number", read: (f) => Number(f.s.trades?.capSpaceSeasons ?? DEFAULT_ASSET_RULES.capSpaceSeasons), shown: (f) => moves(f) && f.capOn, min: 1, max: CAP_SPACE_SEASONS_MAX },
  { key: "trades.capSpaceLimit", section: "trades", kind: "number", read: (f) => capSpaceLimitOf(f.s), shown: (f) => moves(f) && f.capOn, min: 0, max: CAP_SPACE_LIMIT_MAX, ...noLimit, money: true },
  { key: "trades.pickSeasons", section: "pickTrading", kind: "number", read: (f) => pickSeasonsOf(f.s), shown: (f) => moves(f) && f.futurePicks, min: 1, max: PICK_SEASONS_MAX },
  {
    key: "trades.conditions", section: "pickTrading", kind: "multi", read: (f) => resolveConditionKinds(f.s), shown: moves,
    options: (f) => offeredConditionKinds({ kind: f.league.kind, leagueType: f.league.leagueType, settings: f.s }).map((k) => ({ value: k, label: CONDITION_LABELS[k] })),
  },
  // Bids from cap room trade no FAAB, as League Settings on the website hides them.
  { key: "trades.nextSeasonFaab", section: "tradeDesk", kind: "boolean", read: (f) => f.s.trades?.nextSeasonFaab !== false, shown: (f) => moves(f) && f.faabMode && !waiverBidsFromCapRoom(f.s) },
  { key: "trades.tradeAdds", section: "tradeDesk", kind: "boolean", help: "tradeAdds", read: (f) => f.s.trades?.tradeAdds === true, shown: (f) => moves(f) && seasonAddLimit(f.s) > 0 },
  { key: "trades.shopToMany", section: "tradeDesk", kind: "boolean", help: "shopToMany", read: (f) => shopToManyOn(f.s), shown: moves },
  // Waiver Bids From: a salary-cap league picks cap room or a separate FAAB budget, before the season starts.
  {
    key: "faab.from", section: "waivers", kind: "choice", help: "waiverBidsFrom", read: (f) => (waiverBidsFromCapRoom(f.s) ? "cap_room" : "faab"), shown: (f) => moves(f) && f.faabMode && waiverBidSourceOffered(f.s),
    options: () => opts(WAIVER_BID_SOURCES, WAIVER_BID_SOURCE_LABELS), lock: (f) => { const reason = waiverBidSourceLock(f.league.state); return reason ? { kind: "season", reason } : null; },
  },
  { key: "faab.budget", section: "waivers", kind: "number", read: (f) => faabBudgetOf(f.s), shown: budgetMode, min: 0, max: FAAB_BUDGET_MAX, money: true },
  // Extra FAAB by Finish: each value of the chosen way. Set Each Place is a list, set on the website.
  { key: "faab.byFinish.method", section: "waivers", kind: "choice", read: (f) => resolveFaabByFinish(f.s).method, shown: budgetMode, options: () => opts(FAAB_BY_FINISH_METHODS, FAAB_BY_FINISH_METHOD_LABELS) },
  { key: "faab.byFinish.fromPlace", section: "waivers", kind: "number", read: (f) => resolveFaabByFinish(f.s).fromPlace, shown: byFinish("same", "step", "percent"), min: 1, max: (f) => Math.max(1, f.teamCount) },
  { key: "faab.byFinish.amount", section: "waivers", kind: "number", read: (f) => resolveFaabByFinish(f.s).amount, shown: byFinish("same"), min: 0, max: FAAB_BUDGET_MAX, money: true },
  { key: "faab.byFinish.start", section: "waivers", kind: "number", read: (f) => resolveFaabByFinish(f.s).start, shown: byFinish("step"), min: 0, max: FAAB_BUDGET_MAX, money: true },
  { key: "faab.byFinish.step", section: "waivers", kind: "number", read: (f) => resolveFaabByFinish(f.s).step, shown: byFinish("step"), min: 0, max: FAAB_BUDGET_MAX, money: true },
  { key: "faab.byFinish.startPct", section: "waivers", kind: "number", read: (f) => resolveFaabByFinish(f.s).startPct, shown: byFinish("percent"), min: 0, max: FINISH_PCT_MAX },
  { key: "faab.byFinish.stepPct", section: "waivers", kind: "number", read: (f) => resolveFaabByFinish(f.s).stepPct, shown: byFinish("percent"), min: 0, max: FINISH_PCT_MAX },
  { key: "faab.byFinish.finish", section: "waivers", kind: "choice", read: (f) => resolveFaabByFinish(f.s).finish, shown: byFinish("same", "step", "percent", "each"), options: () => opts(FINISH_BASES, FINISH_BASIS_LABELS) },
  { key: "waivers.mode", section: "waivers", kind: "choice", read: wv("mode"), shown: moves, options: () => opts(WAIVER_MODES, WAIVER_MODE_LABELS) },
  { key: "waivers.freeAgents", section: "waivers", kind: "choice", read: wv("freeAgents"), shown: claims, options: () => opts(FREE_AGENT_MODES, FREE_AGENT_MODE_LABELS) },
  { key: "waivers.freeAgentSystem", section: "waivers", kind: "choice", read: wv("freeAgentSystem"), shown: freeAgentRun, options: () => opts(FREE_AGENT_SYSTEMS, FREE_AGENT_SYSTEM_LABELS) },
  { key: "waivers.openPickups", section: "waivers", kind: "boolean", read: wv("openPickups"), shown: freeAgentRun },
  { key: "waivers.openAfterRunDay", section: "waivers", kind: "choice", read: wv("openAfterRunDay"), shown: openPickups, options: (f) => dayOptions(f.waivers.runDays.length ? f.waivers.runDays : EVERY_DAY) },
  { key: "waivers.openUntil", section: "waivers", kind: "choice", read: wv("openUntil"), shown: openPickups, options: () => opts(OPEN_UNTIL, OPEN_UNTIL_LABELS) },
  { key: "waivers.openUntilDay", section: "waivers", kind: "choice", read: wv("openUntilDay"), shown: (f) => openPickups(f) && f.waivers.openUntil === "weekday", options: () => dayOptions(EVERY_DAY) },
  { key: "waivers.openUntilTime", section: "waivers", kind: "time", read: wv("openUntilTime"), shown: (f) => openPickups(f) && f.waivers.openUntil === "weekday" },
  { key: "waivers.addEffective", section: "waivers", kind: "choice", read: wv("addEffective"), shown: (f) => moves(f) && (f.waivers.mode === "continual" || f.waivers.freeAgents === "instant" || openPickupsOn(f.waivers)), options: () => opts(ADD_EFFECTIVE, ADD_EFFECTIVE_LABELS) },
  { key: "waivers.runDays", section: "waivers", kind: "multi", help: "runDays", read: (f) => [...f.waivers.runDays], shown: claims, options: () => DAY_SHORT.map((label, value) => ({ value, label })) },
  { key: "waivers.runTime", section: "waivers", kind: "time", read: wv("runTime"), shown: claims },
  { key: "waivers.postDropDays", section: "waivers", kind: "number", read: wv("postDropDays"), shown: moves, min: 0, max: POST_DROP_DAYS_MAX },
  { key: "waivers.minBid", section: "waivers", kind: "number", read: wv("minBid"), shown: (f) => moves(f) && f.faabMode, min: 0, max: (f) => faabBudgetOf(f.s), money: true },
  { key: "waivers.pendingVisibleTo", section: "waivers", kind: "choice", read: wv("pendingVisibleTo"), shown: moves, options: () => opts(PENDING_CLAIM_VIEWERS, PENDING_CLAIM_VIEWER_LABELS) },
  { key: "waivers.showHighBids", section: "waivers", kind: "boolean", read: wv("showHighBids"), shown: (f) => moves(f) && f.faabMode },
  { key: "waivers.winnerPays", section: "waivers", kind: "choice", help: "waiverWinnerPays", read: wv("winnerPays"), shown: (f) => moves(f) && f.faabMode, options: () => opts(WAIVER_WINNER_PAYS, WAIVER_WINNER_PAYS_LABELS) },
  { key: "waivers.bidTieBreak", section: "waivers", kind: "choice", help: "bidTieBreak", read: wv("bidTieBreak"), shown: (f) => moves(f) && f.faabMode, options: () => opts(BID_TIE_BREAKS, BID_TIE_BREAK_LABELS) },
  { key: "waivers.groupOrder", section: "waivers", kind: "choice", help: "claimGroupOrder", read: wv("groupOrder"), shown: (f) => moves(f) && f.faabMode, options: () => opts(GROUP_ORDERS, GROUP_ORDER_LABELS) },
  { key: "waivers.blockInjured", section: "waivers", kind: "choice", read: wv("blockInjured"), shown: moves, options: () => opts(INJURED_CLAIM_BLOCKS, INJURED_CLAIM_BLOCK_LABELS) },
  { key: "waivers.blockMinors", section: "waivers", kind: "choice", read: wv("blockMinors"), shown: moves, options: () => opts(MINORS_CLAIM_BLOCKS, MINORS_CLAIM_BLOCK_LABELS) },
  { key: "waivers.requireDrop", section: "waivers", kind: "boolean", read: wv("requireDrop"), shown: moves },
  { key: "waivers.requireAdd", section: "waivers", kind: "boolean", read: wv("requireAdd"), shown: moves },
  { key: "waivers.preventChurn", section: "waivers", kind: "boolean", read: wv("preventChurn"), shown: (f) => moves(f) && f.waivers.postDropDays > 0 },
  // Season. The website shows Division Weeks at the End in every head-to-head league, beside the divisions it sets;
  // the app sets no divisions, so it shows the weeks only where the league has divisions.
  { key: "schedule.divisionWeeks", section: "divisions", kind: "number", help: "divisionWeeks", read: (f) => Number(f.s.schedule?.divisionWeeks ?? 0), shown: (f) => resolveDivisions(f.s) != null, min: 0, max: DIVISION_WEEKS_MAX },
  // Offseason
  { key: "rollover.auto", section: "autoRollover", kind: "boolean", help: "autoRollover", read: (f) => f.s.rollover?.auto === true },
  // Contract Mode: chosen when the league is created, so the app only shows it. Shown in a salary keeper
  // league (where it could have been chosen) and in every contract league.
  // The Active Roster Cap: beside the team salary cap, so only where that cap is on. Blank turns it off.
  { key: "keepers.salaryCap.activeCap", section: "keepers", kind: "number", help: "activeRosterCap", read: (f) => resolveSalaryCap(f.s).activeCap ?? null, shown: (f) => f.capOn, min: 1, max: (f) => resolveSalaryCap(f.s).amount, nullable: true, money: true },
  { key: "keepers.contracts.enabled", section: "keepers", kind: "boolean", label: "Contract Mode", help: "contractMode", read: (f) => contractModeOn(f.s), shown: (f) => contractModeOn(f.s) || keeperCostTypeOf(f.s) === "salary", lock: (f) => ({ kind: "league_type", reason: contractModeLockText(f.s) }) },
  // Keepers Use Draft Picks: asked of a No Cost league only (keeperCost.keepersUseDraftPicksAsked). Unset is Yes.
  { key: "keepers.usePicks", section: "keepers", kind: "boolean", help: "keepersUseDraftPicks", read: (f) => keepersUseDraftPicks(f.s), shown: (f) => keepersUseDraftPicksAsked(f.s) },
  // Money
  { key: "dues.amount", section: "dues", kind: "number", read: (f) => (f.s.dues?.amount != null && Number.isFinite(Number(f.s.dues.amount)) ? Number(f.s.dues.amount) : null), min: 0, max: DUES_MAX, nullable: true, money: true, zeroText: NONE_TEXT },
];

const BY_KEY = new Map(SETTING_FIELDS.map((f) => [f.key, f]));
export const settingFieldSpec = (key: string): SettingFieldSpec | undefined => BY_KEY.get(key);

/** The top-level settings sections the fields write: the only ones an app save may touch. */
export const SETTING_FIELD_SECTIONS: ReadonlySet<string> = new Set(SETTING_FIELDS.map((f) => f.key.split(".")[0]));

// ── One field as the catalog shows it ────────────────────────────────────────────────────────────────────────────────

export interface SettingField {
  key: string;
  label: string;
  /** The setting's plain help, one or two sentences, or null. */
  help: string | null;
  kind: SettingFieldKind;
  value: SettingValue;
  /** The value ready to print, as the change lines print it. */
  valueText: string;
  options: SettingOption[] | null;
  min: number | null;
  max: number | null;
  step: number | null;
  nullable: boolean;
  locked: boolean;
  lockKind: SettingLockKind | null;
  lockReason: string | null;
}

function helpKeyOf(spec: SettingFieldSpec): SettingsHelpKey | null {
  return spec.help ?? PATH_HELP[spec.key] ?? null;
}
export function settingFieldLabel(spec: SettingFieldSpec): string {
  if (spec.label) return spec.label;
  const h = helpKeyOf(spec);
  return h ? SETTINGS_HELP[h].label : settingLabel(spec.key);
}

/** An Eastern clock time as it prints: "3:00 AM Eastern", or "3:00 AM" where the label already says Eastern. */
const fmtTime = (hhmm: string, zone: boolean): string => {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return hhmm;
  const h = Number(m[1]);
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? "AM" : "PM"}${zone ? " Eastern" : ""}`;
};

/** The setting's help as the app prints it: a field whose 0 means no limit says so. */
export function settingFieldHelp(spec: SettingFieldSpec): string | null {
  const h = helpKeyOf(spec);
  const help = h ? SETTINGS_HELP[h].help : null;
  if (!spec.zeroIsNoLimit || (help && /\b0 means no limit\b/.test(help))) return help;
  return help ? `${help} ${NO_LIMIT_HELP}` : NO_LIMIT_HELP;
}

/**
 * A value as a line prints it: the choice's words, On or Off, a list's words, a time on the Eastern clock (the zone
 * left off where the label names it, "Run Time (Eastern)"), dollars as money, and a 0 that means none as its zero word
 * ("No limit" for a cap, "None" for a minimum or for dues).
 */
export function settingValueText(spec: SettingFieldSpec, value: SettingValue, f: SettingsFacts): string {
  if (value === null || value === undefined || value === "") return spec.kind === "number" && spec.nullable ? NONE_TEXT : "Not Set";
  if (spec.kind === "number" && typeof value === "number") {
    if (value === 0 && spec.zeroText) return spec.zeroText;
    if (spec.money) return fmtMoney(value);
  }
  if (spec.kind === "boolean") return value ? "On" : "Off";
  const labels = new Map((spec.key === "trades.conditions" ? CONDITION_KINDS.map((k) => ({ value: k, label: CONDITION_LABELS[k] })) : spec.options?.(f) ?? []).map((o) => [String(o.value), o.label]));
  if (spec.kind === "choice") return labels.get(String(value)) ?? String(value);
  if (spec.kind === "multi") {
    const list = Array.isArray(value) ? value : [];
    if (spec.key === "waivers.runDays" && list.length === 0) return "Every day";
    return list.length ? list.map((v) => labels.get(String(v)) ?? String(v)).join(", ") : "None";
  }
  const zone = !settingFieldLabel(spec).includes("Eastern");
  if (spec.kind === "time") return fmtTime(String(value), zone);
  if (spec.kind === "lock") return value === "first_pitch" ? "First pitch" : fmtTime(String(value), zone);
  return String(value);
}

const maxOf = (spec: SettingFieldSpec, f: SettingsFacts): number | null => (typeof spec.max === "function" ? spec.max(f) : spec.max ?? null);

export function settingField(spec: SettingFieldSpec, f: SettingsFacts): SettingField {
  const value = spec.read(f);
  const lock = spec.lock?.(f) ?? null;
  return {
    key: spec.key, label: settingFieldLabel(spec), help: settingFieldHelp(spec), kind: spec.kind,
    value, valueText: settingValueText(spec, value, f), options: spec.options ? spec.options(f) : null,
    min: spec.min ?? null, max: maxOf(spec, f), step: spec.step ?? (spec.kind === "number" ? 1 : null), nullable: spec.nullable === true,
    locked: lock != null, lockKind: lock?.kind ?? null, lockReason: lock?.reason ?? null,
  };
}

const shownFor = (spec: SettingFieldSpec, f: SettingsFacts) => (spec.shown ? spec.shown(f) : true);

/** The keys of every setting this league shows, in the fields' order. */
export const shownSettingKeys = (f: SettingsFacts): string[] => SETTING_FIELDS.filter((spec) => shownFor(spec, f)).map((spec) => spec.key);

/** The settings a save brings into view (turning FAAB bidding on shows FAAB Minimum Bid): shown after it, not before. */
export function appearedSettingKeys(before: SettingsFacts, after: SettingsFacts): string[] {
  const was = new Set(shownSettingKeys(before));
  return shownSettingKeys(after).filter((k) => !was.has(k));
}

// ── The catalog ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface SettingsCatalogSection { key: SettingsSectionKey; label: string; fields: SettingField[] }
export interface SettingsCatalogGroup { key: SettingsGroupKey; label: string; sub: string; sections: SettingsCatalogSection[] }

/** Every setting this league shows, grouped and ordered as League Settings groups them; empty sections and groups are left out. */
export function settingsCatalog(f: SettingsFacts): SettingsCatalogGroup[] {
  const bySection = new Map<SettingsSectionKey, SettingField[]>();
  for (const spec of SETTING_FIELDS) {
    if (!shownFor(spec, f)) continue;
    bySection.set(spec.section, [...(bySection.get(spec.section) ?? []), settingField(spec, f)]);
  }
  const sectionKeys = Object.keys(SETTINGS_SECTIONS) as SettingsSectionKey[];
  return draftGroupOrder(f.league.state).map((g) => ({
    key: g, label: SETTINGS_GROUPS[g].label, sub: SETTINGS_GROUPS[g].sub,
    sections: sectionKeys.filter((k) => SETTINGS_SECTIONS[k].group === g && bySection.has(k)).map((k) => ({ key: k, label: SETTINGS_SECTIONS[k].label, fields: bySection.get(k)! })),
  })).filter((g) => g.sections.length > 0);
}

// ── A change ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface SettingChangeInput { key: string; value: unknown }
/** A refused change: `code` is stable for the app, `message` is ready to print. */
export interface SettingChangeRefusal { key: string; code: "unknown_setting" | "not_offered" | "setting_locked" | "bad_value"; message: string }

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The value checked against the field's kind, choices and limits: the value to save, or why not. */
function checkValue(spec: SettingFieldSpec, raw: unknown, f: SettingsFacts): { value: SettingValue } | { problem: string } {
  const label = settingFieldLabel(spec);
  if (raw === null && spec.nullable) return { value: null };
  switch (spec.kind) {
    case "boolean":
      return typeof raw === "boolean" ? { value: raw } : { problem: `${label} must be on or off.` };
    case "number": {
      if (typeof raw !== "number" || !Number.isFinite(raw)) return { problem: `${label} must be a number.` };
      const step = spec.step ?? 1;
      if (step >= 1 && !Number.isInteger(raw)) return { problem: `${label} must be a whole number.` };
      const lo = spec.min ?? -Infinity, hi = maxOf(spec, f) ?? Infinity;
      if (raw < lo || raw > hi) return { problem: `${label} must be from ${lo} to ${hi}.` };
      return { value: raw };
    }
    case "choice": {
      const options = spec.options?.(f) ?? [];
      const hit = typeof raw === "string" || typeof raw === "number" ? options.find((o) => String(o.value) === String(raw)) : undefined;
      return hit ? { value: hit.value } : { problem: `${label} must be ${options.map((o) => o.label).join(", ")}.` };
    }
    case "multi": {
      if (!Array.isArray(raw)) return { problem: `${label} must be a list.` };
      // A list item may come as the option's value or its string ("3" for Wednesday); it is saved as the option's value.
      const allowed = new Map((spec.key === "trades.conditions" ? [...CONDITION_KINDS] : (spec.options?.(f) ?? []).map((o) => o.value)).map((v) => [String(v), v] as const));
      if (raw.some((v) => (typeof v !== "string" && typeof v !== "number") || !allowed.has(String(v)))) return { problem: `${label} has a choice it does not offer.` };
      const out = [...new Set(raw.map((v) => allowed.get(String(v))!))];
      return { value: spec.key === "waivers.runDays" || spec.key === "rules.lineups.lockDays" ? (out as number[]).sort((a, b) => a - b) : out };
    }
    case "time":
      return typeof raw === "string" && TIME.test(raw) ? { value: raw } : { problem: `${label} must be a time, HH:MM.` };
    case "lock":
      return raw === "first_pitch" || (typeof raw === "string" && TIME.test(raw)) ? { value: raw } : { problem: `${label} must be first_pitch or a time, HH:MM.` };
  }
}

/** Why this change cannot go to the save, or the value it saves. */
export function checkSettingChange(input: SettingChangeInput, f: SettingsFacts): { key: string; value: SettingValue } | SettingChangeRefusal {
  const spec = BY_KEY.get(input.key);
  if (!spec) return { key: input.key, code: "unknown_setting", message: "That setting cannot be changed in the app." };
  if (!shownFor(spec, f)) return { key: input.key, code: "not_offered", message: `${settingFieldLabel(spec)} does not apply to this league right now.` };
  const lock = spec.lock?.(f);
  if (lock) return { key: input.key, code: "setting_locked", message: lock.reason };
  const checked = checkValue(spec, input.value, f);
  return "problem" in checked ? { key: input.key, code: "bad_value", message: checked.problem } : { key: input.key, value: checked.value };
}
export const isRefusal = (x: { key: string; value: SettingValue } | SettingChangeRefusal): x is SettingChangeRefusal => "code" in x;

/** One line of a change, as the website's change preview prints it: the setting, then the value before and after. */
export type SettingChangeLine = SettingChange;

export interface SettingsChangePlan {
  /** What goes to the website's save (commissionerSettings.ts, then updateLeagueSettings): each touched section key with its whole merged value. */
  patch: Record<string, unknown>;
  /** The changes that move something, the ones the commissioner asked for and any the page makes with them. */
  lines: SettingChangeLine[];
  /** The league's settings as the save would leave them (before the save's own checks). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the settings jsonb is untyped
  after: any;
  /** The keys that move. */
  keys: string[];
}

/**
 * The checked changes as the website's save takes them. What the page does beside a change, the plan does too:
 * - a roster spot change sends the whole spot list the page would (pageSlotCounts with the change; spots at 0 and a
 *   stored IR or IR60 key the page shows as IL or IL60 are cleared);
 * - picking a vote or a timed window on a league that never stored its hours starts it on that review's standard
 *   hours (windowHoursOnPick), as League Settings does.
 */
export function planSettingChanges(changes: readonly { key: string; value: SettingValue }[], f: SettingsFacts): SettingsChangePlan {
  const asked = new Map(changes.map((c) => [c.key, c.value]));
  const review = asked.get("trades.review");
  if (typeof review === "string" && !asked.has("trades.windowHours") && f.s.trades?.windowHours == null && review !== f.review.mode) {
    const hours = Number(windowHoursOnPick(review as ReviewMode, String(f.review.windowHours), false));
    if (hours !== f.review.windowHours) asked.set("trades.windowHours", hours);
  }
  // Only what moves goes out, so a key the league never stored is not written for nothing.
  const moving = [...asked].filter(([k, v]) => !sameValue(BY_KEY.get(k)!.read(f), v));
  const lines: SettingChangeLine[] = moving.map(([k, after]) => {
    const spec = BY_KEY.get(k)!;
    return { path: k, label: settingFieldLabel(spec), before: settingValueText(spec, spec.read(f), f), after: settingValueText(spec, after, f) };
  });
  if (!moving.length) return { patch: {}, after: f.s, lines, keys: [] };
  const draft: Record<string, unknown> = {};
  const put = (path: string, value: unknown) => {
    const parts = path.split(".");
    let o = draft;
    for (const k of parts.slice(0, -1)) { if (o[k] == null || typeof o[k] !== "object") o[k] = {}; o = o[k] as Record<string, unknown>; }
    o[parts[parts.length - 1]] = value;
  };
  const slotChanges = moving.filter(([k]) => k.startsWith("roster.slots."));
  if (slotChanges.length) {
    const next: Record<string, number> = { ...f.slots };
    for (const [k, v] of slotChanges) next[k.slice("roster.slots.".length)] = Number(v);
    const stored: Record<string, unknown> = f.s.roster?.slots ?? {};
    const slots: Record<string, number | null> = {};
    for (const k of PAGE_SLOT_KEYS) if (next[k] > 0) slots[k] = next[k];
    for (const k of Object.keys(stored)) if (!(k in slots)) slots[k] = null;
    put("roster.slots", slots);
  }
  for (const [k, v] of moving) if (!k.startsWith("roster.slots.")) put(k, v);
  const plan = planAssistantSettings(f.s, draft, SETTING_FIELD_SECTIONS);
  return { patch: plan.patch, after: { ...f.s, ...plan.after }, lines, keys: moving.map(([k]) => k) };
}

/**
 * Several changes checked in order, each against the league as the ones before it leave it, so turning FAAB bidding
 * on and setting the budget can go in one request. The first refusal stops the list.
 */
export function checkSettingChanges(inputs: readonly SettingChangeInput[], f: SettingsFacts): { changes: { key: string; value: SettingValue }[] } | { refusal: SettingChangeRefusal } {
  const changes: { key: string; value: SettingValue }[] = [];
  let facts = f;
  for (const input of inputs) {
    const checked = checkSettingChange(input, facts);
    if (isRefusal(checked)) return { refusal: checked };
    changes.push(checked);
    facts = settingsFacts({ ...f.league, settings: planSettingChanges(changes, f).after });
  }
  return { changes };
}
