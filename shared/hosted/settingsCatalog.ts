/**
 * The League Settings index: every League Settings group and section, the help entries each
 * section shows, and the extra words a search should match. One home for these facts, so the settings page, its
 * search, the setup wizard's search and the Ask answers all read the same list.
 *
 * DynastySettings decides which sections a league shows (a best ball league has no Transactions group, Drafts is the
 * commissioner's); this module says what each section is. A section's help list here is the most it can show; the
 * page may pass a shorter one for a league that shows less (the Lineups section in a best ball league).
 *
 * settingsCatalog.test.ts checks that every SETTINGS_HELP entry has a home: a section here, or HELP_ELSEWHERE with the
 * page it lives on, so a setting can never drop out of the search again.
 */
import { SETTINGS_HELP, type SettingsHelpKey } from "./settingsHelp";

/** The groups in their standard order; the page moves Draft once the league is playing (draftGroupOrder). */
export const SETTINGS_GROUPS = {
  // Draft: every draft's schedule and tools in one place.
  draft: { label: "Draft", sub: "Schedule, change the time, start or cancel a draft, the draft-time poll, projected draft order" },
  scoring: { label: "Scoring", sub: "Scoring format, categories or points, the median game, minor-league stats" },
  rosters: { label: "Rosters", sub: "Roster spots, the player pool, lineups, the injured list, minors spots, roster legality" },
  transactions: { label: "Transactions", sub: "Trade review and limits, the trade desk, pick trading, waivers and free agents" },
  season: { label: "Season", sub: "Schedule, period scoring, playoffs, divisions, tie-breakers, calendar, weekly recap" },
  offseason: { label: "Offseason", sub: "Season status, keepers, draft picks, rollover, renew or clone" },
  history: { label: "History Tools", sub: "Import past seasons, the Team Log, pick fixes" },
  money: { label: "Money", sub: "Dues, payouts and Pro for the Whole League" },
  members: { label: "Members", sub: "League visibility, open join, invites, team locks, open teams" },
  messages: { label: "Messages", sub: "Pinned note, league message, Discord" },
  tools: { label: "Tools", sub: "Import rosters, commissioner assistant, exports and API, sandbox, backups" },
  danger: { label: "Danger", sub: "League name, season year and deleting the league" },
} as const satisfies Record<string, { label: string; sub: string }>;

export type SettingsGroupKey = keyof typeof SETTINGS_GROUPS;

export interface SettingsSectionInfo {
  group: SettingsGroupKey;
  /** Title Case, as the section heading shows it. */
  label: string;
  /** The help entries of the settings inside, so a search finds a setting by its name or its help text. */
  help?: readonly SettingsHelpKey[];
  /** Other words a search should match: labels of settings without a help entry, and the words people use. */
  terms?: string;
  /** A tool that acts the moment its button is pressed, not on Save. */
  acts?: boolean;
  /** Hidden until Show Advanced Settings is on. */
  advanced?: boolean;
}

/** The Lineups section's help: setting the lineup (none in a best ball league, W018), then the caps. */
export const LINEUP_SET_HELP = ["lineupCadence", "dailyLineupChanges", "lockDays", "lineupLock", "lineupLockScope", "bestBall", "autoStartDefault", "lockByDay", "lineupVisibility"] as const satisfies readonly SettingsHelpKey[];
export const LINEUP_CAPS_HELP = ["gamesCapPerSlot", "gamesCapBySlot", "ipMinimum", "gsMinimum", "gamesMinimum", "startsMax", "ipMax"] as const satisfies readonly SettingsHelpKey[];

/**
 * The Season Calendar's help without the scoring period, which only a head-to-head league picks there, and only before
 * Opening Day. With it the section adds Scoring Period and Week Starts On. Second Period Starts On sits beside them
 * on the page but stays listed under Schedule alone: a second section naming "second" pushed Roster Spots out of the
 * top three for "a second catcher" (settingsSearch.test.ts).
 */
export const SEASON_PLAN_HELP = ["seasonCalendar", "seasonStart", "allStarBreak", "seasonEnd", "championshipWeeks", "tradeDeadlineWeeks"] as const satisfies readonly SettingsHelpKey[];

/** Every League Settings section, grouped and in page order. */
export const SETTINGS_SECTIONS = {
  // Draft
  drafts: { group: "draft", label: "Drafts", acts: true, help: ["draftType", "draftStyle", "draftOrder", "pickClock", "clockByRound", "skipOnExpiry", "autopilotMisses", "pickForAbsent", "pauseClock", "draftDaysOff", "randomizeOrder", "reversalRound", "equalRosters", "auctionBudget", "auctionMinBid", "auctionBidding", "bidIncrement", "nominationClock", "bidClock", "bidTopUp", "milbAuctionBudget", "milbAuctionMinBid"], terms: "schedule reschedule change time start now cancel draft room rookie startup poll snake auction linear nominate bid rounds timer" },
  draftOrder: { group: "draft", label: "Draft Order", help: ["draftOrderBasis", "projectedOrder"], terms: "rookie milb toilet bowl bracket playoff finish" },
  // Scoring
  format: { group: "scoring", label: "Scoring Format and Categories", help: ["scoringFormat", "categories", "h2hRecord", "pointsPerStat"], terms: "roto rotisserie head-to-head points weights lower wins which way wins stats quality starts holds" },
  guillotine: { group: "scoring", label: "Guillotine", help: ["guillotineIpPerWeek"], terms: "guillotine elimination chopping block survivor cut innings minimum" },
  customCats: { group: "scoring", label: "Your Stats", help: ["customCategories"], terms: "formula custom category build a stat" },
  median: { group: "scoring", label: "League Median Game", help: ["medianGame", "medianGameMode"] },
  zeroZero: { group: "scoring", label: "Count 0-0 Results", help: ["countZeroZero"], terms: "ties tied zero" },
  gameFloor: { group: "scoring", label: "Minimum Fantasy Points per Game", help: ["minGamePoints"], terms: "floor bad game negative points" },
  excluded: { group: "scoring", label: "Excluded Games and Dates", advanced: true, help: ["excludedGames"] },
  milb: { group: "scoring", label: "MiLB Scoring", help: ["milbScoring", "milbLevels", "milbWeight"], terms: "milb minor league leaguers prospects" },
  // Rosters
  slots: { group: "rosters", label: "Roster Spots", help: ["rosterSlots", "slotBench", "slotIl", "slotIl60", "slotNa", "slotTaxi", "slotMinors", "slotReserve", "reserveRoster"], terms: "C 1B 2B 3B SS OF UTIL SP RP BN IL IL60 60-day NA TAXI MiLB RES reserve roster active roster bench positions catcher catchers pitcher pitchers outfield infield roster size" },
  pool: { group: "rosters", label: "Player Pool", help: ["playerPool", "poolMoveRule", "poolGraceDays", "copiesOfPlayer"], terms: "AL-only NL-only AL Only NL Only American National clubs duplicate" },
  lineups: { group: "rosters", label: "Lineups", help: [...LINEUP_SET_HELP, ...LINEUP_CAPS_HELP], terms: "lock daily weekly caps innings starts hide hidden private first pitch ratios forgot inactive limit" },
  eligibility: { group: "rosters", label: "Position Eligibility", advanced: true, help: ["eligHitterGames", "eligSpStarts", "eligRpAppearances", "eligCountMinors", "eligDhGames", "eligPrimaryOnly", "twoWayPlayers"], terms: "two-way Ohtani eligible" },
  il: { group: "rosters", label: "Injured List", help: ["ilQualifies", "ilGraceDays", "ilReplacementSpots", "ilForceActivation", "ilAutoPark", "injuryTypes"], terms: "IL injury injured day-to-day healthy activated comes back returns" },
  minors: { group: "rosters", label: "Minors Spots", help: ["minorsEligibleBy", "minorsCareerAb", "minorsCareerIp", "minorsAgeMax", "minorsGamesMax", "minorsPitcherGamesMax", "minorsDaysOnRoster", "minorsGraduate", "minorsLocked", "minorsAffiliate", "overseasProspects", "minorsGraceDays"], terms: "MiLB prospects" },
  rookies: { group: "rosters", label: "Rookies and Starters", help: ["rookieMin", "rookieMax", "taxiAgeMax", "taxiRookiesOnly", "taxiFits", "naFits", "minorsGraceDays", "minStarters", "mlbTeamMax"], terms: "taxi squad" },
  offseason: { group: "rosters", label: "Offseason Rosters", help: ["expandedRosterMax", "enforceCutDown"], terms: "rollover cut-down" },
  customSlots: { group: "rosters", label: "Custom Spots", advanced: true, help: ["customSlots"] },
  columns: { group: "rosters", label: "Roster Columns", advanced: true, help: ["rosterColumns"] },
  cantDrop: { group: "rosters", label: "Can't-Drop List", acts: true, help: ["cantDrop"], terms: "protect undroppable untouchable stop" },
  legality: { group: "rosters", label: "Roster Legality", acts: true, help: ["rosterLegality", "illegalRosterMode", "allowIllegalMoves", "penaltyPoints", "reserveSpotRule"], terms: "enforcement excuse waive illegal" },
  editRoster: { group: "rosters", label: "Edit a Roster", acts: true, terms: "add drop commissioner move injury replacement" },
  // Transactions
  limits: { group: "transactions", label: "Add Limits", help: ["addsPerWeek", "addsPerSeason", "faAddsPerWeek", "faAddsPerSeason", "claimsPerWeek", "claimsPerSeason"], terms: "adds moves transactions" },
  trades: { group: "transactions", label: "Trade Review and Limits", help: ["tradeReview", "vetoesToKill", "reviewWindow", "offerExpiry", "reversalWindow", "tradesPerSeason", "tradesPerPair", "capSpaceSeasons"], terms: "veto vote approve undo" },
  pickTrading: { group: "transactions", label: "Pick Trading", help: ["pickHorizon", "pickConditions"], terms: "draft picks protection swap" },
  tradeDesk: { group: "transactions", label: "Trade Desk", help: ["nextSeasonFaab", "tradeAdds", "shopToMany"], terms: "offer shop adds" },
  waivers: { group: "transactions", label: "Waivers and Free Agents", help: ["faabBudget", "faabByFinish", "faabByFinishFrom", "faabByFinishAmount", "faabByFinishStart", "faabByFinishStep", "faabByFinishStartPct", "faabByFinishStepPct", "faabByFinishPlaces", "faabByFinishBasis", "waiverBidsFrom", "waiverMode", "playersNotOnWaivers", "freeAgentSystem", "openPickups", "openPickupsAfter", "openPickupsUntil", "openPickupsUntilDay", "openPickupsUntilTime", "instantAdds", "runDays", "runTime", "postDropDays", "waiverMinBid", "pendingClaimsVisibleTo", "showHighBids", "waiverWinnerPays", "bidTieBreak", "claimGroupOrder", "blockInjuredClaims", "blockMinorClaims", "forceDropWithClaim", "forceClaimWithDrop", "preventWaiverChurn"], terms: "FAAB claims priority injured IL bid budget finish extra bonus" },
  // Waiver Dates and Move Counts: Yahoo's Edit Player Waiver Dates and Edit Transaction Numbers.
  waiverDates: { group: "transactions", label: "Waiver Dates", acts: true, help: ["waiverDates"], terms: "edit player waiver dates waiver date clears waivers clear waivers early free agent now put on waivers player status override" },
  moveCounts: { group: "transactions", label: "Move Counts", acts: true, help: ["moveCounts"], terms: "edit transaction numbers transactions used adds used claims used give back an add extra add max claims team administration" },
  // Season
  seasonCalendar: { group: "season", label: "Season Calendar", help: [...SEASON_PLAN_HELP, "scoringPeriod", "weekStartsOn"], terms: "special weeks opening day all-star break trade deadline championship daily semi-weekly bi-weekly monthly" },
  schedule: { group: "season", label: "Schedule", acts: true, help: ["schedule", "scoringPeriod", "opponentsPerPeriod", "weekStartsOn", "secondPeriodStart"], terms: "matchups weeks opponents games per week" },
  weekScoring: { group: "season", label: SETTINGS_HELP.weekScoring.label, acts: true, help: ["weekScoring"], terms: "re-score stat correction corrections current rules" },
  playoffs: { group: "season", label: "Playoffs", help: ["playoffTeams", "weeksPerRound", "playoffRoundLengths", "reseedEachRound", "divisionWinnersFirst", "consolationBracket", "toiletBowl", "toiletBowlFormat", "placementGames"], terms: "bracket seeds losers third place" },
  bracket: { group: "season", label: "Playoff Bracket", acts: true, help: ["playoffBracket"] },
  divisions: { group: "season", label: "Divisions", help: ["divisionNames", "divisionWeeks"] },
  tiebreakers: { group: "season", label: "Tie-Breakers", help: ["tiebreakers"], terms: "standings ties" },
  matchupTiebreakers: { group: "season", label: "Matchup Tie-Breakers", help: ["matchupTiebreakers"], terms: "tied matchup seed" },
  playoffTiebreakers: { group: "season", label: "Playoff Tie-Breakers", help: ["playoffTiebreakers"], terms: "tied playoff game higher seed" },
  calendar: { group: "season", label: "League Calendar", help: ["leagueCalendar"], terms: "trade deadline dates cut-down rollover" },
  recap: { group: "season", label: "Weekly Recap", acts: true, terms: "recap chat" },
  results: { group: "season", label: "Results and Overrides", acts: true, help: ["standingsAdjustments", "overrideChampion", "playerOverrides"], terms: "adjust points wins standings score matchup penalty forfeit champion podium override dispute fix" },
  // Offseason
  seasonMode: { group: "offseason", label: "Season Status", acts: true, help: ["seasonMode", "offseasonAdds", "offseasonTrades"], terms: "off-season offseason season mode roster rules free agents trades" },
  keepers: { group: "offseason", label: "Keepers", help: ["contractMode", "keeperCostChoice", "keepersUseDraftPicks", "keeperCost", "keepersPerTeam", "keeperMaxTotal", "keeperMinimum", "keeperMaxPitchers", "keeperMaxHitters", "keeperMaxMinors", "keeperMinorsCount", "keeperMaxConsecutive", "keeperPastFirstRound", "keeperSameRound", "keeperRoundsForfeited", "keeperFinishRankBy", "keeperMarketCorrection", "keeperDraftType", "keeperRaisePct", "keeperRaiseFlat", "keeperRaiseFlatMode", "keeperMaxRaise", "keeperFinishRaise", "keeperInflation", "keeperPickEscalation", "keeperFirstKeep", "keeperPickupRound", "keeperOverCap", "keeperDropCost", "keeperDeadline", "releaseDeadline", "keeperVisibility", "keeperMissedDeadline", "prospectSpots", "minorsKeepFree", "minorsKeepExempt", "capTotal", "activeRosterCap", "capFloor", "luxuryTax", "ilRelief", "capSpaceTrades", "capRollover", "capRolloverMax", "teamCapChange", "pickupSalary", "pickupSalaryAmount", "keepSeasonSalary", "faabToCapRatio", "salaryByRound"], terms: "keeper keep cost salary raise team salary cap finish draft pick deadline release" },
  keeperLock: { group: "offseason", label: "Lock Keepers", acts: true, terms: "keepers release salaries" },
  keeperFix: { group: "offseason", label: "Fix Keeper Records", acts: true, terms: "keeper round seasons kept price paid correct wrong import override" },
  futurePicks: { group: "offseason", label: "Future Draft Picks", acts: true, help: ["futurePicks"], terms: "rookie draft rounds" },
  autoRollover: { group: "offseason", label: "Rollover Schedule", help: ["autoRollover"] },
  rollover: { group: "offseason", label: "Season Rollover", acts: true, help: ["seasonRollover"], terms: "next season" },
  renewClone: { group: "offseason", label: "Renew and Clone", acts: true, help: ["renewClone"] },
  refresh: { group: "offseason", label: "Sync With the Host", acts: true, help: ["refreshRosters"], terms: "Yahoo Fantrax ESPN import refresh rosters renewed" },
  // History Tools (historyToolsIndex.ts decides which of these a league shows)
  history: { group: "history", label: "Import Past Seasons", acts: true, help: ["importPastSeasons"], terms: "history Yahoo ESPN Fantrax CSV standings" },
  seasonFixes: { group: "history", label: "Fix Past Seasons", acts: true, terms: "manager wrong owner correct override leave out skip season covid 2020 not played" },
  teamLog: { group: "history", label: "Team Log", acts: true, help: ["teamLog"], terms: "yahoo lineups days started while on their roster value to the team" },
  pickFixes: { group: "history", label: "Picks Need a Look", acts: true, help: ["pickFixes"], terms: "draft picks guess fix traded imported" },
  // Money
  dues: { group: "money", label: "Dues and Payouts", help: ["duesPerTeam", "payouts"], terms: "money pot prizes pay collect entry fee" },
  leaguePro: { group: "money", label: "Pro for the Whole League", acts: true, terms: "ad free ads tools premium subscription" },
  // Members
  visibility: { group: "members", label: "League Visibility", acts: true, help: ["leagueVisibility"], terms: "private public" },
  openJoin: { group: "members", label: "Open Join", acts: true, terms: "invite link join anyone claim" },
  invites: { group: "members", label: "Invites", acts: true, terms: "invite link email join" },
  teamLocks: { group: "members", label: "Team Locks and Permissions", acts: true, help: ["teamLocks"], terms: "lock pause dues unpaid team permissions turn off trading adds claims drops for one team" },
  openTeams: { group: "members", label: "Open Teams", acts: true, help: ["openTeams"], terms: "orphan looking for managers marketplace replace left quit" },
  teamNames: { group: "members", label: "Team Names", acts: true, terms: "rename unclaimed unmanaged placeholder nobody manages" },
  handOff: { group: "members", label: "Hand Off League", acts: true, terms: "handoff handover give away set up for someone else" },
  // Messages
  noteEmail: { group: "messages", label: "Pinned Note and League Message", acts: true, terms: "pinned note email message announcement" },
  discord: { group: "messages", label: "Discord", help: ["discord"], terms: "webhook bot" },
  // Tools
  importRosters: { group: "tools", label: "Import Rosters", acts: true, help: ["importRosters"], terms: "spreadsheet CSV upload" },
  assistant: { group: "tools", label: "Commissioner Assistant", help: ["commissionerAssistant"], terms: "AI ask" },
  exports: { group: "tools", label: "Exports and API", help: ["exportsApi"], terms: "CSV download token" },
  sandbox: { group: "tools", label: "Sandbox", acts: true, help: ["sandbox"], terms: "test copy" },
  backups: { group: "tools", label: "Backups", acts: true, help: ["backups"], terms: "restore" },
  // Danger
  lifecycle: { group: "danger", label: "Name, Season Year and Delete", acts: true, terms: "league name season year delete rename" },
} as const satisfies Record<string, SettingsSectionInfo>;

export type SettingsSectionKey = keyof typeof SETTINGS_SECTIONS;

/** Where a help entry that is not in League Settings lives. `league`: another page of the league; `wizard`: only the
 *  setup wizard asks it; `synced`: a synced (not hosted) league's salary cap setup. */
/**
 * A setting kept on another page. `view` is the League tab screen it is on (`?tab=league&view=members`), so League
 * Settings' Ask box can take the commissioner there; settings in the setup wizard or on a synced league have none.
 */
export interface HelpElsewhere { page: "league" | "wizard" | "synced"; where: string; view?: "members" | "waivers" | "dues" | "cap" }

/**
 * The setting an Ask answer names first when the Commissioner Assistant should take the question: a
 * note, a board post, a constitution edit, or what the league's constitution says. League Settings turns the answer's
 * button into Ask the Commissioner Assistant, which opens it and asks it the same question.
 */
export const ASSISTANT_HANDOFF: SettingsHelpKey = "commissionerAssistant";

const LEAGUE_MEMBERS: HelpElsewhere = { page: "league", where: "League Tab, Members", view: "members" };
const LEAGUE_WAIVERS: HelpElsewhere = { page: "league", where: "League Tab, Waivers", view: "waivers" };
const CAP_SHEET: HelpElsewhere = { page: "league", where: "League Tab, Cap Sheet", view: "cap" };
const SYNCED_CAP: HelpElsewhere = { page: "synced", where: "Salary Cap Setup on a synced league" };

export const HELP_ELSEWHERE: Partial<Record<SettingsHelpKey, HelpElsewhere>> = {
  teamCount: LEAGUE_MEMBERS,
  multiTeamManagers: LEAGUE_MEMBERS,
  claimGroups: LEAGUE_WAIVERS,
  alternateDrops: LEAGUE_WAIVERS,
  prizes: { page: "league", where: "League Tab, Dues", view: "dues" },
  generateSource: CAP_SHEET, generateScale: CAP_SHEET, generateMinSalary: CAP_SHEET, generateRoundTo: CAP_SHEET, generateIncludeContracted: CAP_SHEET,
  convertBy: CAP_SHEET, convertAmount: CAP_SHEET, convertTeam: CAP_SHEET, convertMinSalary: CAP_SHEET, convertRoundTo: CAP_SHEET,
  rosterShape: { page: "wizard", where: "Setup Wizard, Rosters" },
  rosterDeadline: { page: "wizard", where: "Setup Wizard, Rosters" },
  draftPlan: { page: "wizard", where: "Setup Wizard, Draft" },
  milbDraftType: { page: "wizard", where: "Setup Wizard, Draft" },
  capGrowth: SYNCED_CAP, contractExtensions: SYNCED_CAP, extensionsPerSeason: SYNCED_CAP, extensionMaxYears: SYNCED_CAP, extensionCost: SYNCED_CAP,
  franchiseTag: SYNCED_CAP, transitionTag: SYNCED_CAP, tagsPerSeason: SYNCED_CAP,
};

/** One section's index entry, keyed and with its group's name: what the search and the page's index read. */
export interface SettingsIndexEntry extends SettingsSectionInfo { key: SettingsSectionKey; groupLabel: string }

export function settingsIndexEntry(key: SettingsSectionKey, o: Partial<SettingsSectionInfo> = {}): SettingsIndexEntry {
  const info: SettingsSectionInfo = { ...SETTINGS_SECTIONS[key], ...o };
  return { ...info, key, groupLabel: SETTINGS_GROUPS[info.group].label };
}

/** Every section, in page order: the whole index, for a search that does not depend on one league (tests, Ask). */
export function allSettingsEntries(): SettingsIndexEntry[] {
  return (Object.keys(SETTINGS_SECTIONS) as SettingsSectionKey[]).map((k) => settingsIndexEntry(k));
}

/** The groups in page order: Draft first before the season, else just ahead of Offseason (the rookie draft's season). */
export function draftGroupOrder(state: string | null | undefined): SettingsGroupKey[] {
  const rest = (Object.keys(SETTINGS_GROUPS) as SettingsGroupKey[]).filter((k) => k !== "draft");
  if (state === "setup" || state === "predraft") return ["draft", ...rest];
  const at = rest.indexOf("offseason");
  return [...rest.slice(0, at), "draft", ...rest.slice(at)];
}
