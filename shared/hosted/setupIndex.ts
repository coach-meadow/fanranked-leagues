/**
 * The setup wizard's index: the wizard's steps in order, and
 * which row of which step holds each setting, so the wizard's Ask box can take someone to a row and open it. A setting
 * the wizard does not ask is set in League Settings once the league exists; rankSetupSettings says where.
 *
 * A row is one line of a step's table (or its group of cards): the wizard's row list (client setupRows.ts) builds the
 * rows and setupRows.test.ts checks the two agree, so a row added there with a help key must be listed here. A row that
 * opens a whole editor (Position Eligibility, Add Limits, the keeper sections) lists every setting the editor holds.
 */
import type { SettingsHelpKey } from "./settingsHelp";
import { contractType, type LeagueTypeChoice } from "./setup";
import { SETTINGS_SECTIONS, allSettingsEntries, type SettingsSectionKey } from "./settingsCatalog";
import { rankSettings, type SearchableSection } from "./settingsSearch";

/** The steps in the order the wizard shows them. Keepers shows only for a league that keeps players, Free Agents and Trades only for one that makes moves. */
export const SETUP_STEPS = ["basics", "scoring", "season", "rosters", "lineups", "freeagents", "trades", "draft", "keepers", "money", "review"] as const;
export type SetupStepKey = (typeof SETUP_STEPS)[number];
export const SETUP_STEP_LABEL: Record<SetupStepKey, string> = {
  basics: "Basics", scoring: "Scoring", season: "Season", rosters: "Rosters", lineups: "Lineups", freeagents: "Free Agents", trades: "Trades", draft: "Draft", keepers: "Keepers", money: "Money", review: "Review",
};
/** The Keepers step's name in a Contract league: its players are kept on contracts. */
export const CONTRACTS_STEP_LABEL = "Contracts";
/**
 * A step's name as the wizard shows it for the league type picked on Basics: the Keepers step is Contracts in a
 * Contract league (setup.ts contractType), every other step and type keeps SETUP_STEP_LABEL's. The step's key stays
 * "keepers" either way.
 */
export const setupStepLabel = (step: SetupStepKey, leagueType?: LeagueTypeChoice | null): string =>
  step === "keepers" && leagueType != null && contractType(leagueType) ? CONTRACTS_STEP_LABEL : SETUP_STEP_LABEL[step];

export interface SetupIndexEntry { step: SetupStepKey; /** The row's key on its step (setupRows.ts). */ row: string; help: readonly SettingsHelpKey[] }

const on = (step: SetupStepKey, rows: Record<string, readonly SettingsHelpKey[]>): SetupIndexEntry[] => Object.entries(rows).map(([row, help]) => ({ step, row, help }));

/** The Keepers step's rows are the keeper editor's sections; every keeper setting not named on another row is found on Cost to Keep. */
const KEEPER_ROWS: Record<string, readonly SettingsHelpKey[]> = {
  contracts: ["contractMode"],
  who: ["keepersPerTeam", "keeperMinimum", "prospectSpots", "keeperMaxHitters", "keeperMaxPitchers", "keeperMaxMinors", "minorsKeepFree", "minorsKeepExempt"],
  long: ["keeperMaxConsecutive", "keeperMaxTotal"],
  pickCost: ["keeperCost", "keeperPickEscalation", "keeperFirstKeep", "keeperPickupRound", "keeperPastFirstRound", "keeperSameRound", "keeperRoundsForfeited"],
  salary: ["pickupSalary", "pickupSalaryAmount", "keepSeasonSalary", "faabToCapRatio", "salaryByRound", "keeperRaisePct", "keeperMaxRaise", "keeperRaiseFlat", "keeperRaiseFlatMode", "keeperInflation", "keeperFinishRaise", "keeperFinishRankBy", "keeperMarketCorrection"],
  // Waiver Bids From sits beside the Team Salary Cap it draws on, so Free Agents never changes after a Keepers pick.
  bidFrom: ["waiverBidsFrom"],
  cap: ["capTotal", "activeRosterCap", "keeperOverCap", "luxuryTax", "capFloor", "keeperDropCost", "keeperMinorsCount", "ilRelief", "capSpaceTrades", "capRollover", "capRolloverMax", "teamCapChange"],
  deadline: ["keeperDeadline", "releaseDeadline", "keeperVisibility", "keeperMissedDeadline"],
};
const KEEPER_NAMED = new Set(Object.values(KEEPER_ROWS).flat());

/** Each step's rows with the settings they hold, in the step's order. A setting listed twice is found at its first. */
export const SETUP_INDEX: readonly SetupIndexEntry[] = [
  // Contract Mode is the Contract league type, so it is found first where the type is picked.
  ...on("basics", { type: ["contractMode"], teams: ["teamCount"], multiTeam: ["multiTeamManagers"] }),
  ...on("scoring", {
    format: ["scoringFormat"], catsHit: ["categories"], catsPit: ["categories"], points: ["pointsPerStat"], minGamePoints: ["minGamePoints"], h2hRecord: ["h2hRecord"],
    guillotineIp: ["guillotineIpPerWeek"], builtStats: ["customCategories"],
  }),
  ...on("season", {
    period: ["scoringPeriod"], weekStart: ["weekStartsOn"], secondPeriod: ["secondPeriodStart"],
    start: ["seasonStart"], allStar: ["allStarBreak"], end: ["seasonEnd"], playoffTeams: ["playoffTeams"], weeksPerRound: ["weeksPerRound"], championship: ["championshipWeeks"], roundLengths: ["playoffRoundLengths"],
    reseed: ["reseedEachRound"], consolation: ["consolationBracket"], divisionWinnersFirst: ["divisionWinnersFirst"], toiletBowl: ["toiletBowl"], toiletBowlFormat: ["toiletBowlFormat"], placement: ["placementGames"],
    divisionNames: ["divisionNames"], divisionWeeks: ["divisionWeeks"], opponents: ["opponentsPerPeriod"], medianGame: ["medianGame"], zeroZero: ["countZeroZero"],
    tiebreakers: ["tiebreakers"], matchupTiebreakers: ["matchupTiebreakers"], playoffTiebreakers: ["playoffTiebreakers"],
  }),
  ...on("rosters", {
    shape: ["rosterShape"], spotsHit: ["rosterSlots"], spotsReserve: ["slotBench", "slotIl", "slotIl60", "slotNa", "slotTaxi", "slotMinors", "slotReserve"], reserveRoster: ["reserveRoster"], customSpots: ["customSlots"], pool: ["playerPool"], copies: ["copiesOfPlayer"],
    ilFits: ["ilQualifies"],
    eligibility: ["eligHitterGames", "eligSpStarts", "eligRpAppearances", "eligCountMinors", "eligDhGames", "eligPrimaryOnly", "twoWayPlayers"],
    rookies: ["mlbTeamMax", "rookieMin", "rookieMax", "taxiAgeMax", "taxiFits", "naFits", "taxiRookiesOnly", "minStarters"],
    ilRules: ["ilGraceDays", "ilReplacementSpots", "ilForceActivation", "ilAutoPark"],
    minorsRules: ["minorsEligibleBy", "minorsCareerAb", "minorsCareerIp", "minorsAgeMax", "minorsGamesMax", "minorsPitcherGamesMax", "minorsDaysOnRoster", "minorsGraceDays", "minorsGraduate", "minorsLocked", "minorsAffiliate", "overseasProspects"],
    offseason: ["expandedRosterMax", "enforceCutDown"], illegalMoves: ["allowIllegalMoves"],
  }),
  ...on("lineups", {
    deadline: ["rosterDeadline", "lineupCadence"], dailyChanges: ["dailyLineupChanges"], lockDays: ["lockDays"], pickup: ["instantAdds"], lock: ["lineupLock"], lockScope: ["lineupLockScope"], startsMax: ["startsMax"], autoStart: ["autoStartDefault"],
    rules: ["lineupVisibility", "bestBall", "lockByDay", "gamesCapPerSlot", "gamesCapBySlot", "ipMinimum", "gsMinimum", "gamesMinimum", "ipMax"],
  }),
  ...on("freeagents", {
    waivers: ["waiverMode"], faab: ["faabBudget"], byFinish: ["faabByFinish"], byFinishFrom: ["faabByFinishFrom"], byFinishAmount: ["faabByFinishAmount"], byFinishStart: ["faabByFinishStart"], byFinishStep: ["faabByFinishStep"], byFinishStartPct: ["faabByFinishStartPct"], byFinishStepPct: ["faabByFinishStepPct"], byFinishPlaces: ["faabByFinishPlaces"], byFinishBasis: ["faabByFinishBasis"], runTime: ["runTime"], runDays: ["runDays"], postDrop: ["postDropDays"], notOnWaivers: ["playersNotOnWaivers"], minBid: ["waiverMinBid"],
    faSystem: ["freeAgentSystem"], openPickups: ["openPickups"], openAfter: ["openPickupsAfter"], openUntil: ["openPickupsUntil"], openUntilDay: ["openPickupsUntilDay"], openUntilTime: ["openPickupsUntilTime"],
    pendingVisible: ["pendingClaimsVisibleTo"], highBids: ["showHighBids"], winnerPays: ["waiverWinnerPays"], bidTieBreak: ["bidTieBreak"], groupOrder: ["claimGroupOrder"], blockInjured: ["blockInjuredClaims"], blockMinors: ["blockMinorClaims"], forceDrop: ["forceDropWithClaim"], forceClaim: ["forceClaimWithDrop"], churn: ["preventWaiverChurn"],
    addLimits: ["addsPerWeek", "addsPerSeason", "faAddsPerWeek", "faAddsPerSeason", "claimsPerWeek", "claimsPerSeason"], offseasonAdds: ["offseasonAdds"],
  }),
  ...on("trades", {
    review: ["tradeReview"], reviewWindow: ["reviewWindow"], votes: ["vetoesToKill"], expiry: ["offerExpiry"], deadline: ["tradeDeadlineWeeks"], perSeason: ["tradesPerSeason"], perPair: ["tradesPerPair"],
    reversal: ["reversalWindow"], pickSeasons: ["pickHorizon"], offseasonTrades: ["offseasonTrades"],
  }),
  ...on("draft", {
    plan: ["draftPlan"], clock: ["pickClock"], budget: ["auctionBudget"], minBid: ["auctionMinBid"], nominationClock: ["nominationClock"], bidClock: ["bidClock"], bidTopUp: ["bidTopUp"], bidding: ["auctionBidding"], increment: ["bidIncrement"],
    order: ["draftOrder"], randomize: ["randomizeOrder"], reversal: ["reversalRound"], skipOnExpiry: ["skipOnExpiry"], autopilot: ["autopilotMisses"], pickForAbsent: ["pickForAbsent"], equalRosters: ["equalRosters"], roundClock: ["clockByRound"], pause: ["pauseClock"], daysOff: ["draftDaysOff"],
    milbType: ["milbDraftType"], milbBudget: ["milbAuctionBudget"], milbMinBid: ["milbAuctionMinBid"],
  }),
  ...on("keepers", { cost: SETTINGS_SECTIONS.keepers.help.filter((k) => !KEEPER_NAMED.has(k)), ...KEEPER_ROWS }),
  ...on("money", { dues: ["duesPerTeam"], payouts: ["payouts"] }),
];

/** Every setting the wizard asks, at the first row that holds it. */
export const SETUP_HOME: ReadonlyMap<SettingsHelpKey, { step: SetupStepKey; row: string }> = (() => {
  const m = new Map<SettingsHelpKey, { step: SetupStepKey; row: string }>();
  for (const e of SETUP_INDEX) for (const k of e.help) if (!m.has(k)) m.set(k, { step: e.step, row: e.row });
  return m;
})();

/**
 * Where a setting an answer names lives during setup: on a row of a step this league has, in League Settings once the
 * league exists, or on another league page. Null when the league has no such place (a synced league's salary cap setting).
 */
export function setupPlace(ref: { help?: SettingsHelpKey | null; section?: SettingsSectionKey | null }, steps: readonly SetupStepKey[]): SetupHit | null {
  if (ref.help) {
    const home = SETUP_HOME.get(ref.help);
    if (home && steps.includes(home.step)) return { kind: "wizard", step: home.step, row: home.row, help: ref.help };
    const holder = allSettingsEntries().find((e) => e.help?.includes(ref.help!));
    return holder ? { kind: "after", section: holder.key, help: ref.help } : null;
  }
  return ref.section && ref.section in SETTINGS_SECTIONS ? { kind: "after", section: ref.section, help: null } : null;
}

export type SetupHit =
  /** A row of a wizard step; choosing it goes to the step and opens the row. */
  | { kind: "wizard"; step: SetupStepKey; row: string; help: SettingsHelpKey | null }
  /** A setting the wizard does not ask: League Settings has it once the league exists. */
  | { kind: "after"; section: SettingsSectionKey; help: SettingsHelpKey | null };

/**
 * The settings that match a query during setup, best first, on the steps this league has (a best ball league has no
 * Free Agents or Trades step). Each row is searched with its step's name and the search words of the League Settings
 * sections that hold its settings; League Settings sections the wizard does not ask come back as "after".
 */
export function rankSetupSettings(query: string, steps: readonly SetupStepKey[], limit = 8): SetupHit[] {
  const entries = allSettingsEntries();
  const termsFor = (help: readonly SettingsHelpKey[]) => entries.filter((e) => e.help?.some((k) => help.includes(k))).map((e) => e.terms ?? "").join(" ");
  const wizard = SETUP_INDEX.filter((e) => steps.includes(e.step));
  const asked = new Set(wizard.flatMap((e) => e.help));
  const after = entries
    .map((e) => ({ e, help: (e.help ?? []).filter((k) => !asked.has(k)) }))
    .filter(({ e, help }) => help.length > 0 || !e.help?.length);
  const searchable: SearchableSection[] = [
    ...wizard.map((e) => ({ key: `${e.step}.${e.row}`, label: SETUP_STEP_LABEL[e.step], groupLabel: "Setup", help: e.help, terms: termsFor(e.help) })),
    ...after.map(({ e, help }) => ({ key: e.key, label: e.label, groupLabel: e.groupLabel, help, terms: e.terms })),
  ];
  const seen = new Set<string>();
  return rankSettings(searchable, query, limit).map((h): SetupHit => {
    if (h.index < wizard.length) { const w = wizard[h.index]; return { kind: "wizard", step: w.step, row: w.row, help: h.help }; }
    return { kind: "after", section: after[h.index - wizard.length].e.key, help: h.help };
  }).filter((h) => {
    // Hitting Categories and Pitching Categories hold the one Categories setting: a hit on both reads as one.
    const id = h.kind === "wizard" && h.help ? `w.${h.step}.${h.help}` : null;
    if (id && seen.has(id)) return false;
    if (id) seen.add(id);
    return true;
  });
}
