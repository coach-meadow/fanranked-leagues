/**
 * State for the league setup wizard (on-ramp PRD, Sep 24 2026; one frame on every step, Nov 18 2026): every answer
 * starts on the FanRanked standard, the whole thing survives a refresh in localStorage, and at the end it turns into
 * the create request (the league, its draft, schedule and divisions). The rows each step shows are built from this
 * state in setupRows.ts.
 */
import {
  LEAGUE_TYPES,
  SCORING_PRESETS,
  SCORING_VALUE_LABEL,
  ROSTER_DEADLINES,
  WAIVER_PRESETS,
  TRADE_PRESETS,
  DRAFT_PLANS,
  storedLeagueType,
  requestLeagueType,
  contractType,
  draftAndHoldType,
  formatsForLeagueType,
  rosterPresetsFor,
  rosterPresetFor,
  scoringPresetsForType,
  SLOT_COLUMNS,
  standardRosterSlots,
  standardIpMinimum,
  standardIpMax,
  standardComesTwoWays,
  standardFormatsFor,
  standardScoringCards,
  standardTypeRules,
  standardSplitMinors,
  defaultDraftPlan,
  defaultAuctionBudget,
  LARGE_LEAGUE_AUCTION,
  defaultPlayoffs,
  isH2h,
  rosterDeadlineSections,
  rosterPresetOf,
  slotLine,
  draftRequestOf,
  minorsDraftRequestOf,
  minorsPlanOf,
  draftMakesRoom,
  activeRoundClock,
  roundClockThroughMax,
  roundsForRoster,
  standardDraftKey,
  auctionClocksOf,
  auctionTopUpOf,
  windowTitle,
  faabTitle,
  waiverPresetPostDropDays,
  teamCountRange,
  type DraftKind,
  type DraftPlan,
  type MinorsDraftPlan,
  type DraftPlanKey,
  type LeagueTypeChoice,
  type PlayoffsSection,
  type RosterDeadlineKey,
  type RosterPresetKey,
  type ScoringSection,
  type SetupPayload,
  type SetupSection,
  type TradePresetKey,
  type WaiverPresetKey,
} from "@shared/hosted/setup";
import { matchupPhrase, withMatchupPhrase, type PeriodSettings, type WeekWindow } from "@shared/hosted/scoringPeriods";
import { defaultCalendar, defaultSeasonYear, draftStartProblem, mlbSeasonDates, resolveCalendar, seasonYearChoices, seasonYearProblem } from "@shared/hosted/calendar";
import { periodsFor, newGuillotineProblem, guillotineRateCats, guillotineIpSentence, guillotineSeasonYear, guillotineCutLine, guillotineMaxTeams, DEFAULT_IP_PER_WEEK, GUILLOTINE_FORMAT_LINE, GUILLOTINE_TEAMS_NOTE } from "@shared/hosted/guillotine";
import { andList } from "@shared/words";
import { titleCase } from "@shared/hosted/titleCase";
import { bestBallLeagueProblem, withBestBallLeague, bestBallRosterProblem, bestBallSlotKeys, autoSetLineupOffered, BEST_BALL_RULE_PARTS } from "@shared/hosted/bestBallLeague";
import { rolloverRosterRule } from "@shared/hosted/keeperRules";
import { collectionFields, type DuesCollectMode } from "@shared/hosted/duesCollection";
import { buildSeasonPlan, seasonPlanProblem, resolveSeasonPlan, resizePlayoffs, planPeriod, planUnit, samePlanPeriod, DEFAULT_SEASON_PLAN, type SeasonPlan, type SeasonPlanOptions } from "@shared/hosted/seasonPlan";
import { seasonSettingsOf } from "@shared/hosted/seasonMode";
import { etToday, fmtHhmm, fmtIsoMonthDay, minutesToHhmm, shiftIsoYears, timeZoneLabel } from "@shared/hosted/etTime";
import { DEFAULT_SLEEP, LIVE_CLOCK_MAX_SECONDS } from "@shared/hosted/funDraftClock";
import { resolveFaabByFinish, type FaabByFinish } from "@shared/hosted/faabByFinish";
import { CAP_ROOM_BIDS_SHORT, CLAIM_OPTIONS_OFF, DEFAULT_RUN_TIME, FAAB_BUDGET_DEFAULT, FREE_AGENT_PLAY_OFF, claimOptionsOn, faabMinBidProblem, openPickupsOn, resolveWaiverSettings, runScheduleLine, type ClaimOptions, type WaiverSettings } from "@shared/hosted/waivers";
import { fmtMoney } from "@shared/hosted/money";
import { NEW_LEAGUE_PLACES_PAY, offeredPayouts, payoutChoices, payoutPlacesNote, payoutRows, type PayoutChoice, type PayoutRule } from "@shared/hosted/payouts";
import { STANDARD_REVIEW_HOURS, DEFAULT_REVIEW_POLICY, DEFAULT_OFFER_EXPIRY_HOURS, reviewPolicySummary, votesToVetoMax, type ReviewPolicy } from "@shared/hosted/transactions";
import { futurePickSeasons } from "@shared/hosted/trades";
import { playoffTeamChoices, tiebreakersToSave, h2hStandingsApply, matchupTiebreakersApply, opponentsPerPeriodOf } from "@shared/hosted/standings";
import { categoryLabel } from "@shared/hosted/setup";
import { DEFAULT_POINTS_WEIGHTS, INVERTED_CATS, isPointsFormat, lowerAfterAdd, scoringContext, scoringSeasonProblem } from "@shared/hosted/scoringFormats";
import { bracketPlayed } from "@shared/hosted/playoffEligibility";
import { effectiveSideOptions, type PlacementMode, type SideOptions, type ToiletBowlFormat } from "@shared/hosted/bracket";
import { canonicalMlbTeam, poolMayRunShort, poolTeams, resolveCopies, resolvePool, validatePoolSettings, type PoolMode } from "@shared/hosted/playerPool";
import { DEFAULT_RULES, newLeagueRules, resolveRules, lockDaysOf, windowLockUnit, pitchingMinimumsApply, autoStartOffered, minActiveProblem, type IlQualifies, type LeagueRules, type LineupLockScope } from "@shared/hosted/rules";
import { reserveSpotsOn, rosterSpotTotals } from "@shared/hosted/reserveSpots";
import { canonicalJson } from "@shared/hosted/canonicalJson";
import { shortPeriodMinimumNotes } from "@shared/hosted/rulesHints";
import { DEFAULT_RESERVE_ROSTER, RESERVE_ROSTER_KINDS, draftableCount, isDefaultReserveRoster, isReserveSlot, reserveRosterOf, rosterStarterProblem, validateCustomSlots, type CustomSlot, type ReserveRoster, type ReserveRosterKind } from "@shared/hosted/rosterSlots";
import { sectionProblem } from "@shared/hosted/settingsValidation";
import { copiesConflict, AUCTION_NEEDS_ONE_COPY, COPIES_NOT_OPEN_CREATE, COPIES_WITH_CAP, COPIES_WITH_KEEPER_COST } from "@shared/hosted/playerCopies";
import { H2H_MODE_LABELS, validateDivisions, divisionsOverTeamsProblem } from "@shared/hosted/standings";
import { validateDraftConfig, normalizeDraftOptions, minorsSpotCount, roundsProblem, contractSplitsDrafts, type DraftMode } from "@shared/hosted/draftMath";
import { validateAuctionSettings, auctionBudgetProblem, auctionClocksLine, AUCTION_CLOCKS, AUCTION_CLOCK_MIN_SECONDS, AUCTION_TOP_UP_MIN_SECONDS } from "@shared/hosted/auction";
import { wholeNumberProblem } from "@shared/hosted/wholeNumber";
import { keeperLeagueTypeProblem } from "@shared/hosted/keeperCost";
import { resolveSalaryCap, keeperDraftProblem, keeperCostTypeOf, contractModeOn, waiverBidSourceOffered, CONTRACT_AUCTION_ONLY, STATIC_RAISE_DEFAULT, NEW_LEAGUE_BID_SOURCE, type WaiverBidSource } from "@shared/hosted/keeperSalaryCap";
import { contractTypesImbalance } from "@shared/hosted/contractMode";
import { KEEPER_TEMPLATES, keeperTemplateSettings, keeperTemplateOf, keeperTemplateDraftProblem, standardKeeperTemplate, withoutTemplate, keepingTypeOf, contractLeagueKeepers, type KeeperTemplateKey, type KeepingLeagueType } from "@shared/hosted/keeperTemplates";
import { draftKindOf, type StandardScoringNotes } from "@shared/hosted/setup";
import { NAME_MIN, clampLeagueName, clampTeamName, nameTooShort } from "@shared/hosted/names";
import { languageProblem } from "@shared/hosted/profanity";
import type { RulesField, RulesPart } from "../RulesEditor";
import { SETUP_STEPS, SETUP_STEP_LABEL, setupStepLabel, type SetupStepKey } from "@shared/hosted/setupIndex";

// The steps and their names live with the wizard's index (shared/hosted/setupIndex.ts), which the Ask box reads too.
export type StepKey = SetupStepKey;
export const STEP_LABEL: Record<StepKey, string> = SETUP_STEP_LABEL;
/** A step's name for the league as answered (setupIndex.ts setupStepLabel): the Keepers step is Contracts in a Contract league. */
export const stepLabel = (s: Pick<WizardState, "leagueType">, step: StepKey): string => setupStepLabel(step, s.leagueType);

/**
 * The Fantrax-level settings that used to wait for the Settings tab after the league existed. Every
 * field is optional and absent until the commissioner changes it, so the standard path sends exactly the request it
 * always did. (The name is from the Advanced folds these answers sat in before each setting had its own row.)
 */
export interface WizardAdvanced {
  /** Basics: one manager may run several teams (settings.membership.multiTeam). */
  multiTeam?: boolean;
  /** Rosters: the full rules object from RulesEditor (min starters, games cap, innings minimum, rookies, taxi, minors, limits). */
  rules?: Partial<LeagueRules>;
  customSlots?: CustomSlot[];
  autoStart?: boolean;
  /** Rosters: Allow Illegal Moves (settings.legality.allowIllegal). Unset is off: a move that breaks a roster rule is refused. */
  allowIllegal?: boolean;
  /** Rosters: Counts As Reserve Roster (settings.roster.reserveRoster, Dec 5 2026). Unset is the standard; sent only off it. */
  reserveRoster?: ReserveRosterKind[];
  /**
   * Free Agents: the WaiversEditor fields the preset cards do not cover, and the free agent play, each kept only off its standard.
   */
  waivers?: { freeAgents?: "claim" | "instant"; runDays?: number[]; minBid?: number } & Partial<ClaimOptions> & Partial<FreeAgentPlay>;
  /** Free Agents: Extra FAAB by Finish (settings.faab.byFinish, Dec 5 2026). Unset is off; sent only when on. */
  faabByFinish?: Partial<FaabByFinish>;
  /** Free Agents: free agent adds and waiver claims in Offseason Mode (settings.season.offseasonAdds). Unset is closed. */
  offseasonAdds?: boolean;
  trades?: { perSeasonLimit?: number; perPairLimit?: number; reversalDays?: number; pickSeasons?: number };
  /** Trades: trades in Offseason Mode (settings.season.offseasonTrades). Unset is open. */
  offseasonTrades?: boolean;
  /** Season: side brackets, tie-breakers and division weeks. */
  playoffs?: { toiletBowl?: boolean; placement?: PlacementMode; /** Dec 5 2026: "winners", a winner-moves-on toilet bowl (bracket.ts); unset is the standard. */ toiletBowlFormat?: ToiletBowlFormat };
  tiebreakers?: string[];
  divisionWeeks?: number;
  /** Season: how many teams each team plays a period (settings.schedule.opponentsPerPeriod). Unset means one. */
  opponentsPerPeriod?: number;
  /** Season: the League Median Game (settings.scoring.medianGame), offered for odd team counts (W125). */
  medianGame?: boolean;
  /** Season: "skip" leaves a 0-0 result out of the record (settings.scoring.zeroZero). */
  zeroZero?: "skip";
  /** Season: what settles a tied regular-season matchup (settings.scoring.matchupTiebreakers). */
  matchupTiebreakers?: string[];
  /** Season: what settles a tied playoff matchup (settings.playoffs.tiebreakers); unset, the higher seed. */
  playoffTiebreakers?: string[];
  /** Money: payouts by place, in the order added. Only the rows still offered are sent (wizardPayoutRows). */
  payouts?: PayoutRule[];
}
/** The free agent play a waiver section can hold (waivers.ts FREE_AGENT_PLAY_OFF is every one of them turned off). */
export type FreeAgentPlay = typeof FREE_AGENT_PLAY_OFF;

export interface WizardState {
  v: 1;
  /**
   * 2 marks a setup saved by the one-topic-per-step wizard, whose `step` counts its step order. A save
   * without it counts the old order (Basics, Scoring, Rosters, Transactions, Draft, Keepers, Season, Money, Review),
   * and restoreState moves it to the step it was on.
   */
  layout?: 2;
  step: number;
  /** The steps the commissioner has opened (W044), so the step list checks only what was seen. A save without it is backfilled. */
  seen?: StepKey[];
  name: string;
  teamName: string;
  /**
   * Set Up for Someone Else: the league is made with no team for its
   * maker, who hands it to its commissioner from Settings > Members > Hand Off League (shared/hosted/leagueHandoff.ts).
   */
  forSomeoneElse?: boolean;
  leagueType: LeagueTypeChoice;
  teamCount: number;
  seasonYear: number;
  scoring: ScoringSection;
  /** Guillotine Innings per Week (settings.guillotine.ipPerWeek), answered on Scoring; absent is the standard 15. */
  guillotineIp?: number;
  rosterPreset: RosterPresetKey | "custom";
  slots: Record<string, number>;
  deadline: RosterDeadlineKey;
  lock: string;
  /**
   * Lineups: Daily Lineup Changes under a weekly Roster Deadline (settings.rules.lineups.dailyChanges),
   * and who a first pitch lock covers (settings.rules.lineups.lockScope). Both absent until picked, and a setup saved
   * before them opens with neither: off, and the Roster Deadline's own lock. rulesOf sends each only where it says something.
   */
  dailyChanges?: boolean;
  lockScope?: LineupLockScope;
  /** Extra Lock Days: the weekdays a weekly lineup locks on beside the week's start (settings.rules.lineups.lockDays). Absent is none. */
  lockDays?: number[];
  il: IlQualifies;
  /** The starts cap, on Lineups. Its own answer, so the step's standard clears it (W008); absent reads the rules' cap. */
  startsMax?: number;
  /** Player pool: all of MLB, one league, or a custom set of clubs. */
  pool: { mode: PoolMode; teams: string[] };
  /** Copies of each player: how many teams may roster the same player; 1 when absent. */
  copies?: number;
  waiverPreset: WaiverPresetKey;
  faab: number;
  /** Waiver Bids From, asked where the league may choose (wizardBidSourceOffered); unset = NEW_LEAGUE_BID_SOURCE, cap room. */
  bidFrom?: WaiverBidSource;
  runTime: string;
  postDropDays: number;
  /** The commissioner typed a post-drop hold; until then it follows the waiver card (2 days with claims, none for First Come). Like budgetSet. */
  postDropSet?: boolean;
  tradePreset: TradePresetKey;
  windowHours: number;
  /** League Vote's and Commissioner Review's hours; each trade card keeps its own (W017). */
  voteHours: number;
  reviewHours: number;
  votesToVeto: number;
  expiryHours: number;
  /**
   * The Keepers step's settings.keepers, whole. It starts on the type's standard template (keeperTemplates.ts); keepers.template says which, and
   * any edit drops it (Custom). Sent as the league's settings.keepers by a keeper or dynasty league (setupPayload). A
   * setup saved before it held `keepers` in an older shape, which restoreState moves over (keepersFromOldSave).
   */
  keeperSettings: Record<string, any>;
  /** The commissioner typed an auction budget; until then it follows the team count (defaultAuctionBudget). */
  budgetSet?: boolean;
  draft: DraftPlan;
  buildSchedule: boolean;
  /**
   * The season plan: the special weeks and the trade deadline the schedule is built backward from.
   * Its weeks, playoff dates and deadline come from buildSeasonPlan; the old weeks, first week and period answers are gone.
   */
  plan: SeasonPlanOptions;
  /**
   * The scoring period a head-to-head league's plan is cut into. Absent until picked, and in a setup saved before it: the Monday week every plan built.
   */
  period?: PeriodSettings;
  playoffs: PlayoffsSection;
  divisionNames: string[];
  /** Money (onboarding gap 4): dues per team. Standard is none; the payouts are adv.payouts. A team salary cap is a keeper rule. */
  duesAmount: number;
  /** Who collects the dues: the commissioner, or the treasury partner at partnerUrl. */
  duesCollect: DuesCollectMode;
  partnerUrl: string;
  adv: WizardAdvanced;
  /**
   * The league this setup copies: named on the wizard, and its other
   * teams' names, in seat order, go with Create for the open seats (empty when the copy starts on Team 2, Team 3, ...).
   */
  copiedFrom?: { id: string; name: string; teamNames: string[] };
}

const KEY = "fr:setup-wizard:v1";

/**
 * The league types with a Keepers step. A Contract league keeps its players by their contracts, set on the same step.
 */
export const keepsPlayers = (s: Pick<WizardState, "leagueType">): boolean => s.leagueType === "keeper" || s.leagueType === "dynasty" || contractType(s.leagueType);
/** The Keepers step's league type (keeperTemplates.keepingTypeOf) for the type the league is saved as: Dynasty (a Contract league with it), else Keeper. */
export const wizardKeepingType = (s: Pick<WizardState, "leagueType">): KeepingLeagueType => keepingTypeOf(storedLeagueType(s.leagueType));
/**
 * The league runs on contracts (keeperSalaryCap.contractModeOn over the keepers it will send): the Contract league
 * type, always, and a keeper setup saved with Contract Mode on before Contract was a league type of its own, which is kept and created as saved. Contract Mode is no longer a switch on the Keepers step: it comes with
 * the type picked on Basics, so everything it decides on the steps after Basics is in place from the first step.
 */
export const wizardContracts = (s: Pick<WizardState, "leagueType" | "keeperSettings">): boolean => keepsPlayers(s) && contractModeOn({ keepers: s.keeperSettings });
/** The league may choose where its waiver bids come from: its keepers cost a salary under a Team Salary Cap, not on contracts. */
export const wizardBidSourceOffered = (s: Pick<WizardState, "leagueType" | "keeperSettings">): boolean => keepsPlayers(s) && waiverBidSourceOffered({ keepers: s.keeperSettings });
/** Extra FAAB by Finish as answered on Free Agents, each unanswered value at its standard (faabByFinish.ts). */
export const wizardFaabByFinish = (s: Pick<WizardState, "adv">): FaabByFinish => resolveFaabByFinish({ faab: { byFinish: s.adv?.faabByFinish ?? null } });

/** The league's waiver bids come out of cap room: a contract league always, a salary-cap league unless it picks a separate FAAB. */
export const wizardCapRoomBids = (s: Pick<WizardState, "leagueType" | "keeperSettings" | "bidFrom">): boolean =>
  wizardContracts(s) || (wizardBidSourceOffered(s) && (s.bidFrom ?? NEW_LEAGUE_BID_SOURCE) === "cap_room");
/** What keeping a player costs under the Keepers step's settings (nothing, a draft pick or a salary). */
const wizardKeeperCost = (s: Pick<WizardState, "keeperSettings">) => keeperCostTypeOf({ keepers: s.keeperSettings });

/**
 * The type's standard keepers for the setup's draft (keeperTemplates.standardKeeperTemplate): a keeper league's follows
 * its draft (the round drafted beside a snake draft, free beside an auction), a dynasty league keeps every player.
 */
export function standardWizardKeepers(s: Pick<WizardState, "leagueType" | "draft">): Record<string, any> {
  // A Contract league starts on Contract Mode with the team cap at the auction budget (keeperTemplates.contractLeagueKeepers).
  if (contractType(s.leagueType)) return contractLeagueKeepers(s.draft.budget);
  const leagueType = wizardKeepingType(s);
  return keeperTemplateSettings(standardKeeperTemplate(leagueType, wizardDraftKind(s)), { leagueType, budget: s.draft.budget });
}
/**
 * A template picked on the Keepers step: its whole settings.keepers. It never changes the Draft step: a template built for another draft is offered turned off with the reason
 * (keeperTemplateOff), and keepers the draft cannot run at all (a draft pick cost beside an auction) are a problem on
 * Keepers, as before.
 */
export function withKeeperTemplate(s: WizardState, key: KeeperTemplateKey): Partial<WizardState> {
  return { keeperSettings: keeperTemplateSettings(key, { leagueType: wizardKeepingType(s), budget: s.draft.budget }) };
}
/**
 * Why a keeper template cannot be picked beside the Draft step's draft, or null. A keeper league's salary template is
 * built for an auction and its draft pick template for a snake draft (KEEPER_TEMPLATES' `draft`): picking one used to
 * switch the Draft step to the draft it needs, and now it is turned off until the Draft step has it. A cost the draft
 * cannot run at all (keeperTemplates.keeperTemplateDraftProblem) is turned off in any league. With no draft made
 * (rosters by hand, or decided later) every template can be picked.
 */
export function keeperTemplateOff(s: WizardState, key: KeeperTemplateKey): string | null {
  const leagueType = wizardKeepingType(s);
  const draft = wizardDraftKind(s);
  const fix = "Change the draft type on the Draft step to use it.";
  const needs = leagueType === "keeper" ? KEEPER_TEMPLATES.find((t) => t.key === key)?.draft ?? null : null;
  if (needs && draft && draft !== needs) return `Needs ${needs === "auction" ? "an auction" : "a snake"} draft. Yours is ${draft === "auction" ? "an auction" : "a snake draft"}. ${fix}`;
  const why = keeperTemplateDraftProblem(key, { leagueType, budget: s.draft.budget }, draft);
  return why ? `${why.replace(/\.$/, "")}. ${fix}` : null;
}
/** The team salary cap the Keepers step has on, in dollars: null when keepers cost no salary or the cap is off. */
export function wizardCapAmount(s: Pick<WizardState, "keeperSettings">): number | null {
  const sc = resolveSalaryCap({ keepers: s.keeperSettings });
  return wizardKeeperCost(s) === "salary" && sc.enabled ? sc.amount : null;
}
/**
 * The keeper deadline the league gets, for the Keepers step to show: the wizard sends none, so it is the season's
 * standard date, resolved over the calendar the setup sends as the league will resolve it (calendar.ts).
 */
export const wizardKeeperDeadline = (s: WizardState, today: string = etToday()): string => resolveCalendar(wizardPlan(s, today).calendar, s.seasonYear).keeperDeadline;

/**
 * The Keepers step's settings from a setup saved before Nov 3 2026, when the step held { count, prospectSpots, raisePct,
 * extras, cost } beside a Standard | Customize switch (custom.keepers) and Minors Keep Free sat under Advanced
 * (adv.minorsFree). Customized keepers become the settings.keepers they were sent as (no template: Custom). Standard
 * keepers become the type's standard template, and a count typed on Standard, or Minors Keep Free, makes them Custom
 * at that count. A dynasty league had no Keepers step and sent no keepers, so it starts on its standard template.
 */
function keepersFromOldSave(old: any, wasCustom: boolean, minorsFree: boolean, s: WizardState): Record<string, any> {
  const std = standardWizardKeepers(s);
  if (s.leagueType === "dynasty" || !old || typeof old !== "object") return std;
  if (wasCustom) {
    const { costType: _c, ...extras } = old.extras ?? {};
    const model = old.extras?.cost?.model;
    const costType = old.cost ?? (model === "draft_round" || model === "flat_rounds" || model === "forfeit_pick" ? "pick" : "none");
    return { ...extras, count: Math.max(0, Number(old.count) || 0), prospectSpots: Math.max(0, Number(old.prospectSpots) || 0), raisePct: Math.max(0, Number(old.raisePct) || 0), costType, ...(minorsFree ? { minorsFree: true } : {}) };
  }
  const count = Number(old.count);
  const typed = Number.isInteger(count) && count >= 0 && count !== std.count ? { count, prospectSpots: Math.min(Number(std.prospectSpots) || 0, count) } : null;
  return typed || minorsFree ? withoutTemplate({ ...std, ...typed, ...(minorsFree ? { minorsFree: true } : {}) }) : std;
}
/**
 * Auction or snake, for the Keepers step and its preview: the kind of the draft the plan makes, read from its draft
 * request as the create route reads it. Null when the plan makes no draft (rosters by hand, or decided later).
 */
export const wizardDraftKind = (s: Pick<WizardState, "draft">): DraftKind | null => draftKindOf(draftRequestOf(s.draft));
/**
 * Why a draft plan cannot be picked in this league, or null. A contract league starts with an auction (the winner picks
 * each deal's years after it; keeperSalaryCap.keeperDraftProblem refuses a snake draft), so its snake plans are turned
 * off with the owner's reason. Rosters by hand and Decide Later make no draft, so they stay open.
 */
export function wizardDraftOff(s: Pick<WizardState, "leagueType" | "keeperSettings" | "draft">, key: DraftPlanKey): string | null {
  return wizardContracts(s) && draftKindOf(draftRequestOf({ ...s.draft, key })) === "snake" ? CONTRACT_AUCTION_ONLY : null;
}

// ── Season years ─────────────────────────────────────────────────────────────

/** A season already under way on `today`: its schedule starts this week, not on opening day. */
export const seasonUnderWay = (seasonYear: number, today: string = etToday()) => today >= defaultCalendar(seasonYear).openingDay;
const scheduleFrom = (seasonYear: number, today: string) => (seasonUnderWay(seasonYear, today) ? today : null);

/** The day a plan's weeks start from: today while the season is under way (its schedule starts this week), else none. */
export const wizardPlanFrom = (s: Pick<WizardState, "seasonYear">, today: string = etToday()) => scheduleFrom(s.seasonYear, today);
/** The playoff answers the plan is built with: the bracket the league is sent, or none. */
export const wizardPlayoffs = (s: WizardState): PlayoffsSection | { teams: 0 } => (bracketOn(s) ? { ...s.playoffs, teams: Math.min(s.playoffs.teams, s.teamCount) } : { teams: 0 });
/** The season the Season step's answers build (seasonPlan.ts): its weeks, playoff rounds, deadline and calendar dates. */
export function wizardPlan(s: WizardState, today: string = etToday()): SeasonPlan {
  return buildSeasonPlan(s.plan ?? DEFAULT_SEASON_PLAN, wizardPlayoffs(s), s.seasonYear, { h2h: isH2h(s.scoring.format), from: scheduleFrom(s.seasonYear, today), period: s.period, teamCount: s.teamCount });
}
/** The scoring period as a plan reads it (seasonPlan.ts planPeriod): the one picked on Season, else the Monday week. */
export const wizardPeriod = (s: Pick<WizardState, "period">): PeriodSettings => planPeriod(s.period);
/**
 * Whether the league is sent a scoring period: a head-to-head league off the Monday week. A league without matchups
 * has no period to pick (its plan ignores one), so a period left from before a format change is not sent.
 */
export const periodPicked = (s: Pick<WizardState, "period" | "scoring">): boolean => isH2h(s.scoring.format) && !samePlanPeriod(s.period, undefined);
/** The scoring period the league is sent (periodPicked), else undefined: the Monday week. The period-worded labels read it ("Adds per Day"). */
export const sentPeriod = (s: Pick<WizardState, "period" | "scoring">): PeriodSettings | undefined => (periodPicked(s) ? wizardPeriod(s) : undefined);
/** What the Season step calls one regular-season matchup: a week, or a scoring period off the weekly period (planUnit). */
export const matchupWord = (s: Pick<WizardState, "period" | "scoring">): string => (isH2h(s.scoring.format) && planUnit(wizardPeriod(s)) === "Period" ? "scoring period" : "week");
/** The calendar the standard season plan builds for the setup's season: the one Basics checks a guillotine league's cuts on (W038). */
const standardPlanCalendar = (s: WizardState, today: string) => wizardPlan({ ...s, plan: DEFAULT_SEASON_PLAN }, today).calendar;

export function initialState(seasonYear: number, _today: string = etToday()): WizardState {
  const scoring = scoringPresetsForType("dynasty")[0].scoring;
  const slots = standardRosterSlots("dynasty");
  const draft = { ...defaultDraftPlan("dynasty", slots, 12), budget: defaultAuctionBudget(12) };
  return {
    v: 1, layout: 2, step: 0, seen: ["basics"], name: "", teamName: "", leagueType: "dynasty", teamCount: 12, seasonYear,
    scoring: { ...scoring, categories: scoring.categories ? [...scoring.categories] : undefined, weights: scoring.weights ? { ...scoring.weights } : undefined },
    rosterPreset: "standard", slots, deadline: "daily_today", lock: "first_pitch", il: "any",
    pool: { mode: "all", teams: [] },
    waiverPreset: "faab", faab: FAAB_BUDGET_DEFAULT, runTime: DEFAULT_RUN_TIME, postDropDays: waiverPresetPostDropDays("faab"), postDropSet: false,
    tradePreset: "window", windowHours: STANDARD_REVIEW_HOURS.window, voteHours: STANDARD_REVIEW_HOURS.vote, reviewHours: STANDARD_REVIEW_HOURS.commissioner, votesToVeto: DEFAULT_REVIEW_POLICY.votesToVeto, expiryHours: DEFAULT_OFFER_EXPIRY_HOURS,
    keeperSettings: standardWizardKeepers({ leagueType: "dynasty", draft }), draft,
    buildSchedule: true, plan: { ...DEFAULT_SEASON_PLAN }, playoffs: defaultPlayoffs(12, scoring.format), divisionNames: [],
    duesAmount: 0, duesCollect: "self", partnerUrl: "",
    adv: {},
  };
}

/** A saved setup whose season is no longer offered (its trade deadline passed) resumes on the earliest year offered, its dates moved with it. */
function onOfferedYear(s: WizardState, today: string): WizardState {
  const years = seasonYearChoices(today);
  return years.includes(s.seasonYear) ? s : settle(s, { ...s, seasonYear: years[0] }, today);
}

/** The Season field's years: the offered ones, plus the setup's own year when it is no longer offered, so the select shows it beside its problem. */
export function seasonYearOptions(s: Pick<WizardState, "seasonYear">, today: string = etToday()): number[] {
  const years = seasonYearChoices(today);
  return years.includes(s.seasonYear) ? years : [...years, s.seasonYear].sort((a, b) => a - b);
}

/**
 * The season a setup defaults to: the season under way (W016), except that a guillotine league starts on the first
 * offered season whose standard calendar holds every cut for its team count (guillotineSeasonYear), so a setup made
 * late in a season does not open with a Basics problem. The shorter season stays on the Season field.
 */
export function wizardDefaultSeasonYear(s: WizardState, today: string = etToday()): number {
  if (s.leagueType !== "guillotine") return defaultSeasonYear(today);
  return guillotineSeasonYear(today, s.teamCount, (seasonYear) => standardPlanCalendar({ ...s, seasonYear }, today));
}

/**
 * A saved setup (localStorage's copy, or the account's from GET /api/hosted/setup-draft) as wizard state: merged over
 * the standard answers so a field added since it was saved has its default. Null when it is not a v1 setup.
 */
export function restoreState(raw: unknown, today: string = etToday()): WizardState | null {
  if (!raw || typeof raw !== "object") return null;
  const { savedAt: _savedAt, ...s } = raw as Partial<WizardState> & { savedAt?: unknown };
  if (s.v !== 1 || !Number.isInteger(s.seasonYear)) return null;
  // "What the Pot Pays" is gone: an older save carries no dead field.
  delete (s as { payoutNote?: unknown }).payoutNote;
  const base = initialState(Number(s.seasonYear), today);
  // A setup saved before the hold followed the card: a claim card sent the typed hold and First Come
  // always sent none, so it resumes sending what it would have sent.
  const postDropSet = typeof s.postDropSet === "boolean" ? s.postDropSet
    : s.waiverPreset !== "continual" && Number(s.postDropDays ?? base.postDropDays) !== waiverPresetPostDropDays(s.waiverPreset ?? base.waiverPreset);
  const merged = { ...base, ...s, postDropSet, adv: s.adv && typeof s.adv === "object" ? s.adv : {} } as WizardState;
  // A setup saved by the old wizard (no layout mark) counts its step in the old order, which the moves below read.
  const oldLayout = s.layout !== 2;
  // A roster saved on a preset whose spots have changed since (the Oct 26 2026 standards) keeps its spots as custom, so
  // its slots never read under a name they no longer match.
  if (merged.rosterPreset !== "custom" && rosterPresetOf(merged.slots, rosterPresetsFor(merged.leagueType).filter((p) => p.key === merged.rosterPreset)) == null) merged.rosterPreset = "custom";
  // Keepers saved in the old shape (before Nov 3 2026) move to settings.keepers, and the old switch and Advanced
  // answer go with them. A dynasty setup had no Keepers step then, so one past Draft resumes on the step it was on.
  const old = s as Record<string, any>;
  if (!old.keeperSettings || typeof old.keeperSettings !== "object" || Array.isArray(old.keeperSettings)) {
    merged.keeperSettings = keepersFromOldSave(old.keepers, old.custom?.keepers === true, old.adv?.minorsFree === true, merged);
    const at = oldStepsFor(merged).indexOf("keepers");
    if (oldLayout && merged.leagueType === "dynasty" && at >= 0 && Number(merged.step) >= at) merged.step = Number(merged.step) + 1;
  }
  delete (merged as { keepers?: unknown }).keepers;
  // Contract is its own league type. A dynasty setup saved with Contract Mode on, under the switch the
  // Keepers step had before, is that league: it opens as Contract and sends the request it sent (requestLeagueType
  // names it Dynasty, and its keepers are untouched). A keeper setup saved the same way stays a keeper league, since
  // that is the league it creates (wizardContracts).
  if (merged.leagueType === "dynasty" && contractModeOn({ keepers: merged.keeperSettings })) merged.leagueType = "contract";
  // The Standard | Customize switches and the Advanced folds are gone: every setting is a row, so a save
  // carries no fold state. The answers under them stay exactly as they were.
  delete (merged as { custom?: unknown }).custom;
  delete (merged as { advOpen?: unknown }).advOpen;
  if ("minorsFree" in merged.adv) { const { minorsFree: _m, ...adv } = merged.adv as WizardAdvanced & { minorsFree?: unknown }; merged.adv = adv; }
  // A best ball league saved on FanRanked's points table, untouched, moves to the best ball table (Fantrax's) with the type.
  if (merged.leagueType === "best_ball" && isPointsFormat(merged.scoring.format) && canonical(merged.scoring.weights ?? null) === canonical(SCORING_PRESETS.find((p) => p.key === merged.scoring.format)?.scoring.weights ?? null)) {
    merged.scoring = scoringForFormat(merged, merged.scoring.format);
  }
  if (oldLayout) return onOfferedYear(fromOldLayout(merged, Array.isArray(s.seen) ? (s.seen as unknown[]) : null), today);
  // A save from before the step list kept `seen` (W044) counts every step up to the one it was on as seen.
  const seen = Array.isArray(s.seen) ? s.seen.filter((k): k is StepKey => (Object.keys(STEP_LABEL) as unknown[]).includes(k)) : stepsFor(merged).slice(0, Math.max(0, Number(merged.step) || 0) + 1);
  return onOfferedYear({ ...merged, seen }, today);
}

/** The old wizard's step order (before Nov 18 2026), which a setup saved by it counts its `step` in. */
type OldStepKey = "basics" | "scoring" | "rosters" | "transactions" | "draft" | "keepers" | "season" | "money" | "review";
function oldStepsFor(s: Pick<WizardState, "leagueType">): OldStepKey[] {
  const out: OldStepKey[] = isDraftAndHold(s) ? ["basics", "scoring", "rosters", "draft"] : ["basics", "scoring", "rosters", "transactions", "draft"];
  if (keepsPlayers(s)) out.push("keepers");
  out.push("season", "money", "review");
  return out;
}
/**
 * The steps that now hold what an old step held: Rosters also held the lineup rules (now Lineups), and Transactions
 * was waivers and trades together (now Free Agents and Trades). The first is the step an old setup resumes on.
 */
const FROM_OLD_STEP: Record<OldStepKey, readonly StepKey[]> = {
  basics: ["basics"], scoring: ["scoring"], rosters: ["rosters", "lineups"], transactions: ["freeagents", "trades"], draft: ["draft"], keepers: ["keepers"], season: ["season"], money: ["money"], review: ["review"],
};
/**
 * A setup saved by the old wizard, on the new steps: it opens on the step that holds what its old step held, and every
 * step it had seen (or, in a save from before `seen`, every old step up to the one it was on) counts as seen. No answer changes.
 */
function fromOldLayout(s: WizardState, savedSeen: readonly unknown[] | null): WizardState {
  const old = oldStepsFor(s);
  const at = old[Math.max(0, Math.min(old.length - 1, Number(s.step) || 0))];
  const steps = stepsFor(s);
  const seenOld = savedSeen ? old.filter((k) => savedSeen.includes(k)) : old.slice(0, old.indexOf(at) + 1);
  const seen = steps.filter((k) => seenOld.some((o) => FROM_OLD_STEP[o].includes(k)));
  return { ...s, layout: 2, step: Math.max(0, steps.indexOf(FROM_OLD_STEP[at][0])), seen: seen.includes("basics") ? seen : ["basics", ...seen] };
}

export function loadState(seasonYear: number, today: string = etToday()): WizardState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) { const s = restoreState(JSON.parse(raw), today); if (s) return s; }
  } catch { /* private window */ }
  return initialState(seasonYear, today);
}
/** Saves the setup with the time, so the wizard can say when it was last touched. Returns that time, for the account copy. */
export function saveState(s: WizardState, now: number = Date.now()): number {
  try { localStorage.setItem(KEY, JSON.stringify({ ...s, layout: 2, savedAt: now })); } catch { /* full or blocked */ }
  return now;
}

/** A saved setup and the time it was saved (epoch ms), or null when the copy carries no usable time. */
export interface SavedDraft { state: WizardState; savedAt: number | null }
/** A saved setup the wizard asks about before resuming: one with a league name or past the first step. */
export const worthResuming = (s: WizardState) => !!s.name.trim() || s.step !== 0;
/**
 * Must the wizard ask before a league type picked on the door card (W066, Oct 13 2026) is applied to this setup?
 * Yes over a setup the wizard asks about anyway (worthResuming: named, or past the first step), and over custom
 * scoring the type change would reset (scoringResetAsk, W043: that ask lives on Basics, so the door never bypasses
 * it). The resume card asks; Continue keeps the setup, Start fresh takes the pick.
 */
export function pickedTypeAsks(s: WizardState, type: LeagueTypeChoice | null | undefined, today: string = etToday()): boolean {
  return !!type && s.leagueType !== type && (worthResuming(s) || scoringResetAsk(s, { leagueType: type }, today) !== null);
}
/** The door card's league type applied exactly as a pick on Basics would be (settle); the setup as it is when pickedTypeAsks. */
export function withPickedType(s: WizardState, type: LeagueTypeChoice | null | undefined, today: string = etToday()): WizardState {
  return !type || s.leagueType === type || pickedTypeAsks(s, type, today) ? s : settle(s, { ...s, leagueType: type }, today);
}
const savedTime = (v: unknown): number | null => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };

/** A saved setup from its raw copy and the time it was saved; null when it is not a setup the wizard can restore (W042: any v1 copy comes back). */
export function draftFrom(raw: unknown, savedAt: unknown, today: string = etToday()): SavedDraft | null {
  const state = restoreState(raw, today);
  return state ? { state, savedAt: savedTime(savedAt) } : null;
}
export function loadDraft(_seasonYear: number, today: string = etToday()): SavedDraft | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return draftFrom(parsed, parsed?.savedAt, today);
  } catch { return null; }
}
/** The account's copy, as GET /api/hosted/setup-draft returns it ({ state, savedAt }, { clearedAt } or null); null unless it is a setup. */
export function serverDraft(body: unknown, today: string = etToday()): SavedDraft | null {
  if (!body || typeof body !== "object") return null;
  const { state, savedAt } = body as { state?: unknown; savedAt?: unknown };
  return draftFrom(state, savedAt, today);
}

/** When the account's setup was last cleared (a league created, Start fresh or Start over, on any device), from GET /api/hosted/setup-draft; null otherwise. */
export function accountClearedAt(body: unknown): number | null {
  if (!body || typeof body !== "object" || "state" in body) return null;
  const n = Number((body as { clearedAt?: unknown }).clearedAt);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The saved setup the wizard opens on; `ask` when it has a name or is past the first step. */
export interface OpenedDraft { draft: SavedDraft; fromServer: boolean; ask: boolean }
/**
 * Which saved setup the wizard opens on: the newer of this browser's and the account's, whatever it holds
 * (W042), so the newer setup always wins; only one worth resuming is asked about first, any other opens as it is. A tie
 * is the same save, so it reads as this browser's. `fromServer` says the account's copy won (saved on another device).
 * `clearedAt` is the account's clear marker (W126): this browser's copy saved before it (or with no time) was finished or
 * cleared on another device, so it is not opened.
 */
export function newerDraft(local: SavedDraft | null, server: SavedDraft | null, clearedAt: number | null = null): OpenedDraft | null {
  const l = local && !(clearedAt != null && (local.savedAt ?? 0) < clearedAt) ? local : null;
  if (server && (!l || (server.savedAt ?? 0) > (l.savedAt ?? 0))) return { draft: server, fromServer: true, ask: worthResuming(server.state) };
  return l ? { draft: l, fromServer: false, ask: worthResuming(l.state) } : null;
}
export function clearState() { try { localStorage.removeItem(KEY); } catch { /* nothing to clear */ } }

/** The league row the wizard's type is saved as (storedLeagueType), for the shared rules that read a saved league. */
const storedLeague = (s: Pick<WizardState, "leagueType">) => ({ kind: "dynasty", leagueType: storedLeagueType(s.leagueType) });
/** A draft-and-hold league (Best Ball): nobody adds, drops or trades, and every lineup is set for the team (setup.ts draftAndHoldType). */
export const isDraftAndHold = (s: Pick<WizardState, "leagueType">): boolean => draftAndHoldType(s.leagueType);
/**
 * A league type whose rosters go back to the pool every rollover (W083): the owner's release_all (keeperRules.ts). A
 * wizard choice carries no keeper count outside the Keeper type, so Redraft, Guillotine and Best Ball release theirs.
 */
const releasesRosters = (s: Pick<WizardState, "leagueType">): boolean => rolloverRosterRule(storedLeague(s)) === "release_all";
/**
 * One topic per step, in SETUP_STEPS' order: Season comes third, Lineups after Rosters, Free Agents
 * and Trades are steps of their own, and Keepers still comes after Draft. Keeper and Dynasty leagues have the Keepers step. A best ball league is draft and hold: no waivers or trades, so no Free Agents or Trades step.
 */
export function stepsFor(s: Pick<WizardState, "leagueType">): StepKey[] {
  return SETUP_STEPS.filter((k) => (k === "keepers" ? keepsPlayers(s) : k === "freeagents" || k === "trades" ? !isDraftAndHold(s) : true));
}

/** The setup on step `index` of its steps (clamped to them), with that step added to the ones seen (W044). */
export function visitStep(s: WizardState, index: number): WizardState {
  const steps = stepsFor(s);
  const step = Math.max(0, Math.min(steps.length - 1, index));
  const seen = s.seen ?? [];
  return { ...s, step, seen: seen.includes(steps[step]) ? seen : [...seen, steps[step]] };
}
/**
 * The footer's one jump (W041; the approved frame, Nov 18 2026): "skip" on Basics (Use FanRanked Standard, which takes
 * every standard answer and goes to Review), "back" on any later step once Review was reached. None on the step right
 * before Review, whose Next already goes there, or on Review itself.
 */
export function reviewJump(steps: readonly StepKey[], idx: number, seen: readonly StepKey[]): "skip" | "back" | null {
  if (idx === 0) return "skip";
  if (idx >= steps.length - 2) return null;
  return seen.includes("review") ? "back" : null;
}

// ── Derived answers ──────────────────────────────────────────────────────────

export const leagueTypeLabel = (t: LeagueTypeChoice) => LEAGUE_TYPES.find((x) => x.key === t)?.label ?? t;
/** Whether the league trades later seasons' picks (futurePickSeasons in shared/hosted/trades.ts owns the rule). */
export const tradesFuturePicks = (s: Pick<WizardState, "leagueType">) => futurePickSeasons(storedLeague(s)) > 0;
/**
 * The scoring cards the Scoring step offers, the type's standard first (W084): a guillotine league scores by roto or
 * season points, a best ball league by points. Dynasty, Keeper and Redraft keep the preset order.
 */
export const scoringPresetsFor = (s: Pick<WizardState, "leagueType">) => scoringPresetsForType(s.leagueType);
/** A format card for the league type (a best ball league's points cards carry Fantrax's table), else the plain card. */
const scoringPresetOf = (t: LeagueTypeChoice, format: ScoringSection["format"]) => scoringPresetsForType(t).find((p) => p.key === format) ?? SCORING_PRESETS.find((p) => p.key === format);
/** The stats a points card scores by standard, for the Points per Stat grid: the type's own table. */
export const pointsBaseFor = (s: Pick<WizardState, "leagueType" | "scoring">): string[] => Object.keys(scoringPresetOf(s.leagueType, isPointsFormat(s.scoring.format) ? s.scoring.format : "points")?.scoring.weights ?? DEFAULT_POINTS_WEIGHTS);
/** The point values of the league's format card, which Points per Stat starts on: the type's own table. */
export const pointsCardWeights = (s: Pick<WizardState, "leagueType" | "scoring">): Readonly<Record<string, number>> => scoringPresetOf(s.leagueType, isPointsFormat(s.scoring.format) ? s.scoring.format : "points")?.scoring.weights ?? DEFAULT_POINTS_WEIGHTS;
const formatOk = (s: Pick<WizardState, "leagueType" | "scoring">) => scoringPresetsFor(s).some((p) => p.key === s.scoring.format);
/**
 * A scoring card's line. A guillotine league's cards say how each period is scored, from the guillotine module (W021);
 * the picked H2H Categories card follows the league's Head-to-Head Record, so a most-categories league is never told
 * each category is a win (W062). Every other card keeps its own count-free line.
 */
export function scoringCardDesc(s: Pick<WizardState, "leagueType" | "scoring"> & Partial<Pick<WizardState, "period">>, p: { key: ScoringSection["format"]; desc: string }): string {
  if (s.leagueType === "guillotine" && p.key in GUILLOTINE_FORMAT_LINE) return GUILLOTINE_FORMAT_LINE[p.key as keyof typeof GUILLOTINE_FORMAT_LINE];
  // A head-to-head card names the matchup by the period picked on Season: "A daily matchup".
  if (p.key === "h2h_categories" && s.scoring.format === "h2h_categories" && s.scoring.h2hMode === "most_categories") return `${matchupPhrase(s.period)}. ${H2H_MODE_LABELS.most_categories}.`;
  return withMatchupPhrase(p.desc, s.period);
}
/** Whether the league type's Standard comes two ways: the Scoring step then says so over its cards. */
export const standardScoringShown = (s: Pick<WizardState, "leagueType">): boolean => standardComesTwoWays(s.leagueType);
/**
 * The Scoring step's format cards: every format the type may use, with scoringCardDesc's line. Where Standard comes
 * two ways, its two cards (Head-to-Head Categories and Rotisserie) also carry their innings rule (standardScoringCards)
 * and, with `open` (the server's Open labels, setupScoringLabels via GET /api/hosted/setup/grand-prize-scoring, null
 * when hidden), their status line.
 */
export function scoringStepCards(s: Pick<WizardState, "leagueType" | "scoring" | "teamCount" | "period">, open: StandardScoringNotes | null = null): { key: ScoringSection["format"]; title: string; desc: string; note?: string; status?: { text: string; good: boolean } }[] {
  const standard = standardScoringShown(s) ? standardScoringCards(s.teamCount) : [];
  return scoringPresetsFor(s).map((p) => {
    const std = standard.find((c) => c.key === p.key);
    const o = std ? open?.byFormat[std.key] : undefined;
    // Standard's Roto card keeps its own name and line (the Open's note says "Pick Roto"); the others read as scoringCardDesc words them.
    const roto = std && p.key === "roto_5x5" ? std : null;
    // The Head-to-Head Categories card says its innings rule only where the league gets it: on a Daily or Semi-Weekly
    // scoring period the standard minimum is none (setup.ts standardIpMinimum), so the card does not promise 20 a week.
    const innings = std && (p.key !== "h2h_categories" || standardIpMinimum(s.leagueType, p.key, s.period) > 0) ? { note: std.innings } : {};
    return { key: p.key, title: roto?.label ?? p.label, desc: roto?.desc ?? scoringCardDesc(s, p), ...innings, ...(o ? { status: { text: o.line, good: o.eligible } } : {}) };
  });
}
/** A guillotine league's periods for the wizard's season, from the periods' one owner: one per cut, the last day of each is a cut. */
export function wizardGuillotinePeriods(s: WizardState, today: string = etToday()) {
  return periodsFor({}, s.teamCount, wizardPlan(s, today).calendar, mlbSeasonDates(s.seasonYear)?.allStarGame);
}
/**
 * The server's guillotine check (guillotine.ts) for the wizard's league over a season's calendar: a guillotine league
 * scores by roto or points and needs a full week of season per cut.
 */
export function wizardGuillotineProblem(s: WizardState, calendar: { openingDay: string; seasonEnd: string }): string | null {
  return newGuillotineProblem({ guillotine: { enabled: true }, scoring: { format: s.scoring.format }, calendar }, { teamCount: s.teamCount, seasonYear: s.seasonYear });
}
/**
 * The team counts Basics lists (W058): any count a season-long league takes, capped for a guillotine league by the
 * season the setup builds (one full week per cut, the server's guillotine check).
 */
export const wizardTeamRange = (s: WizardState, today: string = etToday()): { min: number; max: number } =>
  teamCountRange("dynasty", s.leagueType === "guillotine" ? guillotineMaxTeams(wizardPlan(s, today).calendar) : null);
/** The Teams list: every count in the range, plus the setup's own count when it falls outside, so its problem names it. */
export function wizardTeamCountChoices(s: WizardState, today: string = etToday()): number[] {
  const r = wizardTeamRange(s, today);
  const out = Array.from({ length: Math.max(0, r.max - r.min + 1) }, (_, i) => r.min + i);
  return out.includes(s.teamCount) ? out : [...out, s.teamCount].sort((a, b) => a - b);
}
/** The Teams hint's range clause (W058): the range, and for a guillotine league why it stops where it does. */
export function teamRangeHint(s: WizardState, today: string = etToday()): string {
  const r = wizardTeamRange(s, today);
  return `${r.min} to ${r.max}.${s.leagueType === "guillotine" ? ` ${GUILLOTINE_TEAMS_NOTE}` : ""}`;
}
/** The Season step and Review line for a guillotine league: how many periods and when the first and last cuts are. */
export function guillotineLine(s: WizardState, today: string = etToday()): string {
  const p = wizardGuillotinePeriods(s, today);
  // W038: too short a season says how many weeks it has and how many teams fit, the owner's sentence without its period.
  if (!p.length) return (wizardGuillotineProblem(s, wizardPlan(s, today).calendar) ?? "Too many teams for one cut per period").replace(/\.$/, "");
  return `${p.length} periods, the lowest team cut at the end of each, first cut ${fmtIsoMonthDay(p[0].endsOn)}, last team standing wins ${fmtIsoMonthDay(p[p.length - 1].endsOn)}`;
}

/**
 * A guillotine league's Innings per Week as one sentence, for the Scoring and Season steps: the staff minimum, or that
 * there is none. Null for a points league, another league type, or categories with no pitching rate to lose.
 */
export function guillotineIpLine(s: Pick<WizardState, "leagueType" | "scoring" | "guillotineIp">): string | null {
  if (s.leagueType !== "guillotine" || isPointsFormat(s.scoring.format)) return null;
  const cats = s.scoring.categories ?? [];
  const ctx = scoringContext({ customCats: s.scoring.customCats ?? [] });
  const named = guillotineRateCats(cats, ctx);
  if (!named.length) return null;
  return guillotineIpSentence(s.guillotineIp ?? DEFAULT_IP_PER_WEEK, cats, ctx) ?? `No innings minimum: every staff counts in ${andList(named)}.`;
}

/** One card on the Free Agents or the Trades step: the answer it picks, its name and what the league gets with it. */
export interface TransactionCard<K extends string> { key: K; title: string; desc: string }

/**
 * The Free Agents step's waiver cards, the Trades step's review cards and the Run Time hint, written from the answers
 *: each card says what the league gets if it is picked, at this setup's budget, run days, run time, hold
 * and review hours.
 */
export function transactionCards(s: WizardState): { waivers: TransactionCard<WaiverPresetKey>[]; trades: TransactionCard<TradePresetKey>[]; runHint: string } {
  const waiversFor = (key: WaiverPresetKey) => resolveWaiverSettings({ waivers: waiversOf({ ...s, waiverPreset: key }) }, "dynasty");
  const run = (key: WaiverPresetKey) => runScheduleLine(waiversFor(key));
  const waiverDesc = (key: WaiverPresetKey): string => {
    if (key === "faab") return wizardContracts(s) ? `Blind bids limited by each team's cap room. ${run(key)}` : `Blind bids from a ${fmtMoney(s.faab)} season budget. ${run(key)}`;
    if (key === "rolling") return `A priority list. A winning claim sends you to the back of the line. ${run(key)}`;
    if (key === "reverse_standings") return `The worst team gets the first claim, every run. ${run(key)}`;
    const hold = waiversFor(key).postDropDays;
    return `No claims. Whoever adds a player first gets him.${hold > 0 ? ` A dropped player waits ${hold} day${hold === 1 ? "" : "s"} before anyone can add him.` : ""}`;
  };
  return {
    // A contract league's bids come out of cap room, so its blind-bid card is named for that, never for a FAAB budget it does not have.
    waivers: WAIVER_PRESETS.map((p) => ({ key: p.key, title: p.key === "faab" ? (wizardContracts(s) ? titleCase(CAP_ROOM_BIDS_SHORT) : faabTitle(s.faab)) : p.label, desc: waiverDesc(p.key) })),
    trades: TRADE_PRESETS.map((p) => ({ key: p.key, title: p.key === "window" ? windowTitle(s.windowHours) : p.label, desc: tradeCardDesc(s, p.key) })),
    runHint: run(s.waiverPreset),
  };
}
/**
 * The line under the Waivers cards in a guillotine league (W022): what happens to a cut team's players in the picked
 * waiver mode, so only FAAB promises bids. Null for any other type.
 */
export const transactionsGuillotineLine = (s: WizardState): string | null =>
  s.leagueType === "guillotine" ? guillotineCutLine(resolveWaiverSettings({ waivers: waiversOf(s) }, "dynasty")) : null;
/** The Draft step's subtitle: what the room plans make, or the choice itself when no room is made. */
export const draftStepSub = (s: Pick<WizardState, "draft">): string => (draftMakesRoom(s.draft.key)
  ? "The room is created with the league. You can start it by hand or set a time, and change any of it from the League tab."
  : "Pick how the teams get their players.");
/**
 * Whether a draft the wizard makes runs slow, so the overnight pause applies. A slow snake MiLB draft beside a live MLB draft pauses too.
 */
export const draftPauseApplies = (s: WizardState): boolean => draftBody(s)?.mode === "slow" || minorsDraftBody(s)?.mode === "slow";
/** The pause toggle's hint: the window in the draft's zone, and which draft it pauses when only the MiLB draft is slow. */
export function draftPauseHint(s: WizardState): string {
  const d = s.draft;
  const only = draftBody(s)?.mode !== "slow" && minorsDraftBody(s)?.mode === "slow" ? "The MiLB draft only. " : "";
  return `${only}${fmtHhmm(d.pauseFrom ?? PAUSE_FROM)} to ${fmtHhmm(d.pauseTo ?? PAUSE_TO)} ${timeZoneLabel(d.timezone)}.`;
}
/** The Time Zone hint: the start time always reads in the draft's zone, and the daily pause where one applies. */
export const draftZoneHint = (s: WizardState): string =>
  (draftPauseApplies(s) ? "The start time and the daily pause read in this zone." : "The start time reads in this zone.");
/** A draft card's text: the plan's own, and for the live auction its budget and clocks, so the card says what it makes. */
export function draftPlanDesc(s: WizardState, key: DraftPlanKey): string {
  const desc = DRAFT_PLANS.find((p) => p.key === key)?.desc ?? "";
  return key === "auction" ? `${desc} Each team has a ${fmtMoney(s.draft.budget)} auction budget, with ${auctionClocksLine(auctionClocksOf(s.draft))}.` : desc;
}
/** The MiLB Draft Style hint: a MiLB auction runs live on the standard clocks, and the type is its own. */
export function milbTypeHint(s: WizardState): string {
  const own = "It does not have to match the MLB draft.";
  return minorsPlanOf(s.draft).key === "auction" ? `A live auction, with ${auctionClocksLine(AUCTION_CLOCKS.live)}. ${own}` : own;
}
/** The MiLB Auction Budget hint: beside an MLB auction it names that budget, which the MiLB money is separate from. */
export function milbBudgetHint(s: Pick<WizardState, "draft">): string {
  return s.draft.key === "auction"
    ? `Separate from the ${fmtMoney(s.draft.budget)} MLB auction budget. Nothing spent in the MLB auction counts here.`
    : "Each team's MiLB auction money, separate from everything else.";
}
/** The Budget hint, where the league's size gets the large league's default: "$1,000 is the default over 12 teams." */
export const auctionBudgetHint = (s: Pick<WizardState, "teamCount">): string | undefined =>
  defaultAuctionBudget(s.teamCount) === LARGE_LEAGUE_AUCTION.budget ? `${fmtMoney(LARGE_LEAGUE_AUCTION.budget)} is the default over ${LARGE_LEAGUE_AUCTION.teamsOver} teams.` : undefined;
/**
 * The MiLB draft note, only where it is true: a room is made, the roster has minors spots, and no MiLB
 * draft is already made beside it. The server runs one in any season-long league type, not only dynasty and keeper.
 */
export function milbDraftNote(s: WizardState): string | null {
  return draftMakesRoom(s.draft.key) && wizardMinorsSpots(s) > 0 && !wizardSplitMinors(s)
    ? "You can run a MiLB draft for minors-eligible players from the League tab after the startup draft."
    : null;
}
/**
 * The Rounds hint: the starting and bench spots the rounds usually match, every spot on the roster only
 * when reserve spots make it a different number, and where picks land, except in best ball, whose lineup is set for
 * every team each day.
 */
export function draftRoundsHint(s: Pick<WizardState, "slots" | "adv" | "leagueType">): string {
  const draftable = draftableCount(s.slots, wizardCustomSlots(s));
  const all = wizardSpotTotals(s).all;
  const spots = all > draftable ? `${draftable} starting and bench spots, ${all} roster spots in all.` : `${draftable} starting and bench spots.`;
  return isDraftAndHold(s) ? spots : `${spots} Every pick starts on the bench.`;
}
/**
 * The Keepers step's hints for its Draft Format, Auction Budget and deadline boxes (audits W065, W081). The draft and
 * its budget are the Draft step's answers and are shown here, not changed; the deadline is the season's standard date until the league's calendar changes it.
 */
export function keepersFieldHints(s: WizardState): { draft: string; budget: string; deadline: string } {
  const pick = wizardKeepingType(s) === "keeper" && wizardKeeperCost(s) === "pick";
  return {
    draft: `Set on the Draft step.${pick ? " A draft pick cost needs a snake draft." : ""}`,
    budget: "Each team's auction money. Set on the Draft step. The team salary cap follows it while the two match.",
    deadline: "The season's standard date. Change it after the league is made, under Settings > Season > League Calendar.",
  };
}
/**
 * The Keeper Preview's season and head on the Keepers step: the sample team plays the league's first
 * season, so its years follow the Season answer.
 */
export function keepersPreviewHead(s: Pick<WizardState, "seasonYear">): { baseSeason: number; sub: string } {
  return { baseSeason: s.seasonYear, sub: `A sample ${s.seasonYear} team` };
}
/** WP9 (D3): a bracket only counts in a head-to-head format; teams picked before a format change never go out. */
const bracketOn = (s: WizardState) => bracketPlayed(s.scoring.format, s.playoffs.teams);
/**
 * W010: divisions count only where head-to-head standings use them, and only two or more. One gate for what the
 * Season step shows, what Create sends and the problems it checks, so names left from before a format change are
 * never sent or held against Create.
 */
const divisionsOn = (s: WizardState) => h2hStandingsApply(s.scoring.format) && s.divisionNames.length >= 2;
/**
 * The side options the wizard's bracket plays (W005): reseed, consolation and division seeding (s.playoffs) plus the
 * toilet bowl and placement games (s.adv.playoffs), each read as standard where the bracket cannot use it.
 */
export const wizardSideOptions = (s: WizardState): SideOptions => effectiveSideOptions(
  { ...s.playoffs, teams: Math.min(s.playoffs.teams, s.teamCount), toiletBowl: s.adv?.playoffs?.toiletBowl, placement: s.adv?.playoffs?.placement },
  { teamCount: s.teamCount, divisions: s.divisionNames.length },
);
/**
 * The state after the side options change: only the keys that differ from what the bracket plays now are written,
 * reseed, consolation and division seeding into playoffs and the toilet bowl and placement games into adv.playoffs,
 * so one answer never writes another's key.
 */
export function withPlayoffSides(s: WizardState, v: SideOptions): Partial<WizardState> {
  const cur = wizardSideOptions(s);
  const out: Partial<WizardState> = {};
  const playoffs: Partial<Pick<SideOptions, "reseed" | "consolation" | "divisionWinnersFirst">> = {};
  for (const k of ["reseed", "consolation", "divisionWinnersFirst"] as const) if (v[k] !== cur[k]) playoffs[k] = v[k];
  if (Object.keys(playoffs).length) out.playoffs = { ...s.playoffs, ...playoffs };
  const adv: { toiletBowl?: boolean; placement?: PlacementMode } = {};
  if (v.toiletBowl !== cur.toiletBowl) adv.toiletBowl = v.toiletBowl;
  if (v.placement !== cur.placement) adv.placement = v.placement;
  if (Object.keys(adv).length) out.adv = { ...(s.adv ?? {}), playoffs: { ...(s.adv?.playoffs ?? {}), ...adv } };
  return out;
}
/**
 * W125: the League Median Game is offered in a head-to-head league with an odd team count, where one team sits out
 * each week (the season engine gives it a bye seat), and stays offered while it is on, so a later even count can
 * still turn it off.
 */
export const medianGameOffered = (s: WizardState): boolean => isH2h(s.scoring.format) && (s.teamCount % 2 === 1 || !!s.adv?.medianGame);
/** The line under the season plan for an odd head-to-head team count, or null. */
/** The opponents a period this league will play: head-to-head only, and never more than every other team. */
export function wizardOpponents(s: WizardState): number {
  return isH2h(s.scoring.format) ? opponentsPerPeriodOf({ schedule: { opponentsPerPeriod: s.adv?.opponentsPerPeriod } }, s.teamCount) : 1;
}

export function oddTeamsLine(s: WizardState): string | null {
  if (!isH2h(s.scoring.format) || s.teamCount % 2 !== 1) return null;
  const n = s.teamCount;
  if (wizardOpponents(s) > 1) return `With ${n} teams, each team plays one game fewer in some periods, in turn.`;
  const u = matchupWord(s);
  return s.adv?.medianGame
    ? `With ${n} teams, one team sits out each ${u}, in turn. It still plays the league median.`
    : `With ${n} teams, one team sits out each ${u}, in turn, and gets no result that ${u}. Turn on the League Median Game on this step to give it one.`;
}
/** The Build the Schedule Now hint: every team plays every week (or scoring period) only with an even team count. */
export const buildScheduleHint = (s: WizardState): string => `${s.teamCount % 2 ? `One team sits out each ${matchupWord(s)}, in turn.` : `Every team plays every ${matchupWord(s)}.`} Off: build it from Settings > Season > Schedule before the season; teams without a manager are included.`;
/** The League Median Game hint on the Season step (the meaning of SETTINGS_HELP.medianGame). */
export const medianGameHint = (s: WizardState): string => `Each ${matchupWord(s)} every team also plays the league median score, for a second result.` + (s.teamCount % 2 ? " The team that sits out still gets one." : "");
/** The Season step's subtitle: how this league's season runs, for its type, format and scoring period (W021). */
export function seasonStepSub(s: Pick<WizardState, "leagueType" | "scoring" | "period">): string {
  if (s.leagueType === "guillotine") return "Guillotine leagues have no weekly matchups or playoffs. Each period is scored on its own, the lowest team is cut at its end, and the last team standing wins.";
  if (isH2h(s.scoring.format)) return `The schedule is built backward from the day your season ends: the playoffs finish there, and the regular-season ${matchupWord(s)}s fill in front of them.`;
  // W070: said once, for this league's own format (the step shows no second standings line).
  return `${SCORING_VALUE_LABEL[s.scoring.format]} leagues have no weekly matchups or playoffs. The standings from the first scored day to the last decide the league.`;
}
/** The payout rows the Money step offers: every place the league has and the regular season, because every new league's
 *  places pay the final finish (NEW_LEAGUE_PLACES_PAY), playoffs or not (without playoffs it pays the same team as 1st). */
export const wizardPayoutChoices = (s: WizardState): PayoutChoice[] => payoutChoices(s.teamCount, NEW_LEAGUE_PLACES_PAY);
/** The line under the Money step's payout rows: which order the places pay. */
export const WIZARD_PAYOUT_NOTE = payoutPlacesNote(NEW_LEAGUE_PLACES_PAY);
/** The payout rows as the Money step shows them and sends them: the ones still offered (offeredPayouts), 0% rows included while they are typed. */
export const wizardPayoutRows = (s: WizardState): PayoutRule[] => offeredPayouts(s.adv?.payouts ?? [], wizardPayoutChoices(s));
/**
 * The dates that move with a season change. The season plan keeps its choices (the standard plan is the standard on
 * the new season too), and its chosen start and end dates move by the same number of years, so nothing is left in the
 * old season.
 */
function movedToSeason(prev: WizardState, s: WizardState): Partial<WizardState> {
  const years = s.seasonYear - prev.seasonYear;
  const out: Partial<WizardState> = {};
  const plan = s.plan ?? DEFAULT_SEASON_PLAN;
  out.plan = {
    ...plan,
    ...(plan.startDate ? { startDate: shiftIsoYears(plan.startDate, years) } : {}),
    ...(plan.endDate ? { endDate: shiftIsoYears(plan.endDate, years) } : {}),
  };
  if (s.draft.startsAt) out.draft = { ...s.draft, startsAt: shiftIsoYears(s.draft.startsAt, years) };
  return out;
}

/** The draft rounds a roster calls for (roundsForRoster): every draftable spot, custom slots included. */
const roundsFor = (s: Pick<WizardState, "slots" | "adv">) => roundsForRoster(s.slots, wizardCustomSlots(s));

/** The playoff bracket size closest to `teams` that fits a league of `teamCount` (0 when none does). */
const fitBracket = (teams: number, teamCount: number) => (teams <= teamCount ? teams : playoffTeamChoices(teamCount).at(-1) ?? 0);

/**
 * Recompute the answers that follow from another answer, and only when that answer changed.
 *   season year      calendar dates: standard ones follow the new season, customized ones move by the same years
 *   team count       the bracket (an untouched one follows the league size, a picked one is only fitted into it), the budget,
 *                    the draft plan while it is still the old size's standard
 *   scoring format   the bracket, when head-to-head turns on or off
 *   roster slots     draft rounds, while they still match the roster
 *   draft rounds     the clock by round, kept inside them
 *   league type      the draft plan, while it is still the old type's standard
 *   type, team count the season, while it is still the old default (a guillotine league's holds every cut)
 *   draft type       the keepers, while they are still the type's standard template
 *   auction budget   the team salary cap, while the two still match
 *
 * Knock-ons only run forward: an answer may move answers on its own step or a later one (stepsFor's
 * order), never on an earlier one. The one rule that reached back, a typed team salary cap on Keepers moving the
 * auction budget on Draft, is gone: the budget is the Draft step's answer and the cap follows it.
 *
 * One answer reaches back on purpose: the Season step's Scoring Period sets the standard innings minimum (setup.ts
 * standardIpMinimum), so a pick of Daily or Semi-Weekly takes the Scoring step's Innings row to none while the minimum
 * is still the standard, and the way back brings the standard back. Last Change lists it with everything else that
 * moved, and setupRows.test.ts names it as the walk's single exception.
 */
export function settle(prev: WizardState, s: WizardState, today: string = etToday()): WizardState {
  const next = { ...s };
  if (s.seasonYear !== prev.seasonYear) Object.assign(next, movedToSeason(prev, s));
  if (s.rosterPreset !== prev.rosterPreset && s.rosterPreset !== "custom") { const p = rosterPresetFor(s.leagueType, s.rosterPreset); if (p) next.slots = { ...p.slots }; }
  // A new league type brings its standard roster while the roster is still the old type's standard, and a shape the
  // new type does not offer turns into its standard (W082, W083). A custom best ball roster loses its reserve spots.
  if (s.leagueType !== prev.leagueType) {
    const offered = rosterPresetsFor(s.leagueType), was = rosterPresetsFor(prev.leagueType)[0];
    const preset = s.rosterPreset !== "custom" && (s.rosterPreset === was.key || !offered.some((p) => p.key === s.rosterPreset));
    // The standard shape's minors spots follow the type (STANDARD_MINORS_SPOTS), so it is set again even under the same key.
    if (preset) { next.rosterPreset = offered[0].key; next.slots = { ...offered[0].slots }; }
    else if (s.rosterPreset === "custom" && isDraftAndHold(s)) next.slots = Object.fromEntries(Object.entries(s.slots).filter(([k]) => !isReserveSlot(k)));
  }
  if (roundsFor(next) !== roundsFor(prev) && s.draft.rounds === roundsFor(prev)) next.draft = { ...next.draft, rounds: roundsFor(next) };
  // A clock by round stays inside the rounds: when the rounds change, from the roster or typed, an early
  // clock is pulled back to the last round it may cover, or turned off below 2 rounds.
  const roundClock = next.draft.roundClock;
  if (roundClock && next.draft.rounds !== prev.draft.rounds) {
    const rounds = next.draft.rounds;
    next.draft = { ...next.draft, roundClock: rounds < 2 ? null : { ...roundClock, throughRound: Math.min(roundClock.throughRound, roundClockThroughMax(rounds)) } };
  }
  // The standard draft follows the league type and size while the plan is
  // still the old standard; a plan the commissioner picked stays.
  if ((s.leagueType !== prev.leagueType || s.teamCount !== prev.teamCount) && next.draft.key === standardDraftKey(prev.leagueType, prev.teamCount)) {
    next.draft = { ...next.draft, key: standardDraftKey(s.leagueType, s.teamCount) };
  }
  // A Contract league's startup draft is an auction (wizardDraftOff), so a snake draft picked under another type turns
  // into it when Contract is picked. Rosters by hand and Decide Later make no draft and stay.
  if (s.leagueType !== prev.leagueType && contractType(s.leagueType) && wizardDraftKind(next) === "snake") next.draft = { ...next.draft, key: standardDraftKey(s.leagueType, s.teamCount) };
  // Separate MLB and MiLB drafts follow the type while they are still the old type's standard (a dynasty startup splits).
  if (s.leagueType !== prev.leagueType && !!next.draft.splitMinors === standardSplitMinors(prev.leagueType)) next.draft = { ...next.draft, splitMinors: standardSplitMinors(s.leagueType) };
  if (s.leagueType !== prev.leagueType) {
    // A guillotine league has no matchups and a best ball league scores by points: a format the new
    // type can't use turns into its standard one (Rotisserie 5x5, Season Points). The old type's own standard, still
    // untouched, follows the type to the new standard too (W003), so Guillotine and back is Dynasty's H2H again.
    const wasStd = formatsForLeagueType(prev.leagueType)[0], nowStd = formatsForLeagueType(s.leagueType)[0];
    // An untouched points card follows the type to its own table too (a best ball league scores on Fantrax's).
    const untouched = !scoringCustomized(s.scoring, prev.leagueType);
    if (!formatOk(s) || (s.scoring.format === wasStd && wasStd !== nowStd && untouched)) next.scoring = scoringForFormat(s, nowStd);
    else if (untouched && isPointsFormat(s.scoring.format)) next.scoring = scoringForFormat(s, s.scoring.format);
    // A best ball league sets every lineup itself (W003): the deadline, lock and IL answers go back to the standard.
    if (isDraftAndHold(s) && !isDraftAndHold(prev)) { const fresh = initialState(s.seasonYear, today); next.deadline = fresh.deadline; next.lock = fresh.lock; next.il = fresh.il; }
    // Leaving Best Ball drops the best ball rule it forced; Auto-Set Best Lineup then starts off, as on any new league (W003).
    // The One Position per Player it brought goes too (standardTypeRules), so the new type plays its own eligibility.
    if (isDraftAndHold(prev) && !isDraftAndHold(s) && s.adv?.rules && ("bestBall" in s.adv.rules || s.adv.rules.eligibility?.primaryOnly)) {
      const { bestBall: _forced, eligibility, ...rules } = s.adv.rules;
      const { primaryOnly: _one, ...ownEligibility } = eligibility ?? {};
      next.adv = { ...s.adv, rules: { ...rules, ...(Object.keys(ownEligibility).length ? { eligibility: ownEligibility as LeagueRules["eligibility"] } : {}) } };
    }
  }
  // A guillotine league defaults to a season long enough for its cuts: while the season is still the default for the
  // old type and team count, a new type or team count moves it to the new default, its dates with it (movedToSeason).
  // A season the commissioner picked stays, and so does one picked in this same change.
  if ((s.leagueType !== prev.leagueType || s.teamCount !== prev.teamCount) && s.seasonYear === prev.seasonYear && prev.seasonYear === wizardDefaultSeasonYear(prev, today)) {
    const seasonYear = wizardDefaultSeasonYear(next, today);
    if (seasonYear !== next.seasonYear) Object.assign(next, { seasonYear }, movedToSeason(next, { ...next, seasonYear }));
  }
  const h2hFlip = isH2h(next.scoring.format) !== isH2h(prev.scoring.format);
  // A new bracket size keeps the final's length and runs the other rounds at the weeks per round (resizePlayoffs).
  if (h2hFlip) {
    const teams = defaultPlayoffs(s.teamCount, next.scoring.format).teams;
    if (teams !== s.playoffs.teams) next.playoffs = resizePlayoffs(s.playoffs, teams);
  } else if (s.teamCount !== prev.teamCount) {
    const untouched = s.playoffs.teams === defaultPlayoffs(prev.teamCount, prev.scoring.format).teams;
    const teams = untouched ? defaultPlayoffs(s.teamCount, s.scoring.format).teams : fitBracket(s.playoffs.teams, s.teamCount);
    if (teams !== s.playoffs.teams) next.playoffs = resizePlayoffs(s.playoffs, teams);
  }
  // An innings minimum the Advanced rules still hold at the old standard (20 a matchup in head-to-head categories on a
  // period of a week or longer, none elsewhere) follows the type, the format and the scoring period to the new
  // standard, as an untouched minimum would. One the commissioner typed is another number and stays.
  const ipWas = standardIpMinimum(prev.leagueType, prev.scoring.format, prev.period);
  if (next.adv?.rules?.ipMinimum != null && next.adv.rules.ipMinimum === ipWas && ipWas !== standardIpMinimum(next.leagueType, next.scoring.format, next.period)) {
    const { ipMinimum: _std, ...rules } = next.adv.rules;
    next.adv = { ...next.adv, rules };
  }
  // The same for the innings maximum.
  const ipMaxWas = standardIpMax(prev.leagueType, prev.scoring.format);
  if (next.adv?.rules?.ipMax != null && next.adv.rules.ipMax === ipMaxWas && ipMaxWas !== standardIpMax(next.leagueType, next.scoring.format)) {
    const { ipMax: _std, ...rules } = next.adv.rules;
    next.adv = { ...next.adv, rules };
  }
  // The auction budget follows the team count until the commissioner types one ($1,000 over 12 teams).
  if (!s.budgetSet) next.draft = { ...next.draft, budget: defaultAuctionBudget(s.teamCount) };
  // Keepers on a template: a new league type starts on its own standard template, and the type's
  // standard template follows the draft (the round drafted beside a snake draft, free beside an auction). Another
  // template stays through a draft change, and Custom keepers always stay as set.
  // Contract Mode comes and goes with the league type: a Contract league's keepers have it on from
  // the moment the type is picked (keepers that already do, a keeper setup saved with it, stay as they are), and
  // picking another type takes it away, since no other type's Keepers step can turn it on or off.
  if (contractType(next.leagueType)) { if (!contractModeOn({ keepers: next.keeperSettings })) next.keeperSettings = standardWizardKeepers(next); }
  else if (next.leagueType !== prev.leagueType && contractModeOn({ keepers: next.keeperSettings })) next.keeperSettings = standardWizardKeepers(next);
  const template = keeperTemplateOf(next.keeperSettings);
  if (template != null && keepsPlayers(next)) {
    const wasStandard = template === standardKeeperTemplate(wizardKeepingType(prev), wizardDraftKind(prev));
    if (next.leagueType !== prev.leagueType || (wizardDraftKind(next) !== wizardDraftKind(prev) && wasStandard)) next.keeperSettings = standardWizardKeepers(next);
  }
  // A salary keeper league's team cap still at the old budget follows the budget to its new size (a template stays one).
  const cap = next.keeperSettings?.salaryCap;
  if (next.draft.budget !== prev.draft.budget && wizardKeeperCost(next) === "salary" && cap && Number(cap.amount) === prev.draft.budget) {
    next.keeperSettings = { ...next.keeperSettings, salaryCap: { ...cap, amount: next.draft.budget } };
  }
  return next;
}

/**
 * The saved Lower Wins list after some categories come back: each runs through lowerAfterAdd, so a category that comes
 * back keeps its usual direction. Null when no list is saved (the defaults apply).
 */
export const lowerWithAdded = (lower: string[] | null | undefined, added: readonly string[]): string[] | null =>
  lower ? added.reduce<string[] | null>((acc, c) => lowerAfterAdd(acc, c), lower) : null;

/**
 * The scoring section after a format card is picked: the card's categories or points; the stats the commissioner built
 * and the Lower Wins choices stay. A saved Lower Wins list replaces the defaults, so every card category runs through
 * lowerWithAdded.
 */
export function scoringForFormat(s: WizardState, key: ScoringSection["format"]): ScoringSection {
  const p = scoringPresetOf(s.leagueType, key)!;
  const categories = p.scoring.categories ? [...p.scoring.categories] : undefined;
  const lower = lowerWithAdded(s.scoring.lowerIsBetter, categories ?? []);
  return { ...p.scoring, categories, weights: p.scoring.weights ? { ...p.scoring.weights } : undefined, ...(s.scoring.customCats ? { customCats: s.scoring.customCats } : {}), ...(lower ? { lowerIsBetter: lower } : {}) };
}

/**
 * Whether the scoring holds categories or point values changed from its format card's (W003). The stats the
 * commissioner built and the Lower Wins choices are not counted: scoringForFormat keeps them. Category order is not a change.
 */
export function scoringCustomized(sc: ScoringSection, t: LeagueTypeChoice): boolean {
  const p = scoringPresetOf(t, sc.format);
  if (!p) return true;
  const cats = (c: string[] | undefined) => (c ? [...c].sort() : null);
  return canonical(cats(sc.categories)) !== canonical(cats(p.scoring.categories)) || canonical(sc.weights ?? null) !== canonical(p.scoring.weights ?? null);
}

/**
 * The question to ask before a format or league type change replaces the categories or points the commissioner
 * changed, or null when nothing is lost (W043). Built stats and Lower Wins choices are never lost (scoringForFormat
 * keeps them), so a state that only flipped a category asks nothing.
 */
export function scoringResetAsk(s: WizardState, change: { format: ScoringSection["format"] } | { leagueType: LeagueTypeChoice }, today: string = etToday()): string | null {
  const next = "format" in change ? scoringForFormat(s, change.format) : settle(s, { ...s, leagueType: change.leagueType }, today).scoring;
  const same = canonical(next.categories ?? null) === canonical(s.scoring.categories ?? null) && canonical(next.weights ?? null) === canonical(s.scoring.weights ?? null);
  if (!scoringCustomized(s.scoring, s.leagueType) || same) return null;
  const lost = isPointsFormat(s.scoring.format) ? "the points per stat you set" : "the categories you picked";
  const after = isPointsFormat(next.format) === isPointsFormat(s.scoring.format) ? "go back to the standard ones" : `are replaced by the standard ${isPointsFormat(next.format) ? "points per stat" : "categories"}`;
  return "format" in change
    ? `Switch to ${SCORING_VALUE_LABEL[next.format]}? ${lost.charAt(0).toUpperCase()}${lost.slice(1)} ${after}.`
    : `Make this a ${leagueTypeLabel(change.leagueType)} league? It scores by ${SCORING_VALUE_LABEL[next.format]}, so ${lost} ${after}.`;
}

/**
 * The Lower Wins list the league is sent: only the picked categories, and none at all when every picked category
 * keeps its usual direction (the defaults then apply). Points formats have no categories to flip.
 */
function lowerToSend(sc: ScoringSection): string[] | undefined {
  if (!Array.isArray(sc.lowerIsBetter) || isPointsFormat(sc.format)) return undefined;
  const picked = new Set(sc.categories ?? []);
  const custom = new Set((sc.customCats ?? []).map((c) => c.key));
  const kept = sc.lowerIsBetter.filter((k) => picked.has(k));
  const usual = [...picked].filter((k) => !custom.has(k) && INVERTED_CATS.has(k));
  return kept.length === usual.length && usual.every((k) => kept.includes(k)) ? undefined : kept;
}

// ── Standard answers ─────────────────────────────────────────────────────────

/** The Advanced rules without the keys one step answers; what is left is the other steps'. Undefined when nothing is left. */
function rulesWithout(rules: WizardAdvanced["rules"], drop: (r: Record<string, any>) => void): WizardAdvanced["rules"] {
  if (!rules) return undefined;
  const next: Record<string, any> = { ...rules, ...(rules.roster ? { roster: { ...rules.roster } } : {}) };
  drop(next);
  if (next.roster && !Object.keys(next.roster).length) delete next.roster;
  return Object.keys(next).length ? (next as WizardAdvanced["rules"]) : undefined;
}
/** The rules keys the Lineups step answers (its Lineup Rules row): the lineup section, the scoring caps and Auto-Set Best Lineup. */
export const LINEUP_RULE_KEYS = ["lineups", "gamesCapPerSlot", "gamesCapBySlot", "ipMinimum", "gsMinimum", "gamesMinimum", "ipMax", "startsMax", "bestBall"] as const;
/** `adv` without some of its keys; with `rules` given (undefined for none left), the rules are replaced by them too. */
function advWithout(s: WizardState, keys: readonly (keyof WizardAdvanced)[], ...rules: [WizardAdvanced["rules"]] | []): WizardAdvanced {
  const next: WizardAdvanced = { ...(s.adv ?? {}) };
  for (const k of keys) delete next[k];
  if (rules.length) { if (rules[0]) next.rules = rules[0]; else delete next.rules; }
  return next;
}

/**
 * A step's answers put back to the FanRanked standard ("Put This Step Back to Standard", Nov 18 2026): every setting
 * the step shows, its big choice included, as a league of this type, size and season starts. It is the standard for
 * the league as answered so far, so the Draft step's rounds are the ones this roster calls for and the Keepers step's
 * template is the one this draft takes. Basics and Review have nothing to put back. The caller runs settle after it.
 */
export function stepStandard(s: WizardState, step: StepKey, today: string = etToday()): Partial<WizardState> {
  const fresh = initialState(s.seasonYear, today);
  if (step === "scoring") {
    // Where Standard comes two ways only H2H Categories and Roto are Standard: another format goes
    // back to the type's standard. A guillotine or best ball league keeps any format it may use.
    const kept = formatOk(s) && standardFormatsFor(s.leagueType).includes(s.scoring.format);
    const p = (kept ? scoringPresetOf(s.leagueType, s.scoring.format) : null) ?? scoringPresetsFor(s)[0];
    return { scoring: { ...p.scoring, categories: p.scoring.categories ? [...p.scoring.categories] : undefined, weights: p.scoring.weights ? { ...p.scoring.weights } : undefined }, guillotineIp: undefined };
  }
  if (step === "season") {
    // The trade deadline is the Trades step's answer; a league with no Trades step (best ball) has no row for it, so it goes back here.
    const deadlineWeeks = stepsFor(s).includes("trades") ? (s.plan ?? DEFAULT_SEASON_PLAN).deadlineWeeks : fresh.plan.deadlineWeeks;
    return {
      plan: { ...fresh.plan, deadlineWeeks }, period: undefined, buildSchedule: fresh.buildSchedule, playoffs: defaultPlayoffs(s.teamCount, s.scoring.format), divisionNames: [],
      adv: advWithout(s, ["playoffs", "tiebreakers", "divisionWeeks", "opponentsPerPeriod", "medianGame", "zeroZero", "matchupTiebreakers", "playoffTiebreakers"]),
    };
  }
  if (step === "rosters") {
    const shape = rosterPresetsFor(s.leagueType)[0];
    // The roster rules go; the lineup rules, Hide Rosters Until the Deadline and the add limits are other steps'.
    const rules = rulesWithout(s.adv?.rules, (r) => { delete r.eligibility; if (r.roster) r.roster = "lineupVisibility" in r.roster ? { lineupVisibility: r.roster.lineupVisibility } : {}; });
    return { rosterPreset: shape.key, slots: { ...shape.slots }, pool: { ...fresh.pool }, copies: undefined, il: fresh.il, adv: advWithout(s, ["customSlots", "allowIllegal"], rules) };
  }
  if (step === "lineups") {
    const rules = rulesWithout(s.adv?.rules, (r) => { for (const k of LINEUP_RULE_KEYS) delete r[k]; if (r.roster) delete r.roster.lineupVisibility; });
    return { deadline: fresh.deadline, lock: fresh.lock, dailyChanges: undefined, lockScope: undefined, lockDays: undefined, startsMax: 0, adv: advWithout(s, ["autoStart"], rules) };
  }
  if (step === "freeagents") {
    const { waiverPreset, faab, runTime, postDropDays } = fresh;
    return { waiverPreset, faab, runTime, postDropDays, postDropSet: false, adv: advWithout(s, ["waivers", "offseasonAdds", "faabByFinish"], rulesWithout(s.adv?.rules, (r) => { delete r.transactions; })) };
  }
  if (step === "trades") {
    const { tradePreset, windowHours, voteHours, reviewHours, votesToVeto, expiryHours } = fresh;
    return { tradePreset, windowHours, voteHours, reviewHours, votesToVeto, expiryHours, plan: { ...(s.plan ?? DEFAULT_SEASON_PLAN), deadlineWeeks: DEFAULT_SEASON_PLAN.deadlineWeeks }, adv: advWithout(s, ["trades", "offseasonTrades"]) };
  }
  if (step === "draft") return { draft: { ...defaultDraftPlan(s.leagueType, s.slots, s.teamCount), rounds: roundsFor(s), budget: defaultAuctionBudget(s.teamCount) }, budgetSet: false };
  // A league on contracts goes back to the contract standard, never out of Contract Mode: that is the league type's
  // answer (and, in a keeper setup saved with the old switch on, how the setup was saved), not this step's.
  if (step === "keepers") return { keeperSettings: wizardContracts(s) ? contractLeagueKeepers(s.draft.budget) : standardWizardKeepers(s) };
  if (step === "money") return { duesAmount: 0, duesCollect: "self", partnerUrl: "", adv: advWithout(s, ["payouts"]) };
  return {};
}

/**
 * The setup with the FanRanked standard on every step: a fresh setup
 * of the league type, size and season picked on Basics, keeping the names and Basics' own answers. Standard comes two
 * ways, so a setup already on Rotisserie keeps it; any other format goes back to the type's standard.
 * It is also what every row is compared with to say "changed from FanRanked Standard" (setupRows.ts).
 */
export function withFanRankedStandard(s: WizardState, today: string = etToday()): WizardState {
  const fresh = initialState(s.seasonYear, today);
  let next = settle(fresh, { ...fresh, leagueType: s.leagueType, teamCount: s.teamCount }, today);
  // The type's default season (a guillotine league's) gives way to the one picked on Basics, its dates with it.
  if (next.seasonYear !== s.seasonYear) next = settle(next, { ...next, seasonYear: s.seasonYear }, today);
  const format = s.scoring.format;
  if (format !== next.scoring.format && scoringPresetsFor(next).some((p) => p.key === format) && standardFormatsFor(next.leagueType).includes(format)) next = settle(next, { ...next, scoring: scoringForFormat(next, format) }, today);
  return { ...next, name: s.name, teamName: s.teamName, ...(s.forSomeoneElse ? { forSomeoneElse: true } : {}), step: s.step, seen: s.seen, adv: s.adv?.multiTeam ? { multiTeam: true } : {} };
}

/** JSON with every object's keys sorted (shared/hosted/canonicalJson.ts, the one copy). */
const canonical = canonicalJson;

/** True when the setup holds no answer a commissioner would lose: its create request equals a fresh setup's. */
export const setupIsBlank = (s: WizardState, today: string = etToday()) => canonical(createBody(s, today)) === canonical(createBody(initialState(defaultSeasonYear(today), today), today));

// ── Advanced ─────────────────────────────────────────────────────────────────

/** The draft clock's standard overnight pause, as the time inputs hold it: 23:00 to 08:00. */
export const PAUSE_FROM = minutesToHhmm(DEFAULT_SLEEP.start);
export const PAUSE_TO = minutesToHhmm(DEFAULT_SLEEP.end);

/** The waiver section the league gets: the waiver card, its own answers (budget, run time, hold), then the claim extras in adv.waivers. */
export function waiversOf(s: WizardState): Record<string, unknown> {
  const preset = WAIVER_PRESETS.find((p) => p.key === s.waiverPreset) ?? WAIVER_PRESETS[0];
  const claims = s.waiverPreset !== "continual";
  const x = s.adv?.waivers ?? {};
  return {
    ...preset.waivers,
    ...(claims && x.freeAgents ? { freeAgents: x.freeAgents } : {}),
    ...(claims && Array.isArray(x.runDays) ? { runDays: [...x.runDays] } : {}),
    ...(s.waiverPreset === "faab" && x.minBid != null ? { minBid: Math.max(0, x.minBid) } : {}),
    ...claimOptionsOn(x),
    ...(freeAgentsWait(s) ? freeAgentPlayOn(x) : {}),
    addEffective: rosterDeadlineSections(s.deadline).addEffective, runTime: s.runTime, postDropDays: wizardPostDropDays(s),
  };
}

/**
 * Free agents wait for the run in this setup: a claim card whose Players Not on Waivers is Claim at the Run (the
 * cards' own answer is Add at Once). The free agent play counts only here, where its rows show (waivers.ts freeAgentSystemOf).
 */
function freeAgentsWait(s: Pick<WizardState, "waiverPreset" | "adv">): boolean {
  const preset = WAIVER_PRESETS.find((p) => p.key === s.waiverPreset) ?? WAIVER_PRESETS[0];
  return s.waiverPreset !== "continual" && (s.adv?.waivers?.freeAgents ?? preset.waivers.freeAgents) === "claim";
}

const PLAY_KEYS = Object.keys(FREE_AGENT_PLAY_OFF) as (keyof FreeAgentPlay)[];
/**
 * The free agent play a section turns on: a system of their own for free agents, and open pickups with
 * the answers under them. Each rides only off its standard (FREE_AGENT_PLAY_OFF), and the answers under open pickups
 * only while they are on, so a league that leaves these alone stores none, like the claim options (claimOptionsOn).
 */
function freeAgentPlayOn(x: Partial<FreeAgentPlay>): Partial<FreeAgentPlay> {
  const out: Partial<FreeAgentPlay> = {};
  if (x.freeAgentSystem != null && x.freeAgentSystem !== FREE_AGENT_PLAY_OFF.freeAgentSystem) out.freeAgentSystem = x.freeAgentSystem;
  if (x.openPickups !== true) return out;
  out.openPickups = true;
  if (x.openAfterRunDay != null) out.openAfterRunDay = x.openAfterRunDay;
  if (x.openUntil != null && x.openUntil !== FREE_AGENT_PLAY_OFF.openUntil) {
    out.openUntil = x.openUntil;
    if (x.openUntilDay != null) out.openUntilDay = x.openUntilDay;
    if (x.openUntilTime != null) out.openUntilTime = x.openUntilTime;
  }
  return out;
}
/**
 * The same, read off a whole waiver section as a row writes it. The day pickups open after is kept only when it is not
 * the one the league gets with none picked (its first run day), so a later change to the run days moves it with them.
 */
function freeAgentPlayOf(w: WaiverSettings): Partial<FreeAgentPlay> {
  const unpicked = resolveWaiverSettings({ waivers: { runDays: w.runDays } }, "dynasty").openAfterRunDay;
  const { openAfterRunDay, ...rest } = w;
  return freeAgentPlayOn({ ...rest, ...(openAfterRunDay !== unpicked ? { openAfterRunDay } : {}) });
}

/** The post-drop hold the league gets: the typed one, else the waiver card's own, in every mode. */
export const wizardPostDropDays = (s: WizardState): number => (s.postDropSet ? s.postDropDays : waiverPresetPostDropDays(s.waiverPreset));
/** A typed post-drop hold. Typing the card's own hold does not pin it, so a later card brings its own. */
export const withPostDropDays = (s: WizardState, n: number): Partial<WizardState> => ({ postDropDays: n, postDropSet: n !== waiverPresetPostDropDays(s.waiverPreset) });

/**
 * What a claim setting's row changes on the wizard (the whole waiver section with one field changed): the extras in
 * adv.waivers only. The mode is the cards' answer, when instant adds land is the Lineups step's (audits W054, W037),
 * and the run time and the hold are their own answers. The claim-mode answers are kept only from a claim
 * mode, so a First Come league cannot pin them for a card picked later. The claim options apply to every mode. The
 * free agent play is written only while its rows show (free agents wait for the run as the setup stands); while they
 * do not, the answers already held stay as they are, for when free agents wait again.
 */
export function withAdvancedWaivers(s: WizardState, w: WaiverSettings): Partial<WizardState> {
  const claims = s.waiverPreset !== "continual";
  const prior: Record<string, unknown> = s.adv?.waivers ?? {};
  const kept = Object.fromEntries(Object.entries(prior).filter(([k]) => !(k in CLAIM_OPTIONS_OFF) && !(k in FREE_AGENT_PLAY_OFF)));
  const play = freeAgentsWait(s) ? freeAgentPlayOf(w) : Object.fromEntries(PLAY_KEYS.filter((k) => prior[k] != null).map((k) => [k, prior[k]]));
  return { adv: { ...(s.adv ?? {}), waivers: { ...kept, ...(claims ? { runDays: [...w.runDays], minBid: w.minBid, freeAgents: w.freeAgents } : {}), ...claimOptionsOn(w), ...play } } };
}

/**
 * When an instant add lands, said where the league has instant adds: First Come, a claim mode that
 * adds unclaimed players at once, or open pickups after the run. The Lineups step decides it (waiversOf sends its
 * addEffective); null otherwise.
 */
export function instantAddsLine(s: WizardState): string | null {
  const w = waiversOf(s);
  if (s.waiverPreset !== "continual" && w.freeAgents !== "instant" && !openPickupsOn(resolveWaiverSettings({ waivers: w }, "dynasty"))) return null;
  return `Instant adds follow the Roster Deadline on the Lineups step. ${ROSTER_DEADLINES.find((d) => d.key === s.deadline)!.moves}`;
}

/** The answer that holds each review card's hours. */
export const REVIEW_HOURS_ANSWER = { window: "windowHours", vote: "voteHours", commissioner: "reviewHours" } as const;

/**
 * Votes to Veto as the league gets it: the answer, capped at the managers who can vote in this league's
 * team count. The answer itself is kept, so 12 teams, then 4, then 12 again brings it back.
 */
export const effectiveVotesToVeto = (s: WizardState): number => Math.min(s.votesToVeto, votesToVetoMax(s.teamCount));

/** One trade card's review as the wizard's answers set it (the picked card unless `key` names another). */
export function wizardReviewPolicy(s: WizardState, key: TradePresetKey = s.tradePreset): ReviewPolicy {
  return { mode: key, votesToVeto: effectiveVotesToVeto(s), windowHours: key === "vote" ? s.voteHours : s.windowHours, reviewHours: s.reviewHours };
}

/**
 * What a trade card says the league gets if it is picked: that review at this setup's hours, and that an
 * accepted trade takes effect the next day, or when the next week starts while a weekly league's lineups are locked.
 */
export function tradeCardDesc(s: WizardState, key: TradePresetKey): string {
  return reviewPolicySummary(wizardReviewPolicy(s, key), { lockUnit: windowLockUnit(resolveRules(rulesOf(s)), {}) });
}

/** The trades section the league gets: the review card, its hours, votes and offer expiry, then the limits in adv.trades. */
export function tradesOf(s: WizardState): Record<string, unknown> {
  const tradePreset = TRADE_PRESETS.find((p) => p.key === s.tradePreset)!;
  const p = wizardReviewPolicy(s);
  // A league that redrafts every season trades only its coming draft's picks (futurePickSeasons), so it carries no pick
  // horizon (the field is hidden for it).
  // Each limit goes as answered, never cut: what is saved is what the row shows, and a number the server
  // would refuse is a problem on Trades.
  const tradeExtras = Object.fromEntries(Object.entries(s.adv?.trades ?? {}).filter(([k, v]) => v != null && Number.isFinite(Number(v)) && !(k === "pickSeasons" && !tradesFuturePicks(s))).map(([k, v]) => [k, Number(v)]));
  return {
    ...tradePreset.trades,
    ...(p.mode === "window" || p.mode === "vote" ? { windowHours: p.windowHours } : {}),
    ...(p.mode === "commissioner" ? { reviewHours: p.reviewHours } : {}),
    ...(p.mode === "vote" ? { votesToVeto: p.votesToVeto } : {}),
    expiryHours: s.expiryHours, ...tradeExtras,
  };
}

/** The rules with a row of their own (W054): the Roster Deadline cards set the cadence, and the lock, the IL rule and the starts cap are rows. */
const ROSTERS_STEP_FIELDS: readonly RulesField[] = ["cadence", "lock", "ilQualifies", "startsMax"];
/**
 * The rule parts the league type has, for the rule editors the Rosters and Lineups steps open (W018, W083): a best ball
 * league sets no lineups (so no lock times by day) and makes no moves; a league that releases its rosters has no
 * offseason rosters or rookie limits. The add limits are on Free Agents (W089).
 */
export function rosterRuleParts(s: WizardState): { parts: RulesPart[]; omit: RulesField[] } {
  const omit: RulesField[] = [...ROSTERS_STEP_FIELDS];
  if (isDraftAndHold(s)) return { parts: [...BEST_BALL_RULE_PARTS], omit: [...omit, "lockByDay"] };
  const released = releasesRosters(s);
  return { parts: ["eligibility", "lineups", "rookies", "il", "minors", ...(released ? [] : ["offseason" as const])], omit: released ? [...omit, "rookieLimits"] : omit };
}
/**
 * The Advanced rules with every part and field the step hides for this type left out, so a rule set under another
 * type never reaches the league and Review never names a rule nobody can see (W083, W018). The IL, minors, NA and taxi
 * rules also count only on a roster with those spots (W068), where RulesEditor shows them: a rule set before the spots
 * were taken away is not sent. newLeagueRules fills the new-league default back in. The answers stay in s.adv.rules,
 * so switching back shows them again.
 */
function withoutHiddenRules(s: WizardState, r: Partial<LeagueRules>): Partial<LeagueRules> {
  const { parts, omit } = rosterRuleParts(s);
  const on = reserveSpotsOn(s.slots);
  const { rookies, minActive, il, minors, offseason, na, taxi, mlbTeamMax, lineupVisibility, ...kept } = r.roster ?? ({} as Partial<LeagueRules["roster"]>);
  const roster: Partial<LeagueRules["roster"]> = { ...kept };
  // A best ball league sets no lineups (W018), so there is nothing to hide.
  if (!omit.includes("lockByDay") && lineupVisibility) roster.lineupVisibility = lineupVisibility;
  if (parts.includes("rookies") && mlbTeamMax) roster.mlbTeamMax = mlbTeamMax;
  if (parts.includes("rookies") && !omit.includes("rookieLimits") && rookies) roster.rookies = rookies;
  if (parts.includes("rookies") && minActive) roster.minActive = minActive;
  if (parts.includes("rookies") && on.na && na) roster.na = na;
  if (parts.includes("rookies") && on.taxi && taxi) roster.taxi = taxi;
  if (parts.includes("il") && on.il && il) roster.il = il;
  if (parts.includes("minors") && on.minors && minors) roster.minors = minors;
  // Minors Grace Days also covers NA and taxi spots, so a roster with those but no minors spots keeps only it (resolveRules
  // fills in the rest of the minors rule).
  else if (parts.includes("rookies") && (on.na || on.taxi) && minors?.graceDays != null) roster.minors = { graceDays: minors.graceDays } as LeagueRules["roster"]["minors"];
  if (parts.includes("offseason") && offseason) roster.offseason = offseason;
  const { transactions, lineups, ...out } = r;
  const moves = stepsFor(s).includes("freeagents") && transactions ? { transactions } : {}; // add limits live on Free Agents (W089)
  // Lock times by day only where the step shows them (W018): a best ball league sets every lineup itself.
  const { lockByDay: _byDay, ...lineupsKept } = lineups ?? ({} as Partial<LeagueRules["lineups"]>);
  const shownLineups = lineups ? { lineups: (omit.includes("lockByDay") ? lineupsKept : lineups) as LeagueRules["lineups"] } : {};
  // A partial roster, as the Advanced rules hold it: newLeagueRules and resolveRules fill in the rest.
  return { ...out, ...shownLineups, ...moves, roster: roster as LeagueRules["roster"] };
}

/**
 * The rules section: the deadline, lock and IL answers always win over the same fields inside the Advanced rules.
 * A new league starts on the Oct 6 2026 NA and taxi rules (newLeagueRules), so the Advanced editor shows them too.
 */
export function rulesOf(s: WizardState): Record<string, any> {
  const d = rosterDeadlineSections(s.deadline);
  const adv = s.adv?.rules;
  // The innings, starts and games minimums count only where rate categories are scored, and never in a guillotine
  // league (W001), so one typed before a format or type change is not sent once its field is hidden.
  const { ipMinimum: _ip, gsMinimum: _gs, gamesMinimum: _gm, ...noMinimums } = adv ?? {};
  const shown = adv && !pitchingMinimumsApply(s.scoring.format, s.leagueType === "guillotine") ? noMinimums : adv;
  // Auto-Set Best Lineup counts only where its switch is offered (W023): one turned on before the format changed to
  // Rotisserie is not sent, so Review does not name it and Auto-Start stays offered. A best ball league forces it below.
  const { bestBall: _autoSet, ...noAutoSet } = shown ?? {};
  const kept = shown && !autoSetLineupOffered(s.scoring.format, isDraftAndHold(s)) ? noAutoSet : shown;
  const r: any = kept && withoutHiddenRules(s, kept);
  // A best ball league always runs the best ball rule; any other type keeps the commissioner's own
  // answer in r (W003: settle drops the forced flag when the type changes away from Best Ball).
  const bestBall = isDraftAndHold(s) ? { bestBall: true } : {};
  // A best ball league sets every lineup itself, so nothing locks.
  const forcedLineups = isDraftAndHold(s) ? ({ cadence: "daily", lock: "first_pitch" } as const) : null;
  // The starts cap is its own answer; an older saved draft holds it only in the Advanced rules, and keeps it.
  const startsMax = s.startsMax ?? (Number(r?.startsMax) || 0);
  // The IL answer counts only on a roster with IL spots (W068): its field is hidden otherwise, so a choice made before
  // the spots were taken away is not sent and does not mark Rosters as customized.
  const qualifies = reserveSpotsOn(s.slots).il ? s.il : DEFAULT_RULES.roster.il.qualifies;
  // The standard innings minimum unless the Advanced rules set one, and the type's own rules (a best
  // ball league's One Position per Player) under any the Advanced rules set. None is sent as no key at all, and the
  // rules resolve a league that stores none to no minimum (rules.ts DEFAULT_RULES).
  const ipMinimum = r?.ipMinimum ?? standardIpMinimum(s.leagueType, s.scoring.format, s.period);
  // Standard Roto's 1,400-inning season maximum unless the Advanced rules set the maximum.
  const ipMax = r?.ipMax ?? standardIpMax(s.leagueType, s.scoring.format);
  const minimum = { ...(ipMinimum > 0 ? { ipMinimum } : {}), ...(ipMax > 0 ? { ipMax } : {}) };
  const typeRules = standardTypeRules(s.leagueType);
  const eligibility = typeRules.eligibility || r?.eligibility ? { eligibility: { ...(typeRules.eligibility ?? {}), ...(r?.eligibility ?? {}) } } : {};
  // The deadline card alone decides the cadence (W015). Once per scoring period is a League Settings choice: a wizard
  // league's Weekly deadline locks on calendar weeks whatever its scoring period (weeklyRoster.ts lockWindows).
  // Daily Lineup Changes and First Pitch Locks are rows of their own, so their answers win over any copy
  // the Advanced rules hold. Each is sent only where it says something, as the rules' owner keeps it (rules.ts
  // resolveRules: the switch only under a weekly deadline, a lock choice only with a first pitch lock and off the
  // deadline's own), and never where the best lineup is set for the team (Auto-Set Best Lineup), which has no lock to pick.
  const lineupsOf = (held: Partial<LeagueRules["lineups"]>): LeagueRules["lineups"] => {
    const { dailyChanges: _daily, lockScope: _scope, lockDays: _days, ...rest } = held;
    const own: LeagueRules["lineups"] = { ...rest, cadence: d.lineups.cadence, lock: s.lock };
    if (r?.bestBall) return own;
    const said = resolveRules({ lineups: { ...own, ...(s.dailyChanges ? { dailyChanges: true } : {}), ...(s.lockScope ? { lockScope: s.lockScope } : {}), ...(s.lockDays?.length ? { lockDays: s.lockDays } : {}) } }).lineups;
    const extra = lockDaysOf({ ...DEFAULT_RULES, lineups: said }, wizardPeriod(s).startDay).sort((a, b) => a - b);
    return { ...own, ...(said.dailyChanges ? { dailyChanges: true } : {}), ...(said.lockScope ? { lockScope: said.lockScope } : {}), ...(extra.length ? { lockDays: extra } : {}) };
  };
  if (!r) return newLeagueRules({ lineups: forcedLineups ?? lineupsOf({}), roster: { il: { qualifies } }, ...(startsMax > 0 ? { startsMax } : {}), ...minimum, ...eligibility, ...bestBall });
  return newLeagueRules({ ...r, startsMax, ...minimum, ...eligibility, lineups: forcedLineups ?? lineupsOf(r.lineups ?? {}), roster: { ...(r.roster ?? {}), il: { ...(r.roster?.il ?? {}), qualifies } }, ...bestBall });
}

/** Auto-start runs only for daily lineups (startActive.ts), and a lineup set for the team (best ball) makes it moot (W069). */
export const autoStartApplies = (s: WizardState): boolean => autoStartOffered(resolveRules(rulesOf(s)));
/** What Offseason Mode allows as the league gets it (seasonMode.ts seasonSettingsOf): adds closed and trades open until answered. */
export const wizardOffseason = (s: Pick<WizardState, "adv">): { offseasonAdds: boolean; offseasonTrades: boolean } => {
  const { offseasonAdds, offseasonTrades } = seasonSettingsOf({ season: { offseasonAdds: s.adv?.offseasonAdds, offseasonTrades: s.adv?.offseasonTrades } });
  return { offseasonAdds, offseasonTrades };
};

function cleanCustomSlots(list: CustomSlot[] | undefined): CustomSlot[] { return (list ?? []).filter((c) => c.eligible.length > 0 && c.count > 0).map((c) => ({ ...c, label: c.label.trim() || c.key })); }
/** The custom slots the league gets (a slot with no position or no spots is dropped), for the counts on the Rosters and Draft steps. */
export const wizardCustomSlots = (s: Pick<WizardState, "adv">): CustomSlot[] => cleanCustomSlots(s.adv?.customSlots);
/**
 * The Rosters step's slot grid (W082): a best ball league lists no reserve rows but the bench, except one a restored
 * setup still holds, so it can be zeroed.
 */
export const wizardSlotColumns = (s: Pick<WizardState, "leagueType" | "slots">): typeof SLOT_COLUMNS =>
  isDraftAndHold(s) ? { ...SLOT_COLUMNS, reserves: bestBallSlotKeys(SLOT_COLUMNS.reserves, s.slots) } : SLOT_COLUMNS;
/** Every spot on the wizard's roster by kind (rosterSpotTotals), custom slots included: the Rosters head, the Rounds hint and the rounds warning. */
/** The setup's Counts As Reserve Roster: the standard until the commissioner picks otherwise (adv.reserveRoster). */
export const wizardReserveRoster = (s: Pick<WizardState, "adv">): ReserveRoster => reserveRosterOf({ roster: { reserveRoster: s.adv?.reserveRoster } });
/** The Rosters step's two Counts As Reserve Roster answers; any other set is picked under League Settings > Rosters. */
export const WIZARD_RESERVE_ROSTERS: Readonly<Record<"standard" | "bench", ReserveRoster>> = {
  standard: DEFAULT_RESERVE_ROSTER,
  bench: RESERVE_ROSTER_KINDS.filter((k) => k === "BN" || DEFAULT_RESERVE_ROSTER.includes(k)),
};
export const wizardSpotTotals = (s: Pick<WizardState, "slots" | "adv">) => rosterSpotTotals({ roster: { slots: s.slots, customSlots: wizardCustomSlots(s) } });

/**
 * The Rosters step's subtitle: every spot a player can sit in, the draft's share, then the slots (W040: the slot
 * line is left out when the roster has none, so an empty roster reads "0 roster spots, 0 filled by the draft.").
 */
export function rostersStepSub(s: Pick<WizardState, "slots" | "adv">): string {
  const custom = wizardCustomSlots(s);
  const spots = wizardSpotTotals(s);
  const line = slotLine(s.slots, custom);
  return `${spots.all} roster spots, ${draftableCount(s.slots, custom)} filled by the draft.${line ? ` ${line}.` : ""}`;
}

/** Built-in slots a commissioner might otherwise build as custom slots; the Custom Spots hint points to them in the spot grid. */
const GRID_SLOTS_NOT_CUSTOM = ["LF", "CF", "RF", "DH", "NA", "TAXI"] as const;
/**
 * The hint on the Rosters step's Custom Spots row. It names only the built-in slots this roster's spot grid shows
 * (wizardSlotColumns): a best ball grid has no NA or TAXI counts.
 */
export function customSlotsHint(s: WizardState): string {
  const cols = wizardSlotColumns(s);
  const grid = new Set<string>([...cols.hitters, ...cols.pitchers, ...cols.reserves]);
  const inGrid = GRID_SLOTS_NOT_CUSTOM.filter((k) => grid.has(k));
  return `Starting spots you define: a label, the positions that fit and how many each team carries.${inGrid.length ? ` ${andList(inGrid)} counts are in the spot grid under Hitting Spots.` : ""}`;
}

/**
 * The picked categories that win the other way from usual, one note each (W111): "ERA higher wins". Empty when every
 * category keeps its usual direction.
 */
export function directionNotes(s: Pick<WizardState, "scoring">): string[] {
  const sent = lowerToSend(s.scoring);
  if (!sent) return [];
  const ctx = scoringContext({ customCats: s.scoring.customCats ?? [] });
  const custom = new Set((s.scoring.customCats ?? []).map((c) => c.key));
  return (s.scoring.categories ?? []).filter((c) => !custom.has(c) && sent.includes(c) !== INVERTED_CATS.has(c)).map((c) => `${categoryLabel(c, ctx)} ${sent.includes(c) ? "lower" : "higher"} wins`);
}

// ── Requests ─────────────────────────────────────────────────────────────────

/** The settings the wizard sends; `today` (the Eastern day) is the one its calendar is built from, as in createBody. */
export function setupPayload(s: WizardState, today: string = etToday()): SetupPayload {
  const a = s.adv ?? {};
  const scoring: ScoringSection = { format: s.scoring.format };
  if (isPointsFormat(s.scoring.format)) scoring.weights = { ...(s.scoring.weights ?? {}) };
  else { scoring.categories = [...(s.scoring.categories ?? [])]; if (s.scoring.format === "h2h_categories") scoring.h2hMode = s.scoring.h2hMode ?? "each_category"; }
  // Stats the commissioner built and flipped directions ride along only when there are any, so the standard request is unchanged.
  if (s.scoring.customCats?.length) scoring.customCats = s.scoring.customCats.map((c) => ({ ...c }));
  const lower = lowerToSend(s.scoring);
  if (lower) scoring.lowerIsBetter = lower;
  // Answered on Scoring beside Points per Stat, saved where Settings keeps it; a blank box sends nothing.
  if (isPointsFormat(s.scoring.format) && s.scoring.minGamePoints != null) scoring.minGamePoints = s.scoring.minGamePoints;
  // W125: the League Median Game, answered on Season, saved where Settings keeps it.
  if (isH2h(s.scoring.format) && a.medianGame) scoring.medianGame = true;
  if (isH2h(s.scoring.format) && a.zeroZero === "skip") scoring.zeroZero = "skip";
  if (matchupTiebreakersApply(s) && a.matchupTiebreakers?.length) scoring.matchupTiebreakers = [...a.matchupTiebreakers];
  const slots = Object.fromEntries(Object.entries(s.slots).filter(([, n]) => Number(n) > 0));
  const customSlots = cleanCustomSlots(a.customSlots);
  // The answers of a step the type hides are not sent (W018): a best ball league makes no moves, so it gets no
  // waivers, trades or FAAB, whatever another type left in the state.
  const moves = stepsFor(s).includes("freeagents");
  const out: SetupPayload = {
    scoring,
    roster: { slots, ...(customSlots.length ? { customSlots } : {}), ...(moves && !isDefaultReserveRoster(wizardReserveRoster(s)) ? { reserveRoster: [...wizardReserveRoster(s)] } : {}) },
    rules: rulesOf(s),
    ...(moves ? { waivers: waiversOf(s), trades: tradesOf(s) } : {}),
    // The season plan's dates (Opening Day, the trade deadline, the playoff start, Season Ends); the server builds the same.
    calendar: { ...wizardPlan(s, today).calendar },
    rosters: s.draft.key === "manual" ? "manual" : s.draft.key === "later" ? "later" : "draft",
  };
  // Waiver Bids From: a salary-cap league that bids from cap room says so; a separate FAAB is the stored default.
  if (moves && s.waiverPreset === "faab") {
    const capRoom = wizardBidSourceOffered(s) && wizardCapRoomBids(s);
    // Extra FAAB by Finish only where the league has a FAAB budget (not a contract league, not bids from cap room), and only when on.
    const byFinish = !capRoom && !wizardContracts(s) ? wizardFaabByFinish(s) : null;
    out.faab = { budget: s.faab, ...(capRoom ? { from: "cap_room" } : {}), ...(byFinish && byFinish.method !== "off" ? { byFinish } : {}) };
  }
  // Player pool: only when the league is not all of MLB; the server fills the cross-league defaults.
  if (s.pool && s.pool.mode !== "all") {
    const teams = Array.from(new Set((s.pool.teams ?? []).map(canonicalMlbTeam).filter((t): t is string => !!t)));
    if (s.pool.mode !== "custom" || teams.length > 0) out.pool = { mode: s.pool.mode, ...(s.pool.mode === "custom" ? { teams } : {}) };
  }
  // Copies of each player: only a league above one copy carries pool.copies.
  if ((s.copies ?? 1) > 1) out.pool = { ...(out.pool ?? { mode: "all" }), copies: s.copies };
  // The Keepers step's settings.keepers, whole, for a keeper or dynasty league. The prospect spots stay inside the count, and a minimum rides along only when there is
  // one (W059), held to the count.
  if (keepsPlayers(s)) {
    const { min: rawMin, ...k } = s.keeperSettings ?? {};
    const count = Math.max(0, Number(k.count) || 0);
    const min = Math.min(Number(rawMin) || 0, count);
    out.keepers = { ...k, count, prospectSpots: Math.min(Math.max(0, Number(k.prospectSpots) || 0), count), ...(min > 0 ? { min } : {}) };
  }
  if (bracketOn(s)) {
    // W005: the side options the bracket plays, so the league never stores one it cannot use.
    const e = wizardSideOptions(s);
    out.playoffs = { ...s.playoffs, teams: Math.min(s.playoffs.teams, s.teamCount), reseed: e.reseed, consolation: e.consolation, divisionWinnersFirst: e.divisionWinnersFirst, ...(e.toiletBowl ? { toiletBowl: true } : {}), ...(e.toiletBowl && a.playoffs?.toiletBowlFormat === "winners" ? { toiletBowlFormat: "winners" } : {}), ...(e.placement !== "none" ? { placement: e.placement } : {}), ...(a.playoffTiebreakers?.length ? { tiebreakers: [...a.playoffTiebreakers] } : {}) };
  }
  // The season plan rides with every league. The weeks it builds run Monday to Sunday, the standard period, unless a
  // head-to-head league picked another on Season: that one rides beside the plan, whole, as League
  // Settings saves it, and the create route cuts the plan into it (seasonPlan.ts applySeasonPlan).
  const schedule: Record<string, unknown> = { plan: resolveSeasonPlan(s.plan), ...(periodPicked(s) ? { period: wizardPeriod(s) } : {}) };
  if (wizardOpponents(s) > 1) schedule.opponentsPerPeriod = wizardOpponents(s);
  else if (divisionsOn(s) && Number(a.divisionWeeks) > 0) schedule.divisionWeeks = Number(a.divisionWeeks);
  out.schedule = schedule;
  // W013: the order the screen showed, never a repeat; the default order sends nothing. W010: only where head-to-head
  // standings use them.
  const tb = h2hStandingsApply(s.scoring.format) ? tiebreakersToSave(a.tiebreakers) : null;
  if (tb) out.tiebreakers = tb;
  if (a.multiTeam) out.membership = { multiTeam: true };
  // A guillotine league's Innings per Week rides along only when it is not the standard 15 (the server keeps only this key).
  if (s.leagueType === "guillotine" && !isPointsFormat(s.scoring.format) && s.guillotineIp != null && s.guillotineIp !== DEFAULT_IP_PER_WEEK) out.guillotine = { ipPerWeek: s.guillotineIp };
  if (a.autoStart && autoStartApplies(s)) out.autoStart = { default: true };
  // The switches League Settings keeps under Roster Legality and Season Status, each only off its
  // default and only in a league that makes moves: Allow Illegal Moves, and what Offseason Mode allows (seasonMode.ts).
  if (moves && a.allowIllegal) out.legality = { allowIllegal: true };
  if (moves) {
    const offseason = wizardOffseason(s), std = seasonSettingsOf({});
    const season = { ...(offseason.offseasonAdds !== std.offseasonAdds ? { offseasonAdds: offseason.offseasonAdds } : {}), ...(offseason.offseasonTrades !== std.offseasonTrades ? { offseasonTrades: offseason.offseasonTrades } : {}) };
    if (Object.keys(season).length) out.season = season;
  }
  // The split always goes with the dues, an empty one too, so a new league never falls back to the 60/30/10 a league
  // with no saved split pays. A league with no dues gets its empty split from the server (newLeagueDues).
  if (s.duesAmount > 0) out.dues = { amount: s.duesAmount, payouts: payoutRows(wizardPayoutRows(s)), ...collectionFields(s.duesCollect, s.partnerUrl) };
  return out;
}

/**
 * The one create request (WP10 10.13): the league and its settings, plus the draft, the schedule windows and the
 * division names it asked for. The server applies all of it in one transaction; it deals the seats into the
 * divisions itself (roundRobinDivisions), since the team ids do not exist until it creates them.
 */
export function createBody(s: WizardState, today: string = etToday()) {
  const draft = draftBody(s);
  const minorsDraft = minorsDraftBody(s);
  const windows = scheduleWindows(s, today);
  return {
    name: s.name.trim(), kind: "dynasty", mode: "season", teamName: s.forSomeoneElse ? "" : s.teamName.trim(), ...(s.forSomeoneElse ? { commissionerHasTeam: false } : {}), teamCount: s.teamCount, seasonYear: s.seasonYear, leagueType: requestLeagueType(s.leagueType), setup: setupPayload(s, today),
    ...(draft ? { draft } : {}),
    ...(minorsDraft ? { minorsDraft } : {}),
    ...(windows.length ? { schedule: { windows } } : {}),
    ...(divisionsOn(s) ? { divisions: { names: s.divisionNames } } : {}),
    // A copy names the league it copies, so the sections the wizard has no step for come over too (copySource.ts).
    ...(s.copiedFrom ? { copyOf: s.copiedFrom.id } : {}),
    ...(s.copiedFrom?.teamNames.length ? { teamNames: [...s.copiedFrom.teamNames] } : {}),
  };
}
/**
 * The Review's constitution: on by default. It is held by the wizard beside the setup, not in it, so a
 * saved setup and its create request stay as they were.
 */
/** The choice: whether version 1 is written at create, and the answers it is written with. */
export type WizardConstitutionChoice = { on: boolean; answers: Record<string, string | number> };
export const WIZARD_CONSTITUTION_DEFAULT: WizardConstitutionChoice = { on: true, answers: {} };
/** What the create request adds for the choice (the route writes version 1 when it is there). */
export const constitutionBody = (c: WizardConstitutionChoice) => (c.on ? { constitution: { answers: c.answers } } : {});
/** Minors spots on the wizard's roster: the Separate MLB and MiLB Drafts toggle shows only when there are some. */
export const wizardMinorsSpots = (s: Pick<WizardState, "slots">) => minorsSpotCount({ roster: { slots: s.slots } });
/**
 * A contract league with Minors spots drafts in two parts (rules v2, rule 8; draftMath.contractSplitsDrafts): the split
 * is how it drafts, so the Draft step shows it as a fact and the plan is sent with it whatever the switch last said.
 */
export const wizardContractSplit = (s: Pick<WizardState, "slots" | "keeperSettings">): boolean =>
  contractSplitsDrafts({ keepers: s.keeperSettings, roster: { slots: s.slots } });
/** The league makes separate MLB and MiLB drafts: a contract league with Minors spots always, any other by its switch. */
export const wizardSplitMinors = (s: Pick<WizardState, "slots" | "keeperSettings" | "draft">): boolean =>
  wizardMinorsSpots(s) > 0 && (wizardContractSplit(s) || !!s.draft.splitMinors);
/**
 * The MiLB draft's style as the league will run it: the plan's own, except that a contract league's prospect draft is
 * always a snake draft (a slow one where the plan said auction), since each pick signs the $1 rookie deal.
 */
export function wizardMinorsPlan(s: Pick<WizardState, "slots" | "keeperSettings" | "draft">): Required<MinorsDraftPlan> {
  const m = minorsPlanOf(s.draft);
  return wizardContractSplit(s) && m.key === "auction" ? { ...m, key: "slow_snake" } : m;
}
/** The draft plan as sent: a split only rides along while the roster has minors spots. */
const sentPlan = (s: WizardState) => ({ ...s.draft, splitMinors: wizardSplitMinors(s), ...(wizardContractSplit(s) ? { minors: wizardMinorsPlan(s) } : {}) });
export function draftBody(s: WizardState) { return draftRequestOf(sentPlan(s)); }
/** The MiLB draft made beside an MLB-only startup draft, or null. */
export function minorsDraftBody(s: WizardState) { return minorsDraftRequestOf(sentPlan(s), wizardMinorsSpots(s)); }
export function scheduleWindows(s: WizardState, today: string = etToday()): WeekWindow[] {
  if (!isH2h(s.scoring.format) || !s.buildSchedule) return [];
  // The plan's regular-season weeks (the server builds the same windows from the plan it is sent).
  return wizardPlan(s, today).windows;
}

// ── Problems ─────────────────────────────────────────────────────────────────

/** A setting the league could not be created with, on the step (and the field, when there is one) where it is fixed. */
export interface WizardProblem { step: StepKey; field?: string; message: string }

/** Where the commissioner is in the Basics name boxes (W024): the box with focus, and the boxes left at least once. */
export interface NameBoxes { focused: string | null; left: ReadonlySet<string> }
/** The name boxes on a setup nobody has typed in yet: no box has focus and none was left (a first open, and Start over, W029). */
export const untouchedNameBoxes = (): NameBoxes => ({ focused: null, left: new Set() });
/**
 * The problems the red box under a step shows (W024): a league or team name problem waits while its box has focus, and
 * the league name's also waits until its box was left once, unless the name is not empty (a restored setup shows it at
 * once). Every other problem shows. A waiting problem stays filed, so Next, Skip, the step list and Create still wait on it.
 */
export function shownProblems(list: WizardProblem[], ui: NameBoxes, s: Pick<WizardState, "name">): WizardProblem[] {
  return list.filter((p) => {
    if (p.field !== "name" && p.field !== "teamName") return true;
    if (ui.focused === p.field) return false;
    return p.field !== "name" || ui.left.has("name") || s.name.length > 0;
  });
}

/** How the step list draws a step (W044): a problem filed on it, seen with none, or not seen yet. */
export type StepStatus = "problem" | "done" | "todo";
export function stepStatus(k: StepKey, ctx: { seen?: readonly StepKey[]; problems: readonly WizardProblem[] }): StepStatus {
  if (ctx.problems.some((p) => p.step === k)) return "problem";
  return ctx.seen?.includes(k) ? "done" : "todo";
}
/**
 * The one rule for moving between steps, for Next, Use FanRanked Standard, the step list and the phone's
 * problem line: back to any earlier step always, forward only once the step being left has no problems. A jump forward
 * to fix a later step waits too: the step on screen is fixed first.
 */
export function canJump(steps: readonly StepKey[], from: number, to: number, problems: readonly WizardProblem[]): boolean {
  return to <= from || !problems.some((p) => p.step === steps[from]);
}
/** A piece of a sentence; `step` marks a step's name, which the phone head makes a button to that step. */
export interface LinePart { text: string; step?: StepKey }
/**
 * The steps the phone head names as having problems (W131): every step but the one on screen. Review names none, since
 * its own Problems box already lists every step's problems with a Fix it link.
 */
export function otherProblemSteps(steps: readonly StepKey[], current: StepKey, hasProblem: (k: StepKey) => boolean): StepKey[] {
  return current === "review" ? [] : steps.filter((k) => k !== current && hasProblem(k));
}
/** The phone head's line naming the other steps with problems (W131): "Rosters and Draft have problems to fix." */
export function problemStepsLine(keys: readonly StepKey[], s?: Pick<WizardState, "leagueType">): LinePart[] {
  const out: LinePart[] = [];
  keys.forEach((k, i) => {
    if (i > 0) out.push({ text: i === keys.length - 1 ? " and " : ", " });
    out.push({ text: s ? stepLabel(s, k) : STEP_LABEL[k], step: k });
  });
  out.push({ text: keys.length === 1 ? " has a problem to fix." : " have problems to fix." });
  return out;
}

/** The draft request fields the draft checks read (draftRequestOf). */
type DraftRequest = { format: string; auction?: unknown; rounds: number; pickClockSeconds: number; mode: DraftMode; pauseStartMinutes: number | null; pauseEndMinutes: number | null; thirdRoundReversal?: boolean; options?: unknown };
/**
 * The step each settings section is answered on: every section a setup can send (SETUP_SECTIONS), so a section's
 * problem always lands on a step. A guillotine league's own settings are answered on Scoring. This is the one map;
 * a new section adds its row here.
 */
export const SECTION_STEP: Readonly<Record<SetupSection | "guillotine", StepKey>> = {
  scoring: "scoring", guillotine: "scoring", roster: "rosters", rules: "rosters", pool: "rosters", legality: "rosters", autoStart: "lineups", membership: "basics",
  // The season section holds the two offseason switches: adds on Free Agents, trades on Trades. It has no check that can fail.
  waivers: "freeagents", faab: "freeagents", season: "freeagents", trades: "trades", calendar: "season",
  keepers: "keepers", draft: "draft", playoffs: "season", schedule: "season", tiebreakers: "season", divisions: "season", dues: "money", cap: "money",
};
/**
 * The rules section is answered on three steps: the lineup rules and scoring caps on Lineups, the add limits on Free
 * Agents and the rest on Rosters. A problem in the section is filed on each step whose own part has one.
 */
function rulesProblems(rules: Record<string, any>): { step: StepKey; message: string }[] {
  const { transactions, ...rest } = rules;
  const lineups: Record<string, any> = {}, rosters: Record<string, any> = {};
  for (const [k, v] of Object.entries(rest)) ((LINEUP_RULE_KEYS as readonly string[]).includes(k) ? lineups : rosters)[k] = v;
  const parts: [StepKey, Record<string, any>][] = [["rosters", rosters], ["lineups", lineups], ["freeagents", transactions ? { transactions } : {}]];
  const out = parts.flatMap(([step, part]) => { const message = sectionProblem("rules", part); return message ? [{ step, message }] : []; });
  const whole = out.length ? null : sectionProblem("rules", rules);
  return whole ? [{ step: "rosters", message: whole }] : out;
}
/** A check's message as a sentence. */
const sentence = (m: string) => { const t = m.trim(); return `${t.charAt(0).toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? "" : "."}`; };
/** A message that still names a setting by its stored path ("rules.startsMax must be 0-200"). */
const SECTION_PATH = new RegExp(`^(${[...Object.keys(SECTION_STEP), "auction"].join("|")})\\.`, "i");
/**
 * A check's message as the step shows it. The owners word their numbers plainly; a message that still
 * starts with a stored path (a rule number restored out of range, say) says which step to look at instead, so no
 * internal name reaches the screen.
 */
function stepMessage(s: Pick<WizardState, "leagueType">, step: StepKey, message: string): string {
  if (!SECTION_PATH.test(message.trim())) return sentence(message);
  if (step === "review") return "A league setting is out of range. Check the numbers on each step.";
  const label = stepLabel(s, step);
  return `A ${label} setting is out of range. Check the numbers on ${label}.`;
}

/**
 * Everything that would stop the league from being created as answered, found where it happens so Next
 * and Create can wait on it. Each check is the one the server runs (the settings section checks, copies of each
 * player, the draft and auction checks, the season plan, scoring stats by season, custom pools, division names); the
 * wizard only words them for the step. A few are the wizard's own: a draft start in the past, a roster with no spots
 * and more divisions than teams. `copiesReady` is the server's answer to whether a league may hold more than one copy
 * of a player (GET /api/hosted/hosting); left out, it is unknown.
 */
export function wizardProblems(s: WizardState, opts: { today?: string; nowMs?: number; copiesReady?: boolean } = {}): WizardProblem[] {
  const today = opts.today ?? etToday();
  const nowMs = opts.nowMs ?? Date.now();
  const out: WizardProblem[] = [];
  const add = (step: StepKey, message: string, field?: string) => { if (!out.some((x) => x.step === step && x.message === message)) out.push({ step, message, ...(field ? { field } : {}) }); };
  const body = createBody(s, today);
  const p = body.setup;

  // Basics: the league and team names, checked the way the create route checks them (W024). No team name is fine.
  const leagueName = clampLeagueName(s.name);
  if (leagueName.length < NAME_MIN) add("basics", sentence(nameTooShort("League")), "name");
  const leagueNameBad = languageProblem(leagueName, "That league name");
  if (leagueNameBad) add("basics", leagueNameBad, "name");
  if (!s.forSomeoneElse && clampTeamName(s.teamName)) {
    if (clampTeamName(s.teamName).length < NAME_MIN) add("basics", sentence(nameTooShort("Team")), "teamName");
    const teamNameBad = languageProblem(s.teamName, "That team name");
    if (teamNameBad) add("basics", teamNameBad, "teamName");
  }

  // Rosters.
  // W040: at least one spot that scores (the create route and League Settings run the same check).
  const noStarter = rosterStarterProblem(s.slots, wizardCustomSlots(s));
  if (noStarter) add("rosters", noStarter, "slots");
  // W014: an unfinished custom slot waits for its label or positions instead of being dropped from the league.
  const badCustom = validateCustomSlots(s.adv?.customSlots ?? []);
  if (badCustom) add("rosters", badCustom, "customSlots");
  // W082: a best ball roster has no reserve spots (the create route runs the same check).
  if (isDraftAndHold(s)) { const bad = bestBallRosterProblem(s.slots); if (bad) add("rosters", bad, "slots"); }
  if (s.pool?.mode === "custom") {
    const bad = validatePoolSettings({ mode: "custom", teams: s.pool.teams ?? [] });
    if (bad) add("rosters", (s.pool.teams ?? []).length === 0 ? "Pick at least one club for the custom player pool, or choose All of MLB." : sentence(bad), "pool");
  }
  // More than one copy of each player beside a choice that needs one (W039). Filed on the later step, where the choice
  // that does not fit was made: an auction on Draft, a salary cap or a
  // keeper cost on Keepers. Copies of Each Player on Rosters fixes it too, and each message says so.
  const copies = copiesConflict({ pool: p.pool, cap: p.cap, keepers: p.keepers }, { auctionDraft: s.draft.key === "auction" });
  if (copies === AUCTION_NEEDS_ONE_COPY) add("draft", copies, "draftKind");
  else if ((copies === COPIES_WITH_KEEPER_COST || copies === COPIES_WITH_CAP) && stepsFor(s).includes("keepers")) add("keepers", copies, "keepers");
  else if (copies) add("rosters", copies, "copies");
  // W122: a Minimum Starters value the roster cannot meet (left from another roster shape) waits until it is cleared.
  const staleMin = minActiveProblem(resolveRules(rulesOf(s)), s.slots);
  if (staleMin) add("rosters", staleMin, "minActive");
  // W031: more than one copy waits until the server can hold it (migration 0090); the create route refuses it the same way.
  if (opts.copiesReady === false && (s.copies ?? 1) > 1) add("rosters", COPIES_NOT_OPEN_CREATE, "copies");
  // Keepers: a keeper cost the draft can work with, read from the draft request as the create route reads it (no draft
  // made, no check). Filed on Keepers, the later of the two steps.
  // A contract league's Contract Mode came with its type on Basics, so the draft is the answer that does not fit: a
  // snake draft (only a setup saved before the plans were turned off has one) is a problem on Draft, with what to pick.
  if (p.keepers) {
    const kd = keeperDraftProblem({ keepers: p.keepers }, draftKindOf(body.draft));
    const off = wizardDraftOff(s, s.draft.key);
    if (off) add("draft", `${off} Pick ${DRAFT_PLANS.find((d) => d.key === standardDraftKey("contract", s.teamCount))!.label}.`, "draftKind");
    else if (kd) add("keepers", kd, "kDraft");
  }
  // Keepers: a dynasty league's own keeper rules (no draft pick cost, salaries on the team cap), as the create route
  // checks them on the type the league is saved as (a Contract league is saved as Dynasty).
  if (p.keepers) { const kt = keeperLeagueTypeProblem(storedLeagueType(s.leagueType), { keepers: p.keepers }); if (kt) add("keepers", kt, "kType"); }

  // Basics: a season a new league can no longer be set up for, say one held open past its trade deadline (the server runs the same check).
  const year = seasonYearProblem(s.seasonYear, today);
  if (year) add("basics", year, "seasonYear");
  // A guillotine league needs a week of season per cut (the server runs the same check). When the
  // standard season fits the cuts, the Season step's dates made it too short, so it is answered there; when even the
  // standard season is too short, there are too many teams for Basics.
  if (s.leagueType === "guillotine") {
    const bad = wizardGuillotineProblem(s, wizardPlan(s, today).calendar);
    if (bad && !formatOk(s)) add("scoring", bad);
    else if (bad && wizardGuillotineProblem(s, standardPlanCalendar(s, today))) add("basics", bad, "teamCount");
    else if (bad) add("season", `${bad} Move Season End later, or use fewer teams on Basics.`, "plan");
  }
  // Scoring: a best ball league scores by points (the server runs the same check).
  if (isDraftAndHold(s)) {
    const bad = bestBallLeagueProblem(withBestBallLeague({ scoring: p.scoring, rules: p.rules }));
    if (bad) add("scoring", bad);
  }
  // Scoring: a stat recorded only from a later season.
  const early = scoringSeasonProblem(p.scoring, s.seasonYear);
  if (early) add("scoring", sentence(early));
  // Transactions: a FAAB minimum bid above the budget (the server runs the same check).
  const minBid = faabMinBidProblem(p, body.kind);
  if (minBid) add("freeagents", minBid, "minBid");

  // Season: the plan's dates inside the MLB season and room for the playoffs (the server runs the same check).
  const planProblem = seasonPlanProblem(s.plan ?? DEFAULT_SEASON_PLAN, wizardPlayoffs(s), s.seasonYear, { h2h: isH2h(s.scoring.format), from: scheduleFrom(s.seasonYear, today), period: s.period, teamCount: s.teamCount });
  if (planProblem) add("season", planProblem, "plan");
  // W010: the same gate as createBody, so a hidden field never holds Create back.
  if (divisionsOn(s)) {
    const tooMany = divisionsOverTeamsProblem(s.divisionNames.length, s.teamCount);
    if (tooMany) add("season", tooMany, "divisions");
    const bad = validateDivisions({ names: s.divisionNames });
    if (bad) add("season", s.divisionNames.some((n) => !n.trim()) ? "Name every division." : sentence(bad), "divisions");
  }

  // Draft: the same checks the draft route runs.
  const d = body.draft as unknown as DraftRequest | undefined;
  if (d) {
    if (s.draft.startsAt && Date.parse(s.draft.startsAt) < nowMs) add("draft", "The draft start is in the past. Pick a later time, or clear it to start the draft by hand.", "startsAt");
    else {
      // A start on or after the first scored day: the create route runs the same check.
      const late = draftStartProblem(s.draft.startsAt, wizardPlan(s, today).calendar);
      if (late) add("draft", late, "startsAt");
    }
    if (d.format === "auction") {
      // The wizard's auction is live: each clock is the wizard's own check, on its field and inside the
      // live range (the server takes 15 seconds to 7 days for a League tab auction). The generic check then runs
      // without the clocks, so a bad clock is said once.
      const c = auctionClocksOf(s.draft);
      const nom = wholeNumberProblem("Nomination Clock", c.nominationClockSeconds, AUCTION_CLOCK_MIN_SECONDS, LIVE_CLOCK_MAX_SECONDS, "seconds");
      if (nom) add("draft", nom, "nominationClockSeconds");
      const bid = wholeNumberProblem("Bid Clock", c.bidClockSeconds, AUCTION_CLOCK_MIN_SECONDS, LIVE_CLOCK_MAX_SECONDS, "seconds");
      if (bid) add("draft", bid, "bidClockSeconds");
      const topUp = wholeNumberProblem("Bid Top-Up", auctionTopUpOf(s.draft), AUCTION_TOP_UP_MIN_SECONDS, LIVE_CLOCK_MAX_SECONDS, "seconds");
      if (topUp) add("draft", topUp, "bidTopUpSeconds");
      const { nominationClockSeconds: _n, bidClockSeconds: _b, bidTopUpSeconds: _t, ...rest } = (d.auction ?? {}) as Record<string, unknown>;
      const bad = validateAuctionSettings(rest);
      if (bad) add("draft", stepMessage(s, "draft", bad));
      const rp = roundsProblem(d.rounds, "Roster Spots to Fill");
      if (rp) add("draft", rp, "rounds");
      // Every spot must be fillable at the minimum bid; the draft route runs the same check on every
      // auction. The budget is the Draft step's answer, so the problem is filed there alone.
      else if (!bad) {
        const a = d.auction as { budget: number; minBid: number };
        const bp = auctionBudgetProblem(a.budget, a.minBid, d.rounds);
        if (bp) add("draft", bp, "budget");
      }
    } else {
      const errs = validateDraftConfig({ teamCount: s.teamCount, rounds: d.rounds, pickClockSeconds: d.pickClockSeconds, mode: d.mode, pauseStartMinutes: d.pauseStartMinutes, pauseEndMinutes: d.pauseEndMinutes, thirdRoundReversal: d.thirdRoundReversal, options: normalizeDraftOptions(d.options) });
      for (const e of errs) add("draft", sentence(e));
      // A clock by round restored past the rounds: settle keeps a changed one inside them, and the request
      // would drop it without a word. An auction ignores a leftover one, so only a snake draft is held up.
      if (s.draft.roundClock && !activeRoundClock(s.draft)) add("draft", `Early Rounds Through must be lower than the number of rounds (${s.draft.rounds}).`, "roundClock");
    }
  }
  const md = body.minorsDraft as unknown as DraftRequest | undefined;
  if (md) {
    const bad = roundsProblem(md.rounds, md.format === "auction" ? "MiLB Roster Spots to Fill" : "MiLB Rounds");
    if (bad) add("draft", bad, "minorsRounds");
    // The MiLB draft's own style: the checks the draft route runs on a MiLB auction or snake draft.
    if (md.format === "auction") {
      const a = (md.auction ?? {}) as { budget: number; minBid: number };
      const ap = validateAuctionSettings(md.auction, "MiLB ");
      if (ap) add("draft", stepMessage(s, "draft", ap), /budget/i.test(ap) ? "minorsBudget" : "minorsMinBid");
      else if (!bad) { const bp = auctionBudgetProblem(a.budget, a.minBid, md.rounds); if (bp) add("draft", bp.replace(/^The auction budget/, "The MiLB auction budget"), "minorsBudget"); }
    } else if (!bad) {
      const errs = validateDraftConfig({ teamCount: s.teamCount, rounds: md.rounds, pickClockSeconds: md.pickClockSeconds, mode: md.mode, pauseStartMinutes: md.pauseStartMinutes, pauseEndMinutes: md.pauseEndMinutes, thirdRoundReversal: md.thirdRoundReversal, options: normalizeDraftOptions(md.options) });
      for (const e of errs) add("draft", `MiLB draft: ${sentence(e)}`, "minorsClock");
    }
  }

  // Every settings section, through the checks the settings page runs.
  for (const [section, value] of Object.entries(p)) {
    if (section === "rosters") continue;
    if (section === "rules") { for (const r of rulesProblems(value as Record<string, any>)) add(r.step, stepMessage(s, r.step, r.message)); continue; }
    const bad = sectionProblem(section, value);
    if (!bad) continue;
    const step: StepKey = (SECTION_STEP as Partial<Record<string, StepKey>>)[section] ?? "review";
    add(step, stepMessage(s, step, bad));
  }
  return out;
}

/** A warning: a WizardProblem that never blocks, and may offer a one-tap change (the rounds the roster calls for). */
export interface WizardWarning extends WizardProblem { action?: { label: string; patch: Partial<WizardState> } }

/**
 * What the commissioner may want to look at before creating, in the same shape as WizardProblem, shown in amber under
 * the step's problems and on Review. Never blocking: Next, Create and the step list do not wait on these. Each
 * warning is added here.
 */
export function wizardWarnings(s: WizardState): WizardWarning[] {
  const out: WizardWarning[] = [];

  // Contracts: Team's Choice where one contract type always wins (contractMode.contractTypesImbalance). The fix offered
  // is the standard static raise.
  if (wizardContracts(s)) {
    const lopsided = contractTypesImbalance({ keepers: s.keeperSettings });
    if (lopsided) out.push({ step: "keepers", field: "staticRaise", message: lopsided, action: { label: `Use a ${STATIC_RAISE_DEFAULT}% static raise`, patch: { keeperSettings: { ...s.keeperSettings, contracts: { ...(s.keeperSettings?.contracts ?? {}), staticRaisePct: STATIC_RAISE_DEFAULT } } } } });
  }

  // Rosters: a restricted player pool that may not fill the draft. An estimate, since the wizard has no
  // board; Create counts the real pool and refuses one too small. The pool and copies are read as the server will.
  const settings = { pool: setupPayload(s).pool };
  const pool = resolvePool(settings);
  const rounds = Number(draftBody(s)?.rounds ?? roundsForRoster(s.slots, wizardCustomSlots(s)));
  if (poolMayRunShort(pool, s.teamCount, rounds, resolveCopies(settings))) {
    const clubs = poolTeams(pool)?.length ?? 0;
    const picks = s.teamCount * rounds;
    out.push({ step: "rosters", field: "pool", message: `The player pool may run short: ${clubs} club${clubs === 1 ? "" : "s"} for ${s.teamCount} teams drafting ${rounds} rounds (${picks.toLocaleString("en-US")} picks). Add clubs or lower the rounds.` });
  }

  // Draft: rounds past every spot on the roster. Rounds past the starting and bench spots alone are a
  // common dynasty choice (prospects drafted to move to minors spots), so they get the Rounds hint, not a warning; past
  // every spot a team cannot hold all its picks. The warning offers the rounds the roster calls for. Nobody is drafted
  // onto the IL (seasonDraftFit.ts), so the IL and 60-day IL spots are not room for picks.
  const main = draftBody(s);
  const totals = wizardSpotTotals(s);
  const all = totals.all - totals.il - totals.il60;
  const picked = Number(main?.rounds);
  if (main && picked > all) {
    const auction = draftKindOf(main) === "auction";
    const target = roundsFor(s);
    out.push({
      step: "draft", field: "rounds",
      message: auction
        ? `${picked} roster spots to fill is more than the ${all} roster spots outside the IL, so each team ends the auction with ${picked - all} more players than it can hold.`
        : `${picked} rounds is more than the ${all} roster spots outside the IL, so each team ends the draft with ${picked - all} more players than it can hold.`,
      ...(target < picked ? { action: { label: auction ? `Fill ${target} spots` : `Use ${target} rounds`, patch: { draft: { ...s.draft, rounds: target } } } } : {}),
    });
  }
  // The MiLB draft's rounds past the minors spots: the extra picks land in a taxi or NA spot they fit, else the bench.
  const milb = minorsDraftBody(s);
  const minors = wizardMinorsSpots(s);
  const milbPicked = Number(milb?.rounds);
  if (milb && milbPicked > minors) {
    out.push({
      step: "draft", field: "minorsRounds",
      message: draftKindOf(milb) === "auction"
        ? `${milbPicked} MiLB roster spots to fill is more than the ${minors} minors spots. Players past them go to a taxi or NA spot they fit, else the bench.`
        : `${milbPicked} MiLB rounds is more than the ${minors} minors spots. Picks past them go to a taxi or NA spot they fit, else the bench.`,
    });
  }

  // Lineups: an innings, starts or games minimum the commissioner set beside a scoring period shorter than a week. The standard there is none; a typed one is kept, with the sentence League Settings shows
  // (rulesHints.ts shortPeriodMinimumNotes), one warning per minimum.
  for (const { field, note } of shortPeriodMinimumNotes(resolveRules(rulesOf(s)), { format: s.scoring.format, guillotine: s.leagueType === "guillotine", period: s.period })) {
    out.push({ step: "lineups", field, message: `${note} Change it under Lineup Rules on ${STEP_LABEL.lineups}.` });
  }
  return out;
}

/** The saved setup in one line for the resume choice: "Dynasty, 12 teams. You were on Rosters." */
export function resumeLine(s: WizardState): string {
  const type = LEAGUE_TYPES.find((t) => t.key === s.leagueType)?.label ?? s.leagueType;
  const steps = stepsFor(s);
  const at = steps[Math.min(Math.max(0, s.step), steps.length - 1)];
  return `${type}, ${s.teamCount} teams. You were on ${stepLabel(s, at)}.`;
}
