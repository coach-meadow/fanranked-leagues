/**
 * The setup wizard's rows: every setting of every step as one row,
 * built from the wizard's state. A row is its name, the league's answer in words, how it is changed (a card, a list of
 * choices, a number, a date, a full editor, or nothing for an answer that follows from others) and the change it
 * writes. The step on screen and the League Sheet both draw from this one list, so they can never disagree, and so do
 * "changed from FanRanked Standard", the Last Change sentences and Review.
 *
 * A new setting is one row here (and, when it has a help entry, its key on that row in shared/hosted/setupIndex.ts,
 * which setupRows.test.ts checks). Names come from SETTINGS_HELP and the rule owners' label maps, never typed again;
 * this file computes no league rule, only words and the patch a pick writes. The frame runs settle after every patch.
 * It draws nothing and loads no component, so it runs in a plain test.
 */
import { changeLine } from "@shared/hosted/changeLine";
import {
  ALL_CATEGORIES,
  categoryLabel,
  LEAGUE_TYPES,
  LEAGUE_TYPE_FIXED,
  SCORING_VALUE_LABEL,
  STANDARD_SCORING_INTRO,
  ROSTER_DEADLINES,
  DRAFT_PLANS,
  MINORS_DRAFT_PLANS,
  SLOT_COLUMNS,
  rosterPresetsFor,
  rosterPresetOf,
  rosterDeadlineSections,
  slotLine,
  customSlotIsPitching,
  isH2h,
  shortMatchupPeriod,
  draftMakesRoom,
  auctionClocksOf,
  auctionTopUpOf,
  planReversalRound,
  minorsRoundsOf,
  withMinorsPlan,
  activeRoundClock,
  windowTitle,
  faabTitle,
  type MinorsDraftKey,
  type RosterPresetKey,
  type ScoringFormat,
  type PlayoffsSection,
  type StandardScoringNotes,
} from "@shared/hosted/setup";
import { WEEKS_PER_ROUND_CHOICES, ROUND_WEEKS_CHOICES, playoffRoundCount, weeksPerRoundOf, roundWeeksOf, withStartDay, periodLabel, periodLimitLabel, type PeriodLimitKey, type PeriodKind, type PeriodSettings } from "@shared/hosted/scoringPeriods";
import { SETTINGS_HELP, type SettingsHelpKey } from "@shared/hosted/settingsHelp";
import { seasonYearLabel } from "@shared/hosted/calendar";
import { clampLeagueName, clampTeamName } from "@shared/hosted/names";
import { titleCase, sentenceCase } from "@shared/hosted/titleCase";
import { fmtMoney } from "@shared/hosted/money";
import { DAY_NAMES, DAY_SHORT, ET_ZONE, TIME_ZONES, etToday, fmtDraftStartEt, fmtHhmm, fmtIsoDay, hoursText, timeZoneLabel, withDraftZone } from "@shared/hosted/etTime";
import { categorySummary } from "@shared/hosted/statPicker";
import { isPointsFormat, scoredWeightKeys, scoringContext } from "@shared/hosted/scoringFormats";
import { H2H_MODES, H2H_MODE_LABELS, DEFAULT_DIVISION_NAMES, playoffTeamChoices, playoffTeamsLabel, resolveTiebreakers, tiebreakerOrder, tiebreakersInPlay, matchupTiebreakerOrder, matchupTiebreakersApply, h2hStandingsApply, type MatchupTiebreaker } from "@shared/hosted/standings";
import { ZERO_ZERO_MODES, ZERO_ZERO_LABELS, MIN_GAME_POINTS_HIGHEST, MIN_GAME_POINTS_LOWEST } from "@shared/hosted/scoringExtras";
import { DEFAULT_IP_PER_WEEK, GUILLOTINE_IP_HINT, GUILLOTINE_IP_PER_WEEK_MAX, guillotineTieLine, periodsFor } from "@shared/hosted/guillotine";
import { buildSeasonPlan, seasonPlanText, planDateDefaults, planWeekday, championshipWeeks, withPlayoffWeeks, resizePlayoffs, perRoundLengths, deadlineChoices, withDeadlineChoice, weekBased, DEFAULT_SEASON_PLAN, PLAN_PERIOD_KINDS, type PlanAllStar, type PlanEnd, type PlanStart } from "@shared/hosted/seasonPlan";
import { OFFSEASON_ADDS_HINT, OFFSEASON_TRADES_HINT } from "@shared/hosted/seasonMode";
import { bracketOptions, sideOptionHint, withSideOption, PLACEMENT_LABELS, TOILET_BOWL_FORMATS, TOILET_BOWL_FORMAT_LABELS, toiletBowlFormatOf, type PlacementMode, type SideOptions } from "@shared/hosted/bracket";
import { bracketPlayed } from "@shared/hosted/playoffEligibility";
import { DIVISION_WEEKS_MAX, DUES_MAX } from "@shared/hosted/settingsValidation";
import { rosterSpotTotals, rosterSpotsLine, reserveSpotsOn } from "@shared/hosted/reserveSpots";
import { DEFAULT_POOL, copiesChoicesFor, poolInWords, resolvePool } from "@shared/hosted/playerPool";
import {
  IL_QUALIFIES, IL_QUALIFIES_LABELS, LINEUP_CADENCE_LABELS, LINEUP_LOCK_SCOPES, MINORS_RULE_LABELS, NEW_LEAGUE_RESERVE_RULES, RULE_LIMITS_MAX, AUTO_START_HINT, CAP_WINDOW_WORD, capWindowOf, pitchingMinimumsApply, resolveRules,
  dailyLineupChanges, lineupCadenceOf, locksPerWindow, lockDaysOf, lockDaysHint, lockScopeHint, lockScopeLabel, lockScopeOf, lockScopeOffered, type IlQualifies, type LeagueRules, type LineupLockScope,
} from "@shared/hosted/rules";
import { naRuleText, taxiRuleText } from "@shared/hosted/rulesSummary";
import {
  ADD_EFFECTIVE, ADD_EFFECTIVE_LABELS, FREE_AGENT_MODES, FREE_AGENT_MODE_LABELS, PENDING_CLAIM_VIEWERS, PENDING_CLAIM_VIEWER_LABELS, INJURED_CLAIM_BLOCKS, INJURED_CLAIM_BLOCK_LABELS, MINORS_CLAIM_BLOCKS, MINORS_CLAIM_BLOCK_LABELS,
  CAP_ROOM_BIDS_SHORT, CAP_ROOM_BIDS_TEXT, WAIVER_WINNER_PAYS, WAIVER_WINNER_PAYS_LABELS, winnerPaysText, BID_TIE_BREAKS, BID_TIE_BREAK_LABELS, bidTieText, GROUP_ORDERS, GROUP_ORDER_LABELS, groupOrderText, DEFAULT_RUN_TIME, FAAB_BUDGET_MAX, POST_DROP_DAYS_MAX, resolveWaiverSettings, type WaiverSettings,
  FREE_AGENT_SYSTEMS, FREE_AGENT_SYSTEM_LABELS, OPEN_UNTIL, OPEN_UNTIL_LABELS, DEFAULT_OPEN_UNTIL_TIME, OPEN_PICKUPS_AFTER_HINT, freeAgentSystemOf, freeAgentSystemHint, openPickupsOn, openPickupsHint, openPickupsUntilHint, openPickupsRunDays,
} from "@shared/hosted/waivers";
import { OFFER_EXPIRY_HOURS, REVIEW_WINDOW_HOURS_MAX, TRADE_DEFAULTS, TRADE_LIMITS, TRADE_FIELD_HINTS, votesToVetoMax } from "@shared/hosted/transactions";
import { DEFAULT_ASSET_RULES } from "@shared/hosted/trades";
import { CONTRACT_GUIDE_BOX } from "@shared/hosted/contractGuideLink";
import {
  resolveContracts, faAuctionModeOf, keptModel, FA_AUCTION_NEW_LEAGUE, ROOKIE_DEAL_SALARY, ARBITRATION_MODES, CONTRACT_YEARS_MAX, CUT_PENALTY_PCTS, FLOAT_SHARE_DEFAULT, STATIC_RAISE_DEFAULT, NEW_LEAGUE_BID_SOURCE, WAIVER_BID_SOURCES, WAIVER_BID_SOURCE_LABELS, type ArbitrationMode, type ContractSalaryTypes, type FloatDown, type FloatRule, type YearsBy,
} from "@shared/hosted/keeperSalaryCap";
import { CONTRACT_MODE_LINES, salaryAfterRollover, leagueSlotCounts, keptSlotWords, keptFloatExample, keptLockExample, keptCutExample, KEPT_FA_AUCTION_HINT, KEPT_ARBITRATION_WHAT, KEPT_ARBITRATION_LANDS } from "@shared/hosted/contractMode";
import { ARBITRATION_MODE_LABELS, ARBITRATION_MODE_HINTS, LOCKED_NOT_ELIGIBLE } from "@shared/hosted/arbitration";
import { FA_AUCTION_SETTING } from "@shared/hosted/blindAuction";
import { COST_MODEL_LABELS, LATE_LABELS } from "@shared/hosted/keeperCost";
import { canonicalJson } from "@shared/hosted/canonicalJson";
import { keeperTemplatesFor, keeperTemplateOf, keeperTemplateLines, KEEPER_TEMPLATES } from "@shared/hosted/keeperTemplates";
import { keeperSections, keepersView, type KeeperSectionId } from "@shared/hosted/keeperSections";
import { LIVE_CLOCK_MAX_MINUTES, LIVE_CLOCK_MAX_SECONDS, PICK_CLOCK_MAX_HOURS, pickClockLabel } from "@shared/hosted/funDraftClock";
import { AUCTION_BIDDING_CHOICES, AUCTION_BUDGET_MAX, AUCTION_CLOCK_MIN_SECONDS, AUCTION_INCREMENT_MAX, AUCTION_MIN_BID_MAX, AUCTION_MIN_BID_MIN, AUCTION_TOP_UP_MIN_SECONDS, STANDARD_AUCTION_BIDDING, auctionBiddingOf } from "@shared/hosted/auction";
import { DRAFT_ROUNDS_MAX, DRAFT_ROUNDS_MIN, reversalRoundChoices, contractSplitLine, autopilotOffered, pickForAbsentOffered, parseAutopilotChoice } from "@shared/hosted/draftMath";
import { DRAFT_SETTINGS_COPY, autopilotChoices, autopilotStandardLine, autopilotValue } from "@shared/hosted/draftSettingsSheet";
import { DUES_COLLECT_CHOICES, PARTNER_LINK_HINT, PARTNER_URL_MAX, TREASURY_PARTNER_NAME, DUES_AMOUNT_HINT, type DuesCollectMode } from "@shared/hosted/duesCollection";
import { payoutRows, payoutsLine } from "@shared/hosted/payouts";
import { leagueLockHint, dailyChangesHint, startsMaxHint, IL_QUALIFIES_HINT, SHORT_PERIOD_NO_MINIMUM } from "@shared/hosted/rulesHints";
import type { RulesPart } from "../RulesEditor";
import {
  type WizardState, type StepKey, type WizardAdvanced, type WizardProblem, STEP_LABEL, stepsFor, settle, stepStandard, withFanRankedStandard,
  createBody, pointsCardWeights, leagueTypeLabel, scoringResetAsk, scoringForFormat, scoringStepCards, standardScoringShown, guillotineIpLine, guillotineLine, directionNotes,
  wizardTeamRange, teamRangeHint, seasonYearOptions, seasonUnderWay, wizardPlayoffs, wizardPlanFrom, wizardSideOptions, withPlayoffSides, wizardOpponents, medianGameOffered, medianGameHint, oddTeamsLine, buildScheduleHint, seasonStepSub,
  wizardCustomSlots, wizardSpotTotals, customSlotsHint, rosterRuleParts, rulesOf, autoStartApplies, isDraftAndHold,
  waiversOf, withAdvancedWaivers, wizardPostDropDays, withPostDropDays, transactionCards, transactionsGuillotineLine, instantAddsLine, REVIEW_HOURS_ANSWER, effectiveVotesToVeto, tradesFuturePicks,
  draftPlanDesc, draftRoundsHint, draftZoneHint, draftPauseApplies, draftPauseHint, auctionBudgetHint, milbTypeHint, milbBudgetHint, milbDraftNote, wizardMinorsSpots, wizardContractSplit, wizardSplitMinors, wizardMinorsPlan,
  wizardKeepingType, wizardKeeperDeadline, wizardCapAmount, withKeeperTemplate, keeperTemplateOff, wizardPayoutRows, PAUSE_FROM, PAUSE_TO,
  wizardContracts, wizardDraftOff, standardWizardKeepers, wizardBidSourceOffered,
  wizardPeriod, wizardOffseason, matchupWord, sentPeriod, stepLabel, wizardFaabByFinish, wizardReserveRoster, WIZARD_RESERVE_ROSTERS,
} from "./wizardState";
import { RESERVE_ROSTER_LABELS, RESERVE_ROSTER_RULE, isDefaultReserveRoster } from "@shared/hosted/rosterSlots";
import { FAAB_BY_FINISH_METHODS, FAAB_BY_FINISH_METHOD_LABELS, FINISH_BASES, FINISH_BASIS_LABELS, FINISH_PCT_MAX, faabByFinishPreview, type FaabByFinish, type FaabByFinishMethod, type FinishBasis } from "@shared/hosted/faabByFinish";
import { ordinal } from "@shared/hosted/ordinal";

// ── The row ──────────────────────────────────────────────────────────────────

/**
 * How a row is changed. card: the step's big choice, drawn as cards over the table. choice, number, text, date,
 * datetime, time: changed in place under the row. editor: opens today's full editor for the setting (`editor` says
 * which). info: follows from other answers and is not set directly; its action says why.
 */
export type RowKind = "card" | "choice" | "number" | "text" | "date" | "datetime" | "time" | "info" | "editor";

/** The full editors a row can open; the steps' files draw them (stepEditors.tsx). Several rows may open the same one. */
export type RowEditor =
  | "categories" | "directions" | "points" | "builtStats"
  | "roundLengths" | "divisionNames" | "tiebreakers" | "matchupTiebreakers" | "playoffTiebreakers"
  | "spots" | "customSpots" | "pool" | `rules:${RulesPart}`
  | "runDays" | "lockDays" | "byFinishPlaces" | "roundClock" | "daysOff" | `keepers:${KeeperSectionId}` | "keepers:slots" | "payouts";

export interface RowOption {
  value: string;
  label: string;
  desc?: string;
  /** A card's second line and its status line (the Scoring cards' innings rule and Open status). */
  note?: string;
  status?: { text: string; good: boolean };
  /** A card's small tag at the right of its title ("35 roster spots"). */
  tag?: string;
  /** Why this choice cannot be picked as the league is answered so far: it draws turned off, with this reason. */
  off?: string;
}

export interface SetupRow {
  step: StepKey;
  /** The row's key on its step; `${step}.${key}` names it everywhere (the sheet, the Ask box, Last Change). */
  key: string;
  label: string;
  /** A shorter name for the League Sheet, where the name and the answer share one line. Unset, the sheet uses `label`. */
  sheetLabel?: string;
  /** The league's answer, in words. */
  value: string;
  kind: RowKind;
  /** A key row shows on the League Sheet's Key tab. */
  keyRow?: boolean;
  /** The answer says nothing without the row's name (a weekday, a system's name): Review names the row beside it. */
  named?: boolean;
  /** The setting's help entry: its tip, and what the Ask box finds it by. */
  help?: SettingsHelpKey;
  /** The line under the open row (or under the cards). */
  hint?: string;
  /** An info row's reason. */
  why?: string;
  /** card and choice. */
  options?: RowOption[];
  current?: string;
  cols?: 2 | 3;
  /** A question to ask before a pick that would replace work (a format change over changed categories), or null. */
  ask?: (value: string) => string | null;
  /** number. */
  num?: { value: number | null; min: number; max: number; step?: number; decimals?: number; nullable?: boolean; placeholder?: string; pre?: string; suf?: string };
  /** text, date, datetime (an ISO time, typed in `zone`) and time. */
  input?: { value: string; min?: string; max?: string; maxLength?: number; placeholder?: string; zone?: string; url?: boolean };
  /** The change a new answer writes. The frame merges it into the state and runs settle. */
  set?: (value: any) => Partial<WizardState>;
  /** editor: which one opens. */
  editor?: RowEditor;
  /** A button under the open row that goes to another step, and to a row of it: where an answer this row follows from is picked. */
  link?: { step: StepKey; row?: string; label: string };
  /** The table the row sits in, by its heading ("Contract Length"); rows with none share the step's one table. */
  group?: string;
  /** A box under a card row's cards: a line and a link to a guide, opened in a new tab (the contract league guide, Dec 2 2026). */
  readMore?: { text: string; href: string; label: string };
}

/** What the rows need beside the state: the Eastern day, and two answers from the server. */
export interface RowContext {
  today?: string;
  /** Whether a new league may hold more than one copy of a player (GET /api/hosted/hosting); unknown is not ready. */
  copiesReady?: boolean;
  /** The Open's labels for the Scoring cards (setupScoringLabels), null when hidden. */
  open?: StandardScoringNotes | null;
}

/** The Teams hint after its range (W051): the draft room made with the league fixes the seats; Decide Later keeps them open. */
const TEAMS_LOCK_HINT = `Open teams can be added or removed until the draft room is made. Pick ${titleCase(DRAFT_PLANS.find((p) => p.key === "later")!.label)} on the Draft step to keep them open.`;

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const OFF_ON = ["Off", "On"] as const;

type Draft = Omit<SetupRow, "step">;
/** An On or Off row. */
function toggle(key: string, label: string, on: boolean, set: (v: boolean) => Partial<WizardState>, extra: Partial<Draft> = {}, words: readonly [string, string] = OFF_ON): Draft {
  return { key, label, kind: "choice", value: words[on ? 1 : 0], current: on ? "on" : "off", options: [{ value: "off", label: words[0] }, { value: "on", label: words[1] }], set: (v: string) => set(v === "on"), ...extra };
}
/** A row that picks one of a list. */
function choice(key: string, label: string, current: string, options: RowOption[], set: (v: string) => Partial<WizardState>, extra: Partial<Draft> = {}): Draft {
  return { key, label, kind: "choice", value: options.find((o) => o.value === current)?.label ?? current, current, options, set, ...extra };
}
/** A whole number row. */
function number(key: string, label: string, value: number, min: number, max: number, words: string, set: (n: number) => Partial<WizardState>, extra: Partial<Draft> = {}): Draft {
  return { key, label, kind: "number", value: words, num: { value, min, max }, set, ...extra };
}
const info = (key: string, label: string, value: string, why: string, extra: Partial<Draft> = {}): Draft => ({ key, label, kind: "info", value, why, ...extra });
const editor = (key: string, label: string, value: string, which: RowEditor, extra: Partial<Draft> = {}): Draft => ({ key, label, kind: "editor", value, editor: which, ...extra });
const helpLabel = (k: SettingsHelpKey) => SETTINGS_HELP[k].label;

// ── Patches the rows share ───────────────────────────────────────────────────

const advPatch = (s: WizardState, patch: Partial<WizardAdvanced>): Partial<WizardState> => ({ adv: { ...(s.adv ?? {}), ...patch } });
/** The rules as the league gets them with one change, saved whole as the rules editor saves them. */
export const rulesPatch = (s: WizardState, change: (r: LeagueRules) => LeagueRules): Partial<WizardState> => advPatch(s, { rules: change(resolveRules(rulesOf(s))) });
const waiversNow = (s: WizardState): WaiverSettings => resolveWaiverSettings({ waivers: waiversOf(s) }, "dynasty");
const waiverPatch = (s: WizardState, patch: Partial<WaiverSettings>): Partial<WizardState> => withAdvancedWaivers(s, { ...waiversNow(s), ...patch });
const tradeLimit = (s: WizardState, patch: NonNullable<WizardAdvanced["trades"]>): Partial<WizardState> => advPatch(s, { trades: { ...(s.adv?.trades ?? {}), ...patch } });

// ── The season the answers build ─────────────────────────────────────────────

/** The built season and its words for a setup, the same inputs the Season Calendar draws from (useSeasonPlan). */
export function seasonView(s: WizardState, today?: string) {
  const h2h = isH2h(s.scoring.format);
  const built = buildSeasonPlan(s.plan ?? DEFAULT_SEASON_PLAN, wizardPlayoffs(s), s.seasonYear, { h2h, from: wizardPlanFrom(s, today), period: s.period, teamCount: s.teamCount });
  const periods = s.leagueType === "guillotine" ? periodsFor({}, s.teamCount, built.calendar, built.frame.allStarGame) : undefined;
  return { built, text: seasonPlanText(built, { periods, trades: !isDraftAndHold(s) }) };
}

// ── Each step's rows ─────────────────────────────────────────────────────────

function basicsRows(s: WizardState, ctx: RowContext): Draft[] {
  const range = wizardTeamRange(s, ctx.today);
  const years = seasonYearOptions(s, ctx.today);
  const seasonWhy = seasonUnderWay(s.seasonYear, ctx.today) ? "This season, already under way: for a league that plays out the rest of the year. The schedule starts this week." : "The first season this league plays.";
  const multi = !!s.adv?.multiTeam;
  return [
    {
      key: "type", label: "League Type", kind: "card", cols: 3, keyRow: true, value: leagueTypeLabel(s.leagueType), current: s.leagueType, hint: LEAGUE_TYPE_FIXED,
      options: LEAGUE_TYPES.map((t) => ({ value: t.key, label: t.label, desc: t.desc })), ask: (v) => scoringResetAsk(s, { leagueType: v as WizardState["leagueType"] }, ctx.today), set: (v) => ({ leagueType: v }),
      ...(s.leagueType === "contract" ? { readMore: { ...CONTRACT_GUIDE_BOX } } : {}),
    },
    number("teams", helpLabel("teamCount"), s.teamCount, range.min, range.max, `${s.teamCount} teams`, (n) => ({ teamCount: n }), { keyRow: true, help: "teamCount", hint: `${teamRangeHint(s, ctx.today)} ${TEAMS_LOCK_HINT}` }),
    years.length > 1
      ? choice("season", "Season", String(s.seasonYear), years.map((y) => ({ value: String(y), label: seasonYearLabel(y, ctx.today ?? etToday()) })), (v) => ({ seasonYear: Number(v) }), { keyRow: true, value: String(s.seasonYear), hint: seasonWhy })
      : info("season", "Season", String(s.seasonYear), seasonWhy, { keyRow: true }),
    choice("multiTeam", helpLabel("multiTeamManagers"), multi ? "on" : "off", [
      { value: "off", label: "One team each" },
      { value: "on", label: "A manager may run more than one team", desc: "A manager who wants two teams, or a commissioner who covers an open team. Managers switch teams from the team menu. You assign the extra teams on the League tab, under Members." },
    ], (v) => advPatch(s, { multiTeam: v === "on" }), { help: "multiTeamManagers" }),
  ];
}

function scoringRows(s: WizardState, ctx: RowContext): Draft[] {
  const f = s.scoring.format;
  const points = isPointsFormat(f);
  const guillotine = s.leagueType === "guillotine";
  const built = s.scoring.customCats ?? [];
  const out: Draft[] = [{
    key: "format", label: helpLabel("scoringFormat"), kind: "card", cols: 2, keyRow: true, help: "scoringFormat", value: SCORING_VALUE_LABEL[f], current: f,
    hint: standardScoringShown(s) ? STANDARD_SCORING_INTRO : undefined,
    options: scoringStepCards(s, ctx.open ?? null).map((c) => ({ value: c.key, label: c.title, desc: c.desc, note: c.note, status: c.status })),
    ask: (v) => scoringResetAsk(s, { format: v as ScoringFormat }), set: (v) => ({ scoring: scoringForFormat(s, v as ScoringFormat) }),
  }];
  if (points) {
    // What is actually scored (W009): a stat at 0 points scores nothing, so it is counted and named as not scored, and a
    // point value off the format card's is named with its new value.
    const sc = scoringContext({ customCats: built });
    const weights = s.scoring.weights ?? {};
    const card = pointsCardWeights(s);
    const scored = new Set(scoredWeightKeys(weights));
    const moved = Object.entries(weights).filter(([k, v]) => v !== 0 && card[k] !== v).map(([k, v]) => `${categoryLabel(k, sc)} ${v}`);
    const dropped = Object.keys(card).filter((k) => !scored.has(k)).map((k) => categoryLabel(k, sc));
    const pointWords = [`${count(scored.size, "stat scores", "stats score")} points`, ...(moved.length ? [`points changed: ${moved.join(", ")}`] : []), ...(dropped.length ? [`not scored: ${dropped.join(", ")}`] : [])];
    out.push(editor("points", helpLabel("pointsPerStat"), pointWords.join(" · "), "points", { keyRow: true, help: "pointsPerStat" }));
    const floor = s.scoring.minGamePoints ?? null;
    out.push({
      key: "minGamePoints", label: helpLabel("minGamePoints"), kind: "number", help: "minGamePoints", value: floor == null ? "None" : String(floor),
      num: { value: floor, min: MIN_GAME_POINTS_LOWEST, max: MIN_GAME_POINTS_HIGHEST, decimals: 1, nullable: true, placeholder: "None" },
      hint: `The lowest one player's single game can score, from ${MIN_GAME_POINTS_LOWEST} to ${MIN_GAME_POINTS_HIGHEST}. Blank for no floor.`,
      set: (n: number | null) => { const { minGamePoints: _was, ...rest } = s.scoring; return { scoring: n == null ? rest : { ...rest, minGamePoints: n } }; },
    });
  } else {
    const sum = categorySummary(s.scoring.categories ?? [], built, s.scoring.lowerIsBetter ?? null);
    // In the catalog's order, so picking the same categories in another order reads the same; a built stat by its name.
    const at = (key: string) => { const i = ALL_CATEGORIES.indexOf(key); return i < 0 ? ALL_CATEGORIES.length : i; };
    const list = (rows: { key: string; short: string; name: string; custom: boolean }[]) => [...rows].sort((x, y) => at(x.key) - at(y.key)).map((r) => (r.custom ? r.name : r.short)).join(", ") || "None";
    out.push(editor("catsHit", "Hitting Categories", list(sum.hitting), "categories", { keyRow: true, help: "categories" }));
    out.push(editor("catsPit", "Pitching Categories", list(sum.pitching), "categories", { keyRow: true, help: "categories" }));
    if (f === "h2h_categories") {
      out.push(choice("h2hRecord", helpLabel("h2hRecord"), s.scoring.h2hMode ?? "each_category", H2H_MODES.map((k) => ({ value: k, label: H2H_MODE_LABELS[k] })), (v) => ({ scoring: { ...s.scoring, h2hMode: v as (typeof H2H_MODES)[number] } }), { help: "h2hRecord", hint: "One result per category, or one per matchup." }));
    }
    if (guillotine) {
      const ip = s.guillotineIp ?? DEFAULT_IP_PER_WEEK;
      out.push(number("guillotineIp", helpLabel("guillotineIpPerWeek"), ip, 0, GUILLOTINE_IP_PER_WEEK_MAX, ip > 0 ? `${ip} a week` : "None", (n) => ({ guillotineIp: n }), { keyRow: true, help: "guillotineIpPerWeek", hint: [GUILLOTINE_IP_HINT, guillotineIpLine(s)].filter(Boolean).join(" ") }));
    } else if (pitchingMinimumsApply(f, false)) {
      const r = resolveRules(rulesOf(s));
      const per = CAP_WINDOW_WORD[capWindowOf(f, false)];
      const parts = [...(r.ipMinimum > 0 ? [`${num(r.ipMinimum)} minimum per ${per}`] : []), ...(r.ipMax > 0 ? [`${num(r.ipMax)} maximum per ${per}`] : [])];
      // The Season step's Scoring Period sets the standard minimum: none on Daily or Semi-Weekly, and
      // the row says why while the league has none there.
      const why = `${per === "season" ? "A staff still under the minimum at season's end" : "A staff under the minimum"} loses its pitching rate categories, and innings past the maximum do not count. Change either under ${LINEUP_RULES_LABEL} on the ${STEP_LABEL.lineups} step.`;
      out.push(info("innings", "Innings", parts.join(", ") || "No minimum or maximum", r.ipMinimum === 0 && isH2h(f) && shortMatchupPeriod(s.period) ? `${SHORT_PERIOD_NO_MINIMUM} ${why}` : why, { keyRow: true }));
    }
    const flips = directionNotes(s);
    out.push(editor("directions", "Which Way Wins", flips.length ? flips.join(", ") : "The usual way in every category", "directions"));
  }
  const builtName = (c: { key: string; label: string }) => c.label.trim() || c.key;
  const inUse = new Set(points ? scoredWeightKeys(s.scoring.weights ?? {}) : s.scoring.categories ?? []);
  // A built stat that is not picked, or scores 0 points, is named as not scored (W009).
  out.push(editor("builtStats", helpLabel("customCategories"), built.length ? built.map((c) => (inUse.has(c.key) ? builtName(c) : `${builtName(c)} (not scored)`)).join(", ") : "None built", "builtStats", { help: "customCategories" }));
  return out;
}

const SIDE_HELP = { reseed: "reseedEachRound", consolation: "consolationBracket", divisionWinnersFirst: "divisionWinnersFirst", toiletBowl: "toiletBowl", placement: "placementGames" } as const satisfies Record<keyof SideOptions, SettingsHelpKey>;

function seasonRows(s: WizardState, ctx: RowContext): Draft[] {
  const format = s.scoring.format;
  const h2h = isH2h(format);
  const standings = h2hStandingsApply(format);
  const guillotine = s.leagueType === "guillotine";
  const plan = s.plan ?? DEFAULT_SEASON_PLAN;
  const { built, text } = seasonView(s, ctx.today);
  const f = built.frame;
  const dates = planDateDefaults(f);
  const setPlan = (patch: Partial<typeof plan>): Partial<WizardState> => ({ plan: { ...plan, ...patch } });
  const t = text.summary;
  const a = s.adv ?? {};
  const out: Draft[] = [];

  const mlbDates = ([["Opening Day", f.openingDay], ["First half ends", f.firstHalfEnds], ["All-Star Game", f.allStarGame], ["Second half starts", f.secondHalfStarts], ["Last game", f.lastGame]] as const)
    .map(([label, d]) => `${label} ${d ? planWeekday(d) : "not published"}`).join(". ");
  out.push(info("mlb", "MLB Season", `${planWeekday(f.openingDay)} to ${planWeekday(f.lastGame)}`, `${mlbDates}. ${f.published ? `From MLB's published ${s.seasonYear} schedule.` : `MLB has not published the ${s.seasonYear} schedule yet. Until it does, the season runs on these estimated dates.`}`));

  // The scoring period, a head-to-head league's: the plan is cut into it, so the calendar, the special
  // weeks below and the Regular Season row all follow it. The periods and their words are seasonPlan.ts's; playoff
  // rounds stay whole weeks in every one of them. A league without matchups has no period to pick.
  if (h2h) {
    const p = wizardPeriod(s);
    const setPeriod = (next: PeriodSettings): Partial<WizardState> => ({ period: next });
    const days = DAY_NAMES.map((d, i) => ({ value: String(i), label: d }));
    out.push(choice("period", helpLabel("scoringPeriod"), p.kind, PLAN_PERIOD_KINDS.map((k) => ({ value: k.key, label: k.label, desc: k.desc })),
      // A semi-weekly split never lands on the day the week starts (scoringPeriods.ts withStartDay keeps the two apart).
      (k) => setPeriod(withStartDay({ ...p, kind: k as PeriodKind }, p.startDay)), { keyRow: true, named: true, help: "scoringPeriod" }));
    if (weekBased(p)) out.push(choice("weekStart", helpLabel("weekStartsOn"), String(p.startDay), days, (v) => setPeriod(withStartDay(p, Number(v))), { named: true, help: "weekStartsOn", hint: `${periodLabel(p)}.` }));
    if (p.kind === "semiweekly") out.push(choice("secondPeriod", helpLabel("secondPeriodStart"), String(p.splitDay), days.filter((d) => d.value !== String(p.startDay)), (v) => setPeriod({ ...p, splitDay: Number(v) }), { named: true, help: "secondPeriodStart", hint: `${periodLabel(p)}.` }));
  }

  out.push({
    key: "start", label: helpLabel("seasonStart"), kind: "choice", help: "seasonStart", value: text.startLine, current: text.startChoice, hint: [text.startNote, h2h ? text.startHint : null].filter(Boolean).join(". "),
    options: [{ value: "opening", label: "Start on Opening Day" }, ...(text.skipStartOffered ? [{ value: "skip", label: text.skipLabel }] : []), { value: "custom", label: "Start on a date you pick" }],
    set: (v: PlanStart) => setPlan(v === "custom" ? { start: "custom", startDate: plan.startDate ?? dates.startDate } : { start: v }),
  });
  if (plan.start === "custom") {
    const d = plan.startDate ?? dates.startDate;
    out.push({ key: "startDate", label: "Start Date", kind: "date", value: fmtIsoDay(d), input: { value: d, min: f.openingDay, max: f.lastGame }, set: (v: string) => (v ? setPlan({ start: "custom", startDate: v }) : {}) });
  }
  if (h2h && plan.start === "opening" && text.openingDays > 0) {
    out.push(choice("openingDays", text.openingDaysTitle, plan.openingDays, [{ value: "combine", label: text.combineLabel }, { value: "own", label: text.ownLabel }], (v) => setPlan({ openingDays: v as typeof plan.openingDays })));
  }
  if (h2h) {
    out.push(text.allStarChoices.length
      ? { key: "allStar", label: helpLabel("allStarBreak"), kind: "choice", help: "allStarBreak", value: text.allStarLine, current: text.allStarChoice, hint: text.allStarNote, options: text.allStarChoices.map((c) => ({ value: c.key, label: c.label })), set: (v: PlanAllStar) => setPlan({ allStar: v }) }
      : info("allStar", helpLabel("allStarBreak"), text.allStarLine, text.allStarNote, { help: "allStarBreak" }));
  }
  out.push({
    key: "end", label: helpLabel("seasonEnd"), kind: "choice", help: "seasonEnd", value: text.endLine, current: plan.end, hint: text.endNote,
    options: [{ value: "last", label: text.endLabel }, { value: "skip", label: text.skipEndLabel }, { value: "custom", label: "End on a date you pick" }],
    set: (v: PlanEnd) => setPlan(v === "custom" ? { end: "custom", endDate: plan.endDate ?? dates.endDate } : { end: v }),
  });
  if (plan.end === "custom") {
    const d = plan.endDate ?? dates.endDate;
    out.push({ key: "endDate", label: "End Date", kind: "date", value: fmtIsoDay(d), input: { value: d, min: f.openingDay, max: f.lastGame }, set: (v: string) => (v ? setPlan({ end: "custom", endDate: v }) : {}) });
  }
  out.push(info("regular", "Regular Season", t.periods ? `${t.periods} cut periods, ${t.regularSpan}` : `${t.regularWeeks} ${text.regularWord.replace(/^regular /, "")}, ${t.regularSpan}`, seasonStepSub(s), { keyRow: true }));

  if (!h2h) {
    out.push(info("playoffTeams", "Playoffs", guillotine ? "None, the last team standing wins" : "None, final standings decide", seasonStepSub(s), { keyRow: true }));
    if (guillotine) out.push(info("cuts", "Cuts", `${guillotineLine(s, ctx.today)}.`, [guillotineIpLine(s), guillotineTieLine(format)].filter(Boolean).join(" ")));
    return out;
  }

  const p = s.playoffs;
  const bracket = bracketPlayed(format, p.teams);
  const setPlayoffs = (v: unknown): Partial<WizardState> => ({ playoffs: v as PlayoffsSection });
  out.push({
    key: "playoffTeams", label: helpLabel("playoffTeams"), kind: "choice", help: "playoffTeams", keyRow: true, current: String(p.teams),
    value: bracket && t.playoffSpan ? `${count(Math.min(p.teams, s.teamCount), "team")}, ${t.playoffSpan}` : "None",
    options: [{ value: "0", label: "No playoffs" }, ...playoffTeamChoices(s.teamCount, p.teams).map((n) => ({ value: String(n), label: playoffTeamsLabel(n) }))],
    set: (v: string) => setPlayoffs(resizePlayoffs(p, Number(v))),
  });
  if (bracket) {
    const rounds = playoffRoundCount(p.teams);
    const wpr = weeksPerRoundOf(p), champ = championshipWeeks(p);
    const byRound = perRoundLengths(p);
    const weeks = (list: readonly number[], cur: number) => (list.includes(cur) ? [...list] : [...list, cur].sort((x, y) => x - y)).map((n) => ({ value: String(n), label: count(n, "week") }));
    if (!byRound) {
      // One length for every round until the Championship is given its own: Weeks per Playoff Round moves the
      // Championship with it while the two still match, as the old Standard step did.
      out.push(choice("weeksPerRound", helpLabel("weeksPerRound"), String(wpr), weeks(WEEKS_PER_ROUND_CHOICES, wpr), (v) => setPlayoffs(withPlayoffWeeks(p, champ === wpr ? { weeksPerRound: Number(v), championship: Number(v) } : { weeksPerRound: Number(v) })), { help: "weeksPerRound" }));
      out.push(choice("championship", helpLabel("championshipWeeks"), String(champ), weeks(ROUND_WEEKS_CHOICES, champ), (v) => setPlayoffs(withPlayoffWeeks(p, { championship: Number(v) })), { help: "championshipWeeks" }));
    }
    if (rounds >= 3 || byRound) {
      const lens = Array.from({ length: rounds }, (_, i) => roundWeeksOf(p, i + 1));
      out.push(editor("roundLengths", helpLabel("playoffRoundLengths"), byRound ? `${lens.join(", ")} weeks by round` : "Off", "roundLengths", { help: "playoffRoundLengths", hint: "Off, the rounds before the Championship run the weeks per playoff round and the Championship runs the Championship Weeks." }));
    }
    const planTeams = wizardPlayoffs(s).teams;
    const ok = bracketOptions(planTeams, { teamCount: s.teamCount, divisions: s.divisionNames.length });
    const sides = wizardSideOptions(s);
    const setSide = (patch: Partial<SideOptions>) => withPlayoffSides(s, withSideOption(sides, patch, planTeams));
    for (const k of ["reseed", "consolation", "divisionWinnersFirst", "toiletBowl"] as const) {
      if (ok[k]) out.push(toggle(k, helpLabel(SIDE_HELP[k]), sides[k], (v) => setSide({ [k]: v }), { help: SIDE_HELP[k], hint: sideOptionHint(k, ok) }));
      // Dec 5 2026: how the toilet bowl plays, once it is on.
      if (k === "toiletBowl" && ok.toiletBowl && sides.toiletBowl) {
        const tf = toiletBowlFormatOf(a.playoffs);
        out.push(choice("toiletBowlFormat", helpLabel("toiletBowlFormat"), tf, TOILET_BOWL_FORMATS.map((m) => ({ value: m, label: TOILET_BOWL_FORMAT_LABELS[m] })), (v) => advPatch(s, { playoffs: { ...(a.playoffs ?? {}), toiletBowlFormat: v === "winners" ? "winners" : undefined } }), { help: "toiletBowlFormat", hint: "Winner moves on seeds the teams that miss by record and gives every one of them a place." }));
      }
    }
    if (ok.placements.length > 1) {
      out.push(choice("placement", helpLabel("placementGames"), sides.placement, ok.placements.map((m) => ({ value: m, label: PLACEMENT_LABELS[m] })), (v) => setSide({ placement: v as PlacementMode }), { help: "placementGames", hint: sideOptionHint("placement", ok) }));
    }
  }
  if (standings) {
    const n = s.divisionNames.length;
    out.push(choice("divisions", "Divisions", String(n), [{ value: "0", label: "None" }, ...[2, 3, 4, 5, 6].map((d) => ({ value: String(d), label: `${d} divisions` }))],
      (v) => ({ divisionNames: Number(v) < 2 ? [] : Array.from({ length: Number(v) }, (_, i) => s.divisionNames[i] ?? DEFAULT_DIVISION_NAMES[i]) }),
      { hint: "Teams are dealt into divisions in order; move them under Settings > Season > Divisions later.", value: n >= 2 ? `${n} divisions` : n === 1 ? "1 division" : "None" }));
    if (n >= 2) out.push(editor("divisionNames", helpLabel("divisionNames"), s.divisionNames.map((x) => x.trim() || "Unnamed").join(", "), "divisionNames", { help: "divisionNames" }));
    const opponents = wizardOpponents(s);
    out.push(number("opponents", helpLabel("opponentsPerPeriod"), opponents, 1, Math.max(1, s.teamCount - 1), opponents === 1 ? "One opponent" : `${opponents} opponents`, (v) => advPatch(s, { opponentsPerPeriod: v > 1 ? v : undefined }), { help: "opponentsPerPeriod", hint: "How many teams each team plays in a period. 1 is the usual one matchup a week." }));
    if (n >= 2 && opponents === 1) {
      const dw = Number(a.divisionWeeks) || 0;
      out.push(number("divisionWeeks", helpLabel("divisionWeeks"), dw, 0, DIVISION_WEEKS_MAX, dw > 0 ? count(dw, "week") : "None", (v) => advPatch(s, { divisionWeeks: v }), { help: "divisionWeeks", hint: "Weeks at the end of the schedule played inside the division. 0 for none." }));
    }
    if (medianGameOffered(s)) out.push(toggle("medianGame", helpLabel("medianGame"), !!a.medianGame, (v) => advPatch(s, { medianGame: v || undefined }), { help: "medianGame", hint: medianGameHint(s) }));
    out.push(choice("zeroZero", helpLabel("countZeroZero"), a.zeroZero ?? "count", ZERO_ZERO_MODES.map((k) => ({ value: k, label: ZERO_ZERO_LABELS[k] })), (v) => advPatch(s, { zeroZero: v === "skip" ? "skip" : undefined }), { help: "countZeroZero", hint: "Do not count leaves a 0-0 category or matchup out of the record." }));
    const order = tiebreakersInPlay(resolveTiebreakers({ tiebreakers: a.tiebreakers }).slice(0, 3), n);
    out.push(editor("tiebreakers", helpLabel("tiebreakers"), tiebreakerOrder(order, format), "tiebreakers", { help: "tiebreakers", hint: "Applied in order when teams finish level." }));
    if (matchupTiebreakersApply(s)) {
      out.push(editor("matchupTiebreakers", helpLabel("matchupTiebreakers"), a.matchupTiebreakers?.length ? matchupTiebreakerOrder(a.matchupTiebreakers as MatchupTiebreaker[], format, false) : "None, the tie stands", "matchupTiebreakers", { help: "matchupTiebreakers", hint: "What decides a tied regular-season matchup. With none, the tie stands." }));
    }
    if (bracket) {
      out.push(editor("playoffTiebreakers", helpLabel("playoffTiebreakers"), matchupTiebreakerOrder((a.playoffTiebreakers ?? ["highest_seed"]) as MatchupTiebreaker[], format, true), "playoffTiebreakers", { help: "playoffTiebreakers", hint: "What decides a tied playoff matchup. The higher seed moves on when no rule separates the teams." }));
    }
  }
  out.push(toggle("buildSchedule", "Build the Schedule Now", s.buildSchedule, (v) => ({ buildSchedule: v }), { hint: buildScheduleHint(s) }, ["No, build it later", "Yes"]));
  const odd = oddTeamsLine(s);
  if (odd) out.push(info("oddTeams", "Odd Team Count", wizardOpponents(s) > 1 ? "A game fewer in some periods" : `One team sits out each ${matchupWord(s)}`, odd, { keyRow: true }));
  return out;
}

/** The slots of one column of the spot grid in words ("C, 1B, 2B, 3B, SS, IF, 4 OF, UTIL"), custom spots with the side they play on. */
function spotsLine(s: WizardState, side: "hitters" | "pitchers"): string {
  const only = Object.fromEntries(SLOT_COLUMNS[side].map((k) => [k, s.slots[k] ?? 0]));
  return slotLine(only, wizardCustomSlots(s).filter((c) => customSlotIsPitching(c) === (side === "pitchers"))) || "None";
}

/** A whole number as the rows print it: "1,400". */
const num = (n: number) => n.toLocaleString("en-US");
/** A row's words start with a capital, whatever the first of them is. */
const capital = (t: string) => `${t.charAt(0).toUpperCase()}${t.slice(1)}`;

/** Each rule editor's own part of the rules, to tell whether anything in it is off the standard. */
function ruleParts(r: LeagueRules) {
  const { il, minors, offseason, lineupVisibility, ...roster } = r.roster;
  const { qualifies: _fits, ...ilRules } = il;
  const { cadence: _cadence, lock: _lock, ...lineups } = r.lineups;
  return {
    eligibility: r.eligibility, rookies: roster, il: ilRules, minors, offseason, limits: r.transactions,
    lineups: { lineups, lineupVisibility, bestBall: r.bestBall, gamesCapPerSlot: r.gamesCapPerSlot, gamesCapBySlot: r.gamesCapBySlot, ipMinimum: r.ipMinimum, gsMinimum: r.gsMinimum, gamesMinimum: r.gamesMinimum, ipMax: r.ipMax },
  };
}
/**
 * Each rule editor's row in words: the standard in a few words, or what the league set. `base` is the league with no rule
 * changed; `period` is the scoring period the league is sent (sentPeriod), which the per-period add limits name.
 */
function ruleWords(r: LeagueRules, base: LeagueRules, period: PeriodSettings | undefined) {
  const e = r.eligibility as unknown as Record<string, unknown>;
  const eligibility = `${e.hitterPrior} games last season or ${e.hitterCurrent} this season${e.primaryOnly ? ", one position per player" : ""}`;
  const rookies: string[] = [];
  if (r.roster.mlbTeamMax > 0) rookies.push(`at most ${r.roster.mlbTeamMax} from one MLB team`);
  if (r.roster.rookies.min > 0) rookies.push(`at least ${count(r.roster.rookies.min, "rookie")}`);
  if (r.roster.rookies.max > 0) rookies.push(`at most ${count(r.roster.rookies.max, "rookie")}`);
  const minActive = Object.values(r.roster.minActive).filter((n) => n > 0).length;
  if (minActive) rookies.push(`minimum starters in ${count(minActive, "spot")}`);
  if (r.roster.na.fits !== NEW_LEAGUE_RESERVE_RULES.na.fits) rookies.push(`NA spots: ${naRuleText(r).short.toLowerCase()}`);
  if (r.roster.taxi.fits !== NEW_LEAGUE_RESERVE_RULES.taxi.fits) rookies.push(`taxi spots: ${taxiRuleText(r).short.toLowerCase()}`);
  if (r.roster.taxi.ageMax > 0) rookies.push(`taxi spots to age ${r.roster.taxi.ageMax}`);
  const il = [count(r.roster.il.graceDays, "grace day"), r.roster.il.forceActivation ? "activation forced when healthy" : "no forced activation", ...(r.roster.il.replacementSpots > 0 ? [count(r.roster.il.replacementSpots, "replacement spot")] : []), ...(r.roster.il.autoPark ? ["auto-move to the IL"] : [])];
  const minors = [MINORS_RULE_LABELS[r.roster.minors.rule], ...(r.roster.minors.locked ? ["players locked in minors spots"] : []), ...(r.roster.minors.autoGraduate ? [] : ["no graduation"])];
  const offseason = [r.roster.offseason.expandedMax > 0 ? `${r.roster.offseason.expandedMax} players until cut-down day` : "the in-season roster size", ...(r.roster.offseason.enforceCutDown ? [] : ["cut-down day not enforced"])];
  const lineups: string[] = [];
  if (r.roster.lineupVisibility === "own") lineups.push("lineups private until they lock");
  if (r.bestBall && !base.bestBall) lineups.push("auto-set best lineup");
  if (r.lineups.lockByDay && Object.keys(r.lineups.lockByDay).length) lineups.push("lock times by day");
  if (r.gamesCapPerSlot > 0) lineups.push(`hitter games cap ${num(r.gamesCapPerSlot)}`);
  if (r.ipMinimum !== base.ipMinimum) lineups.push(r.ipMinimum > 0 ? `${num(r.ipMinimum)} innings minimum` : "no innings minimum");
  if (r.gsMinimum > 0) lineups.push(`${num(r.gsMinimum)} starts minimum`);
  if (r.gamesMinimum > 0) lineups.push(`${num(r.gamesMinimum)} games minimum`);
  if (r.ipMax !== base.ipMax) lineups.push(r.ipMax > 0 ? `${num(r.ipMax)} innings maximum` : "no innings maximum");
  if (Object.keys(r.gamesCapBySlot).length) lineups.push("games caps by spot");
  const tx = r.transactions;
  // The per-period limits name the period the league is sent: "7 adds per day".
  const perPeriod = (k: PeriodLimitKey) => periodLimitLabel(k, period).toLowerCase();
  const limits = [
    ...(tx.weeklyLimit > 0 ? [`${tx.weeklyLimit} ${perPeriod("addsPerWeek")}`] : []), ...(tx.seasonLimit > 0 ? [`${tx.seasonLimit} adds per season`] : []),
    ...(tx.faWeeklyLimit > 0 ? [`${tx.faWeeklyLimit} ${perPeriod("faAddsPerWeek")}`] : []), ...(tx.faSeasonLimit > 0 ? [`${tx.faSeasonLimit} free agent adds per season`] : []),
    ...(tx.claimWeeklyLimit > 0 ? [`${tx.claimWeeklyLimit} ${perPeriod("claimsPerWeek")}`] : []), ...(tx.claimSeasonLimit > 0 ? [`${tx.claimSeasonLimit} waiver claims per season`] : []),
  ];
  const sentence = (list: string[], none: string) => (list.length ? capital(list.join(", ")) : none);
  return { eligibility, rookies: sentence(rookies, "No limits"), il: capital(il.join(", ")), minors: minors.join(", "), offseason: capital(offseason.join(", ")), lineups: sentence(lineups, "Standard"), limits: sentence(limits, "None") };
}
/**
 * What each rule editor's row says. A rule the words above do not name (a minors career limit, a games cap on one
 * spot's own number) still reads as a change (W059): where a part is off the standard and its words are the
 * standard's, the row says other rules were changed, so the sheet marks it and the step can be put back.
 */
function ruleValues(s: WizardState) {
  const r = resolveRules(rulesOf(s));
  const base = resolveRules(rulesOf({ ...s, adv: { ...(s.adv ?? {}), rules: undefined } }));
  const words = ruleWords(r, base, sentPeriod(s)), plain = ruleWords(base, base, sentPeriod(s));
  const now = ruleParts(r), std = ruleParts(base);
  const out = { ...words };
  for (const k of Object.keys(words) as (keyof typeof words)[]) {
    if (words[k] === plain[k] && canonicalJson(now[k]) !== canonicalJson(std[k])) out[k] = `${words[k]}, with other rules changed`;
  }
  return { rules: r, ...out };
}

/** The Lineups step's row for the lineup rules editor; Scoring's Innings row points to it by this name. */
const LINEUP_RULES_LABEL = "Lineup Rules";

function rostersRows(s: WizardState, ctx: RowContext): Draft[] {
  const bestBall = isDraftAndHold(s);
  const shapes = rosterPresetsFor(s.leagueType);
  const totals = wizardSpotTotals(s);
  const shapeKey = s.rosterPreset === "custom" ? rosterPresetOf(s.slots, shapes) : s.rosterPreset;
  const shape = shapes.find((x) => x.key === shapeKey);
  const reserves = ([[totals.bench, "bench"], [totals.il, "IL"], [totals.il60, "60-day IL"], [totals.na, "NA"], [totals.taxi, "taxi"], [totals.minors, "minors"], [totals.reserve, "reserve"]] as const).filter(([n]) => n > 0).map(([n, w]) => `${n} ${w}`);
  const custom = wizardCustomSlots(s);
  const pool = poolInWords(resolvePool({ pool: { ...DEFAULT_POOL, mode: s.pool?.mode ?? "all", teams: s.pool?.teams ?? [] } }));
  const on = reserveSpotsOn(s.slots);
  const { parts } = rosterRuleParts(s);
  const v = ruleValues(s);
  const copies = s.copies ?? 1;
  const out: Draft[] = [
    {
      key: "shape", label: helpLabel("rosterShape"), kind: "card", cols: shapes.length > 2 ? 3 : 2, keyRow: true, help: "rosterShape", current: shapeKey ?? "", value: `${shape ? shape.label : "Custom"}${shape && custom.length ? ` plus ${count(custom.reduce((n, c) => n + c.count, 0), "custom spot")}` : ""}, ${count(totals.all, "spot")}`,
      options: shapes.map((x) => { const t = rosterSpotTotals({ roster: { slots: x.slots } }); return { value: x.key, label: x.label, desc: `${x.desc} ${rosterSpotsLine(t)}.`, tag: `${t.all} roster spots` }; }),
      set: (k: RosterPresetKey) => ({ rosterPreset: k, slots: { ...shapes.find((x) => x.key === k)!.slots } }),
    },
    editor("spotsHit", "Hitting Spots", spotsLine(s, "hitters"), "spots", { keyRow: true, help: "rosterSlots" }),
    editor("spotsPit", "Pitching Spots", spotsLine(s, "pitchers"), "spots", { keyRow: true }),
    editor("spotsReserve", bestBall ? "Bench" : "Bench and Reserve Spots", reserves.join(", ") || "None", "spots", { keyRow: true }),
    editor("customSpots", helpLabel("customSlots"), custom.length ? count(custom.length, "custom spot") : "None", "customSpots", { help: "customSlots", hint: customSlotsHint(s) }),
    editor("pool", helpLabel("playerPool"), pool ?? "All of MLB", "pool", { keyRow: true, help: "playerPool" }),
  ];
  // Counts As Reserve Roster: the standard, or the Bench too. Any other set is picked in League Settings.
  if (!bestBall) {
    const picked = wizardReserveRoster(s);
    const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((k) => b.includes(k));
    const current = isDefaultReserveRoster(picked) ? "standard" : same(picked, WIZARD_RESERVE_ROSTERS.bench) ? "bench" : "custom";
    const options: RowOption[] = [
      { value: "standard", label: "Reserve spots only", desc: "IL, 60-Day IL, Minors, NA, Taxi and Reserve spots. The Bench counts as active." },
      { value: "bench", label: "Reserve spots and the Bench", desc: "The Active Roster is the lineup. No lineup move or automatic lineup may put it over the Active Roster Cap." },
      ...(current === "custom" ? [{ value: "custom", label: picked.map((k) => RESERVE_ROSTER_LABELS[k]).join(", ") || "None" }] : []),
    ];
    out.push(choice("reserveRoster", helpLabel("reserveRoster"), current, options, (x) => (x === "custom" ? {} : advPatch(s, { reserveRoster: x === "standard" ? undefined : [...WIZARD_RESERVE_ROSTERS.bench] })),
      { help: "reserveRoster", hint: `${RESERVE_ROSTER_RULE} Any other set of spots can be picked under League Settings > Rosters.` }));
  }
  // W031: only once the server can hold more than one copy, or when a resumed setup already asks for more.
  if (ctx.copiesReady || copies > 1) {
    out.push(choice("copies", helpLabel("copiesOfPlayer"), String(copies), copiesChoicesFor(!!ctx.copiesReady, copies).map((c) => ({ value: String(c.value), label: c.label })), (x) => ({ copies: Number(x) || 1 }),
      { help: "copiesOfPlayer", hint: "How many teams may roster the same player. A team never holds him twice. Leave it at 1 unless the league is built for it. Not with a salary cap, keeper costs or an auction draft." }));
  }
  // Only on a roster with IL spots (W068); rulesOf sends the standard answer otherwise.
  if (on.il) out.push(choice("ilFits", helpLabel("ilQualifies"), s.il, IL_QUALIFIES.map((q) => ({ value: q, label: IL_QUALIFIES_LABELS[q] })), (x) => ({ il: x as IlQualifies }), { help: "ilQualifies", hint: IL_QUALIFIES_HINT }));
  if (parts.includes("eligibility")) out.push(editor("eligibility", "Position Eligibility", v.eligibility, "rules:eligibility"));
  if (parts.includes("rookies")) out.push(editor("rookies", "Rookies and Starters", v.rookies, "rules:rookies"));
  if (parts.includes("il") && on.il) out.push(editor("ilRules", "Injured List", v.il, "rules:il"));
  if (parts.includes("minors") && on.minors) out.push(editor("minorsRules", "Minors Spots", v.minors, "rules:minors"));
  if (parts.includes("offseason")) out.push(editor("offseason", "Offseason Rosters", v.offseason, "rules:offseason"));
  // Allow Illegal Moves (League Settings > Rosters > Roster Legality), in a league that makes moves.
  if (!bestBall) {
    const allow = !!s.adv?.allowIllegal;
    out.push(toggle("illegalMoves", helpLabel("allowIllegalMoves"), allow, (on) => advPatch(s, { allowIllegal: on || undefined }), {
      help: "allowIllegalMoves",
      options: [{ value: "off", label: OFF_ON[0], desc: "A move that would break the roster rules is refused." }, { value: "on", label: OFF_ON[1], desc: "The move goes through and the team must fix its roster." }],
    }));
  }
  return out;
}

function lineupsRows(s: WizardState): Draft[] {
  const bestBall = isDraftAndHold(s);
  const v = ruleValues(s);
  const window = capWindowOf(s.scoring.format, s.leagueType === "guillotine");
  const out: Draft[] = [];
  if (bestBall) {
    // Best ball: nobody sets a lineup or makes a move, so there is no roster deadline to pick.
    out.push(info("deadline", helpLabel("rosterDeadline"), "None, every lineup is set for the team", "Best ball: the best legal lineup is set for every team each day, so there is no lineup to set and no roster deadline.", { keyRow: true, help: "rosterDeadline" }));
  } else {
    const cadence = rosterDeadlineSections(s.deadline).lineups.cadence;
    const card = (k: WizardState["deadline"]) => ROSTER_DEADLINES.find((d) => d.key === k)!;
    const daily = card("daily_today"), weekly = card("weekly");
    out.push({
      key: "deadline", label: helpLabel("rosterDeadline"), kind: "card", cols: 2, keyRow: true, help: "rosterDeadline", current: cadence, value: LINEUP_CADENCE_LABELS[cadence],
      options: [
        { value: "daily", label: LINEUP_CADENCE_LABELS.daily, desc: daily.desc.slice(0, daily.desc.length - daily.moves.length).trim() },
        { value: "weekly", label: LINEUP_CADENCE_LABELS.weekly, desc: weekly.desc },
      ],
      // Daily keeps the pickup answer it had; coming back from Weekly it starts on the standard (a pickup counts today).
      set: (k: string) => ({ deadline: k === "weekly" ? "weekly" : s.deadline === "weekly" ? "daily_today" : s.deadline }),
    });
    // Daily Lineup Changes, under a Weekly deadline: the lineup is set by the day while moves stay weekly.
    // Not where the best lineup is set for every team, as in League Settings (rules.ts owns each condition).
    if (!v.rules.bestBall && locksPerWindow(v.rules)) {
      out.push(toggle("dailyChanges", helpLabel("dailyLineupChanges"), dailyLineupChanges(v.rules), (on) => ({ dailyChanges: on || undefined }), { keyRow: true, help: "dailyLineupChanges", hint: dailyChangesHint(v.rules.lineups.cadence) }));
    }
    // Extra Lock Days: a weekly lineup that locks again during the week, the matchup still the week.
    if (!v.rules.bestBall && v.rules.lineups.cadence === "weekly") {
      const start = wizardPeriod(s).startDay;
      const extra = lockDaysOf(v.rules, start);
      out.push(editor("lockDays", helpLabel("lockDays"), extra.length ? extra.map((d) => DAY_SHORT[d]).join(", ") : "None", "lockDays", { keyRow: true, help: "lockDays", hint: lockDaysHint(start, extra) }));
    }
    const effective = rosterDeadlineSections(s.deadline).addEffective;
    out.push(cadence === "daily"
      ? choice("pickup", helpLabel("instantAdds"), effective, ADD_EFFECTIVE.map((k) => ({ value: k, label: ADD_EFFECTIVE_LABELS[k], desc: card(k === "next_day" ? "daily_tomorrow" : "daily_today").moves })), (k) => ({ deadline: k === "next_day" ? "daily_tomorrow" : "daily_today" }), { help: "instantAdds" })
      : info("pickup", helpLabel("instantAdds"), lockDaysOf(v.rules, wizardPeriod(s).startDay).length === 0 ? "The following week" : "The next lineup period", weekly.moves, { help: "instantAdds" }));
    const fixed = s.lock !== "first_pitch";
    out.push({
      key: "lock", label: helpLabel("lineupLock"), kind: "choice", keyRow: true, help: "lineupLock", current: fixed ? "fixed" : "first_pitch", value: fixed ? `${fmtHhmm(s.lock)} Eastern` : "First pitch",
      options: [{ value: "first_pitch", label: "First pitch" }, { value: "fixed", label: "Fixed time" }], hint: leagueLockHint(v.rules), set: (k: string) => ({ lock: k === "fixed" ? "13:00" : "first_pitch" }),
    });
    if (fixed) out.push({ key: "lockTime", label: "Lock Time", kind: "time", value: `${fmtHhmm(s.lock)} Eastern`, input: { value: s.lock }, set: (t: string) => ({ lock: t || "13:00" }) });
    // First Pitch Locks: who a first pitch lock covers. A fixed time locks every spot at once, so the
    // choice is only there with a first pitch lock, and its words follow how the lineup is set (rules.ts).
    if (!v.rules.bestBall && lockScopeOffered(v.rules)) {
      const by = lineupCadenceOf(v.rules);
      out.push(choice("lockScope", helpLabel("lineupLockScope"), lockScopeOf(v.rules), LINEUP_LOCK_SCOPES.map((k) => ({ value: k, label: lockScopeLabel(k, by), desc: lockScopeHint(k, by) })), (k) => ({ lockScope: k as LineupLockScope }), { keyRow: true, sheetLabel: "Locks", help: "lineupLockScope" }));
    }
  }
  const starts = Number(v.rules.startsMax) || 0;
  out.push(number("startsMax", helpLabel("startsMax"), starts, 0, RULE_LIMITS_MAX.startsMax, starts > 0 ? `${starts} per ${CAP_WINDOW_WORD[window]}` : "None", (n) => ({ startsMax: n }), { help: "startsMax", hint: startsMaxHint(window) }));
  // Only where the morning pass runs (W069): daily lineups, and not best ball.
  if (autoStartApplies(s)) out.push(toggle("autoStart", helpLabel("autoStartDefault"), !!s.adv?.autoStart, (on) => advPatch(s, { autoStart: on }), { help: "autoStartDefault", hint: AUTO_START_HINT }));
  out.push(editor("rules", LINEUP_RULES_LABEL, v.lineups, "rules:lineups", { hint: bestBall ? "The caps that stop a spot from scoring." : "Who sees a lineup before it locks, lock times by day and the caps that stop a spot from scoring." }));
  return out;
}

function freeAgentsRows(s: WizardState): Draft[] {
  const cards = transactionCards(s);
  const w = waiversNow(s);
  const claims = s.waiverPreset !== "continual";
  const faab = s.waiverPreset === "faab";
  const contract = wizardContracts(s);
  const hold = wizardPostDropDays(s);
  const instant = instantAddsLine(s);
  const v = ruleValues(s);
  const out: Draft[] = [{
    key: "waivers", label: helpLabel("waiverMode"), kind: "card", cols: 2, keyRow: true, help: "waiverMode", current: s.waiverPreset,
    value: faab ? (contract ? CAP_ROOM_BIDS_SHORT : faabTitle(s.faab)) : sentenceCase(cards.waivers.find((c) => c.key === s.waiverPreset)?.title ?? s.waiverPreset),
    // W022: a guillotine league keeps every waiver mode; the line says what the picked one does with a cut team's players.
    hint: [transactionsGuillotineLine(s), claims ? null : instant].filter(Boolean).join(" ") || undefined,
    options: cards.waivers.map((c) => ({ value: c.key, label: c.title, desc: c.desc })), set: (k) => ({ waiverPreset: k }),
  }];
  // A contract league bids against cap room and has no waiver budget (the Nov 17 2026 rules). A salary-cap keeper or
  // dynasty league picks where its bids come from on Keepers, beside its cap (knock-ons only run forward).
  if (faab) out.push(contract
    ? info("faab", "Waiver Bids", CAP_ROOM_BIDS_SHORT, CAP_ROOM_BIDS_TEXT)
    : number("faab", helpLabel("faabBudget"), s.faab, 0, FAAB_BUDGET_MAX, fmtMoney(s.faab), (n) => ({ faab: n }), { help: "faabBudget", hint: "Dollars each team has for the season." }));
  if (faab && !contract) out.push(...byFinishRows(s));
  if (claims) {
    out.push(choice("notOnWaivers", helpLabel("playersNotOnWaivers"), w.freeAgents, FREE_AGENT_MODES.map((k) => ({ value: k, label: FREE_AGENT_MODE_LABELS[k], desc: k === "instant" ? "A player nobody dropped joins the first team to add him. Only a player inside the post-drop hold is a claim." : "Every add is a claim decided at the run, even for a player nobody dropped." })),
      (k) => waiverPatch(s, { freeAgents: k as WaiverSettings["freeAgents"] }), { keyRow: true, help: "playersNotOnWaivers", hint: (w.freeAgents === "instant" ? instant : null) ?? undefined }));
    // Where free agents wait for the run: a claim system of their own, and open pickups once a week after
    // a run. The choices, the hints and the days are the waivers owner's, the same ones League Settings shows.
    if (freeAgentSystemOf(w) !== "continual") {
      out.push(choice("faSystem", helpLabel("freeAgentSystem"), w.freeAgentSystem, FREE_AGENT_SYSTEMS.map((k) => ({ value: k, label: FREE_AGENT_SYSTEM_LABELS[k] })), (k) => waiverPatch(s, { freeAgentSystem: k as WaiverSettings["freeAgentSystem"] }),
        { keyRow: true, named: true, help: "freeAgentSystem", hint: freeAgentSystemHint(w) }));
      const open = openPickupsOn(w);
      out.push(toggle("openPickups", helpLabel("openPickups"), w.openPickups, (on) => waiverPatch(s, { openPickups: on }), { keyRow: true, help: "openPickups", hint: [openPickupsHint(w), open ? instant : null].filter(Boolean).join(" ") }));
      if (open) {
        const day = (d: number) => ({ value: String(d), label: DAY_SHORT[d] });
        out.push(choice("openAfter", helpLabel("openPickupsAfter"), String(w.openAfterRunDay), openPickupsRunDays(w).map(day), (d) => waiverPatch(s, { openAfterRunDay: Number(d) }), { named: true, help: "openPickupsAfter", hint: OPEN_PICKUPS_AFTER_HINT }));
        out.push(choice("openUntil", helpLabel("openPickupsUntil"), w.openUntil, OPEN_UNTIL.map((k) => ({ value: k, label: OPEN_UNTIL_LABELS[k] })), (k) => waiverPatch(s, { openUntil: k as WaiverSettings["openUntil"] }), { named: true, help: "openPickupsUntil", hint: openPickupsUntilHint(w.openUntil) }));
        if (w.openUntil === "weekday") {
          out.push(choice("openUntilDay", helpLabel("openPickupsUntilDay"), String(w.openUntilDay), DAY_SHORT.map((_, d) => day(d)), (d) => waiverPatch(s, { openUntilDay: Number(d) }), { named: true, help: "openPickupsUntilDay" }));
          out.push({ key: "openUntilTime", label: helpLabel("openPickupsUntilTime"), kind: "time", named: true, help: "openPickupsUntilTime", value: fmtHhmm(w.openUntilTime), input: { value: w.openUntilTime }, set: (t: string) => waiverPatch(s, { openUntilTime: t || DEFAULT_OPEN_UNTIL_TIME }) });
        }
      }
    }
    out.push({ key: "runTime", label: helpLabel("runTime"), kind: "time", keyRow: true, help: "runTime", value: fmtHhmm(s.runTime), input: { value: s.runTime }, hint: cards.runHint, set: (t: string) => ({ runTime: t || DEFAULT_RUN_TIME }) });
    out.push(editor("runDays", helpLabel("runDays"), w.runDays.length && w.runDays.length < 7 ? w.runDays.map((d) => DAY_SHORT[d]).join(", ") : "Every day", "runDays", { help: "runDays", hint: cards.runHint }));
  }
  out.push(number("postDrop", helpLabel("postDropDays"), hold, 0, POST_DROP_DAYS_MAX, hold > 0 ? count(hold, "day") : "None", (n) => withPostDropDays(s, n), { help: "postDropDays", hint: "Days a dropped player waits before any team can add him." }));
  if (faab) out.push(number("minBid", helpLabel("waiverMinBid"), w.minBid, 0, s.faab, fmtMoney(w.minBid), (n) => waiverPatch(s, { minBid: n }), { help: "waiverMinBid" }));
  out.push(choice("pendingVisible", helpLabel("pendingClaimsVisibleTo"), w.pendingVisibleTo, PENDING_CLAIM_VIEWERS.map((k) => ({ value: k, label: PENDING_CLAIM_VIEWER_LABELS[k] })), (k) => waiverPatch(s, { pendingVisibleTo: k as WaiverSettings["pendingVisibleTo"] }), { help: "pendingClaimsVisibleTo", hint: "Other managers see who a team claimed, never its bid." }));
  if (faab) out.push(toggle("highBids", helpLabel("showHighBids"), w.showHighBids, (on) => waiverPatch(s, { showHighBids: on }), { help: "showHighBids", hint: "Every manager sees the top pending bid on a player and who made it." }));
  if (faab) out.push(choice("winnerPays", helpLabel("waiverWinnerPays"), w.winnerPays, WAIVER_WINNER_PAYS.map((k) => ({ value: k, label: WAIVER_WINNER_PAYS_LABELS[k], desc: winnerPaysText(k, contract) })), (k) => waiverPatch(s, { winnerPays: k as WaiverSettings["winnerPays"] }), { help: "waiverWinnerPays" }));
  if (faab) out.push(choice("bidTieBreak", helpLabel("bidTieBreak"), w.bidTieBreak, BID_TIE_BREAKS.map((k) => ({ value: k, label: BID_TIE_BREAK_LABELS[k], desc: bidTieText(k, contract) })), (k) => waiverPatch(s, { bidTieBreak: k as WaiverSettings["bidTieBreak"] }), { help: "bidTieBreak" }));
  if (faab) out.push(choice("groupOrder", helpLabel("claimGroupOrder"), w.groupOrder, GROUP_ORDERS.map((k) => ({ value: k, label: GROUP_ORDER_LABELS[k], desc: groupOrderText(k) })), (k) => waiverPatch(s, { groupOrder: k as WaiverSettings["groupOrder"] }), { help: "claimGroupOrder" }));
  out.push(choice("blockInjured", helpLabel("blockInjuredClaims"), w.blockInjured, INJURED_CLAIM_BLOCKS.map((k) => ({ value: k, label: INJURED_CLAIM_BLOCK_LABELS[k] })), (k) => waiverPatch(s, { blockInjured: k as WaiverSettings["blockInjured"] }), { help: "blockInjuredClaims", hint: "Refuses adds and claims on injured players. A commissioner's move for another team still goes through." }));
  out.push(choice("blockMinors", helpLabel("blockMinorClaims"), w.blockMinors, MINORS_CLAIM_BLOCKS.map((k) => ({ value: k, label: MINORS_CLAIM_BLOCK_LABELS[k] })), (k) => waiverPatch(s, { blockMinors: k as WaiverSettings["blockMinors"] }), { help: "blockMinorClaims", hint: "Refuses adds and claims on a player in the minors right now, or on anyone who fits this league's Minors spot. A commissioner's move for another team still goes through." }));
  out.push(toggle("forceDrop", helpLabel("forceDropWithClaim"), w.requireDrop, (on) => waiverPatch(s, { requireDrop: on }), { help: "forceDropWithClaim", hint: "Every add or claim must name a drop, even with an open roster spot." }));
  out.push(toggle("forceClaim", helpLabel("forceClaimWithDrop"), w.requireAdd, (on) => waiverPatch(s, { requireAdd: on }), { help: "forceClaimWithDrop", hint: w.requireDrop ? "With Force a Drop with Each Claim on too, every move is a one-for-one swap, so roster sizes stay put." : "A drop must come with an add or a claim." }));
  // Nothing to skip with no hold.
  if (hold > 0) out.push(toggle("churn", helpLabel("preventWaiverChurn"), w.preventChurn, (on) => waiverPatch(s, { preventChurn: on }), { help: "preventWaiverChurn", hint: "A player added or claimed and then dropped in the same scoring period skips the post-drop hold." }));
  out.push(editor("addLimits", "Add Limits", v.limits, "rules:limits", { hint: "Caps on adds. 0 = no limit." }));
  // What Offseason Mode allows (League Settings > Offseason > Season Status): adds and claims here, trades on Trades.
  out.push(toggle("offseasonAdds", helpLabel("offseasonAdds"), wizardOffseason(s).offseasonAdds, (on) => advPatch(s, { offseasonAdds: on || undefined }), { named: true, help: "offseasonAdds", hint: OFFSEASON_ADDS_HINT }, OFFSEASON_WORDS));
  return out;
}

/**
 * Extra FAAB by Finish: the way, the amounts it takes and which finish counts, with the scale as the
 * choice's hint. Set Each Place opens the places grid (StepFreeAgents). The rule and its words are faabByFinish.ts.
 */
function byFinishRows(s: WizardState): Draft[] {
  const b = wizardFaabByFinish(s);
  const set = (patch: Partial<FaabByFinish>) => advPatch(s, { faabByFinish: { ...b, ...patch } });
  const preview = faabByFinishPreview(b, s.teamCount, s.faab);
  const m = b.method;
  const out: Draft[] = [choice("byFinish", helpLabel("faabByFinish"), m, FAAB_BY_FINISH_METHODS.map((k) => ({ value: k, label: FAAB_BY_FINISH_METHOD_LABELS[k] })), (k) => set({ method: k as FaabByFinishMethod }),
    { help: "faabByFinish", hint: preview ?? "Every team starts the next season with the same FAAB budget." })];
  if (m === "same" || m === "step" || m === "percent") {
    const places = Array.from({ length: Math.max(1, s.teamCount) }, (_, i) => ({ value: String(i + 1), label: ordinal(i + 1) }));
    out.push(choice("byFinishFrom", helpLabel("faabByFinishFrom"), String(b.fromPlace), places, (v) => set({ fromPlace: Number(v) }), { named: true, help: "faabByFinishFrom", hint: "This place and every place below it get extra." }));
  }
  const dollars = (key: string, help: "faabByFinishAmount" | "faabByFinishStart" | "faabByFinishStep", v: number, patch: (n: number) => Partial<FaabByFinish>) =>
    number(key, helpLabel(help), v, 0, FAAB_BUDGET_MAX, fmtMoney(v), (n) => set(patch(n)), { named: true, help });
  const pct = (key: string, help: "faabByFinishStartPct" | "faabByFinishStepPct", v: number, patch: (n: number) => Partial<FaabByFinish>) =>
    number(key, helpLabel(help), v, 0, FINISH_PCT_MAX, `${v}%`, (n) => set(patch(n)), { named: true, help });
  if (m === "same") out.push(dollars("byFinishAmount", "faabByFinishAmount", b.amount, (n) => ({ amount: n })));
  if (m === "step") out.push(dollars("byFinishStart", "faabByFinishStart", b.start, (n) => ({ start: n })), dollars("byFinishStep", "faabByFinishStep", b.step, (n) => ({ step: n })));
  if (m === "percent") out.push(pct("byFinishStartPct", "faabByFinishStartPct", b.startPct, (n) => ({ startPct: n })), pct("byFinishStepPct", "faabByFinishStepPct", b.stepPct, (n) => ({ stepPct: n })));
  if (m === "each") out.push(editor("byFinishPlaces", helpLabel("faabByFinishPlaces"), preview ?? "", "byFinishPlaces", { named: true, help: "faabByFinishPlaces", hint: "Leave a place at $0 for no extra." }));
  if (m !== "off") out.push(choice("byFinishBasis", helpLabel("faabByFinishBasis"), b.finish, FINISH_BASES.map((k) => ({ value: k, label: FINISH_BASIS_LABELS[k] })), (k) => set({ finish: k as FinishBasis }), { named: true, help: "faabByFinishBasis" }));
  return out;
}

/** An offseason switch's answer in words: off, then on. */
const OFFSEASON_WORDS = ["Not allowed", "Allowed"] as const;

function tradesRows(s: WizardState, ctx: RowContext): Draft[] {
  const cards = transactionCards(s);
  const votes = effectiveVotesToVeto(s);
  const preset = s.tradePreset;
  const t = s.adv?.trades ?? {};
  const out: Draft[] = [{
    key: "review", label: helpLabel("tradeReview"), kind: "card", cols: 2, keyRow: true, help: "tradeReview", current: preset,
    value: preset === "window" ? sentenceCase(windowTitle(s.windowHours)) : preset === "vote" ? `League vote, ${count(votes, "vote")} to veto` : sentenceCase(cards.trades.find((c) => c.key === preset)?.title ?? preset),
    options: cards.trades.map((c) => ({ value: c.key, label: c.title, desc: c.desc })), set: (k) => ({ tradePreset: k }),
  }];
  // Every review but No Review has hours, and each card keeps its own answer (REVIEW_HOURS_ANSWER).
  if (preset !== "none") {
    const key = REVIEW_HOURS_ANSWER[preset];
    out.push(number("reviewWindow", helpLabel("reviewWindow"), s[key], 1, REVIEW_WINDOW_HOURS_MAX, hoursText(s[key]), (n) => ({ [key]: n }), { help: "reviewWindow", hint: TRADE_FIELD_HINTS[preset] }));
  }
  // Votes to Veto stops at the managers outside a trade in this many teams; the answer itself is kept.
  if (preset === "vote") { const max = votesToVetoMax(s.teamCount); out.push(number("votes", helpLabel("vetoesToKill"), votes, 1, max, count(votes, "manager"), (n) => ({ votesToVeto: n }), { keyRow: true, help: "vetoesToKill", hint: `Managers it takes to block a trade. At most ${max}: the managers outside the trade.` })); }
  out.push(number("expiry", helpLabel("offerExpiry"), s.expiryHours, OFFER_EXPIRY_HOURS.min, OFFER_EXPIRY_HOURS.max, hoursText(s.expiryHours), (n) => ({ expiryHours: n }), { help: "offerExpiry", hint: "Hours a trade offer stays open." }));
  const { built, text } = seasonView(s, ctx.today);
  if (text.summary.deadline != null) {
    const plan = s.plan ?? DEFAULT_SEASON_PLAN;
    const options = deadlineChoices(built, { playoffs: bracketPlayed(s.scoring.format, s.playoffs.teams) }).map((c) => ({ value: String(c.weeks), label: c.label }));
    out.push({ key: "deadline", label: helpLabel("tradeDeadlineWeeks"), kind: "choice", keyRow: true, help: "tradeDeadlineWeeks", value: text.summary.deadline, current: String(plan.deadlineWeeks), options, hint: `The date follows the ${STEP_LABEL.season} step's calendar, which marks it.`, set: (v: string) => ({ plan: withDeadlineChoice(plan, v, built) }) });
  }
  const perSeason = t.perSeasonLimit ?? TRADE_DEFAULTS.perSeasonLimit, perPair = t.perPairLimit ?? TRADE_DEFAULTS.perPairLimit, reversal = t.reversalDays ?? TRADE_DEFAULTS.reversalDays;
  out.push(number("perSeason", helpLabel("tradesPerSeason"), perSeason, 0, TRADE_LIMITS.perSeasonLimit, perSeason > 0 ? String(perSeason) : "No limit", (n) => tradeLimit(s, { perSeasonLimit: n }), { help: "tradesPerSeason", hint: TRADE_FIELD_HINTS.tradeCount }));
  out.push(number("perPair", helpLabel("tradesPerPair"), perPair, 0, TRADE_LIMITS.perPairLimit, perPair > 0 ? String(perPair) : "No limit", (n) => tradeLimit(s, { perPairLimit: n }), { help: "tradesPerPair", hint: TRADE_FIELD_HINTS.tradeCount }));
  out.push(number("reversal", helpLabel("reversalWindow"), reversal, 0, TRADE_LIMITS.reversalDays, count(reversal, "day"), (n) => tradeLimit(s, { reversalDays: n }), { help: "reversalWindow", hint: TRADE_FIELD_HINTS.reversalDays }));
  if (tradesFuturePicks(s)) {
    const seasons = t.pickSeasons ?? DEFAULT_ASSET_RULES.pickSeasons;
    out.push(choice("pickSeasons", helpLabel("pickHorizon"), String(seasons), [1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: count(n, "season") })), (v) => tradeLimit(s, { pickSeasons: Number(v) }), { help: "pickHorizon", hint: "Future seasons of draft picks on the board. Rollover adds picks to match." }));
  }
  // Open unless turned off, so only a No is kept (seasonMode.ts).
  out.push(toggle("offseasonTrades", helpLabel("offseasonTrades"), wizardOffseason(s).offseasonTrades, (on) => advPatch(s, { offseasonTrades: on ? undefined : false }), { named: true, help: "offseasonTrades", hint: OFFSEASON_TRADES_HINT }, OFFSEASON_WORDS));
  return out;
}

function draftRows(s: WizardState): Draft[] {
  const d = s.draft;
  const setD = (patch: Partial<typeof d>): Partial<WizardState> => ({ draft: { ...d, ...patch } });
  const out: Draft[] = [{
    key: "plan", label: helpLabel("draftPlan"), kind: "card", cols: 2, keyRow: true, help: "draftPlan", current: d.key, value: sentenceCase(DRAFT_PLANS.find((p) => p.key === d.key)?.label ?? d.key),
    // A plan this league cannot draft by (a contract league's snake drafts) is turned off with the reason; one already
    // picked stays on, and Draft then carries the problem.
    options: DRAFT_PLANS.map((p) => ({ value: p.key, label: p.label, desc: draftPlanDesc(s, p.key), off: p.key === d.key ? undefined : wizardDraftOff(s, p.key) ?? undefined })), set: (k) => setD({ key: k }),
  }];
  if (!draftMakesRoom(d.key)) return out;
  const auction = d.key === "auction", live = d.key === "live_snake", slow = d.key === "slow_snake";
  // An auction held in person has no start time, no time zone and no clocks: the commissioner enters it.
  const inPerson = auction && d.inPerson === true;
  // The start reads and is typed in the draft's zone, Eastern unless changed.
  const tz = d.timezone ?? ET_ZONE;
  if (auction) out.push(choice("held", "Where the Auction Is Held", inPerson ? "person" : "online", [
    { value: "online", label: "Online", desc: "Everyone bids in the draft room on a clock." },
    { value: "person", label: "In Person", desc: "No clock here. You enter each player's team and winning bid as the auction goes." },
  ], (k) => setD({ inPerson: k === "person" ? true : undefined }), { keyRow: true }));
  out.push(number("rounds", auction ? "Roster Spots to Fill" : "Rounds", d.rounds, DRAFT_ROUNDS_MIN, DRAFT_ROUNDS_MAX, String(d.rounds), (n) => setD({ rounds: n }), { keyRow: true, hint: draftRoundsHint(s) }));
  if (!inPerson) out.push({ key: "start", label: "Draft Start", kind: "datetime", keyRow: true, value: d.startsAt ? fmtDraftStartEt(d.startsAt) : "Start by hand", input: { value: d.startsAt ?? "", zone: tz }, hint: `Leave empty to open the room now and start it by hand. Typed in ${timeZoneLabel(tz)} time.`, set: (iso: string | null) => setD({ startsAt: iso || null }) });
  if (!inPerson) out.push(choice("zone", "Time Zone", tz, TIME_ZONES.map(([k, label]) => ({ value: k, label })), (k) => setD(withDraftZone(d, k)), { hint: draftZoneHint(s) }));
  if (live) out.push(number("clock", "Pick Clock (Minutes)", d.clockMinutes, 1, LIVE_CLOCK_MAX_MINUTES, pickClockLabel(d.clockMinutes * 60), (n) => setD({ clockMinutes: n }), { keyRow: true, help: "pickClock" }));
  if (slow) out.push(number("clock", "Pick Clock (Hours)", d.clockHours, 1, PICK_CLOCK_MAX_HOURS, pickClockLabel(d.clockHours * 3600), (n) => setD({ clockHours: n }), { keyRow: true, help: "pickClock" }));
  if (auction) {
    const clocks = auctionClocksOf(d);
    out.push(number("budget", helpLabel("auctionBudget"), d.budget, 1, AUCTION_BUDGET_MAX, fmtMoney(d.budget), (n) => ({ draft: { ...d, budget: n }, budgetSet: true }), { keyRow: true, help: "auctionBudget", hint: auctionBudgetHint(s) }));
    out.push(number("minBid", helpLabel("auctionMinBid"), d.minBid, AUCTION_MIN_BID_MIN, AUCTION_MIN_BID_MAX, fmtMoney(d.minBid), (n) => setD({ minBid: n }), { help: "auctionMinBid" }));
    if (!inPerson) out.push(number("nominationClock", "Nomination Clock (Seconds)", clocks.nominationClockSeconds, AUCTION_CLOCK_MIN_SECONDS, LIVE_CLOCK_MAX_SECONDS, count(clocks.nominationClockSeconds, "second"), (n) => setD({ nominationClockSeconds: n }), { help: "nominationClock", hint: "Seconds a team has to put a player up for bid." }));
    if (!inPerson) out.push(number("bidClock", "Bid Clock (Seconds)", clocks.bidClockSeconds, AUCTION_CLOCK_MIN_SECONDS, LIVE_CLOCK_MAX_SECONDS, count(clocks.bidClockSeconds, "second"), (n) => setD({ bidClockSeconds: n }), { help: "bidClock", hint: "Seconds bidding runs once a player is put up." }));
    // Sealed bids never move the clock, so the top-up only shows for open and proxy bidding.
    if (!inPerson && (d.bidding ?? STANDARD_AUCTION_BIDDING) !== "sealed") out.push(number("bidTopUp", "Bid Top-Up (Seconds)", auctionTopUpOf(d), AUCTION_TOP_UP_MIN_SECONDS, LIVE_CLOCK_MAX_SECONDS, count(auctionTopUpOf(d), "second"), (n) => setD({ bidTopUpSeconds: n }), { help: "bidTopUp", hint: "A bid with less than this left puts the clock back to this many seconds." }));
    if (!inPerson) out.push(choice("bidding", helpLabel("auctionBidding"), d.bidding ?? STANDARD_AUCTION_BIDDING, [...AUCTION_BIDDING_CHOICES], (k) => setD({ bidding: auctionBiddingOf(k) }), { help: "auctionBidding" }));
    if (!inPerson) out.push(number("increment", helpLabel("bidIncrement"), d.increment ?? 1, 1, AUCTION_INCREMENT_MAX, fmtMoney(d.increment ?? 1), (n) => setD({ increment: n }), { help: "bidIncrement" }));
  } else {
    out.push(choice("order", helpLabel("draftOrder"), d.order ?? "snake", [{ value: "snake", label: "Snake", desc: "The order flips each round." }, { value: "linear", label: "Linear", desc: "The same order every round." }],
      (k) => setD({ order: k === "linear" ? "linear" : "snake", ...(k === "linear" ? { thirdRoundReversal: false, reversalRound: null } : {}) }), { help: "draftOrder" }));
  }
  out.push(toggle("randomize", auction ? "Randomize the Nomination Order" : helpLabel("randomizeOrder"), d.randomize, (on) => setD({ randomize: on }), { help: "randomizeOrder", hint: "Off keeps seat order; you can reorder or run a lottery in the room." }, ["By seat", "Random"]));
  if (!auction) {
    if (d.order !== "linear") {
      const cur = planReversalRound(d);
      out.push(choice("reversal", helpLabel("reversalRound"), cur == null ? "" : String(cur), [{ value: "", label: "None" }, ...reversalRoundChoices(d.rounds).map((n) => ({ value: String(n), label: `Round ${n}` }))], (v) => setD({ reversalRound: v ? Number(v) : null, thirdRoundReversal: false }), { help: "reversalRound", hint: "That round runs the same direction as the round before it." }));
    }
    out.push(toggle("skipOnExpiry", helpLabel("skipOnExpiry"), !!d.skipOnExpiry, (on) => setD({ skipOnExpiry: on }), { help: "skipOnExpiry", hint: "Off keeps the autopick." }));
    // The two missed-clock choices, where the draft offers each (draftMath.ts): every snake draft sets
    // when missed picks put a team on auto-draft; a live one may pick at once for a team with nobody in the room,
    // unless it skips missed picks (a skipped pick waits for its manager).
    const mode = slow ? "slow" : "live";
    if (autopilotOffered({ mode }, auction)) {
      out.push(choice("autopilot", helpLabel("autopilotMisses"), autopilotValue(d.autopilot ?? "standard"), autopilotChoices(), (v) => setD({ autopilot: v === "standard" ? undefined : parseAutopilotChoice(v) ?? undefined }),
        { named: true, sheetLabel: "Auto-Draft", help: "autopilotMisses", hint: autopilotStandardLine({ slow, skips: !!d.skipOnExpiry }) }));
    }
    if (pickForAbsentOffered({ mode }, auction)) {
      out.push(d.skipOnExpiry
        ? info("pickForAbsent", helpLabel("pickForAbsent"), OFF_ON[0], DRAFT_SETTINGS_COPY.pickForAbsentWithSkip, { help: "pickForAbsent" })
        : toggle("pickForAbsent", helpLabel("pickForAbsent"), !!d.pickForAbsent, (on) => setD({ pickForAbsent: on || undefined }), { help: "pickForAbsent", hint: DRAFT_SETTINGS_COPY.pickForAbsentHint }));
    }
    out.push(toggle("equalRosters", helpLabel("equalRosters"), !!d.equalRosters, (on) => setD({ equalRosters: on }), { help: "equalRosters", hint: "Off lets traded picks leave rosters uneven." }));
    const rc = activeRoundClock(d);
    out.push(editor("roundClock", helpLabel("clockByRound"), rc ? `${pickClockLabel(rc.clock * (live ? 60 : 3600))} in rounds 1 to ${rc.throughRound}` : d.roundClock ? "Set past the rounds" : "Off", "roundClock", { help: "clockByRound", hint: "Early rounds get their own clock; the rest use the Pick Clock." }));
  }
  if (draftPauseApplies(s)) {
    out.push(toggle("pause", helpLabel("pauseClock"), d.overnight, (on) => setD({ overnight: on }), { help: "pauseClock", hint: draftPauseHint(s) }));
    if (d.overnight) {
      const from = d.pauseFrom ?? PAUSE_FROM, to = d.pauseTo ?? PAUSE_TO;
      out.push({ key: "pauseFrom", label: "Pause From", kind: "time", value: fmtHhmm(from), input: { value: from }, set: (t: string) => setD({ pauseFrom: t || PAUSE_FROM }) });
      out.push({ key: "pauseTo", label: "Pause To", kind: "time", value: fmtHhmm(to), input: { value: to }, set: (t: string) => setD({ pauseTo: t || PAUSE_TO }) });
    }
  }
  if (slow) out.push(editor("daysOff", helpLabel("draftDaysOff"), d.daysOff?.length ? d.daysOff.map((x) => DAY_SHORT[x]).join(", ") : "None", "daysOff", { help: "draftDaysOff", hint: "The clock does not run on these days." }));

  const minorsSpots = wizardMinorsSpots(s);
  if (minorsSpots > 0) {
    // A contract league with Minors spots always drafts its prospects in a snake draft of their own (rules v2, rule 8):
    // the split is shown as how the league drafts, not as a switch, and the MiLB draft is never an auction.
    const contractSplit = wizardContractSplit(s);
    const split = wizardSplitMinors(s);
    const milb = wizardMinorsPlan(s);
    const note = milbDraftNote(s);
    const milbRounds = minorsRoundsOf(d, minorsSpots);
    const label = "Separate MLB and MiLB Drafts";
    // On the sheet the name and the answer share a line, and the answer already says Separate or One draft.
    const sheetLabel = "MiLB Draft";
    out.push(contractSplit
      ? info("split", label, `Always, ${count(milbRounds, "MiLB round")}`, contractSplitLine(minorsSpots), { keyRow: true, sheetLabel })
      : toggle("split", label, !!d.splitMinors, (on) => setD({ splitMinors: on }), {
        keyRow: true, sheetLabel, value: split ? `Separate, ${milb.key === "auction" ? count(milbRounds, "MiLB spot") : count(milbRounds, "MiLB round")}` : "One draft for everyone",
        hint: [`The MLB draft leaves out every player who qualifies for a minors spot. A second MiLB draft of just those players fills the ${minorsSpots} minors spots, as a snake draft or an auction of its own. Start it from the League tab when the MLB draft is done.`, note].filter(Boolean).join(" "),
      }, ["One draft for everyone", "Separate drafts"]));
    if (split) {
      const setM = (patch: Parameters<typeof withMinorsPlan>[1]) => setD({ minors: withMinorsPlan(d, patch) });
      const plans = contractSplit ? MINORS_DRAFT_PLANS.filter((p) => p.key !== "auction") : MINORS_DRAFT_PLANS;
      out.push(choice("milbType", helpLabel("milbDraftType"), milb.key, plans.map((p) => ({ value: p.key, label: p.label })), (k) => setM({ key: k as MinorsDraftKey }), { help: "milbDraftType", hint: contractSplit ? "A snake draft: each pick signs a $1 rookie deal." : milbTypeHint(s) }));
      out.push(number("milbRounds", milb.key === "auction" ? "MiLB Roster Spots to Fill" : "MiLB Rounds", milbRounds, DRAFT_ROUNDS_MIN, DRAFT_ROUNDS_MAX, String(milbRounds), (n) => setD({ minorsRounds: n }), { hint: `${minorsSpots} minors spots on the roster.` }));
      if (milb.key === "live_snake") out.push(number("milbClock", "MiLB Pick Clock (Minutes)", milb.clockMinutes, 1, LIVE_CLOCK_MAX_MINUTES, pickClockLabel(milb.clockMinutes * 60), (n) => setM({ clockMinutes: n }), { hint: "The MiLB draft's own clock." }));
      if (milb.key === "slow_snake") out.push(number("milbClock", "MiLB Pick Clock (Hours)", milb.clockHours, 1, PICK_CLOCK_MAX_HOURS, pickClockLabel(milb.clockHours * 3600), (n) => setM({ clockHours: n }), { hint: "The MiLB draft's own clock." }));
      if (milb.key === "auction") {
        out.push(number("milbBudget", helpLabel("milbAuctionBudget"), milb.budget, 1, AUCTION_BUDGET_MAX, fmtMoney(milb.budget), (n) => setM({ budget: n }), { help: "milbAuctionBudget", hint: milbBudgetHint(s) }));
        out.push(number("milbMinBid", helpLabel("milbAuctionMinBid"), milb.minBid, AUCTION_MIN_BID_MIN, AUCTION_MIN_BID_MAX, fmtMoney(milb.minBid), (n) => setM({ minBid: n }), { help: "milbAuctionMinBid", hint: "The lowest MiLB bid." }));
      }
    }
  }
  return out;
}

/** A contract league's Contracts row in words: the deal lengths, the cut penalty and each option that is on. */
function contractsWords(k: Record<string, any>): string {
  const c = resolveContracts({ keepers: k });
  // The every-player-kept model: who is kept, the two kinds of salary, then the same options.
  if (keptModel({ keepers: k })) return [
    "Every player kept", `${c.floatSharePct}% floating raise`, `contracts of 2 to ${c.maxYears} years${c.staticRaisePct ? ` at +${c.staticRaisePct}% a season` : ", flat"}`, `${c.cutPenaltyPct}% cut penalty`,
    ...(c.tags ? ["Franchise Tag"] : []), ...(c.retained.enabled ? ["retained salary in trades"] : []),
  ].join(", ");
  return [
    c.maxYears === 1 ? "1-year deals" : `Deals of 1 to ${c.maxYears} years`, `${c.cutPenaltyPct}% cut penalty`,
    ...(c.tags ? ["Franchise Tag"] : []), ...(c.rookieDeals ? ["rookie deals"] : []), ...(c.arbitration.mode !== "off" ? ["arbitration"] : []), ...(c.capLoans ? ["cap loans"] : []), ...(c.retained.enabled ? ["retained salary in trades"] : []),
  ].join(", ");
}

// ── A contract league's rules ──────

/** settings.keepers.contracts with one change. */
const contractsPatch = (s: WizardState, patch: Record<string, unknown>): Partial<WizardState> =>
  ({ keeperSettings: { ...(s.keeperSettings ?? {}), contracts: { ...(s.keeperSettings?.contracts ?? {}), ...patch } } });

/** A salary signed at $20, season by season, under a static raise: "$20, $22, $25". */
const staticExample = (pct: number) => {
  const out = [20];
  for (let i = 1; i < 3; i++) out.push(salaryAfterRollover(out[i - 1], null, { kind: "static", raisePct: pct }));
  return `Signed at $20: ${out.map((v) => fmtMoney(v)).join(", ")}.`;
};
const years = (n: number) => (n === 1 ? "1 Year" : `${n} Years`);

/**
 * The Contracts step's rows in a contract league: Every answer is a field of settings.keepers.contracts (keeperSalaryCap.resolveContracts
 * reads it); the words of each rule are contractMode's.
 */
function contractRows(s: WizardState): Draft[] {
  const k = s.keeperSettings ?? {};
  if (keptModel({ keepers: k })) return keptContractRows(s);
  const c = resolveContracts({ keepers: k });
  const set = (patch: Record<string, unknown>) => contractsPatch(s, patch);
  const floats = c.salaryTypes !== "static";
  const statics = c.salaryTypes !== "floating";
  const g = (group: string, d: Draft): Draft => ({ ...d, group });
  const slots = leagueSlotCounts({ keepers: k }, s.teamCount).filter((x) => x.years > 1);
  const out: Draft[] = [{
    // Keyed "contracts": the Ask box finds Contract Mode's settings on this row (setupIndex KEEPER_ROWS).
    key: "contracts", label: "How Salaries Change Over a Contract", kind: "card", cols: 3, keyRow: true, current: c.salaryTypes, readMore: { ...CONTRACT_GUIDE_BOX },
    value: c.salaryTypes === "choice" ? "Team's Choice of floating or static" : c.salaryTypes === "floating" ? "Every salary floating" : "Every salary static",
    hint: "Locked at signing: each contract keeps the rules it signed under, so a change later reaches only new contracts.",
    options: [
      { value: "choice", label: "Team's Choice", tag: "Recommended", desc: "Each team picks static or floating for every player when it gives him his years. Both kinds follow the rules below." },
      { value: "floating", label: "Floating", desc: "Every salary moves with what the player earns: up when he out-earns it, by the rule below." },
      { value: "static", label: "Static", desc: "Every salary is set the day he signs and follows a fixed yearly raise, whatever he earns." },
    ],
    set: (v: string) => set({ salaryTypes: v as ContractSalaryTypes }),
  }];

  out.push(
    g("Starting Salary", info("startAuction", "Players Won at the Auction", "His winning bid", "A player's first salary is the price his team paid.")),
    g("Starting Salary", info("startWaivers", "Waiver Claims", "The winning bid, out of cap room", "A waiver claim is a blind bid limited by the team's cap room, and the winning bid is his salary.")),
    g("Starting Salary", info("startFreeAgents", "Free Agents After Waivers", "$1, 1 year", "A free agent who cleared waivers signs a 1-year contract at the lowest salary.")),
    g("Starting Salary", info("startProspects", "Prospects", "Drafted, on rookie deals", "Prospects are drafted in a snake draft and sign the rookie deals below.")),
  );

  const L = "Contract Length";
  out.push(g(L, choice("yearsBy", "Who Picks the Years", c.yearsBy, [
    { value: "team", label: "Each Team Picks, After the Auction", desc: "Each player won at the auction signs for 1 year unless his team picks more, within its contract slots." },
    { value: "same", label: "Every Contract the Same Length", desc: "Every player won at the auction signs for the same number of years. Nothing to pick." },
  ], (v) => set({ yearsBy: v as YearsBy }))));
  if (c.yearsBy === "same") {
    out.push(g(L, choice("sameYears", "Every Contract Runs", String(c.sameYears), Array.from({ length: CONTRACT_YEARS_MAX }, (_, i) => ({ value: String(i + 1), label: years(i + 1) })), (v) => set({ sameYears: Number(v) }), { keyRow: true, named: true })));
  } else {
    out.push(
      g(L, choice("maxYears", "Longest Contract", String(c.maxYears), [2, 3, 4, 5].filter((y) => y <= CONTRACT_YEARS_MAX).map((y) => ({ value: String(y), label: years(y) })), (v) => set({ maxYears: Number(v) }), { keyRow: true, named: true, hint: CONTRACT_MODE_LINES.longest })),
      g(L, choice("assignDays", "Time to Pick Years", String(c.assignYearsDays), [3, 5, 7, 10, 14].map((d) => ({ value: String(d), label: `${d} Days` })), (v) => set({ assignYearsDays: Number(v) }), { hint: CONTRACT_MODE_LINES.assignYears })),
      g(L, info("noPick", "If a Team Does Not Pick", "1 year", "A player whose team picks no years in time signs a 1-year contract at the price paid.")),
      g(L, editor("slots", "Contract Slots per Team", slots.length ? slots.map((x) => `${x.count ?? 0} ${x.years}-year`).join(", ") : "None", "keepers:slots", { hint: CONTRACT_MODE_LINES.slots })),
    );
  }

  const H = "How Salaries Change";
  if (statics) out.push(g(H, choice("staticRaise", "Static Salary", String(c.staticRaisePct), [0, 5, 10, 15, 20].map((p) => ({ value: String(p), label: p ? `+${p}% a Season` : "Flat", tag: p === STATIC_RAISE_DEFAULT ? "Standard" : undefined, desc: staticExample(p) })), (v) => set({ staticRaisePct: Number(v) }), { keyRow: true, named: true })));
  if (floats) {
    const shares = c.floatRule === "gap" ? [25, 50, 75, 100] : [60, 70, 80, 90, 100];
    out.push(
      g(H, choice("floatRule", "Floating Salary", c.floatRule, [
        { value: "gap", label: "A Share of What He Out-Earns", desc: "When he earns more than his salary, the salary rises by a share of the difference." },
        { value: "value", label: "A Percent of What He Earned", desc: "The salary moves to a percent of what he earned, when that is higher." },
      ], (v) => set({ floatRule: v as FloatRule, floatSharePct: FLOAT_SHARE_DEFAULT[v as FloatRule] }), { keyRow: true, named: true })),
      g(H, choice("floatShare", c.floatRule === "gap" ? "Share of the Difference" : "Percent of What He Earned", String(c.floatSharePct), shares.map((p) => ({ value: String(p), label: `${p}%` })), (v) => set({ floatSharePct: Number(v) }))),
      g(H, choice("floatDown", "When He Earns Less", c.floatDown, [
        { value: "holds", label: "Salary Holds", desc: "A floating salary never goes down." },
        { value: "drops", label: "Salary Drops", desc: "It comes down by the same rule, never below $1." },
      ], (v) => set({ floatDown: v as FloatDown }))),
      g(H, choice("raiseLimit", "Largest Raise in a Season", c.raiseLimitPct == null ? "none" : String(c.raiseLimitPct), [
        { value: "none", label: "No Limit" }, { value: "25", label: "25% of His Salary" }, { value: "50", label: "50% of His Salary" }, { value: "100", label: "Up to Double" },
      ], (v) => set({ raiseLimitPct: v === "none" ? null : Number(v) }))),
    );
  }
  out.push(
    ...(floats ? [g(H, info("earned", "What He Earned", "Dollars earned in this league's scoring", "Each player's dollars earned that season (Player Values), in this league's own categories and roster."))] : []),
    g(H, info("when", "When Salaries Change", "At the rollover", "Salaries change once a year, at the rollover to the next season.")),
    g(H, info("later", "Rule Changes Later", "Only reach contracts signed after", "Each contract keeps the salary rules it signed under.")),
  );

  const R = "Rookie Deals";
  out.push(
    g(R, choice("rookieSalary", "Rookie Salary", String(c.rookieSalary), [1, 2, 3].map((d) => ({ value: String(d), label: fmtMoney(d) })), (v) => set({ rookieSalary: Number(v) }))),
    g(R, choice("rookieYears", "Rookie Deal Length", String(c.rookieYears), [2, 3, 4].map((y) => ({ value: String(y), label: years(y) })), (v) => set({ rookieYears: Number(v) }))),
    g(R, choice("rookieShare", "Rookie Raises", String(c.rookieSharePct), [50, 75, 100].map((p) => ({ value: String(p), label: p === 100 ? "All of What He Out-Earns" : `${p}% of What He Out-Earns` })), (v) => set({ rookieSharePct: Number(v) }), { hint: "A rookie deal is always floating, and its salary never goes down." })),
  );

  const E = "When a Contract Ends";
  out.push(
    g(E, toggle("tag", "Franchise Tag", c.tags, (on) => set({ tags: on }), { hint: c.tags ? CONTRACT_MODE_LINES.tagsOn : CONTRACT_MODE_LINES.tagsOff })),
    g(E, choice("faAuction", FA_AUCTION_SETTING.label, faAuctionModeOf({ keepers: k }), FA_AUCTION_SETTING.options.map((o) => ({ value: o.value, label: o.label, desc: FA_AUCTION_SETTING.hint[o.value] })), (v) => set({ faAuction: v }))),
    g(E, choice("arbitration", "Arbitration", c.arbitration.mode, ARBITRATION_MODES.map((m) => ({ value: m, label: ARBITRATION_MODE_LABELS[m] })), (v) => set({ arbitration: { ...c.arbitration, mode: v as ArbitrationMode } }), { hint: CONTRACT_MODE_LINES.arbitration })),
  );

  const C = "Cuts and Trades";
  out.push(
    g(C, choice("cutPct", "Cut Penalty", String(c.cutPenaltyPct), CUT_PENALTY_PCTS.map((p) => ({ value: String(p), label: `${p}% per Season Left` })), (v) => set({ cutPenaltyPct: Number(v) }), { hint: CONTRACT_MODE_LINES.cutPenalty })),
    g(C, toggle("retained", "Retained Salary", c.retained.enabled, (on) => set({ retained: { ...c.retained, enabled: on } }), { hint: c.retained.enabled ? CONTRACT_MODE_LINES.retainedOn : CONTRACT_MODE_LINES.retainedOff })),
    g(C, toggle("capLoans", "Cap Loans", c.capLoans, (on) => set({ capLoans: on }), { hint: c.capLoans ? CONTRACT_MODE_LINES.capLoansOn : CONTRACT_MODE_LINES.capLoansOff })),
    g(C, toggle("values", "Frank's Values on Contracts", c.showValues, (on) => set({ showValues: on }), { hint: CONTRACT_MODE_LINES.values })),
  );
  return out;
}

/**
 * The Contracts step in the every-player-kept model: every player is kept, most
 * float, and a team locks a few into contracts. Its tables are Keeping Players, Floating Players, Locked Contracts, When
 * a Contract Ends, Rookies and Trades. The knobs the model fixes (keeperSalaryCap KEPT_PINS) are info rows; the words of
 * each example are contractMode's.
 */
function keptContractRows(s: WizardState): Draft[] {
  const k = s.keeperSettings ?? {};
  const settings = { keepers: k };
  const c = resolveContracts(settings);
  const set = (patch: Record<string, unknown>) => contractsPatch(s, patch);
  const g = (group: string, d: Draft): Draft => ({ ...d, group });
  const std = (on: boolean) => (on ? "Standard" : undefined);
  const fa = faAuctionModeOf(settings);
  const K = "Keeping Players", F = "Floating Players", L = "Locked Contracts", E = "When a Contract Ends", A = "Arbitration", R = "Rookies", T = "Trades";
  const arb = c.arbitration;
  const setArb = (patch: Partial<typeof arb>) => set({ arbitration: { ...arb, ...patch } });
  const noLimit = (n: number, words: string) => (n > 0 ? words : "No limit");
  return [
    // Keyed "contracts": the Ask box finds Contract Mode's settings on this row (setupIndex KEEPER_ROWS).
    g(K, info("contracts", "Who Is Kept", "Every player, every year", "Nobody is dropped at the end of a season. A player stays on his team until it cuts him, trades him, or his contract ends and he is not tagged or re-signed.", { keyRow: true })),
    g(K, info("start", "Starting Salary", "His auction price", "A player's first salary is what he went for at the auction. A waiver claim pays the winning bid out of cap room, and a free agent nobody claimed signs for $1.")),
    g(K, info("earned", "What He Earned", "Dollars earned in this league's scoring", "Each player's dollar value for the season just played, worked out from this league's categories, roster size and budget. The same numbers every team sees.")),

    g(F, choice("floatShare", "Floating Raise", String(c.floatSharePct), [25, 50, 75, 100].map((p) => ({ value: String(p), label: `${p}% of What He Out-Earns`, tag: std(p === FLOAT_SHARE_DEFAULT.gap), desc: keptFloatExample(settings, p) })), (v) => set({ floatSharePct: Number(v) }),
      { keyRow: true, value: `${c.floatSharePct}% of what he out-earns`, hint: "At each rollover a floating salary rises by this share of what he out-earned it by, rounded up to a whole dollar." })),
    g(F, info("floatDown", "When He Earns Less", "Salary holds, never goes down", "A floating salary only ever rises. A bad season leaves it where it was.")),
    g(F, info("floatCut", "Cutting a Floating Player", "Free, any time", "A floating player is kept one season at a time, so cutting him costs nothing, in season or in the offseason.")),

    g(L, choice("staticRaise", "Yearly Raise", String(c.staticRaisePct), [0, 5, 10, 15, 20].map((p) => ({ value: String(p), label: p ? `+${p}% a Season` : "Flat, Never Changes", tag: std(p === STATIC_RAISE_DEFAULT), desc: keptLockExample(settings, p) })), (v) => set({ staticRaisePct: Number(v) }),
      { keyRow: true, value: c.staticRaisePct ? `+${c.staticRaisePct}% a season` : "Flat, never changes", hint: "A locked salary rises by this much every season of the contract, rounded up to a whole dollar, whatever he earns." })),
    g(L, editor("slots", "Contract Slots per Team", keptSlotWords(settings, s.teamCount), "keepers:slots", { keyRow: true, hint: "How many contracts of each length a team can hold at once. A slot opens again when its contract ends, or the player is cut or traded, and the team can fill it in the next offseason window." })),
    g(L, info("price", "Contract Price", "Auction price, then the greater of earned or salary", "Right after the startup auction a contract locks at the price he went for. In an offseason window it locks at the greater of what he earned last season and his current salary.")),
    g(L, choice("cutPct", "Cutting a Locked Player", String(c.cutPenaltyPct), CUT_PENALTY_PCTS.map((p) => ({ value: String(p), label: `${p}% per Season Left`, tag: std(p === 50), desc: keptCutExample(settings, p) })), (v) => set({ cutPenaltyPct: Number(v) }),
      { value: `${c.cutPenaltyPct}% of salary per season left` })),

    g(E, choice("tag", "Franchise Tag", c.tags ? "on" : "off", [
      { value: "on", label: "On", desc: "One a team a year, only on a player whose contract just ended: 1 more season at the average of the top 5 salaries at his position or 120% of his salary, whichever is more." },
      { value: "off", label: "Off", desc: "A contract that ends is re-signed with an open slot, or he goes to the Free-Agent Auction." },
    ], (v) => set({ tags: v === "on" }), { value: c.tags ? "On, one a team a year" : "Off" })),
    g(E, info("ends", "Otherwise", "Re-sign him, or he goes to the auction", "His team can give him a new contract from an open slot at the greater of what he earned and his salary. If it does not, and does not tag him, he goes into the Free-Agent Auction.")),
    g(E, choice("faAuction", FA_AUCTION_SETTING.label, fa, FA_AUCTION_SETTING.options.map((o) => ({ value: o.value, label: o.label, tag: std(o.value === FA_AUCTION_NEW_LEAGUE), desc: KEPT_FA_AUCTION_HINT[o.value] })), (v) => set({ faAuction: v }),
      { value: fa === "live" ? "Live" : "Blind daily" })),
    g(E, info("faFloat", "Auction Winners", "Float their first season", "A player won in the Free-Agent Auction floats for the season. His team can lock him in the next offseason window if it has an open slot.")),

    // Arbitration: off unless the commissioner turns it on; every input shows once it is on.
    g(A, choice("arbitration", "Arbitration", arb.mode, ARBITRATION_MODES.map((m) => ({ value: m, label: ARBITRATION_MODE_LABELS[m], tag: std(m === "off"), desc: ARBITRATION_MODE_HINTS[m] })), (v) => setArb({ mode: v as ArbitrationMode }),
      { keyRow: arb.mode !== "off", hint: KEPT_ARBITRATION_WHAT })),
    ...(arb.mode === "off" ? [] : [
      ...(arb.mode === "commissioner" ? [] : [
        g(A, number("arbBudget", "Budget per Team", arb.budgetPerTeam, 1, 1000, fmtMoney(arb.budgetPerTeam), (n) => setArb({ budgetPerTeam: n, minPerTeam: Math.min(arb.minPerTeam, n) }),
          { hint: arb.mode === "bid" ? "The raises each team can ask for in all. A bid spends only what it adds to his salary." : "The dollars each team spreads over other teams' players." })),
      ]),
      ...(arb.mode === "allocation" ? [
        g(A, number("arbMinTeam", "Least on Each Other Team", arb.minPerTeam, 0, arb.maxPerTeam > 0 ? Math.min(arb.maxPerTeam, arb.budgetPerTeam) : arb.budgetPerTeam, arb.minPerTeam > 0 ? fmtMoney(arb.minPerTeam) : "None", (n) => setArb({ minPerTeam: n }),
          { hint: "What a team must put on each other team's players. Anything still owed when the window closes goes on that team's highest-paid player." })),
        g(A, number("arbMaxTeam", "Most on Each Other Team", arb.maxPerTeam, 0, 1000, noLimit(arb.maxPerTeam, fmtMoney(arb.maxPerTeam)), (n) => setArb({ maxPerTeam: n, minPerTeam: n > 0 ? Math.min(arb.minPerTeam, n) : arb.minPerTeam }),
          { hint: "The most a team can put on one other team's players. 0 for no limit." })),
      ] : []),
      ...(arb.mode === "commissioner" ? [] : [
        g(A, number("arbMaxPlayer", "Most on One Player", arb.maxPerPlayer, 0, 1000, noLimit(arb.maxPerPlayer, fmtMoney(arb.maxPerPlayer)), (n) => setArb({ maxPerPlayer: n }),
          { hint: arb.mode === "bid" ? "The most one team can bid over a player's salary. 0 for no limit." : "The most one team can put on one player. 0 for no limit." })),
      ]),
      g(A, number("arbCapPct", "Largest Raise, Share of Salary", arb.raiseCapPct, 0, 1000, noLimit(arb.raiseCapPct, `${arb.raiseCapPct}% of his salary`), (n) => setArb({ raiseCapPct: n }),
        { hint: "No player's salary rises by more than this share of it in one arbitration. 0 for no limit." })),
      g(A, number("arbCapAmount", "Largest Raise, Dollars", arb.raiseCapAmount, 0, 1000, noLimit(arb.raiseCapAmount, fmtMoney(arb.raiseCapAmount)), (n) => setArb({ raiseCapAmount: n }),
        { hint: "No player's salary rises by more than this in one arbitration. 0 for no limit." })),
      // A league can keep arbitration dollars off players on contracts.
      g(A, choice("arbLocked", "Players on Contracts", arb.lockedEligible !== false ? "on" : "off", [
        { value: "on", label: "Can Be Raised", tag: std(true), desc: "Arbitration can go on any other team's player: floating, locked into a contract or on a Franchise Tag." },
        { value: "off", label: "Cannot Be Raised", desc: LOCKED_NOT_ELIGIBLE },
      ], (v) => setArb({ lockedEligible: v === "on" }), { value: arb.lockedEligible !== false ? "Can be raised" : "Cannot be raised" })),
      g(A, info("arbLands", "When a Raise Lands", "When the window closes", KEPT_ARBITRATION_LANDS)),
    ]),

    g(R, info("rookieMinors", "In the Minors", "$0 against the cap", "A drafted prospect costs nothing while he is in a Minors spot, and he cannot be locked there.")),
    g(R, choice("rookieSalary", "First Season Up", String(c.rookieSalary), [1, 2, 3].map((d) => ({ value: String(d), label: fmtMoney(d), tag: std(d === ROOKIE_DEAL_SALARY) })), (v) => set({ rookieSalary: Number(v) }))),
    g(R, info("rookieAfter", "After That", "Floats, or locked with an open slot", "From his second season up he floats like everyone else. His team can lock him in an offseason window instead, once he is out of the Minors.")),

    g(T, info("tradeKeep", "A Traded Player", "Keeps his deal", "A floating player stays floating; a locked player keeps his salary, raise and years. The slot moves with him.")),
    g(T, choice("retained", "Retained Salary in Trades", c.retained.enabled ? "on" : "off", [
      { value: "off", label: "Off", desc: "A traded player's whole salary moves with him." },
      { value: "on", label: "On", desc: "The sending team can keep paying part of it." },
    ], (v) => set({ retained: { ...c.retained, enabled: v === "on" } }))),
  ];
}

const KEEPER_ROW: Record<KeeperSectionId, string> = { "keepers-cost": "cost", "keepers-contracts": "contracts", "keepers-who": "who", "keepers-long": "long", "keepers-pick": "pickCost", "keepers-salary": "salary", "keepers-cap": "cap", "keepers-deadline": "deadline" };

function keepersRows(s: WizardState, ctx: RowContext): Draft[] {
  const leagueType = wizardKeepingType(s);
  const k = s.keeperSettings ?? {};
  const view = keepersView(leagueType, k);
  const rules = view.rules;
  const picked = keeperTemplateOf(k);
  const cap = wizardCapAmount(s);
  // A contract league (wizardContracts: the Contract type picked on Basics): the contracts decide who stays, so there is
  // no template to pick and no cost to choose, and Contract Mode is not a switch here.
  const contracts = wizardContracts(s);
  // A contract setting the words do not name (the slots, the days to assign years) still reads as a change (W059).
  const stdContracts = contracts ? standardWizardKeepers({ leagueType: "contract", draft: s.draft }) : null;
  const contractsValue = !contracts ? "" : `${contractsWords(k)}${stdContracts && contractsWords(stdContracts) === contractsWords(k) && canonicalJson(resolveContracts({ keepers: stdContracts })) !== canonicalJson(resolveContracts({ keepers: k })) ? ", with other settings changed" : ""}`;
  const lines = { leagueType, budget: s.draft.budget, contracts: view.contracts };
  // A cap of 0 keeps none, so it reads "no pitchers kept", never "at most 0 pitchers".
  const capKeys = [["hitters", "hitters"], ["pitchers", "pitchers"], ["minors", "minors players"]] as const;
  const caps = [...capKeys.filter(([key]) => (rules.caps[key] ?? 0) > 0).map(([key, word]) => `at most ${rules.caps[key]} ${word}`), ...capKeys.filter(([key]) => rules.caps[key] === 0).map(([, word]) => `no ${word} kept`)];
  const deadlineRules = [...(rules.visibility === "hidden" ? ["keepers hidden until then"] : []), ...(rules.late !== "keep_none" ? [`a team that misses it: ${LATE_LABELS[rules.late].toLowerCase()}`] : [])];
  const limits = [...(rules.years.maxConsecutive != null ? [`${count(rules.years.maxConsecutive, "season")} in a row`] : []), ...(rules.years.maxTotal != null ? [`${count(rules.years.maxTotal, "season")} in all`] : [])];
  const value: Record<KeeperSectionId, string> = {
    "keepers-cost": view.cost === "none" ? "No cost" : view.cost === "pick" ? "A draft pick" : view.contracts ? "A salary, on contracts" : `A salary, ${rules.raisePct}% raise a season`,
    "keepers-contracts": contracts ? contractsValue : "Not a contract league",
    "keepers-who": leagueType === "dynasty" && rules.count === 0 ? "Every player" : `${count(rules.count, "keeper")} per team${rules.min > 0 ? `, at least ${rules.min}` : ""}${rules.prospectSpots ? `, ${count(rules.prospectSpots, "prospect spot")}` : ""}${rules.minorsFree ? ", minors keep free" : ""}${rules.minorsExempt ? ", minors skip raises and season limits" : ""}${caps.length ? `, ${caps.join(", ")}` : ""}`,
    "keepers-long": limits.length ? `At most ${limits.join(", ")}` : "No limit",
    "keepers-pick": sentenceCase(COST_MODEL_LABELS[rules.cost.model]),
    "keepers-salary": view.contracts ? "Set by each contract" : `${rules.raisePct}% yearly raise${rules.escalator.tiers.length ? ", finish raises" : ""}`,
    "keepers-cap": cap != null ? fmtMoney(cap) : "Off",
    "keepers-deadline": [fmtIsoDay(wizardKeeperDeadline(s, ctx.today), true), ...(view.release ? [] : deadlineRules)].join(", "),
  };
  const keyRows: readonly KeeperSectionId[] = ["keepers-cost", "keepers-who", "keepers-cap", "keepers-deadline"];
  const help: Partial<Record<KeeperSectionId, SettingsHelpKey>> = { "keepers-cost": "keeperCostChoice" };
  const sections = keeperSections(leagueType, k).map((sec): Draft => {
    const extra = { keyRow: keyRows.includes(sec.id), help: help[sec.id] };
    // Contract Mode is the Contract league type, picked on Basics: any other league says so here and
    // goes there, and a contract league's cost is its contracts, with nothing to pick.
    if (sec.id === "keepers-contracts" && !contracts) return info(KEEPER_ROW[sec.id], sec.label, value[sec.id], CONTRACT_MODE_LINES.pickType, { link: { step: "basics", row: "type", label: `Go to ${STEP_LABEL.basics}` } });
    if (sec.id === "keepers-cost" && contracts) return info(KEEPER_ROW[sec.id], sec.label, value[sec.id], CONTRACT_MODE_LINES.costByType, extra);
    return editor(KEEPER_ROW[sec.id], sec.label, value[sec.id], `keepers:${sec.id}`, extra);
  });
  if (contracts) return [...contractRows(s), ...sections.filter((r) => r.key === "cap").map((r) => ({ ...r, group: "Team Salary Cap" }))];
  // Waiver Bids From: with a Team Salary Cap and FAAB waivers, bids come out of cap room (the standard)
  // or a separate FAAB budget. Asked here, beside the cap, since Free Agents comes first and never changes after Keepers.
  if (s.waiverPreset === "faab" && wizardBidSourceOffered(s)) {
    sections.push(choice("bidFrom", helpLabel("waiverBidsFrom"), s.bidFrom ?? NEW_LEAGUE_BID_SOURCE, WAIVER_BID_SOURCES.map((k) => ({ value: k, label: WAIVER_BID_SOURCE_LABELS[k], desc: k === "cap_room" ? `Bids come out of the same money as the team's salaries, and the winning bid is his salary. The ${fmtMoney(s.faab)} FAAB budget is not used.` : `Each team gets its own ${fmtMoney(s.faab)} season budget for bids.` })),
      (k) => ({ bidFrom: k === "faab" ? "faab" : "cap_room" }), { keyRow: true, help: "waiverBidsFrom" }));
  }
  return [
    {
      key: "template", label: "Keeper Template", kind: "card", cols: 3, current: picked ?? "", value: KEEPER_TEMPLATES.find((t) => t.key === picked)?.title ?? "Custom",
      hint: picked == null ? "Custom: a keeper rule was changed after the template was picked. Pick a template to start over." : undefined,
      // A template the Draft step's draft cannot run is turned off with the reason (knock-ons only run forward); the one
      // already picked stays on, and Keepers then carries the problem.
      options: keeperTemplatesFor(leagueType).map((t) => ({ value: t.key, label: t.title, desc: `${keeperTemplateLines(t.key, lines).join(". ")}.`, off: t.key === picked ? undefined : keeperTemplateOff(s, t.key) ?? undefined })),
      set: (key) => withKeeperTemplate(s, key),
    },
    ...sections,
  ];
}

function moneyRows(s: WizardState): Draft[] {
  const dues = s.duesAmount;
  const out: Draft[] = [{
    key: "dues", label: helpLabel("duesPerTeam"), kind: "number", keyRow: true, help: "duesPerTeam", value: dues > 0 ? `${fmtMoney(dues)} per team` : "None", num: { value: dues, min: 0, max: DUES_MAX, decimals: 2, pre: "$" },
    hint: `${DUES_AMOUNT_HINT} A league that charges dues collects them itself or on ${TREASURY_PARTNER_NAME}.`, set: (n: number) => ({ duesAmount: n }),
  }];
  if (!(dues > 0)) return out;
  out.push(choice("collect", "Collect Dues With", s.duesCollect, DUES_COLLECT_CHOICES.map((c) => ({ value: c.key, label: c.label, desc: c.key === "partner" ? `${TREASURY_PARTNER_NAME} holds the pot and pays the winners. The league page shows who has paid.` : "You collect the money and mark each team paid on the Dues box." })), (v) => ({ duesCollect: v as DuesCollectMode }), { keyRow: true }));
  if (s.duesCollect === "partner") out.push({ key: "partnerUrl", label: `${TREASURY_PARTNER_NAME} Link`, kind: "text", value: s.partnerUrl.trim() || "Not added yet", input: { value: s.partnerUrl, maxLength: PARTNER_URL_MAX, placeholder: "https://", url: true }, hint: PARTNER_LINK_HINT, set: (v: string) => ({ partnerUrl: v }) });
  const paid = payoutRows(wizardPayoutRows(s));
  out.push(editor("payouts", helpLabel("payouts"), paid.length ? payoutsLine(paid) : "None set yet", "payouts", { keyRow: true, help: "payouts", hint: "A share of the pot for each place you add." }));
  return out;
}

// ── The list ─────────────────────────────────────────────────────────────────

/** A step with rows: every step but Review. */
export type RowStep = Exclude<StepKey, "review">;
export type StepRows = Partial<Record<RowStep, SetupRow[]>>;

const BUILDERS: Record<RowStep, (s: WizardState, ctx: RowContext) => Draft[]> = {
  basics: basicsRows, scoring: scoringRows, season: seasonRows, rosters: rostersRows, lineups: lineupsRows, freeagents: freeAgentsRows, trades: tradesRows, draft: draftRows, keepers: keepersRows, money: moneyRows,
};

const cache = new WeakMap<WizardState, { ctx: RowContext; rows: StepRows }>();
const sameCtx = (a: RowContext, b: RowContext) => a.today === b.today && a.copiesReady === b.copiesReady && a.open === b.open;

/** Every row of every step this league has, in the order each step shows them. Built once per state. */
export function setupRows(s: WizardState, ctx: RowContext = {}): StepRows {
  const hit = cache.get(s);
  if (hit && sameCtx(hit.ctx, ctx)) return hit.rows;
  const rows: StepRows = {};
  for (const step of stepsFor(s)) if (step !== "review") rows[step] = BUILDERS[step](s, ctx).map((r) => ({ ...r, step }));
  cache.set(s, { ctx, rows });
  return rows;
}

/** One row by its step and key, or undefined when the league as answered does not show it. */
export const findRow = (rows: StepRows, step: StepKey, key: string): SetupRow | undefined => (step === "review" ? undefined : rows[step]?.find((r) => r.key === key));

// ── The League Sheet ─────────────────────────────────────────────────────────

export interface SheetRow { step: RowStep; key: string; /** The row's name on the sheet: its short one where it has one. */ label: string; value: string; keyRow: boolean; kind: RowKind; /** Review names the row beside its answer. */ named: boolean; /** The answer differs from what Use FanRanked Standard gives this league. */ changed: boolean }
export interface SheetSection { step: RowStep; label: string; rows: SheetRow[]; /** How many of its rows differ from the standard. */ changed: number }

/**
 * The sheet: one section per step, each row a setting and its answer, marked where it differs from what Use FanRanked
 * Standard gives a league of this type, size and season (withFanRankedStandard). Basics is never marked: the standard
 * is the standard for those answers.
 */
export function sheetSections(s: WizardState, ctx: RowContext = {}): SheetSection[] {
  const std = new Map<string, string>();
  for (const [step, rows] of Object.entries(setupRows(withFanRankedStandard(s, ctx.today), ctx))) for (const r of rows!) std.set(`${step}.${r.key}`, r.value);
  const all = setupRows(s, ctx);
  return (Object.keys(all) as RowStep[]).map((step) => {
    const rows = all[step]!.map((r): SheetRow => ({ step, key: r.key, label: r.sheetLabel ?? r.label, value: r.value, keyRow: !!r.keyRow, kind: r.kind, named: !!r.named, changed: step !== "basics" && std.get(`${step}.${r.key}`) !== r.value }));
    return { step, label: stepLabel(s, step), rows, changed: rows.filter((r) => r.changed).length };
  });
}

export type SheetView = "key" | "all" | "changed";
/** The sheet header says the league type, the size and the season, so the Key view does not repeat them as rows. */
const SAID_IN_HEAD: ReadonlySet<string> = new Set(["basics.type", "basics.teams", "basics.season"]);
/** The rows a view of the sheet shows: Key is the key rows and anything changed, Everything every row, Changed only what differs. */
export function sheetRowsFor(section: SheetSection, view: SheetView): SheetRow[] {
  return section.rows.filter((r) => (view === "changed" ? r.changed : view === "all" ? true : (r.keyRow || r.changed) && !(SAID_IN_HEAD.has(`${r.step}.${r.key}`) && !r.changed)));
}

/** The sheet's title: the league's name as the server will save it (clampLeagueName), or that it has none yet. */
export const sheetTitle = (s: WizardState): string => clampLeagueName(s.name) || "Unnamed League";
/** The sheet's header line: "Dynasty · 12 Teams · 2027 Season". */
export const sheetHeadLine = (s: WizardState): string => `${leagueTypeLabel(s.leagueType)} · ${s.teamCount} Teams · ${s.seasonYear} Season`;

// ── What changed ─────────────────────────────────────────────────────────────

/** A row that reads differently between two setups: `from` null when it is new, `to` null when it is gone. */
export interface RowChange { step: RowStep; key: string; label: string; from: string | null; to: string | null }

/** The rows that read differently after a change: the answer picked and everything that moved with it, in step order. */
export function rowChanges(before: WizardState, after: WizardState, ctx: RowContext = {}): RowChange[] {
  const flat = (s: WizardState) => { const m = new Map<string, SetupRow>(); for (const rows of Object.values(setupRows(s, ctx))) for (const r of rows!) m.set(`${r.step}.${r.key}`, r); return m; };
  const a = flat(before), b = flat(after);
  const out: RowChange[] = [];
  for (const [id, y] of b) {
    const x = a.get(id);
    if (!x) out.push({ step: y.step as RowStep, key: y.key, label: y.label, from: null, to: y.value });
    else if (x.value !== y.value || x.label !== y.label) out.push({ step: y.step as RowStep, key: y.key, label: y.label, from: x.value, to: y.value });
  }
  for (const [id, x] of a) if (!b.has(id)) out.push({ step: x.step as RowStep, key: x.key, label: x.label, from: x.value, to: null });
  return out;
}
/** The commissioner's own change as a sentence: "Roster Shape: FanRanked Default, 35 spots to Deep Dynasty, 46 spots". */
export const changeText = (c: RowChange): string => changeLine(c);
/** An answer that moved with it: "Rounds: now 31". */
export const alsoText = (c: RowChange): string => (c.to == null ? `${c.label}: no longer used` : c.from == null ? `${c.label}: ${c.to} (added)` : `${c.label}: now ${c.to}`);

/** What Last Change says: the commissioner's own change, then every other answer that moved, each on its step. */
export interface LastChange { you: string[]; also: { step: RowStep; key: string; text: string }[]; /** `${step}.${key}` of every row that moved, for the sheet's flash. */ rows: string[] }
/**
 * Last Change for a move from `before` to `after`. `own` names the commissioner's row (`${step}.${key}`); `fallback`
 * says the change when no single row is it (a step put back to standard). Null when no row reads differently.
 */
export function lastChange(before: WizardState, after: WizardState, own: string | null, fallback: string | null, ctx: RowContext = {}): LastChange | null {
  const changes = rowChanges(before, after, ctx);
  if (!changes.length) return null;
  const id = (c: RowChange) => `${c.step}.${c.key}`;
  let mine = changes.filter((c) => id(c) === own);
  let rest = changes.filter((c) => id(c) !== own);
  let you = mine.map(changeText);
  if (!you.length && fallback) you = [fallback];
  if (!you.length) { mine = changes.slice(0, 1); rest = changes.slice(1); you = mine.map(changeText); }
  return { you, also: rest.map((c) => ({ step: c.step, key: c.key, text: alsoText(c) })), rows: changes.map(id) };
}

/**
 * Knock-ons only run forward: the rows on steps before `step` that read differently after a change
 * made on it. The Season step's Scoring Period moves
 * the Scoring step's Innings row (the standard innings minimum is none on Daily and Semi-Weekly). setupRows.test.ts
 * walks every row's every choice to prove nothing else reaches back, and the frame never needs this.
 */
export function backwardChanges(before: WizardState, after: WizardState, step: RowStep, ctx: RowContext = {}): RowChange[] {
  const steps = stepsFor(after);
  const at = steps.indexOf(step);
  return rowChanges(before, after, ctx).filter((c) => steps.indexOf(c.step) >= 0 && steps.indexOf(c.step) < at);
}

// ── A step back to standard ──────────────────────────────────────────────────

/** The setup after a step's settings go back to the FanRanked standard (stepStandard, then the knock-ons). */
export function resetStep(s: WizardState, step: StepKey, today?: string): WizardState {
  return settle(s, { ...s, ...stepStandard(s, step, today) }, today);
}
/** Whether "Put This Step Back to Standard" would change anything on screen: never on Basics or Review. */
export function canResetStep(s: WizardState, step: StepKey, ctx: RowContext = {}): boolean {
  if (step === "basics" || step === "review") return false;
  const back = resetStep(s, step, ctx.today);
  return rowChanges(s, back, ctx).length > 0 || canonicalJson(createBody(s, ctx.today)) !== canonicalJson(createBody(back, ctx.today));
}

// ── Review ───────────────────────────────────────────────────────────────────

/** An answer that says nothing without its row's name: a bare number or amount, On, Off, None. Review names the row beside it, as it does a row marked `named`. */
const BARE = /^(\$?[\d,.]+|On|Off|None|No limit|Yes|Open|Proxy|Sealed|Snake|Linear|Random|By seat)$/;
export interface ReviewLine { step: RowStep; label: string; /** The step's key answers and everything changed on it, in words. */ value: string; /** "Standard", "3 changed from Standard", or nothing for Basics. */ tag: string }
/** Review: one line per step, from the same rows the sheet's Key view shows. */
export function reviewLines(s: WizardState, ctx: RowContext = {}): ReviewLine[] {
  return sheetSections(s, ctx).map((g) => ({
    step: g.step, label: g.label,
    // Basics names the league and, when given, the commissioner's own team, each as the server saves it (W076), and
    // says when a manager may run more than one team (Basics' rows are never marked changed, so it is said here).
    value: [...(g.step === "basics" ? [clampLeagueName(s.name) || "Unnamed league"] : []), ...g.rows.filter((r) => r.keyRow || r.changed).map((r) => (g.step !== "basics" && (r.named || BARE.test(r.value)) ? `${r.label}: ${r.value}` : r.value)), ...(g.step === "basics" && s.forSomeoneElse ? ["set up for someone else, no team for you"] : g.step === "basics" && clampTeamName(s.teamName) ? [`your team ${clampTeamName(s.teamName)}`] : []), ...(g.step === "basics" && s.adv?.multiTeam ? ["managers may run more than one team"] : [])].join(" · "),
    tag: g.step === "basics" ? "" : g.changed ? `${g.changed} changed from Standard` : "Standard",
  }));
}

/** The problems filed on a step, for its red box, its sheet section and the step list. */
export const problemsOn = (problems: readonly WizardProblem[], step: StepKey): WizardProblem[] => problems.filter((p) => p.step === step);
