/**
 * Every rule a league runs on, in words, read from its resolved settings. The website's Rules tab prints this book and
 * the app's GET /api/app/v1/leagues/:id/rules serves it, so neither re-derives a rule (moved out of RulesTab.tsx, Nov 6
 * 2026). Pure, shared. rulesSummary.ts stays the few lines on the invite page, which does not want this whole book.
 *
 * A row keeps the two forms the tab has always printed: `short` for a phone row, `full` the sentence on the desktop.
 * A section's `desc` is the desktop's line under its title, `note` the phone's few words beside it.
 */
import { tradeAddsOn } from "./tradedAdds";
import { bestBallCapsText, bestBallLeagueOn, bestBallLineupLine, bestBallRulesLine } from "./bestBallLeague";
import { isSeasonKind } from "./funRules";
import { isPublicRoom } from "./publicRooms";
import { effectiveSideOptions, toiletBowlFormatOf, TOILET_BOWL_RULE } from "./bracket";
import { draftOrderBasisOf, DRAFT_ORDER_BASIS_LABELS } from "./draftOrderBasis";
import { resolveCalendar, keyDates, phaseOn, tradesReopenOn, calendarOptsOf, PHASE_LABELS, type KeyDate, type KeyDrafts } from "./calendar";
import { orderAllCats, pointValueRows, pointValuesBySide } from "./categoryOrder";
import { resolveContractAutomation } from "./contractAutomation";
import { contractModeOn, contractRuleSentences, resolveContracts, keptSlotWords, keptFloatShareLabel, keptStaticRaiseLabel } from "./contractMode";
import { keptModel } from "./keeperSalaryCap";
import { FA_AUCTION_SETTING, faAuctionModeLabel } from "./blindAuction";
import { duesHeldRule } from "./duesCollection";
import { DAY_SHORT, fmtIsoDay, hoursText } from "./etTime";
import { guillotineOn, guillotineIpSentence, resolveGuillotine } from "./guillotine";
import { injuryTypesOf } from "./injuryTags";
import { keeperRuleSentences, keeperCountLine, keeperCutKind } from "./keeperCost";
import { keyDateUses } from "./leagueType";
import { ENFORCEMENT_HELP, enforcementLines, enforcementSentence, resolveLegalityEnforcement } from "./legalityEnforcement";
import { LINEUP_HIDDEN_TEXT, LINEUP_VISIBILITY_LABELS, lineupsHidden } from "./lineupVisibility";
import { fmtMoney } from "./money";
import { fmtIp } from "./numberFormats";
import { PAYOUTS_LABEL, payoutsLine, resolvePayouts } from "./payouts";
import { allowedConditionKinds, conditionInText } from "./pickConditions";
import { resolvePool, resolveCopies, copiesRuleText, poolLabel, poolTeams, crossLeagueSentence } from "./playerPool";
import { playoffsAllowed, bracketPlayed, finalStandingsLine } from "./playoffEligibility";
import { resolvePrizes } from "./prizes";
import { rosterSpotTotals, rosterSpotsLine } from "./reserveSpots";
import { normalizeRosterColumns, visibleColumns } from "./rosterColumns";
import { ACTIVE_SLOTS, RESERVE_ROSTER_LABELS, RESERVE_ROSTER_RULE, benchIsReserve, isDefaultReserveRoster, isPitcherSlot, normalizeCustomSlots, reserveRosterOf, reserveSpotsLeftActive } from "./rosterSlots";
import { resolveRules, minorsCapsText, lineupRuleWords, longRoundLockLine, locksPerWindow, windowLockUnit, IL_QUALIFIES_LABELS, MINORS_RULE_LABELS, TWO_WAY_LABELS, TWO_WAY_RULE_TEXT, CAP_WINDOW_WORD, capWindowOf, matchupRules, pitchingMinimumsApply, type LeagueRules } from "./rules";
import { applySeasonPlan, planOpenOn, planUnit } from "./seasonPlan";
import { capRuleRows, draftRuleRows, perTeamDues, prizeText, multiTeamOn, MULTI_TEAM_TEXT, reserveRuleText, enforcementInPlay, naRuleText, taxiRuleText, mlbTeamMaxText, MINORS_LOCK_TEXT } from "./rulesSummary";
import { medianGameOn, medianModeOf, minGamePointsOf, zeroZeroOf, resolveExcludeGames, hasExclusions, MEDIAN_MODE_LABELS, bonusStatsOf, bonusRuleText } from "./scoringExtras";
import { scoringContext, isLowerBetter, isPitcherStat, isPointsFormat, statName, statShort } from "./scoringFormats";
import { resolveSeasonMode } from "./seasonMode";
import { SETTINGS_HELP } from "./settingsHelp";
import { SCORING_VALUE_LABEL } from "./setup";
import { periodLimitLabel, periodOf, roundWeeksLine, type PeriodSettings } from "./scoringPeriods";
import { tiebreakersShown, resolveDivisions, h2hModeOf, tiebreakerOrder, h2hStandingsApply, matchupTiebreakerOrder, matchupTiebreakersApply, matchupTiebreakersOf, playoffTiebreakersOf, H2H_MODE_LABELS, opponentsPerPeriodOf } from "./standings";
import { futurePickSeasons } from "./trades";
import { REVIEW_MODE_LABELS, offerExpiryHours, resolveReviewPolicy, resolveTradeLimits, reviewModeName, reviewPolicySummary, votesToVetoMax } from "./transactions";
import { visibilityLine } from "./visibility";
import { faabByFinishApplies, faabByFinishPreview, faabByFinishRuleText, resolveFaabByFinish } from "./faabByFinish";
import { lockedWeekRunText, runsInLockedWeek, WAIVER_MODE_LABELS, PENDING_CLAIM_VIEWER_LABELS, INJURED_CLAIM_BLOCK_LABELS, MINORS_CLAIM_BLOCK_LABELS, ROLLING_RULE_TEXT, CAP_ROOM_BIDS_SHORT, CAP_ROOM_BIDS_TEXT, GROUP_ORDER_LABELS, bidTieOrder, bidTieShort, bidTieText, groupOrderText, WAIVER_WINNER_PAYS_LABELS, winnerPaysText, bidLimitOf, faabBidRuleText, faabBidShort, faabBudgetOf, highBidsShown, resolveWaiverSettings, runScheduleLine, claimSystemOf, openPickupsOn, openPickupsRuleText, splitSystems, usesFaab } from "./waivers";

/** How a roto league is scored, in the rules book's Scoring row. */
export const ROTO_SCORING_SENTENCE = "Teams are ranked in each category on their season totals, and the ranks add up to the standings.";

export interface RuleBookRow {
  label: string;
  short: string;
  full: string;
  /** Quiet words the value runs on with, by layout. */
  tail?: { short?: string; full?: string };
  /** A shorter value yet, for the desktop Rules tab's narrow cells, where `full` is a line or a click away. */
  brief?: string;
  /** A plainer short value for the hosted phone only (spec H4). Today's pages and the app API keep reading `short`. */
  plain?: string;
}

export interface RuleBookSection { key: string; title: string; desc: string; note: string | null; rows: RuleBookRow[] }

export type RuleBookSlotTone = "hit" | "pit" | "bench" | "minors" | "il";
export interface RuleBookSlot { label: string; count: number; tone: RuleBookSlotTone }

/** One scored stat by name: "K", "Strikeouts", and which way wins or what it is worth. */
export interface RuleBookStat { label: string; name: string; lower: boolean; /** Its points with a sign, in a points league; null in a category league. */ points: string | null }

export interface RuleBookScoring extends RuleBookSection {
  /** The same stats with their names, for a table: the categories, or in a points league every stat that scores. */
  stats: { hitting: RuleBookStat[]; pitching: RuleBookStat[] };
  /** Category labels, hitting and pitching, in the league's order. */
  hitting: string[];
  pitching: string[];
  /** What each stat is worth, in a points league, as one row: "Hitting: R +1, ... Pitching: IP +3, ...". */
  points: RuleBookRow | null;
  /**
   * The same values as the Rules tab lists them: a Hitting Points row and a Pitching
   * Points row, each in the one category order with a sign on every value. One run-on line in stored key order mixed
   * the two sides and printed batter and pitcher strikeouts both as "K". Empty outside a points league.
   */
  pointRows: RuleBookRow[];
  lowerWins: string | null;
  /** The league's own categories and their formulas. */
  customs: string | null;
}

export interface RuleBookRosters extends RuleBookSection {
  /** Spots by position, then the bench and the reserves; empty until a lineup is set. */
  slots: RuleBookSlot[];
  starters: number;
  hitters: number;
  bench: number;
  minors: number;
  il: number;
  il60: number;
  /** Every spot on a roster, reserves included. */
  total: number;
  /** Illegal Roster Enforcement one problem to a row, then what happens to any other; the one row in `rows` says the same in a sentence. */
  enforcement: RuleBookRow[];
}

/** The Transactions rows a manager looks up together. */
export type RuleBookMoveGroup = "waivers" | "adds" | "trades" | "offseason";
const MOVE_GROUPS: readonly { key: RuleBookMoveGroup; title: string }[] = [{ key: "waivers", title: "Waivers" }, { key: "adds", title: "Adds" }, { key: "trades", title: "Trades" }, { key: "offseason", title: "Offseason" }];
export interface RuleBookTransactions extends RuleBookSection {
  /** The same rows by what they are about; a group with no rows is left out, and a draft and hold league has none. */
  groups: { key: RuleBookMoveGroup; title: string; rows: RuleBookRow[] }[];
  /** The rows in no group: who can join, several teams per manager. */
  other: RuleBookRow[];
}

export interface RuleBook {
  /** The calendar phase's label. */
  phase: string;
  keyDates: KeyDate[];
  /** The league at a glance: a few rows of the sections below, under the app's own labels. */
  league: RuleBookSection;
  scoring: RuleBookScoring;
  rosters: RuleBookRosters;
  cap: RuleBookSection | null;
  transactions: RuleBookTransactions;
  playoffs: RuleBookSection;
  keepers: RuleBookSection | null;
  draft: RuleBookSection | null;
  dues: RuleBookSection | null;
}

/** The next draft: its row off the league's list and, once read, the draft row with its options. */
export interface RuleBookDraft {
  status?: string | null;
  format?: string | null;
  type?: string | null;
  row: { type?: string | null; rounds?: number | null; thirdRoundReversal?: boolean | null; pickClockSeconds?: number | null; poolFilter?: any } | null;
  bidding?: string | null;
}

export interface RuleBookInput {
  league: { kind?: string | null; leagueType?: string | null; state?: string | null; hasPlayedASeason?: boolean | null; seasonYear: number; visibility?: string | null; calendar?: any; settings?: any; keyDrafts?: KeyDrafts | null };
  franchises?: readonly { id: string; name: string }[] | null;
  /** A commissioner-only roster column shows to the commissioner alone. */
  isCommissioner: boolean;
  today: string;
  draft?: RuleBookDraft | null;
}

interface Ctx {
  input: RuleBookInput;
  s: any;
  rules: LeagueRules;
  cal: ReturnType<typeof resolveCalendar>;
  teamCount: number;
  teamName: (id: string) => string;
  guillotine: boolean;
}

const fmtShort = (iso: string) => fmtIsoDay(iso);
const fmtLong = (iso: string) => fmtIsoDay(iso, true);
const row = (label: string, short: string, full: string = short): RuleBookRow => ({ label, short, full });
const rowsOf = (list: (RuleBookRow | false | null | undefined | "" | 0)[]): RuleBookRow[] => list.filter((r): r is RuleBookRow => !!r);

/** The Bonus Scoring row's short form: "CYC +5, NH +10", or the category labels. */
const bonusShortText = (bonus: ReturnType<typeof bonusStatsOf>) => bonus.map((b) => (b.points != null ? `${b.label} ${b.points > 0 ? "+" : ""}${b.points}` : b.label)).join(", ");

/** More off-length matchups than this and the Scoring Caps row says only that they scale. */
const SCALED_MATCHUPS_LISTED = 4;

/**
 * What a head-to-head league's starts and innings caps come to in the matchups that are not its usual length: the scorer gives a longer or shorter matchup the caps in proportion to its days
 * (rules.ts matchupRules), so a cap of 10 starts counts 16 in an 11-day opening week and 20 over a joined All-Star
 * break, while the row said 10 for every matchup. Before the season a planned league names those matchups, read off
 * its plan with the scorer's own numbers; otherwise the row says only that they scale. Null with no such cap.
 */
function scaledCapsText({ s, rules, cal, input, teamCount }: Ctx): string | null {
  if (!(rules.startsMax > 0) && !(rules.ipMax > 0)) return null;
  const general = "A longer or shorter matchup gets them in proportion to its days.";
  const planned = planOpenOn(cal, input.today) ? applySeasonPlan(s, input.league.seasonYear, { teamCount: teamCount || null }) : null;
  if (!planned || "problem" in planned) return general;
  const unit = planUnit(planned.plan.period);
  const spans = [
    ...planned.plan.regular.map((w) => ({ name: `${unit} ${w.week}`, from: w.from, to: w.to, days: w.days })),
    ...planned.plan.playoffs.map((r) => ({ name: `the ${r.name}`, from: r.from, to: r.to, days: r.weeks * 7 })),
  ];
  const parts = spans.flatMap((w) => {
    const m = matchupRules(rules, s, w.from, w.to);
    if (m === rules) return [];
    const caps = [rules.startsMax > 0 ? `${m.startsMax} start${m.startsMax === 1 ? "" : "s"}` : null, rules.ipMax > 0 ? `${m.ipMax.toLocaleString("en-US")} innings` : null].filter(Boolean).join(" and ");
    return [`${w.name} (${w.days} days) ${caps}`];
  });
  if (!parts.length) return null;
  return parts.length > SCALED_MATCHUPS_LISTED ? general : `A longer or shorter matchup gets them in proportion to its days: ${parts.join(", ")}.`;
}

function scoringSection(ctx: Ctx): RuleBookScoring {
  const { s, rules, guillotine } = ctx;
  const scoring = s.scoring ?? {};
  const format = (SCORING_VALUE_LABEL as Record<string, string>)[String(scoring.format)] ?? "Rotisserie";
  const catsFormat = !isPointsFormat(scoring.format);
  // Best ball applies to head-to-head and season points only (P0, Sep 26 2026); roto ignores the flag.
  const bestBall = rules.bestBall && String(scoring.format ?? "roto_5x5") !== "roto_5x5";
  // Custom categories: the league's formulas, labels and per-category direction.
  const sctx = scoringContext(scoring);
  const cats: string[] = Array.isArray(scoring.categories) ? orderAllCats(scoring.categories, sctx) : [];
  const lab = (c: string) => statShort(c, sctx);
  const lower = cats.filter((c) => isLowerBetter(c, sctx)).map(lab);
  const customs = Array.from(sctx.custom.values()).map((x) => x.def).filter((d) => cats.includes(d.key) || (scoring.weights && d.key in scoring.weights));
  // Only the stats that score (pointValuesBySide: a stat worth 0 is left out), hitting then pitching, each in the one stat order.
  const { hitting: hitPoints, pitching: pitPoints } = pointValuesBySide(scoring.weights, sctx);
  const pointRows = rowsOf([hitPoints && row("Hitting Points", hitPoints), pitPoints && row("Pitching Points", pitPoints)]);
  const statRows = (pitcher: boolean): RuleBookStat[] => (catsFormat
    ? cats.filter((c) => isPitcherStat(c, sctx) === pitcher).map((c) => ({ label: lab(c), name: statName(c, sctx), lower: isLowerBetter(c, sctx), points: null }))
    : pointValueRows(scoring.weights, sctx).filter((r) => isPitcherStat(r.key, sctx) === pitcher).map((r) => ({ label: r.label, name: statName(r.key, sctx), lower: false, points: r.points })));
  const { short: lineupShort, text: lineupText } = lineupRuleWords(rules, s);
  const moveUnit = rules.lineups.cadence === "weekly" ? "week" : "period";
  // Scoring extras: the league median game, excluded games and dates, stat caps by position.
  const fmtKey = String(scoring.format ?? "roto_5x5");
  // A guillotine league counts its caps per cut period, and its innings minimum is Innings per Week (W001).
  const period = CAP_WINDOW_WORD[capWindowOf(fmtKey, guillotine)];
  const minimumsApply = pitchingMinimumsApply(fmtKey, guillotine);
  // SC9: a roto league's minimums are season-long and count only in the final standings.
  const seasonMinimums = capWindowOf(fmtKey, guillotine) === "season";
  const guillotineIp = guillotine && catsFormat ? guillotineIpSentence(resolveGuillotine(s).ipPerWeek, cats, sctx) : null;
  const medianText = medianGameOn(s)
    ? (fmtKey === "h2h_points" ? "Every matchup each team also plays the league median: points above the median are a win." : medianModeOf(s) === "each" ? `Every matchup each team also plays the league median. ${MEDIAN_MODE_LABELS.each}: one result in every category.` : `Every matchup each team also plays the league median. ${MEDIAN_MODE_LABELS.total}: more categories won than lost against it is a win.`)
    : null;
  const ex = resolveExcludeGames(s);
  const exText = hasExclusions(ex) ? [ex.dates.length ? `${ex.dates.length === 1 ? "Date" : "Dates"} ${ex.dates.map(fmtShort).join(", ")}` : null, ex.gamePks.length ? `${ex.gamePks.length === 1 ? "game" : "games"} ${ex.gamePks.join(", ")}` : null].filter(Boolean).join("; ") + " do not count." : null;
  const slotCaps = Object.entries(rules.gamesCapBySlot ?? {});
  const capLines = [
    slotCaps.length ? `Games per ${period}: ${slotCaps.map(([k, v]) => `${k} ${v}`).join(", ")}.` : null,
    rules.startsMax > 0 ? `${rules.startsMax} pitcher starts count per ${period}.` : null,
    rules.ipMax > 0 ? `${rules.ipMax.toLocaleString("en-US")} innings count per ${period}.` : null,
    capWindowOf(fmtKey, guillotine) === "matchup" ? scaledCapsText(ctx) : null,
    minimumsApply && rules.gsMinimum > 0 ? (seasonMinimums ? `A staff with fewer than ${rules.gsMinimum} starts at season's end ranks last in every pitching rate category.` : `${rules.gsMinimum} starts per ${period} before pitching rate categories count.`) : null,
  ].filter(Boolean).join(" ");
  // Bonus scoring: the game feats the league scores, a cycle or a no-hitter, in one row.
  const bonus = bonusStatsOf(scoring);
  const bonusText = bonusRuleText(bonus);
  // Week scoring: a category league can score the week as one result, most categories wins.
  const mostCats = String(scoring.format) === "h2h_categories" && h2hModeOf(s) === "most_categories";
  // A roto league is ranked on season totals.
  const rotoSeason = String(scoring.format) === "roto_5x5" && !guillotine;
  // W010: tie-breakers and divisions feed only head-to-head standings; a roto, points or guillotine league lists neither.
  const tbText = h2hStandingsApply(scoring.format) ? tiebreakerOrder(tiebreakersShown(s), scoring.format) : null;
  // SC6: a roto or season points league's set tie-breaker (rankRotoTotals; the season read lists teams by draft position).
  const seasonTieText = h2hStandingsApply(scoring.format) || guillotine ? null : catsFormat
    ? "Teams tied on standings points rank by how many categories each beats the other tied teams in, then by draft position."
    : "Teams tied on points rank by draft position.";
  const gameFloor = minGamePointsOf(s);
  const gameFloorText = gameFloor != null ? `One player's single game counts no lower than ${gameFloor} points.` : null;
  // A tied matchup: what the league's list says, or today's rule with none set.
  const matchupTbs = matchupTiebreakersApply(s) ? matchupTiebreakersOf(s) : [];
  const matchupTbText = matchupTbs.length ? `${matchupTiebreakerOrder(matchupTbs, fmtKey, false)}. If none separates the teams, the tie stands.` : null;
  const zeroZeroText = zeroZeroOf(s) === "skip" ? "A 0-0 category or matchup does not count: it adds nothing to the record." : null;
  return {
    key: "scoring", title: "Scoring", note: format,
    desc: `${format}.${catsFormat && cats.length ? ` ${cats.length} categories. ${mostCats ? (opponentsPerPeriodOf(s) > 1 ? "Each game, the team that wins more categories wins the matchup." : "Each week, the team that wins more categories wins the matchup.") : rotoSeason ? ROTO_SCORING_SENTENCE : "Each week, every category is one win, loss or tie."}` : ""}`,
    hitting: cats.filter((c) => !isPitcherStat(c, sctx)).map(lab),
    pitching: cats.filter((c) => isPitcherStat(c, sctx)).map(lab),
    stats: { hitting: statRows(false), pitching: statRows(true) },
    points: hitPoints || pitPoints ? row(SETTINGS_HELP.pointsPerStat.label, [hitPoints && `Hitting: ${hitPoints}`, pitPoints && `Pitching: ${pitPoints}`].filter(Boolean).join(". ")) : null,
    pointRows,
    lowerWins: lower.length > 0 ? `Lower wins: ${lower.join(", ")}.` : null,
    customs: customs.length > 0 ? `${customs.map((d) => `${d.label} = ${d.formula}`).join("; ")}.` : null,
    rows: rowsOf([
      mostCats && row(SETTINGS_HELP.h2hRecord.label, H2H_MODE_LABELS.most_categories, opponentsPerPeriodOf(s) > 1 ? "One win, loss or tie a game: the team that wins more categories wins the matchup." : "One win, loss or tie a week: the team that wins more categories wins the matchup."),
      // With Auto-Set Best Lineup on, lineups never lock (its own row below), so the lock words would contradict it.
      !bestBall ? row("Lineups", lineupShort, lineupText) : rules.lineups.cadence !== "daily" && row("Lineups", `Moves land the next ${moveUnit}`, `Adds, drops and trades made during the ${moveUnit} land the following ${moveUnit}.`),
      minimumsApply && rules.ipMinimum > 0 && (seasonMinimums
        ? row(SETTINGS_HELP.ipMinimum.label, `${rules.ipMinimum} per season, checked at season's end`, `${rules.ipMinimum} innings over the season. A staff still under it at season's end ranks last in every pitching rate category; until then every staff's rate categories rank as they stand.`)
        : row(SETTINGS_HELP.ipMinimum.label, `${rules.ipMinimum} per ${period} before pitching rate categories count`, `${rules.ipMinimum} innings per ${period} before pitching rate categories count.`)),
      minimumsApply && rules.gamesMinimum > 0 && (seasonMinimums
        ? row(SETTINGS_HELP.gamesMinimum.label, `${rules.gamesMinimum} per season, checked at season's end`, `${rules.gamesMinimum} hitter games over the season. A team still under it at season's end ranks last in every hitting rate category; until then every team's rate categories rank as they stand.`)
        : row(SETTINGS_HELP.gamesMinimum.label, `${rules.gamesMinimum} per ${period} before hitting rate categories count`, `${rules.gamesMinimum} hitter games per ${period} before hitting rate categories count.`)),
      guillotineIp && row(SETTINGS_HELP.guillotineIpPerWeek.label, guillotineIp),
      rules.gamesCapPerSlot > 0 && row(SETTINGS_HELP.gamesCapPerSlot.label, `${rules.gamesCapPerSlot} per starting spot per ${period}`, `${rules.gamesCapPerSlot} games per starting spot per ${period}.`),
      capLines && row("Scoring Caps", capLines),
      bonusText && row("Bonus Scoring", bonusShortText(bonus), bonusText),
      medianText && row(SETTINGS_HELP.medianGame.label, medianText),
      gameFloorText && row(SETTINGS_HELP.minGamePoints.label, gameFloorText),
      zeroZeroText && row(SETTINGS_HELP.countZeroZero.label, zeroZeroText),
      exText && row(SETTINGS_HELP.excludedGames.label, exText),
      bestBall && row(SETTINGS_HELP.bestBall.label, "The best legal lineup is set for every team; lineups never lock", bestBallLineupLine(s)),
      tbText && row(SETTINGS_HELP.tiebreakers.label, tbText),
      seasonTieText && row("Standings Ties", catsFormat ? "Categories won among the tied teams, then draft position" : "Draft position", seasonTieText),
      matchupTbText && row(SETTINGS_HELP.matchupTiebreakers.label, matchupTbText),
    ]),
  };
}

function rostersSection({ input, s, rules }: Ctx): RuleBookRosters {
  const slots: Record<string, number> = s.roster?.slots ?? {};
  const n = (k: string) => Math.max(0, Number(slots[k]) || 0);
  const lineupKeys = ACTIVE_SLOTS.filter((k) => n(k) > 0);
  const starters = lineupKeys.reduce((a, k) => a + n(k), 0);
  const hitters = lineupKeys.filter((k) => !isPitcherSlot(k)).reduce((a, k) => a + n(k), 0);
  // Every spot by kind, each reserve family read the one way (rosterSpotTotals): the IL as IL or IR, the 60-day IL
  // apart, MiLB and taxi with their lowercase keys.
  const spots = rosterSpotTotals(s);
  const { bench, il, minors } = spots;
  // Specialized and custom spots: NA and TAXI hold a player without scoring him; custom slots start.
  const naSpots = spots.na; const taxiSpots = spots.taxi;
  // 60-day IL spots: only a player on the MLB 60-day IL fits them.
  const il60 = spots.il60;
  const customSlots = normalizeCustomSlots(s.roster?.customSlots).filter((c) => c.count > 0);
  const customText = customSlots.map((c) => `${c.count > 1 ? `${c.count} ` : ""}${c.label} (${c.eligible.join(", ")})`).join("; ");
  const taxiText = taxiRuleText(rules).full;
  const naText = naRuleText(rules);
  const active = starters + bench;
  // The in-season limit the engine enforces (legality.ts rosterLimitOf): starters, bench and custom spots, no reserve
  // spots.
  // Counts As Reserve Roster: a reserve spot type the league counts as active adds its spots to the limit.
  const reserveRoster = reserveRosterOf(s);
  const inSeasonMax = active + customSlots.reduce((a, c) => a + c.count, 0) + reserveSpotsLeftActive(s.roster?.slots, reserveRoster);
  const resSpots = spots.reserve ?? 0;
  const reserveRosterText = reserveRoster.length ? reserveRoster.map((k) => RESERVE_ROSTER_LABELS[k]).join(", ") : "None";
  const ilQual = { any: "Any MLB IL stint qualifies.", il10: "The 10-day IL or longer qualifies.", il60: "Only the 60-day IL qualifies." }[rules.roster.il.qualifies];
  const ilText = `${ilQual} ${rules.roster.il.forceActivation ? `A healthy player has ${rules.roster.il.graceDays} day${rules.roster.il.graceDays === 1 ? "" : "s"} to come off, then returns to the active roster on his own, into an open lineup spot or the bench, or the league's enforcement starts if the roster is full.` : "A healthy player stays on the IL until his manager activates him."}${rules.roster.il.replacementSpots > 0 ? ` ${rules.roster.il.replacementSpots} replacement spot${rules.roster.il.replacementSpots === 1 ? "" : "s"} while he sits.` : ""}`;
  const ilShort = `${IL_QUALIFIES_LABELS[rules.roster.il.qualifies]}, ${rules.roster.il.graceDays} day${rules.roster.il.graceDays === 1 ? "" : "s"} to come off`;
  const mr = rules.roster.minors;
  // Roster rules: the minors caps, the affiliate rule, the rookie floor and ceiling, the starters each slot must have.
  const minorsCaps = minorsCapsText(mr);
  // Who fits, in the select's own words (W087 R13), with the career limits when stats count.
  const minorsLimits = mr.rule === "prospect" ? "" : `: under ${mr.abMax} career AB / ${mr.ipMax} IP`;
  const minorsText = `${MINORS_RULE_LABELS[mr.rule]}${minorsLimits}.${mr.affiliateCounts !== false ? " A player on a minor-league affiliate always fits." : " Being on an affiliate alone does not qualify."}${minorsCaps.length ? ` Caps: ${minorsCaps.join(", ")}.` : ""}${mr.autoGraduate ? " A player who graduates loses the spot." : ""}`;
  const minorsShort = `${MINORS_RULE_LABELS[mr.rule]}${mr.rule === "prospect" ? "" : `: under ${mr.abMax} AB / ${mr.ipMax} IP`}${mr.affiliateCounts === false ? ", affiliate alone does not count" : ""}${minorsCaps.length ? `, ${minorsCaps.join(", ")}` : ""}${mr.autoGraduate ? ", spot ends on graduation" : ""}`;
  const rk = rules.roster.rookies;
  const rookiesText = rk.min > 0 && rk.max > 0 ? `At least ${rk.min} and at most ${rk.max} rookies on the roster, every spot counted.` : rk.min > 0 ? `At least ${rk.min} rookie${rk.min === 1 ? "" : "s"} on the roster, every spot counted.` : rk.max > 0 ? `At most ${rk.max} rookie${rk.max === 1 ? "" : "s"} on the roster, every spot counted.` : "";
  const rookiesShort = rk.min > 0 && rk.max > 0 ? `${rk.min} to ${rk.max}` : rk.min > 0 ? `At least ${rk.min}` : rk.max > 0 ? `At most ${rk.max}` : "";
  const minActive = Object.entries(rules.roster.minActive).filter(([, v]) => v > 0);
  const minActiveText = minActive.map(([k, v]) => `${k} ${v}`).join(", ");
  const off = rules.roster.offseason;
  // With Enforce Cut-Down Day off the expanded size lasts until Opening Day.
  const offEnd = off.enforceCutDown ? "cut-down day" : "Opening Day";
  const offText = off.expandedMax > 0 ? `Up to ${off.expandedMax} from rollover to ${offEnd}, then back to ${inSeasonMax}.` : "Same size as in season.";
  const offShort = off.expandedMax > 0 ? `Up to ${off.expandedMax} until ${offEnd}` : "Same as in season";
  // Injury types: shown once the commissioner has saved the league's own list.
  const injuryText = Array.isArray(s.injuryTypes) ? injuryTypesOf(s).map((t) => (t.ilEligible ? `${t.label} (fits an IL spot)` : t.label)).join(", ") : "";
  // Custom roster columns: commissioner-only columns show to the commissioner alone.
  const columns = visibleColumns(normalizeRosterColumns(s.roster?.columns), input.isCommissioner);
  const columnsText = columns.map((c) => `${c.label}${c.visibility === "commissioner" ? " (commissioner only)" : c.managerEdit ? " (managers edit their own)" : ""}`).join(", ");
  // Player pool: a line only when the league is not all of MLB.
  const lp = resolvePool(s);
  const poolText = lp.mode === "all" ? null : `${poolLabel(lp)}. ${lp.mode === "custom" ? `${(poolTeams(lp) ?? []).join(", ")}. ` : ""}${crossLeagueSentence(lp)}`;
  const poolShortText = lp.mode === "all" ? null : poolLabel(lp);
  // Copies of each player: a row only when more than one team may roster the same player.
  const copies = resolveCopies(s);
  // Illegal-roster enforcement: what the league does about each kind of problem.
  const legalEnf = resolveLegalityEnforcement(s);
  // Only the problems this roster can have: no rule is printed for a minors, NA or taxi spot the league does not carry.
  const inPlay = enforcementInPlay(s);
  const enforced = enforcementLines(inPlay).filter((l) => l.mode !== "notify");
  // Reserve spot rule: stated on its own row whenever the league has a reserve spot.
  const reserveRule = reserveRuleText(s);
  const enforceText = enforced.length
    ? `${enforced.map((l) => `${l.label}: ${l.modeLabel.toLowerCase()}`).join("; ")}.${enforced.some((l) => l.mode === "points_penalty") ? ` The points penalty is ${legalEnf.penaltyPoints} points per day.` : ""} Everything else gets a notice.`
    : "The manager gets a notice. Nothing else happens.";
  const enforceShort = enforced.length ? enforced.map((l) => `${l.label}: ${l.modeLabel}`).join("; ") : "Notice only";
  // The hosted phone reads one plain sentence per mode instead (spec H4); `short` and `full` stay as they are.
  const enforcePlain = enforcementSentence(inPlay) ?? "Notice only";
  const illegalMoves = legalEnf.allowIllegal ? "Allowed; the enforcement above applies" : "Refused";
  const spot = (label: string, count: number, tone: RuleBookSlotTone): RuleBookSlot[] => (count > 0 ? [{ label, count, tone }] : []);
  return {
    key: "rosters", title: "Rosters", starters, hitters, bench, minors, il, il60, total: spots.all,
    enforcement: enforced.length ? [
      ...enforced.map((l) => row(l.label, l.modeLabel, l.mode === "points_penalty" ? `${ENFORCEMENT_HELP[l.mode]} The points penalty is ${legalEnf.penaltyPoints} points per day.` : ENFORCEMENT_HELP[l.mode])),
      row("Any Other Illegal Roster", "Notice only", "The manager gets a notice. Nothing else happens."),
    ] : [row(SETTINGS_HELP.illegalRosterMode.label, enforceShort, enforceText)],
    desc: spots.starters ? `${rosterSpotsLine(spots)}. ${spots.all} roster spots in all.${poolShortText ? ` ${poolShortText}.` : ""}` : "Roster spots are not set yet.",
    note: starters ? `${starters} start · ${bench} bench${minors ? ` · ${minors} minors` : ""}${il ? ` · ${il} IL` : ""}${poolShortText ? ` · ${poolShortText}` : ""}` : poolShortText ?? null,
    slots: starters > 0 ? [...lineupKeys.map((k): RuleBookSlot => ({ label: k, count: n(k), tone: isPitcherSlot(k) ? "pit" : "hit" })), ...spot("BN", bench, "bench"), ...spot("MiLB", minors, "minors"), ...spot("IL", il, "il"), ...spot("IL60", il60, "il"), ...spot("RES", resSpots, "bench")] : [],
    rows: rowsOf([
      il > 0 && { ...row("IL Spots", ilShort, ilText), brief: `${il}, ${IL_QUALIFIES_LABELS[rules.roster.il.qualifies].replace(/^Any/, "any")}` },
      il60 > 0 && row("60-Day IL Spots", `${il60}, for players on the MLB 60-day IL only`, `${il60}. ${SETTINGS_HELP.slotIl60.help}`),
      injuryText && row(SETTINGS_HELP.injuryTypes.label, injuryText, `The commissioner can tag a player: ${injuryText}.`),
      customText && row(SETTINGS_HELP.customSlots.label, customText, `Starting spots set by the commissioner: ${customText}.`),
      naSpots > 0 && row("NA Spots", `${naSpots}. ${naText.short}. They do not score`, `${naSpots} NA spot${naSpots === 1 ? "" : "s"}. ${naText.full}`),
      taxiSpots > 0 && row("Taxi Spots", `${taxiSpots}. ${taxiText}`, `${taxiSpots} taxi spot${taxiSpots === 1 ? "" : "s"}. ${taxiText}`),
      minors > 0 && { ...row("Minors Spots", minorsShort, minorsText), brief: `${minors}, ${mr.rule === "prospect" ? "prospect flag only" : `under ${mr.abMax} AB or ${mr.ipMax} IP`}` },
      minors > 0 && mr.locked && row(SETTINGS_HELP.minorsLocked.label, "Locked until he graduates", MINORS_LOCK_TEXT),
      resSpots > 0 && row(SETTINGS_HELP.slotReserve.label, `${resSpots}. Any player. They do not score`, `${resSpots} Reserve spot${resSpots === 1 ? "" : "s"}. ${SETTINGS_HELP.slotReserve.help}`),
      !isDefaultReserveRoster(reserveRoster) && row(SETTINGS_HELP.reserveRoster.label, reserveRosterText, `${reserveRosterText}. ${RESERVE_ROSTER_RULE}${benchIsReserve(reserveRoster) ? " The Active Roster is the lineup, and no lineup move or automatic lineup may put it over the Active Roster Cap." : ""}`),
      (il + il60 + minors + naSpots + taxiSpots) > 0 && { ...row(SETTINGS_HELP.reserveSpotRule.label, reserveRule.short, reserveRule.full), brief: "Must qualify to get in" },
      lineupsHidden(rules) && row(SETTINGS_HELP.lineupVisibility.label, LINEUP_VISIBILITY_LABELS.own, `${LINEUP_VISIBILITY_LABELS.own}. ${LINEUP_HIDDEN_TEXT}`),
      rookiesShort && row("Rookies", rookiesShort, rookiesText),
      rules.roster.mlbTeamMax > 0 && row(SETTINGS_HELP.mlbTeamMax.label, String(rules.roster.mlbTeamMax), `${mlbTeamMaxText(rules.roster.mlbTeamMax)}. Adds, claims, trades and draft picks past it are refused; a team a real MLB trade puts over keeps scoring and is flagged in the morning roster check.`),
      // The morning check flags a short lineup; nothing refuses it at the lock.
      minActive.length > 0 && row(SETTINGS_HELP.minStarters.label, minActiveText, `Each lineup should start ${minActive.map(([k, v]) => `${v} ${k}`).join(", ")} when it locks. A short lineup is flagged by the morning roster check, and Illegal Roster Enforcement says what follows.`),
      poolShortText && row("Player Pool", poolShortText, poolText ?? poolShortText),
      copies > 1 && row(SETTINGS_HELP.copiesOfPlayer.label, String(copies), `${copiesRuleText(copies)}.`),
      { ...row("Offseason Rosters", offShort, offText), ...(off.expandedMax > 0 ? {} : { brief: "Same size" }) },
      columnsText && row("Roster Columns", columnsText, `Team rosters carry extra columns: ${columnsText}.`),
      row(SETTINGS_HELP.twoWayPlayers.label, TWO_WAY_LABELS[rules.roster.twoWay], TWO_WAY_RULE_TEXT[rules.roster.twoWay]),
      { ...row(SETTINGS_HELP.illegalRosterMode.label, enforceShort, enforceText), plain: enforcePlain },
      row(SETTINGS_HELP.allowIllegalMoves.label, illegalMoves, legalEnf.allowIllegal ? "Allowed. The roster is checked each morning and the enforcement above applies." : "Refused at the time of the move."),
    ]),
  };
}

/** Salary cap and contracts: their own section, in the words the invite uses. */
function capSection({ s, teamName }: Ctx): RuleBookSection | null {
  const rows = capRuleRows(s, teamName);
  if (rows.length === 0) return null;
  return {
    key: "salary_cap", title: "Team Salary Cap", note: rows[0].value,
    desc: contractModeOn(s) ? "Every contract's salary this season counts against the cap. What the cap allows and what a cut costs." : "Every rostered player carries one salary for the season. How salaries are set and what the cap allows.",
    rows: rows.map((r) => row(r.label, r.value)),
  };
}

/** Every Transactions row in the order the tab lists them, each with the group it belongs to. */
function moveRows({ input, s, rules, cal, teamCount }: Ctx): { group: RuleBookMoveGroup; row: RuleBookRow }[] {
  const ws = resolveWaiverSettings(s, "dynasty");
  // Votes to Veto as the vote runs it: never more than the managers outside a two-team deal can cast.
  const stored = resolveReviewPolicy(s);
  const rp = stored.mode === "vote" && teamCount > 0 ? { ...stored, votesToVeto: Math.min(stored.votesToVeto, votesToVetoMax(teamCount)) } : stored;
  const t = s.trades ?? {};
  const claims = ws.mode !== "continual";
  const runText = claims ? `${runScheduleLine(ws)}${locksPerWindow(rules) && runsInLockedWeek(ws) ? ` ${lockedWeekRunText(ws)}` : ""}` : "";
  // A contract league bids against cap room and has no waiver budget (rules v2, Nov 17 2026).
  const byCapRoom = ws.mode === "faab" && bidLimitOf(s) === "cap_room";
  // Bids come out of cap room whichever of the league's systems bids, the waiver mode or the free agent system.
  const capRoomBids = usesFaab(ws) && bidLimitOf(s) === "cap_room";
  const minBidText = ws.minBid > 0 ? `$${ws.minBid} minimum bid` : "";
  const faabText = byCapRoom ? [CAP_ROOM_BIDS_TEXT, minBidText && `${minBidText}.`].filter(Boolean).join(" ") : ws.mode === "faab" ? `$${faabBudgetOf(s)} budget${minBidText ? `, ${minBidText}` : ""}.` : "";
  // WA4: a rolling league says a win drops the team to the bottom at once, inside a run too.
  const waiverText = [byCapRoom ? "" : WAIVER_MODE_LABELS[ws.mode] + ".", faabText, ws.mode === "rolling" ? ROLLING_RULE_TEXT : "", runText].filter(Boolean).join(" ");
  const waiverShort = byCapRoom ? CAP_ROOM_BIDS_SHORT : WAIVER_MODE_LABELS[ws.mode] + (ws.mode === "faab" ? `, $${faabBudgetOf(s)}` : "");
  const dropText = ws.postDropDays > 0 ? `${ws.postDropDays} day${ws.postDropDays === 1 ? "" : "s"} after a drop, then he is a free agent` : "A dropped player is a free agent at once";
  const dropShort = ws.postDropDays > 0 ? `${ws.postDropDays} day${ws.postDropDays === 1 ? "" : "s"} after a drop` : "None, free agent at once";
  const weeklyFa = locksPerWindow(rules);
  const faText = !claims ? `First come, first served${weeklyFa ? ", on the roster the following week" : ""}` : ws.freeAgents === "instant" ? `Add at once${weeklyFa ? ", on the roster the following week" : ws.addEffective === "next_day" ? ", on the roster tomorrow" : ""}` : "Claim at the run";
  const faShort = !claims ? "First come, first served" : ws.freeAgents === "instant" ? `Add at once${ws.addEffective === "next_day" ? ", on the roster tomorrow" : ""}` : "Claim at the run";
  // What the review does with an accepted trade, in the words the setup wizard and League Settings use.
  const tradeText = `${reviewModeName(rp)}. ${reviewPolicySummary(rp, { lockUnit: windowLockUnit(rules, s) })}`;
  const tradeShort = rp.mode === "vote" ? `${REVIEW_MODE_LABELS.vote}, ${rp.votesToVeto} veto${rp.votesToVeto === 1 ? " blocks" : "es block"} it` : rp.mode === "window" ? reviewModeName(rp) : rp.mode === "commissioner" ? `${REVIEW_MODE_LABELS.commissioner}, ${hoursText(rp.reviewHours)} to decide` : REVIEW_MODE_LABELS[rp.mode];
  const perSeason = Number(t.perSeasonLimit) > 0 ? String(t.perSeasonLimit) : "No limit";
  const perPair = Number(t.perPairLimit) > 0 ? String(t.perPairLimit) : null;
  // TR13: the hours and days the engine runs on, defaults included (offerExpiryHours, resolveTradeLimits).
  const expiry = hoursText(offerExpiryHours(s));
  // X08: a league that redrafts every season trades only its coming draft's picks, with swap rights the one condition.
  const pickLeague = { kind: input.league.kind, leagueType: input.league.leagueType, settings: s };
  const pickYears = futurePickSeasons(pickLeague);
  const conds = allowedConditionKinds(pickLeague).map(conditionInText);
  const condText = conds.length ? conds.join(", ") : "None";
  const reversalDays = resolveTradeLimits(s).reversalDays;
  const reversal = reversalDays > 0 ? `${reversalDays} day${reversalDays === 1 ? "" : "s"}` : "Flagged trades only";
  const reversalText = reversalDays > 0
    ? `For ${reversal} after a trade goes through, the commissioner can reverse it and any manager can flag it. After that, the commissioner can reverse a trade only if a manager flagged it in time.`
    : "The commissioner can reverse a trade only if a manager flagged it before it went through.";
  const limit = (label: string, n: number) => n > 0 && row(label, String(n));
  const tx = rules.transactions;
  const period = periodOf(s);
  const addsLabel = periodLimitLabel("addsPerWeek", period);
  const mondayWeek = period.kind === "weekly" && period.startDay === 1;
  // Season Status: from the season's end to Opening Day the league is in Offseason Mode, where
  // free agent adds are closed and trades open unless the commissioner switches them. The book says which mode it is in.
  const sm = resolveSeasonMode({ kind: input.league.kind, state: String(input.league.state ?? "in_season"), seasonYear: input.league.seasonYear, settings: { ...s, calendar: input.league.calendar ?? s.calendar } }, input.today);
  const modeName = (m: string) => (m === "season" ? "Season Mode" : "Offseason Mode");
  const addsClosedNow = !!sm && !sm.addsOpen;
  const reopenText = sm && !sm.offseasonTrades ? "trades reopen when Season Mode starts" : `trades reopen ${fmtShort(tradesReopenOn(cal))}`;
  const under = (group: RuleBookMoveGroup, r: RuleBookRow | false | null | undefined | "" | 0) => (r ? [{ group, row: r }] : []);
  return [
    under("offseason", sm && { brief: modeName(sm.mode), ...row(SETTINGS_HELP.seasonMode.label, `${modeName(sm.mode)}${sm.changesOn ? ` until ${fmtShort(sm.changesOn)}` : ""}`, `${modeName(sm.mode)}${sm.changesOn ? ` until ${fmtLong(sm.changesOn)}` : ""}. ${sm.mode === "season" ? "Every roster rule applies." : "Roster rules are paused."}`) }),
    under("offseason", sm && row(SETTINGS_HELP.offseasonAdds.label, sm.offseasonAdds ? "Open" : "Closed", sm.offseasonAdds ? "Teams can add free agents and make waiver claims in Offseason Mode." : "Nobody adds free agents or makes waiver claims in Offseason Mode. Drafts still fill rosters.")),
    under("offseason", sm && row(SETTINGS_HELP.offseasonTrades.label, sm.offseasonTrades ? "Open" : "Closed", sm.offseasonTrades ? "Teams can trade in Offseason Mode. Roster limits do not apply to the deal." : "Nobody trades in Offseason Mode.")),
    under("waivers", row(SETTINGS_HELP.waiverMode.label, waiverShort, waiverText)),
    under("waivers", usesFaab(ws) && row(capRoomBids ? "Waiver Bids" : "FAAB Bids", faabBidShort(ws.minBid), faabBidRuleText(ws.minBid))),
    under("waivers", usesFaab(ws) && row(capRoomBids ? "Bid Ties" : "FAAB Ties", bidTieShort(ws.bidTieBreak, capRoomBids), bidTieText(ws.bidTieBreak, capRoomBids))),
    under("waivers", usesFaab(ws) && ws.winnerPays !== "bid" && row(SETTINGS_HELP.waiverWinnerPays.label, WAIVER_WINNER_PAYS_LABELS[ws.winnerPays], winnerPaysText(ws.winnerPays, capRoomBids))),
    under("waivers", usesFaab(ws) && ws.groupOrder !== "bid" && row(SETTINGS_HELP.claimGroupOrder.label, GROUP_ORDER_LABELS[ws.groupOrder], groupOrderText(ws.groupOrder))),
    under("waivers", faabByFinishApplies(s, input.league.kind) && row(SETTINGS_HELP.faabByFinish.label, faabByFinishPreview(resolveFaabByFinish(s), teamCount, faabBudgetOf(s)) ?? "", faabByFinishRuleText(s, teamCount) ?? "")),
    under("waivers", { ...row(SETTINGS_HELP.postDropDays.label, dropShort, dropText), brief: ws.postDropDays > 0 ? `${ws.postDropDays} day${ws.postDropDays === 1 ? "" : "s"}` : "None" }),
    under("adds", { ...row(SETTINGS_HELP.playersNotOnWaivers.label, faShort, faText), ...(addsClosedNow ? { tail: { short: " · closed in the offseason", full: " · closed in Offseason Mode" } } : {}) }),
    under("adds", splitSystems(ws) && row(SETTINGS_HELP.freeAgentSystem.label, WAIVER_MODE_LABELS[claimSystemOf(ws, "free_agents")] + (claimSystemOf(ws, "free_agents") === "faab" && bidLimitOf(s) !== "cap_room" ? `, $${faabBudgetOf(s)}` : ""), `Claims on free agents go by this system. Players on waivers go by the waiver mode, and each run decides them first.${claimSystemOf(ws, "free_agents") === "rolling" ? ` ${ROLLING_RULE_TEXT}` : ""}`)),
    under("adds", openPickupsOn(ws) && row(SETTINGS_HELP.openPickups.label, `After the ${DAY_SHORT[ws.openAfterRunDay]} run`, openPickupsRuleText(ws) ?? "")),
    under("waivers", ws.pendingVisibleTo !== "own" && row(SETTINGS_HELP.pendingClaimsVisibleTo.label, PENDING_CLAIM_VIEWER_LABELS[ws.pendingVisibleTo])),
    under("waivers", highBidsShown(ws) && row(SETTINGS_HELP.showHighBids.label, "On", "Every manager sees the highest pending bid on a player and the team that made it.")),
    under("adds", ws.blockInjured !== "off" && row(SETTINGS_HELP.blockInjuredClaims.label, INJURED_CLAIM_BLOCK_LABELS[ws.blockInjured])),
    under("adds", ws.blockMinors !== "off" && row(SETTINGS_HELP.blockMinorClaims.label, MINORS_CLAIM_BLOCK_LABELS[ws.blockMinors], ws.blockMinors === "eligible" ? "A player who fits this league's Minors spot cannot be added or claimed, a called-up rookie included." : "A player in the minor leagues right now cannot be added or claimed.")),
    under("waivers", ws.preventChurn && ws.postDropDays > 0 && row(SETTINGS_HELP.preventWaiverChurn.label, "On", "A player added or claimed and then dropped in the same scoring period skips the post-drop hold.")),
    under("adds", ws.requireDrop && row(SETTINGS_HELP.forceDropWithClaim.label, "On", "Every add or claim names a player to drop, even with an open roster spot.")),
    under("adds", ws.requireAdd && row(SETTINGS_HELP.forceClaimWithDrop.label, "On", ws.requireDrop ? "Every move is a one-for-one swap, so roster sizes stay put. A team can drop alone only when adds are closed or its roster needs fixing." : "A drop comes with an add or a claim, unless adds are closed or the team's roster needs fixing.")),
    // The per-period limits are named for the league's scoring period: "Adds per Day".
    under("adds", tx.weeklyLimit > 0 ? { ...row(addsLabel, String(tx.weeklyLimit)), ...(mondayWeek ? { tail: { full: " · Monday to Sunday" } } : {}) } : row(addsLabel, "No limit")),
    under("adds", row("Adds per Season", tx.seasonLimit > 0 ? String(tx.seasonLimit) : "No limit")),
    under("adds", tradeAddsOn(s) && row(SETTINGS_HELP.tradeAdds.label, "On", "A trade can carry some of a team's adds for this season or next.")),
    under("adds", limit(periodLimitLabel("faAddsPerWeek", period), tx.faWeeklyLimit)),
    under("adds", limit(SETTINGS_HELP.faAddsPerSeason.label, tx.faSeasonLimit)),
    under("waivers", limit(periodLimitLabel("claimsPerWeek", period), tx.claimWeeklyLimit)),
    under("waivers", limit(SETTINGS_HELP.claimsPerSeason.label, tx.claimSeasonLimit)),
    under("trades", row(SETTINGS_HELP.tradeReview.label, tradeShort, tradeText)),
    under("trades", row(SETTINGS_HELP.offerExpiry.label, expiry)),
    under("trades", row(SETTINGS_HELP.tradesPerSeason.label, perSeason)),
    under("trades", perPair && row(SETTINGS_HELP.tradesPerPair.label, perPair)),
    under("trades", row(SETTINGS_HELP.reversalWindow.label, reversal, reversalText)),
    under("trades", { ...row(SETTINGS_HELP.pickHorizon.label, pickYears > 0 ? `${pickYears} season${pickYears === 1 ? "" : "s"} ahead` : "Coming draft only"), ...(pickYears > 0 ? { brief: `${pickYears} ahead` } : {}) }),
    under("trades", { ...row(SETTINGS_HELP.pickConditions.label, condText.charAt(0).toUpperCase() + condText.slice(1)), ...(conds.length > 1 ? { brief: `${conds.length} kinds` } : {}) }),
    under("trades", { ...row("Trade Deadline", fmtShort(cal.tradeDeadline), fmtLong(cal.tradeDeadline)), tail: { short: ` · ${reopenText}`, full: ` · ${reopenText}` } }),
  ].flat();
}

function transactionsSection(ctx: Ctx): RuleBookTransactions {
  const { input, s, cal } = ctx;
  const { visibility } = input.league;
  // Best ball leagues: draft and hold, so there are no waiver or trade rules to list.
  const draftAndHold = bestBallLeagueOn(s);
  const capsText = bestBallCapsText(s);
  const openJoin = s.membership?.openJoin !== false;
  const moves = draftAndHold ? [] : moveRows(ctx);
  const rollover = resolveContractAutomation(s).autoRollover && row(SETTINGS_HELP.autoRollover.label, `Automatic, ${fmtShort(cal.rollover)}`, `The league rolls over to next season on its own on ${fmtLong(cal.rollover)}.`);
  const other = rowsOf([
    visibility !== "sample" && row("League Visibility", !openJoin ? `${visibility === "public" ? "Public" : "Private"}, claim link only` : visibility === "public" ? "Public" : "Private, invite link only", visibilityLine(visibility as any, openJoin)),
    // Multiple teams per manager and the scheduled rollover, only when on.
    multiTeamOn(s) && row(SETTINGS_HELP.multiTeamManagers.label, "On", MULTI_TEAM_TEXT),
  ]);
  const byGroup = (key: RuleBookMoveGroup) => rowsOf([...moves.filter((m) => m.group === key).map((m) => m.row), key === "offseason" && !draftAndHold && rollover]);
  return {
    key: "transactions", title: "Transactions", note: null, desc: draftAndHold ? "Draft and hold." : "Waivers and trades.",
    rows: rowsOf([
      ...(draftAndHold ? [row("Moves", bestBallRulesLine(s)), capsText && row("Draft Caps", capsText.short, capsText.full)] : moves.map((m) => m.row)),
      ...other, rollover,
    ]),
    groups: MOVE_GROUPS.map((g) => ({ ...g, rows: byGroup(g.key) })).filter((g) => g.rows.length > 0),
    other,
  };
}

function playoffsSection({ s, rules, cal, teamCount, guillotine }: Ctx): RuleBookSection {
  const scoring = s.scoring ?? {};
  const p = s.playoffs ?? {};
  const pTeams = Number(p.teams) || 0;
  // WP9 (D3): a roto or points season ends on the final standings; a bracket saved there never plays.
  const bracketFormat = playoffsAllowed(scoring.format);
  const hasPlayoffs = bracketPlayed(scoring.format, pTeams);
  const rounds = hasPlayoffs ? Math.ceil(Math.log2(pTeams)) : 0;
  const byes = hasPlayoffs ? Math.pow(2, rounds) - pTeams : 0;
  const roundLine = roundWeeksLine({ ...p, teams: pTeams });
  // A tied playoff matchup: what the league's list says, or today's rule with none set.
  const playoffTbs = playoffTiebreakersOf(s);
  const playoffTbText = playoffTbs.length ? `${matchupTiebreakerOrder(playoffTbs, String(scoring.format ?? "roto_5x5"), true)}, then the higher seed wins` : "Higher seed wins";
  const divisions = h2hStandingsApply(scoring.format) ? resolveDivisions(s) : null;
  // X03: the side brackets the engine plays, the same owner the bracket header and rulesSummary read.
  const played = effectiveSideOptions(p, { teamCount: teamCount || undefined, divisions: divisions?.names.length ?? 0 });
  return {
    key: "playoffs", title: "Playoffs",
    desc: hasPlayoffs ? `${pTeams} of ${teamCount || pTeams} teams. ${rounds} round${rounds === 1 ? "" : "s"}, ${roundLine}, ${fmtShort(cal.playoffsStart)} to ${fmtShort(cal.seasonEnd)}.` : bracketFormat ? "None. The season standings decide the champion." : `None. ${finalStandingsLine(scoring.format, guillotine)}`,
    note: hasPlayoffs ? `${fmtShort(cal.playoffsStart)} to ${fmtShort(cal.seasonEnd)}` : "None",
    rows: rowsOf([
      ...(hasPlayoffs ? [
        row(SETTINGS_HELP.playoffTeams.label, `${pTeams} of ${teamCount || pTeams}${byes > 0 ? `, top ${byes} seed${byes === 1 ? " gets" : "s get"} a bye` : ""}`, `${pTeams} of ${teamCount || pTeams}${byes > 0 ? `. The top ${byes} seed${byes === 1 ? " skips" : "s skip"} the first round.` : ""}`),
        // A round longer than a week locks week by week in a weekly league.
        row("Playoff Rounds", `${rounds}, ${roundLine}`, `${rounds}, ${roundLine}${longRoundLockLine(rules, s) ? `. ${longRoundLockLine(rules, s)}` : ""}`),
        divisions ? row(SETTINGS_HELP.divisionWinnersFirst.label, p.divisionWinnersFirst ? "Yes, then record" : "No, by record") : row("Seeding", "By record"),
        row(SETTINGS_HELP.reseedEachRound.label, p.reseed ? "Yes, each round" : "No", p.reseed ? "Yes, the best seed left plays the worst each round" : "No, the bracket is fixed"),
        row("Playoff Tie-Breaker", playoffTbText),
        row(SETTINGS_HELP.consolationBracket.label, played.consolation ? "Yes" : "No"),
        row("Toilet Bowl", played.toiletBowl ? TOILET_BOWL_RULE[toiletBowlFormatOf(p)].short : "No", played.toiletBowl ? TOILET_BOWL_RULE[toiletBowlFormatOf(p)].full : "No"),
        row(SETTINGS_HELP.placementGames.label, played.placement === "third" ? "Third-place game" : played.placement === "all" ? "Every place" : "None", played.placement === "third" ? "Third-place game" : played.placement === "all" ? "Every place. Every loser plays on for a final place: 3rd, 5th, 7th and on." : "None"),
        // Dec 5 2026: a league that orders its yearly drafts from the brackets says so beside them.
        draftOrderBasisOf(s) === "brackets" && row(SETTINGS_HELP.draftOrderBasis.label, DRAFT_ORDER_BASIS_LABELS.brackets, `${DRAFT_ORDER_BASIS_LABELS.brackets}. The teams that miss the playoffs pick first by their toilet bowl places, then the playoff teams, the champion last; until the brackets finish, reverse standings.`),
      ] : [row("Champion", bracketFormat ? "The team on top of the season standings" : `The team on top of the final standings on ${fmtShort(cal.seasonEnd)}`)]),
      divisions && row("Divisions", divisions.names.join(", ")),
      opponentsPerPeriodOf(s) > 1 && row(SETTINGS_HELP.opponentsPerPeriod.label, String(opponentsPerPeriodOf(s)), `${opponentsPerPeriodOf(s)}. One set of stats is scored against each opponent, and each game is its own result.`),
    ]),
  };
}

/** Keepers (keeper customization, Sep 26 2026): the count and the rule in the words the invite page uses. */
function keepersSection({ input, s, cal, teamCount }: Ctx): RuleBookSection | null {
  // A contract league: its contracts decide who stays, so the section is its contract rules.
  if (contractModeOn(s)) {
    const lines = contractRuleSentences(s, teamCount);
    const c = resolveContracts(s);
    return {
      key: "keepers", title: "Contracts", note: c.maxYears === 1 ? "1-year deals" : `Up to ${c.maxYears} years`, desc: lines[0] ?? "",
      rows: rowsOf([
        row("Longest Contract", c.maxYears === 1 ? "1 year" : `${c.maxYears} years`),
        // The kept model's own knobs: how a floating salary rises, a locked one's raise, the slots.
        keptModel(s) && row("Floating Raise", keptFloatShareLabel(c.floatSharePct), "At each rollover a floating salary rises by this share of what he out-earned it by, rounded up, and never goes down."),
        keptModel(s) && row("Yearly Raise", keptStaticRaiseLabel(c.staticRaisePct), "What a locked contract's salary rises by every season, whatever he earns."),
        keptModel(s) && row("Contract Slots per Team", keptSlotWords(s, teamCount)),
        row(keptModel(s) ? "Cutting a Locked Player" : "Cut Penalty", `${c.cutPenaltyPct}% of his salary for each season left`),
        row(FA_AUCTION_SETTING.label, faAuctionModeLabel(s)),
        lines.length > 1 && row("Also", lines.slice(1).join(" ")),
      ]),
    };
  }
  const keeperCount = Number(s.keepers?.count ?? 0);
  // A dynasty salary league keeps every player and runs a release deadline with the yearly raises.
  if (!(keeperCount > 0) && keeperCutKind({ kind: input.league.kind, leagueType: input.league.leagueType, settings: s }) === "releases") {
    const raises = keeperRuleSentences(s).filter((x) => x !== "Kept players carry over at no cost.");
    return {
      key: "keepers", title: "Keepers", note: "Every player stays",
      desc: `Every player stays at his new salary unless his team releases him by ${fmtShort(cal.keeperDeadline)}.`,
      rows: rowsOf([
        row("Who Stays", "Every player, unless released", "Every rostered player stays at his new salary unless his team releases him by the Release Deadline. Releases are made on My Team."),
        row(SETTINGS_HELP.releaseDeadline.label, fmtShort(cal.keeperDeadline), fmtLong(cal.keeperDeadline)),
        row("Salary Raises", raises[0] ?? "Kept salaries stay the same."),
        raises.length > 1 && row("Also", raises.slice(1).join(" ")),
      ]),
    };
  }
  if (!(keeperCount > 0)) return null;
  const sentences = keeperRuleSentences(s);
  return {
    key: "keepers", title: "Keepers", note: `${keeperCount} per team`,
    desc: `${keeperCountLine(s)}. Declared by ${fmtShort(cal.keeperDeadline)}, or by the start of the draft if that comes first; the rest become free agents.`,
    rows: rowsOf([
      row("Keepers per Team", keeperCountLine(s)),
      row("Keeper Deadline", fmtShort(cal.keeperDeadline), fmtLong(cal.keeperDeadline)),
      row("Keeper Cost", sentences[0] ?? "Kept players carry over at no cost."),
      sentences.length > 1 && row("Also", sentences.slice(1).join(" ")),
    ]),
  };
}

/** The next draft's options: linear order, clock by round, days off, reserve draft, sealed bids. */
function draftSection({ input }: Ctx): RuleBookSection | null {
  const d = input.draft;
  const r = d?.row;
  const rows = d && r ? draftRuleRows({ type: r.type ?? d.type, format: d.format ?? "snake", rounds: r.rounds, thirdRoundReversal: r.thirdRoundReversal, pickClockSeconds: r.pickClockSeconds, options: r.poolFilter?.options ?? null, mlbOnly: r.poolFilter?.mlbOnly === true, bidding: d.bidding ?? null, commissionerSet: isSeasonKind(input.league.kind) && !isPublicRoom(input.league.settings) }) : [];
  if (!d || rows.length === 0) return null;
  return {
    key: "draft", title: "Draft", note: d.format === "auction" ? "Auction" : null,
    desc: `The ${d.status === "active" || d.status === "paused" ? "current" : "next"} draft runs on these rules.`,
    rows: rows.map((x) => row(x.label, x.value)),
  };
}

/** Dues and prizes: the money the league plays for. */
function duesSection({ s, teamName }: Ctx): RuleBookSection | null {
  const sctx = scoringContext(s.scoring ?? {});
  const duesAmt = Number(s.dues?.amount ?? 0);
  const duesTeams = perTeamDues(s);
  const prizes = resolvePrizes(s);
  // The section is Dues and Payouts (W087 M1), so it lists the payouts the pot pays where the league has dues.
  const payoutText = duesAmt > 0 || duesTeams.length > 0 ? payoutsLine(resolvePayouts(s)) : "";
  if (!(duesAmt > 0 || duesTeams.length > 0 || prizes.length > 0)) return null;
  return {
    key: "dues", title: "Dues and Payouts", note: duesAmt > 0 ? `${fmtMoney(duesAmt)} per team` : null,
    desc: [duesAmt > 0 ? `${fmtMoney(duesAmt)} per team.` : duesTeams.length ? "Dues set team by team." : "", prizes.length ? `${prizes.length} prize${prizes.length === 1 ? "" : "s"}.` : ""].filter(Boolean).join(" "),
    rows: rowsOf([
      duesAmt > 0 && { ...row(SETTINGS_HELP.duesPerTeam.label, `${fmtMoney(duesAmt)} per team${s.dues?.note ? `. ${String(s.dues.note)}` : ""}${duesHeldRule(s) ? `. ${duesHeldRule(s)}.` : ""}`), brief: fmtMoney(duesAmt) },
      payoutText && row(PAYOUTS_LABEL, payoutText.charAt(0).toUpperCase() + payoutText.slice(1)),
      duesTeams.length > 0 && row("Team Amounts", duesTeams.map(([id, amt]) => `${teamName(id)} ${fmtMoney(amt)}`).join(", ")),
      ...prizes.map((p) => { const t = prizeText(p, sctx); return row(p.name, `${t.amount}. ${t.who}.`); }),
    ]),
  };
}

/** The app's first card: rows of the sections below, so no rule is stated twice. */
function leagueSection(b: Omit<RuleBook, "league" | "phase" | "keyDates">, teamCount: number, period: PeriodSettings): RuleBookSection {
  const from = (label: string, as: string = label) => { const r = b.transactions.rows.find((x) => x.label === label); return r && { ...r, label: as }; };
  return {
    key: "league", title: "League Rules", desc: "", note: null,
    rows: rowsOf([
      row("Format", b.scoring.note ?? ""),
      row("Teams", String(teamCount)),
      from("Moves"),
      // A weekly league's add limit reads Weekly Moves here; another period's keeps its own name ("Adds per Day").
      from(periodLimitLabel("addsPerWeek", period), period.kind === "weekly" ? "Weekly Moves" : undefined),
      from(SETTINGS_HELP.waiverMode.label, "Waivers"),
      from(SETTINGS_HELP.tradeReview.label, "Trade Review"),
      from("Trade Deadline"),
      row("Playoffs", b.playoffs.note ?? "", b.playoffs.desc),
      b.dues?.note && row("Dues", b.dues.note),
    ]),
  };
}

/** The whole book for one reader. Only the viewer's commissioner seat changes a word. */
export function ruleBook(input: RuleBookInput): RuleBook {
  const { league, today } = input;
  const franchises = Array.isArray(input.franchises) ? input.franchises : [];
  const s = league.settings ?? {};
  const uses = keyDateUses(league);
  const cal = resolveCalendar(league.calendar, league.seasonYear, "season", calendarOptsOf(uses));
  const ctx: Ctx = {
    input, s, cal, rules: resolveRules(s.rules), teamCount: franchises.length, guillotine: guillotineOn(s),
    teamName: (id) => franchises.find((f) => f.id === id)?.name ?? "A team",
  };
  const sections = {
    scoring: scoringSection(ctx), rosters: rostersSection(ctx), cap: capSection(ctx), transactions: transactionsSection(ctx),
    playoffs: playoffsSection(ctx), keepers: keepersSection(ctx), draft: draftSection(ctx), dues: duesSection(ctx),
  };
  return { phase: PHASE_LABELS[phaseOn(cal, today)], keyDates: keyDates(cal, today, uses), league: leagueSection(sections, ctx.teamCount, periodOf(s)), ...sections };
}

// ── The numbers behind the rules (the app's GET /rules/numbers, Nov 16 2026) ──────────────────────────────────────────

/** A team's starts and innings counted so far against the league's caps, and how much room is left. */
export interface CapUsage { starts: number; outs: number; startsLeft: number | null; outsLeft: number | null; line: string }

/** One team's counted starts and outs against the starts and innings caps (capPitching counts both): "3 of 7 starts, 41.2 of 1,250 innings". */
export function capUsage(rules: Pick<LeagueRules, "startsMax" | "ipMax">, starts: number, outs: number): CapUsage {
  const outsCap = rules.ipMax > 0 ? Math.round(rules.ipMax * 3) : 0;
  const parts = [
    rules.startsMax > 0 ? `${starts} of ${rules.startsMax} start${rules.startsMax === 1 ? "" : "s"}` : null,
    outsCap > 0 ? `${fmtIp(outs / 3)} of ${rules.ipMax.toLocaleString("en-US")} innings` : null,
  ].filter(Boolean);
  return {
    starts, outs,
    startsLeft: rules.startsMax > 0 ? Math.max(0, rules.startsMax - starts) : null,
    outsLeft: outsCap > 0 ? Math.max(0, outsCap - outs) : null,
    line: parts.join(", "),
  };
}

/**
 * The numbers behind the rules the apps show but never edit (League Feature Map WV10, RP8, RP10, SC11, RP11, RP6, MS5):
 * FAAB bids and ties, the starts and innings caps, copies of each player, bonus scoring, minimum starters, roster spots
 * and limits, and the playoff format. Each line is the rule book's own sentence for it, so the Rules tab and this agree
 * word for word. Pure; a team's use of the caps is the server's read (capUsage over the counted totals).
 */
export function ruleNumbers(input: RuleBookInput, book: RuleBook = ruleBook(input)) {
  const s = input.league.settings ?? {};
  const rules = resolveRules(s.rules);
  const ws = resolveWaiverSettings(s, "dynasty");
  const faab = usesFaab(ws);
  const byCapRoom = faab && bidLimitOf(s) === "cap_room";
  const full = (sec: RuleBookSection | null, label: string) => sec?.rows.find((r) => r.label === label)?.full ?? null;
  const guillotine = guillotineOn(s);
  const copies = resolveCopies(s);
  const bonus = bonusStatsOf(s.scoring ?? {});
  const minActive = Object.entries(rules.roster.minActive).filter(([, v]) => v > 0).map(([spot, count]) => ({ spot, count }));
  const spots = rosterSpotTotals(s);
  const p = s.playoffs ?? {};
  const pTeams = Number(p.teams) || 0;
  const hasPlayoffs = bracketPlayed(s.scoring?.format, pTeams);
  const rounds = hasPlayoffs ? Math.ceil(Math.log2(pTeams)) : 0;
  const divisions = h2hStandingsApply(s.scoring?.format) ? resolveDivisions(s) : null;
  const played = effectiveSideOptions(p, { teamCount: (input.franchises ?? []).length || undefined, divisions: divisions?.names.length ?? 0 });
  const cal = resolveCalendar(input.league.calendar, input.league.seasonYear, "season");
  return {
    faab: {
      // A contract league bids blind against cap room (rules v2): bids are on, and there is no budget to print.
      on: faab, budget: faab && !byCapRoom ? faabBudgetOf(s) : null, minBid: faab ? ws.minBid : null, zeroBids: faab && ws.minBid <= 0,
      tiebreak: faab ? bidTieOrder(ws.bidTieBreak, byCapRoom) : [],
      // Winning Bid Pays and what a bid is paid from; null where the league does not bid.
      winnerPays: faab ? ws.winnerPays : null, bidLimit: faab ? bidLimitOf(s) : null,
      lines: faab ? [full(book.transactions, SETTINGS_HELP.waiverMode.label), faabBidRuleText(ws.minBid), ws.winnerPays !== "bid" ? winnerPaysText(ws.winnerPays, byCapRoom) : null, bidTieText(ws.bidTieBreak, byCapRoom), ws.groupOrder !== "bid" ? groupOrderText(ws.groupOrder) : null, full(book.transactions, SETTINGS_HELP.faabByFinish.label)].filter((x): x is string => !!x) : [],
    },
    caps: {
      window: capWindowOf(s.scoring?.format, guillotine), startsMax: Math.max(0, rules.startsMax), inningsMax: Math.max(0, rules.ipMax),
      line: rules.startsMax > 0 || rules.ipMax > 0 ? full(book.scoring, "Scoring Caps") : null,
    },
    copies: { copies, line: `${copiesRuleText(copies)}.` },
    bonus: { stats: bonus, line: bonusRuleText(bonus) },
    minStarters: { spots: minActive, line: full(book.rosters, SETTINGS_HELP.minStarters.label) },
    roster: {
      starters: spots.starters, bench: spots.bench, minors: spots.minors, il: spots.il, il60: spots.il60, na: spots.na, taxi: spots.taxi, total: spots.all, reserve: spots.reserve ?? 0,
      mlbTeamMax: Math.max(0, rules.roster.mlbTeamMax), rookiesMin: Math.max(0, rules.roster.rookies.min), rookiesMax: Math.max(0, rules.roster.rookies.max),
      line: book.rosters.desc,
    },
    playoffs: {
      on: hasPlayoffs, teams: hasPlayoffs ? pTeams : 0, byes: hasPlayoffs ? Math.pow(2, rounds) - pTeams : 0, rounds,
      reseed: hasPlayoffs && !!p.reseed, consolation: hasPlayoffs && played.consolation, toiletBowl: hasPlayoffs && played.toiletBowl,
      placement: hasPlayoffs ? played.placement : "none",
      startsOn: hasPlayoffs ? cal.playoffsStart : null, endsOn: hasPlayoffs ? cal.seasonEnd : null,
      line: book.playoffs.desc,
    },
  };
}
