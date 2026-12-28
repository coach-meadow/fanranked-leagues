/**
 * Season rollover (dynasty build plan 4.4). The commissioner rolls the
 * league into next season in one step:
 *   archive   final standings and awards (hosted_season_archive, 0068)
 *   keepers   keeper leagues release nobody here (the keeper cut does, after
 *             declarations, and takes the one keeper raise); flags reset
 *   redraft   a redraft league with no keepers releases every rostered player,
 *             so next season's draft starts from empty rosters
 *             (rolloverRosterRule in shared/hosted/keeperRules.ts decides)
 *   contracts a contract league's deals count down a year, the ones that ran out are held for the Decision Window,
 *             and a salary a player out-earned rises (rules v2, Nov 17 2026: the escalator in contractMode.ts)
 *   picks     last season's picks close; the coming draft's picks go on the board, and the later seasons'
 *             a league that keeps its rosters trades (rolloverPickSeasons; X08)
 *   calendar  every saved date moves a year; playoff seeds and champion clear
 *   faab      Extra FAAB by Finish: next season's FAAB plus what each team's finish earned (faabByFinish.ts)
 *   dues      next season's dues open at the amount given
 *   state     in season -> offseason -> predraft with the year advanced
 */
import { keeperRules, keeperProblem, rolloverRosterRule, type RolloverRosterRule } from "@shared/hosted/keeperRules";
import { clockNow } from "../lib/clock";
import { seasonMovesByTeam } from "./seasonMoves";
import { withRollover, withRolloverUndone } from "@shared/hosted/seasonHistory";
import { rosterStatusFor, type RosterStatus } from "./rosterStatus";
import { and, asc, eq, gt, gte, inArray, isNull, isNotNull, ne, lt, lte, desc, sql } from "drizzle-orm";
import { hostedTransactions } from "../../shared/models/hostedTransactions";
import { hostedLeagues, hostedFranchises, hostedDrafts, hostedDraftPicks, hostedLeagueAudit, type HostedLeague } from "../../shared/models/hostedLeagues";
import { hostedRosters, hostedContracts, hostedCapLedger, type HostedRosterRow } from "../../shared/models/hostedRosters";
import { hostedSeasonArchive, SEASON_ARCHIVE_TABLE } from "../../shared/models/hostedSeasonArchive";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import type { CloseLeaders, HistoryRow } from "./fun/commish";
import { tableExists } from "./schemaProbe";
import { transitionLeagueState, seasonStandings, seasonStandingsRows, matchupColumns, stampMatchupSeason, type SeasonStandingsResult } from "./seasonEngine";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import { rankedFranchiseIds, standingsBasis, type StandingsBasis } from "./draftOrder";
import { loadContracts, loadLedger, bookLuxuryTax, contractsV2On } from "./contracts";
import { hostedContractsV2 } from "../../shared/models/hostedContractsV2";
import { contractRolloverFor, contractRolloverPlanFor, type ContractRolloverRead } from "./contractMode";
import { recordContractEvents, forgetRolloverHistory } from "./contractHistory";
import { contractModeOn, contractRolloverLine, rolloverRaisesCount, rolloverRaisedWords, resolveContracts } from "@shared/hosted/contractMode";
import { keptModel, luxuryTaxBookedOf } from "@shared/hosted/keeperSalaryCap";
import { earnedDollarsFor } from "./playerValues";
import { ROLLOVER_UNDO_MS, rolloverUndoneNote, rolloverUndoneChat } from "@shared/hosted/rolloverCopy";
import { recordRelease } from "./rosterHistory";
import { recordTransaction, playerNamesFor } from "./transactions";
import { prospectMarksFor } from "./prospectMarks";
import { isMinorsSlot } from "@shared/hosted/rosterSlots";
import { generatePicks } from "./picks";
import { futurePickRounds, rolloverPickSeasons } from "@shared/hosted/trades";
import { resolveConditions } from "./pickConditions";
import { openDuesSeason, duesConfigured } from "./duesImport";
import { duesCollection, type DuesCollection } from "../../shared/hosted/duesCollection";
import { resetPrizesForNextSeason } from "@shared/hosted/prizes";
import { historyRowsBySeason, seasonDetail } from "./seasonHistoryRead";
import { archivedDetailKinds, archivedPodium, reigningChampion, matchupsFromFinals, playoffFieldOf, seasonSource, standingsFromArchive, type ArchiveLine, type ArchivedSeasonRow, type PastFinal, type SeasonFinal, type StoredResult } from "@shared/hosted/archivedSeason";
import { seasonFinishes } from "@shared/hosted/franchiseHistory";
import { titleCounts, type TitleCount } from "@shared/hosted/recordBook";
import { NO_SEASON_STATES } from "@shared/hosted/seasonView";
import type { HistorySeasonRow } from "@shared/hosted/historyParts";
import type { HistoryDraft, HistoryKind, HistoryMatchups, HistoryRosters, HistoryStandings, HistoryTransactions } from "@shared/hosted/historyShapes";
import { setKeepers } from "./rosterEngine";
import { rollLedgerForward, playerCostsFor } from "./keeperLedger";
import { keeperSetProblemFor, carriedIntoRelease } from "./keeperCuts";
import { outlooksFor } from "./keeperOutlook";
import { keeperSheetValue, keeperSheetNote, underWaterLine } from "@shared/hosted/keeperOutlook";
import { keepersDeclared, keepersSaved, resolveKeeperSettings, keeperCutKind } from "@shared/hosted/keeperCost";
import { postSystemMessage } from "./fun/onboarding";
import { notifySeasonRolledOver } from "./notifyEvents";
import { hostedCapConfig, buildCapSheet, capTotalFor } from "@shared/hosted/contracts";
import { resolveEnforcement, luxuryTaxBookedLine } from "@shared/hosted/capEnforcement";
import { bumpLeague } from "./leagueReadCache";
import { draftedBeforeKeepers, resolveCalendar, keyDates, seasonFrame, DECISION_WINDOW_DAYS, type LeagueCalendar } from "@shared/hosted/calendar";
import { guillotineProblem, guillotineFacts, guillotineForNewSeason } from "@shared/hosted/guillotine";
import { etDate, etEndOfDayMs, shiftIsoDay } from "@shared/hosted/etTime";
import { applySeasonPlan, planForSeason } from "@shared/hosted/seasonPlan";
import { resolvePool, checkPool } from "./poolGate";
import { resolveContractAutomation } from "@shared/hosted/contractAutomation";
import { ARCHIVED_LEAGUE_STATE, seasonAwardsFrom, type SeasonAwardFacts } from "@shared/hosted/seasonAwards";
import { divisionNameOf, finishOrder, resolveDivisions } from "@shared/hosted/standings";
import { awardsWithPodium, historyRowsAdjusted, podiumOverrideFor, standingsWithPodium, teamAdjustmentsFor, withPodiumDecision, type PodiumOverride } from "@shared/hosted/commishOverrides";
import { houseTeamsOf } from "@shared/hosted/publicRooms";
import { rolloverEarlyReason } from "@shared/hosted/seasonOver";
import { roomStartupDrafts } from "./draftOptions";
import { recordLine, pointsLine } from "@shared/hosted/pastStandings";
import { cleanAliases, historyEdits } from "@shared/hosted/historyEdits";
import { announceFinishBonuses, forgetFinishBonusesTx, grantFinishBonusesTx, type FinishBonusResult } from "./faabByFinish";

import { fieldAt, spreadOf } from "@shared/hosted/jsonRead";
import { leagueSettingsOf, requireLeague, requireLockedLeague, rosterRowsOf, rosteredSlotsOf, teamManagersOf, teamNamesOf, teamSlotsOf, teamNameMap } from "./rows";

/** What a caught error prints as: its message, else the thing thrown. */
const reasonOf = (e: unknown): unknown => fieldAt(e, "message") ?? e;

/** A league's saved calendar, as its settings hold it. */
const savedCalendar = (settings: unknown) => fieldAt(settings, "calendar") as LeagueCalendar | null | undefined;

/** The league as the season reads here take it: the league row, or the parts of it a caller holds. */
export type SeasonLeague = Pick<HostedLeague, "id" | "seasonYear"> & Partial<Pick<HostedLeague, "state" | "mode" | "kind" | "leagueType" | "teamCount" | "name">> & { settings?: unknown };

type AuditRow = typeof hostedLeagueAudit.$inferSelect;
/** A hosted_season_archive row, its awards read as the season readers take them (shared/hosted/archivedSeason.ts). */
export type SeasonArchiveRow = Omit<typeof hostedSeasonArchive.$inferSelect, "awards"> & { awards: ArchivedSeasonRow["awards"] };

/**
 * Release players to the free-agent pool, inside the caller's transaction: the roster row and the contract go, the roster
 * history closes his stint, and a drop is logged with `ref` (`via` from each release's `why`). The rollover's releases
 * (a redraft league) and a contract league's Let Go (contractOffseason.ts) both go through here. Returns how many.
 */
export async function releaseToPool(tx: HostedDb, leagueId: string, releases: readonly { franchiseId: string; playerId: string; why: string; slot?: string | null }[], ref: Record<string, unknown>, nowMs = clockNow()): Promise<number> {
  if (!releases.length) return 0;
  const names = await playerNamesFor(tx, releases.map((r) => r.playerId));
  for (const r of releases) {
    await tx.delete(hostedRosters).where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.franchiseId, r.franchiseId), eq(hostedRosters.playerId, r.playerId)));
    await tx.delete(hostedContracts).where(and(eq(hostedContracts.leagueId, leagueId), eq(hostedContracts.franchiseId, r.franchiseId), eq(hostedContracts.playerId, r.playerId)));
    await recordRelease(tx, { leagueId, playerId: r.playerId, nowMs });
    await recordTransaction(tx, { leagueId, kind: "drop", franchiseId: r.franchiseId, payload: { franchiseId: r.franchiseId, drop: r.playerId, slot: r.slot ?? "bench", names: { [r.playerId]: names[r.playerId] } }, ref: { via: r.why, ...ref } }).catch(() => {});
  }
  return releases.length;
}

/** Every saved calendar date moves `years` years, one by default. */
export function shiftCalendar(cal: LeagueCalendar | null | undefined, years = 1): LeagueCalendar | null {
  if (!cal || typeof cal !== "object") return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(cal)) {
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) continue;
    const y = Number(v.slice(0, 4)) + years;
    const md = v.slice(5) === "02-29" ? "02-28" : v.slice(5);
    out[k] = `${y}-${md}`;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * The saved calendar a rollover carries into the new season, before any season plan: every date a year on
 * (shiftCalendar), except a Season Start or Season End that sat on MLB's own Opening Day or last game of `season`,
 * which moves to the next season's once MLB has published it (MLB_SEASON_DATES). A year on lands a day or two off
 * MLB's dates, so Opening Day's games could go unscored and the season run past its last game.
 */
export function rolloverCalendar(cal: LeagueCalendar | null | undefined, season: number): LeagueCalendar | null {
  const out = shiftCalendar(cal);
  const was = seasonFrame(season), next = seasonFrame(season + 1);
  if (!out || !was.published || !next.published) return out;
  if (cal?.openingDay === was.openingDay) out.openingDay = next.openingDay;
  if (cal?.seasonEnd === was.lastGame) out.seasonEnd = next.lastGame;
  return out;
}

/**
 * The calendar and the season plan a rollover writes for the new season, the one answer the rollover and its preview
 * both read: every saved date moves a year, and in a league with a season plan the plan's own
 * dates move with it and are applied for the new year (KE10, KE11), so Opening Day, the trade deadline, Playoffs Start
 * and Season End land where the plan puts them. `problem`: the new season cannot hold the plan, which keeps the moved
 * dates. `settings` is next season's settings as built so far (the playoffs already cleared for the new season).
 */
export function rolledSeasonDates(settings: unknown, shifted: LeagueCalendar | null, nextSeason: number, today: string): { calendar: LeagueCalendar | null; schedule?: unknown; planned: boolean; problem?: string } {
  const plan = fieldAt(settings, "schedule", "plan");
  if (!plan) return { calendar: shifted, planned: false };
  const schedule = { ...spreadOf(fieldAt(settings, "schedule")), plan: planForSeason(plan, nextSeason) };
  const { calendar: _old, ...rest } = settings as Record<string, unknown>;
  const out = applySeasonPlan({ ...rest, ...(shifted ? { calendar: shifted } : {}), schedule }, nextSeason, { from: today });
  if (!out) return { calendar: shifted, schedule, planned: false };
  if ("problem" in out) return { calendar: shifted, schedule, planned: false, problem: out.problem };
  return { calendar: out.sections.calendar ?? shifted, schedule: out.sections.schedule, planned: true };
}

/** A league's playoff settings for a new season (rollover, clone): the bracket's setup stays; its seeds, champion and places
 *  clear. The finishes and the toilet bowl's places go too: the archive keeps them (seasonAwardsFrom). */
export function playoffsForNewSeason(playoffs: unknown): Record<string, unknown> {
  const { finish: _finish, toiletPlaces: _toiletPlaces, ...rest } = (playoffs && typeof playoffs === "object" ? playoffs : {}) as Record<string, unknown>;
  return { ...rest, seeds: {}, champion: null, consolationChampion: null, runnerUp: null, toiletBowlLoser: null, toiletSeeds: {}, places: {}, placeGroups: {}, sidePending: false };
}

/** Season points (roto standings points or league points) by franchise from a season standings result, in standings order. */
export function pointsByFranchise(standings: SeasonStandingsResult): Map<string, number> {
  return new Map(seasonStandingsRows(standings).map((r) => [String(r.franchiseId), Number(r.points)] as [string, number]));
}

/** Season points by franchise over the whole season year, in standings order. `final`: the final standings (SC9). */
async function seasonPointsByFranchise(db: HostedDb, league: SeasonLeague, opts: { final?: boolean } = {}): Promise<Map<string, number>> {
  return pointsByFranchise(await seasonStandings(db, league.id, `${league.seasonYear}-01-01`, `${league.seasonYear}-12-31`, opts.final ? { final: true } : {}));
}

/**
 * The closing standings of a roto or points season as fun/commish.ts closeSeason records them (WP9 9.3): the
 * rank order rankedFranchiseIds settles (tie-breakers included), each team's season points as its total. Both read the
 * final standings (SC9), so a roto league's season-long minimums count in the closing entry.
 */
export async function finalStandingsRows(db: HostedDb, league: SeasonLeague): Promise<HistoryRow[]> {
  const franchises: { id: string; name: string; userId: string | null }[] = await teamManagersOf(db, league.id);
  const basis = await standingsBasis(db, league, { final: true }).catch(() => null);
  const { ranked } = await rankedFranchiseIds(db, league.id, { basis });
  // A head-to-head season closes on each team's record and points for, as the rollover's snapshot archives it
  // (standingsSnapshot): its season points total is no figure a head-to-head table shows, so its archive row read 0-0.
  const records = basis?.format === "h2h" ? new Map(basis.rows.map((r) => [r.franchiseId, r])) : null;
  const points = records ? null : await seasonPointsByFranchise(db, league, { final: true });
  // A bracketed season finishes in bracket order: the champion closes first, not the best record (F8).
  return finishOrder(ranked, fieldAt(league.settings, "playoffs") as Parameters<typeof finishOrder>[1]).map((franchiseId, i) => {
    const f = franchises.find((x) => x.id === franchiseId);
    const r = records?.get(franchiseId);
    const base = { rank: i + 1, franchiseId, name: f?.name ?? "Team", userId: f?.userId ?? null };
    if (records) return { ...base, total: r ? r.pointsFor : null, ...(r ? { line: recordLine(r.w, r.l, r.t) } : {}) };
    return { ...base, total: points!.get(franchiseId) ?? null };
  });
}

/** This season's standings and awards as the archive stores them. The awards and their `state` (unplayed, in progress,
 *  final) come from seasonAwardsFrom in shared/hosted/seasonAwards.ts, the one home for the played and projected rules.
 *  `final`: the season as archived, its final standings (SC9) and its awards read as final. `shared`: a screen's read
 *  (draftOrder.ts standingsBasis). */
export async function standingsSnapshot(db: HostedDb, league: SeasonLeague, opts: { final?: boolean; shared?: boolean } = {}) {
  const franchises: { id: string; name: string }[] = await teamNamesOf(db, league.id);
  const name = new Map<string, string>(franchises.map((f) => [String(f.id), String(f.name)] as [string, string]));
  // One standings computation serves the ranking and the lines.
  let basis: StandingsBasis | null = null;
  try { basis = await standingsBasis(db, league, opts); } catch { /* standings unavailable: rank only */ }
  const { ranked, source } = await rankedFranchiseIds(db, league.id, { league, basis });
  const lines = new Map<string, string>();
  const points = new Map<string, number>();
  if (basis?.format === "h2h") for (const r of basis.rows) { lines.set(r.franchiseId, recordLine(r.w, r.l, r.t)); points.set(r.franchiseId, r.pointsFor); }
  else if (basis) for (const [id, p] of pointsByFranchise(basis.standings)) { lines.set(id, pointsLine(p)); points.set(id, p); }
  const divisions = resolveDivisions(league.settings);
  const standings = ranked.map((id, i) => {
    const division = divisionNameOf(divisions, id);
    return { rank: i + 1, franchiseId: id, name: name.get(id) ?? "Team", line: lines.get(id) ?? "", ...(division ? { division } : {}) };
  });
  const playoffs = (fieldAt(league.settings, "playoffs") ?? {}) as SeasonAwardFacts["playoffs"];
  // House teams can't win (E7): the ranking already puts them last, and Most Points skips them too (both records of them).
  for (const id of houseTeamsOf(league.settings, await roomStartupDrafts(db, league))) points.delete(id);
  // An archive read (final) is a season that is over: its awards read final even while the league row says in season.
  const { awards, state } = seasonAwardsFrom({ ranked, played: source === "standings", points, playoffs, leagueState: opts.final ? ARCHIVED_LEAGUE_STATE : league.state, name });
  return { standings, awards, state, name, points };
}

/**
 * A closing season's Best Record and Most Points, read as the rollover's archive reads them (standingsSnapshot, final),
 * so the row the close writes names them before the rollover rewrites it.
 */
export async function closeLeaders(db: HostedDb, league: SeasonLeague): Promise<CloseLeaders> {
  const { awards } = await standingsSnapshot(db, league, { final: true });
  return { bestRecord: awards.bestRecord, bestRecordName: awards.bestRecordName, mostPoints: awards.mostPoints, mostPointsName: awards.mostPointsName };
}

/** A season's awards as standingsSnapshot builds them (seasonAwardsFrom). */
export type SeasonAwards = ReturnType<typeof seasonAwardsFrom>["awards"];
/** Awards with a commissioner's podium on them (awardsWithPodium). */
export type DecidedAwards = ReturnType<typeof awardsWithPodium>;

/** A season's awards as the league reads them: the commissioner's podium on them, when the season has one. */
export const seasonAwardsAsDecided = <T>(awards: T, league: { settings?: unknown }, season: number): T | DecidedAwards => {
  const o = podiumOverrideFor(league.settings, season);
  return o ? awardsWithPodium(awards, o) : awards;
};

export interface RolloverPreview {
  season: number; nextSeason: number; state: string;
  archiveOn: boolean; awards: SeasonAwards | DecidedAwards; standings: { rank: number; franchiseId: string; name: string; line: string; division?: string }[];
  keeperLeague: boolean; /** What happens to rosters at this rollover (shared/hosted/keeperRules.ts). */ rosterRule: RolloverRosterRule; keepersCount: number; kept: number; released: number; keeperRaisePct: number; /** Keeper customization: the pick cost model and the late rule. */ keeperCostModel: string; keeperLate: string;
  pickSeasons: number[]; pickRounds: number; duesAmount: number | null; duesCollection: DuesCollection; calendarNext: LeagueCalendar | null; /** True when next season's Opening Day, trade deadline, Playoffs Start and Season End come from the season plan (rolledSeasonDates). */ calendarPlanned: boolean;
  /** Cap leagues: next season's ceiling after cap growth, and whether unused room carries forward. */
  capNext: number | null; capRolloverOn: boolean;
  autoRollover: boolean;
  /** COMM-5: why the season is not over yet (the sheet then asks for the league name), or null when it is. */
  earlyReason: string | null;
  /** Contract mode: the deals that run out at this rollover, how many count down and what the escalator raises; null in other leagues. */
  contracts: (ContractRolloverRead & { line: string }) | null;
  /** Whether the last rollover can still be undone (48 hours, every league since Nov 16 2026); null when it could not be read. */
  undo: RolloverUndo | null;
}

/** Each player's dollars earned in a season, in the league's own scoring (playerValues.earnedDollarsFor); a test passes its own. */
export type EarnedFor = (league: HostedLeague, season: number) => Promise<Map<string, number>>;

/** What the rollover will do, for the confirm sheet. */
export async function rolloverPreview(db: HostedDb, leagueId: string, opts: { earned?: EarnedFor } = {}): Promise<RolloverPreview> {
  const league = await requireLeague(db, leagueId);
  const s: unknown = league.settings ?? {};
  const season = Number(league.seasonYear);
  const nextSeason = season + 1;
  // SC9: the confirm sheet shows the standings the rollover archives, the final ones (rolloverSeasonOnce).
  const snapshot = await standingsSnapshot(db, league, { final: true });
  const { standings, name } = snapshot;
  const awards = seasonAwardsAsDecided(snapshot.awards, league, season);
  const cap = hostedCapConfig(s, season);
  const keepersCount = Number(fieldAt(s, "keepers", "count") ?? 0);
  const rosterRule = rolloverRosterRule(league);
  const keeperLeague = rosterRule === "keeper_cut";
  const rosters: Pick<HostedRosterRow, "franchiseId" | "keeper">[] = await db.select({ franchiseId: hostedRosters.franchiseId, keeper: hostedRosters.keeper }).from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId));
  const kept = rosters.filter((r) => r.keeper).length;
  // Redraft: every rostered player goes back to the pool at rollover; a contract league lists the deals that run out.
  const held: Pick<HostedRosterRow, "franchiseId" | "playerId" | "slot">[] = rosterRule === "keep_all" && contractModeOn(s) ? await rosteredSlotsOf(db, leagueId) : [];
  // The escalator reads the season's dollars earned; a read that fails leaves the preview saying no salary rises.
  const earned = contractModeOn(s) ? await (opts.earned ?? earnedDollarsFor)(league, season).catch((e: unknown) => { console.warn("[rollover] dollars earned:", reasonOf(e)); return null; }) : null;
  const plan = contractModeOn(s) ? await contractRolloverFor(db, league, held, earned) : null;
  // A contract league releases nobody at the rollover (step 2): the deals that run out wait for the Decision Window.
  const released = rosterRule === "release_all" ? rosters.length : 0;
  const rookieDraft: { rounds: number } | undefined = (await db.select({ rounds: hostedDrafts.rounds }).from(hostedDrafts).where(and(eq(hostedDrafts.leagueId, leagueId), eq(hostedDrafts.type, "rookie"))).orderBy(desc(hostedDrafts.createdAt)).limit(1))[0];
  const pickRounds = futurePickRounds(league, rookieDraft?.rounds);
  // The dates the rollover will write, from the rollover's own builder.
  const nextDates = rolledSeasonDates({ ...spreadOf(s), playoffs: playoffsForNewSeason(fieldAt(s, "playoffs")) }, rolloverCalendar(savedCalendar(s), season), nextSeason, etDate(clockNow()));
  void name;
  return {
    season, nextSeason, state: league.state, archiveOn: await tableExists(db, SEASON_ARCHIVE_TABLE), awards, standings,
    // Keeper leagues release nobody at rollover; the keeper cut does that after next season's declarations.
    keeperLeague, rosterRule, keepersCount, kept, released, keeperRaisePct: Number(fieldAt(s, "keepers", "raisePct") ?? 0),
    keeperCostModel: resolveKeeperSettings(s).cost.model, keeperLate: resolveKeeperSettings(s).late,
    pickSeasons: rolloverPickSeasons(league, nextSeason), pickRounds, duesAmount: fieldAt(s, "dues", "amount") != null ? Number(fieldAt(s, "dues", "amount")) : null, duesCollection: duesCollection(s),
    calendarNext: nextDates.calendar, calendarPlanned: nextDates.planned,
    capNext: cap ? capTotalFor(cap, nextSeason) : null, capRolloverOn: !!cap?.config.rollover.enabled,
    autoRollover: resolveContractAutomation(s).autoRollover,
    earlyReason: earlyReasonOf(league, clockNow()),
    contracts: plan ? { ...plan, line: contractRolloverLine({ expiring: plan.expiring.length, countingDown: plan.countingDown, renewing: plan.renewing, kept: keptModel(s), tags: resolveContracts(s).tags, raises: plan.raises, unit: cap?.config.capUnit }, nextSeason) } : null,
    undo: await rolloverUndoState(db, league).catch(() => null),
  };
}

/** COMM-5: the league's season-over answer for a rollover now (shared/hosted/seasonOver.ts), read off its calendar. */
export function earlyReasonOf(league: Pick<SeasonLeague, "state" | "seasonYear" | "mode" | "settings">, nowMs: number): string | null {
  const seasonEnd = resolveCalendar(savedCalendar(league.settings), Number(league.seasonYear), league.mode === "postseason" ? "postseason" : "season").seasonEnd;
  return rolloverEarlyReason({ state: league.state, today: etDate(nowMs), seasonEnd });
}

export interface RolloverResult {
  season: number; nextSeason: number; archived: boolean; released: number; picksCreated: number; duesOpened: number; state: string; capNext: number | null; capCarried: number;
  /** WP7: steps after the main transaction that did not finish (future picks, next season's dues). The season still advanced. */
  warnings: string[];
  /** Pick conditions settled from this season's final standings (pickConditions.resolveConditions); unset where that step did not finish. */
  conditionsResolved?: number;
}

const ARCHIVE_STOPPED = "The season archive is not available, so the rollover stopped before changing anything.";

// ── Undo Rollover ─────────

/** What the undo puts back from the rollover's "Before Rollover" backup, with the league row (season, state, settings). */
export const ROLLOVER_UNDO_TABLES = [
  "hosted_rosters", "hosted_contracts", "hosted_roster_history", "hosted_transactions", "hosted_cap_ledger", "hosted_draft_picks",
  "hosted_season_archive", "hosted_dues_ledger", "hosted_matchups", "hosted_keeper_ledger",
] as const;
/** League log actions that change rosters, salaries or contracts: one since the rollover means the undo would wipe it. */
// (contract_raised is the rollover's own line, written with it, so it is not one of these.)
const SINCE_ROLLOVER_ACTIONS = ["salary_set", "salaries_generated", "salaries_converted", "roster_import", "keeper_cost_set", "keepers_cut", "contract_years_set", "contract_edited", "contract_extended", "contract_tagged", "contract_let_go", "contract_locked", "contract_resigned", "contract_tendered", "contract_rfa_matched", "contract_rfa_compensated", "arbitration_applied"];

export interface RolloverUndo {
  /** The commissioner may undo the last rollover now. */
  allowed: boolean;
  /** Why not, in plain words; null when allowed or when there is no rollover to undo. */
  reason: string | null;
  /** The season the undo goes back to; null when there is no rollover to undo. */
  season: number | null;
  /** When the 48 hours end (ISO); null when there is no rollover to undo. */
  until: string | null;
}

const NO_UNDO: RolloverUndo = { allowed: false, reason: null, season: null, until: null };

async function lastRollover(db: HostedDb, league: Pick<SeasonLeague, "id" | "seasonYear">): Promise<AuditRow | null> {
  const [row]: AuditRow[] = await db.select().from(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, league.id), eq(hostedLeagueAudit.action, "season_rollover"))).orderBy(desc(hostedLeagueAudit.createdAt)).limit(1);
  return row && Number(fieldAt(row.payload, "nextSeason")) === Number(league.seasonYear) ? row : null;
}

/**
 * Whether a league's last rollover can be undone (D11; every league since Nov 16 2026): within 48 hours of it, with its
 * backup, before any draft starts and before any roster move, salary or contract change since (the undo puts those
 * tables back wholesale, so it would wipe them; Settings > Tools > Backups can restore the Before Rollover backup then).
 */
export async function rolloverUndoState(db: HostedDb, league: Pick<SeasonLeague, "id" | "seasonYear">, nowMs = clockNow()): Promise<RolloverUndo> {
  const row = await lastRollover(db, league);
  if (!row) return NO_UNDO;
  const at = new Date(row.createdAt);
  const season = Number(fieldAt(row.payload, "season"));
  const until = new Date(at.getTime() + ROLLOVER_UNDO_MS);
  const no = (reason: string): RolloverUndo => ({ allowed: false, reason, season, until: until.toISOString() });
  if (nowMs > until.getTime()) return no("The 48 hours to undo the rollover have passed. Settings > Tools > Backups can restore the Before Rollover backup.");
  if (!fieldAt(row.payload, "backupId")) return no("This rollover took no backup (backups were off when it ran), so it cannot be undone here.");
  const started: { id: string }[] = await db.select({ id: hostedDrafts.id }).from(hostedDrafts).where(and(eq(hostedDrafts.leagueId, league.id), gt(hostedDrafts.startedAt, at))).limit(1);
  if (started.length) return no("A draft has started since the rollover, so the rollover stays.");
  if (await tableExists(db, "hosted_transactions")) {
    const moves: { id: string }[] = await db.select({ id: hostedTransactions.id }).from(hostedTransactions)
      .where(and(eq(hostedTransactions.leagueId, league.id), gt(hostedTransactions.createdAt, at), sql`${hostedTransactions.ref}->>'rollover' is null`)).limit(1);
    if (moves.length) return no("Rosters have changed since the rollover, and undoing it would wipe those moves. Settings > Tools > Backups can restore the Before Rollover backup.");
  }
  const changed: { id: string }[] = await db.select({ id: hostedLeagueAudit.id }).from(hostedLeagueAudit)
    .where(and(eq(hostedLeagueAudit.leagueId, league.id), gt(hostedLeagueAudit.createdAt, at), inArray(hostedLeagueAudit.action, SINCE_ROLLOVER_ACTIONS))).limit(1);
  if (changed.length) return no("Salaries or contracts have changed since the rollover, and undoing it would wipe those changes. Settings > Tools > Backups can restore the Before Rollover backup.");
  return { allowed: true, reason: null, season, until: until.toISOString() };
}

export interface RolloverUndone { season: number; restored: Record<string, number>; note: string }

/**
 * Undo Rollover (commissioner, every league, D11): put rosters, contracts, salaries, picks, the archive, dues and the
 * league's season, state and settings back from the rollover's "Before Rollover" backup, within 48 hours
 * (rolloverUndoState). Logged as season_rollover_undone, with a chat line. The rollover can run again after.
 */
export async function undoRollover(db: HostedDb, league: { id: string }, actorUserId: string, nowMs = clockNow()): Promise<RolloverUndone> {
  const { backupFor, restoreTablesFrom, restoreLeagueRowFrom } = await import("./leagueBackup");
  const result = await db.transaction(async (tx: HostedDb) => {
    const fresh = await requireLockedLeague(tx, league.id);
    const can = await rolloverUndoState(tx, fresh, nowMs);
    if (can.season == null) throw err("nothing_to_undo", "There is no rollover to undo.");
    if (!can.allowed) throw err("undo_not_allowed", can.reason ?? "The rollover cannot be undone now.");
    const row = await lastRollover(tx, fresh);
    const backupId = String(fieldAt(row?.payload, "backupId") ?? "");
    const b = backupId ? await backupFor(tx, fresh.id, backupId) : null;
    if (!b || b.row.kind !== "pre_rollover") throw err("no_backup", "The backup this rollover took is gone, so it cannot be undone here. Settings > Tools > Backups can restore a nightly backup.");
    const restored = await restoreTablesFrom(tx, fresh.id, backupId, ROLLOVER_UNDO_TABLES);
    // Contract history: the rows this rollover wrote go with it, and so do its league log lines for the salaries it
    // raised (the restored contracts carry the old salaries again, so those lines would no longer be true).
    if (row?.createdAt) {
      await forgetRolloverHistory(tx, fresh.id, new Date(row.createdAt).getTime());
      await tx.delete(hostedLeagueAudit).where(and(eq(hostedLeagueAudit.leagueId, fresh.id), eq(hostedLeagueAudit.action, "contract_raised"), gte(hostedLeagueAudit.createdAt, new Date(row.createdAt))));
      // Extra FAAB by Finish: the ledger is not one of the tables put back, so the bonuses this rollover gave are taken out.
      await forgetFinishBonusesTx(tx, fresh.id, can.season, new Date(row.createdAt));
    }
    await restoreLeagueRowFrom(tx, fresh.id, backupId);
    // KE7: the restored settings read as due to Roll Over Automatically (no rollover recorded for the season, the date
    // passed), so the nightly job would roll the league over again. The undo is remembered for that season instead.
    const back = (await leagueSettingsOf(tx, fresh.id))!;
    const auto = resolveContractAutomation(back?.settings).autoRollover;
    if (auto) {
      const bs: unknown = back.settings ?? {};
      await tx.update(hostedLeagues).set({ settings: { ...spreadOf(bs), history: withRolloverUndone(fieldAt(bs, "history"), { season: can.season, at: new Date(nowMs).toISOString() }) } }).where(eq(hostedLeagues.id, fresh.id));
    }
    await tx.insert(hostedLeagueAudit).values({ leagueId: fresh.id, actorUserId, action: "season_rollover_undone", payload: { season: can.season, nextSeason: Number(fresh.seasonYear), backupId, rolloverAuditId: row?.id ?? null, restored } });
    return { season: can.season, restored, note: rolloverUndoneNote(can.season, { auto }) };
  });
  await postSystemMessage(db, league.id, rolloverUndoneChat(result.season)).catch(() => {});
  return result;
}

/** Roll the league into next season. Commissioner only; runs once per season. */
const rolling = new Set<string>();

/**
 * `force` (COMM-5): roll over although the season is not over (the confirm sheet sends it only after the commissioner
 * typed the league name). Without it an in-season league before its last scored day is refused. `earned`: a contract
 * league's dollars earned for the season that ends (a test's own; the rollover reads Player Values without it).
 */
export interface RolloverOpts { duesAmount?: number | null; force?: boolean; earned?: EarnedFor }

export async function rolloverSeason(db: HostedDb, leagueId: string, actorUserId: string, opts: RolloverOpts = {}, nowMs = clockNow()): Promise<RolloverResult> {
  // Hardening plan 1.2: a double click does not run the eight steps twice.
  if (rolling.has(leagueId)) throw err("busy", "Rollover is already running for this league");
  rolling.add(leagueId);
  try { return await rolloverSeasonOnce(db, leagueId, actorUserId, opts, nowMs); } finally { rolling.delete(leagueId); }
}

async function rolloverSeasonOnce(db: HostedDb, leagueId: string, actorUserId: string, opts: RolloverOpts, nowMs: number): Promise<RolloverResult> {
  const league = await requireLeague(db, leagueId);
  if (!["in_season", "offseason"].includes(league.state)) throw err("bad_state", `a league in ${league.state} cannot roll over`);
  const s: unknown = league.settings ?? {};
  // SCV pass 2: a bracket with an unfinished matchup is still being played.
  if ((await matchupColumns(db)).playoffRound) {
    const open: { id: string }[] = await db.select({ id: hostedMatchups.id }).from(hostedMatchups)
      .where(and(eq(hostedMatchups.leagueId, leagueId), isNotNull(hostedMatchups.playoffRound), ne(hostedMatchups.status, "final"))).limit(1);
    if (open.length) throw err("bad_state", "the playoffs are still being played; finish the bracket before rolling over");
  }
  // COMM-5: the regular season too. A commissioner who means it confirms with the league name and sends force.
  const early = earlyReasonOf(league, nowMs);
  if (early && !opts.force) throw err("season_not_over", early);
  const season = Number(league.seasonYear);
  const nextSeason = season + 1;
  const cap = hostedCapConfig(s, season);
  const out: RolloverResult = { season, nextSeason, archived: false, released: 0, picksCreated: 0, duesOpened: 0, state: league.state, capNext: cap ? capTotalFor(cap, nextSeason) : null, capCarried: 0, warnings: [] };
  // A contract league's deals held for the Decision Window (null outside contract mode): the chat line names them.
  let heldDeals: number | null = null;
  // And the salaries its escalator raised (rules v2): how many, and the dollars in all.
  let raised: { count: number; total: number; drops?: number } = { count: 0, total: 0 };
  // Dollars earned in the season that ends, read while its numbers are current and before anything changes. A season
  // with none on file (no stats in this league's scoring) raises nothing.
  const earned = contractModeOn(s) ? await (opts.earned ?? earnedDollarsFor)(league, season) : new Map<string, number>();

  // 1. Archive standings and awards while this season's numbers are still current. WP7 7.1: no archive, no
  //    rollover. The table missing (migration 0068 not applied) stops here, before any state changes; the
  //    write itself runs first inside the transaction, so a failed insert rolls everything back.
  // SC9: the archive holds the standings that close the season, so a roto league's season-long minimums count in it even
  // when the commissioner rolls over before the last scored day.
  const snap = await standingsSnapshot(db, league, { final: true });
  if (!(await tableExists(db, SEASON_ARCHIVE_TABLE))) throw err("archive_unavailable", ARCHIVE_STOPPED);
  // COMM-5: rollover has no undo, so a "Before Rollover" backup is taken first wherever backups are on; restoring it
  // from Settings > Tools > Backups is the way back. A backup that fails stops the rollover before anything changes.
  // Loaded here, like prizeBoard below: leagueBackup's error class extends DraftEngineError at load, and draftEngine's own
  // imports reach this module, so a static import would read the class before draftEngine has defined it.
  const { backupsOn, snapshotLeague } = await import("./leagueBackup");
  // Undo Rollover (every league, Nov 16 2026) reads this backup back, so its id goes in the rollover's log row.
  let backupId: string | null = null;
  if (await backupsOn(db)) {
    try { backupId = (await snapshotLeague(db, leagueId, { kind: "pre_rollover", actor: actorUserId, nowMs })).id; }
    catch (e) { throw err("backup_failed", `The backup before the rollover did not finish, so nothing changed. Try again. (${reasonOf(e)})`); }
  }
  // Prize pools: each prize, its dollars and its winner ride along in the awards payload.
  const prizes = await import("./prizeBoard").then((m) => m.prizeArchive(db, league)).catch((e: unknown) => { console.warn("[rollover] prizes:", reasonOf(e)); return null; });
  const awards = prizes ? { ...snap.awards, prizes } : snap.awards;
  let auditId: string | null = null;
  let taxBooked = false;
  let finishBonus: FinishBonusResult | null = null;
  // 9. State: in season -> offseason -> predraft, the year advancing on the last step, and this season's matchups become
  //    the archive (hardening plan 1.1). KE18: inside the main transaction, so a run that stops partway changes nothing
  //    and a retry never shifts the calendar or books carryover a second time.
  const advance = async (tx: HostedDb, state: string) => {
    if (state === "in_season") await transitionLeagueState(tx, leagueId, "offseason", actorUserId);
    out.state = (await transitionLeagueState(tx, leagueId, "predraft", actorUserId)).to;
    await stampMatchupSeason(tx, leagueId, season);
  };

  await db.transaction(async (tx: HostedDb) => {
    // KE18: the league row is locked for the run and read again. Another run (another server, a retry) that got here
    // first has moved the state on, so this one stops before writing anything.
    const locked = await requireLockedLeague(tx, leagueId);
    if (Number(locked.seasonYear) !== season) throw err("bad_state", "the league already rolled over");
    if (!["in_season", "offseason"].includes(locked.state)) throw err("bad_state", `a league in ${locked.state} cannot roll over`);
    // A run from before Nov 21 2026 that committed this season's changes and stopped before the year advanced: finish it, never redo it.
    if (Number(fieldAt(locked.settings, "history", "lastRollover", "season")) === season) { await advance(tx, locked.state); return; }
    // A re-run for the same season (an imported history row, a retry) replaces the snapshot instead of keeping a stale one.
    try {
      await tx.insert(hostedSeasonArchive).values({ leagueId, season, standings: snap.standings, awards, rolledAt: new Date(nowMs) })
        .onConflictDoUpdate({ target: [hostedSeasonArchive.leagueId, hostedSeasonArchive.season], set: { standings: snap.standings, awards, rolledAt: new Date(nowMs) } });
    } catch (e) {
      console.warn("[rollover] archive:", reasonOf(e));
      throw err("archive_unavailable", ARCHIVE_STOPPED);
    }
    out.archived = true;

    // 1b. Luxury tax (KE17): the nightly sweep books a finished season, but a rollover by hand before that night's sweep,
    //     or an early one, would skip it. Booked here, before any contract changes, unless the sweep already did.
    const nowBooked = await bookLuxuryTax(tx, locked, season);
    taxBooked = !!nowBooked;
    const luxuryTaxBooked = nowBooked ?? luxuryTaxBookedOf(locked.settings);

    // 2. Cap rollover: unused room this season carries into next season's books as an
    // adjustment row, up to the league's limit (keepers.salaryCap.carryover).
    if (cap && cap.config.rollover.enabled) {
      const [contracts, ledger, franchises] = await Promise.all([loadContracts(tx, leagueId), loadLedger(tx, leagueId), tx.select({ id: hostedFranchises.id }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)) as Promise<{ id: string }[]>]);
      const max = cap.config.rollover.maxAmount;
      // Cap loans: cap space traded for this season ends with it, so neither side carries it.
      const loans = resolveEnforcement(s).capLoans;
      for (const f of franchises) {
        const sheet = buildCapSheet(f.id, contracts, ledger, cap, season);
        const room = loans ? Math.round((sheet.room - sheet.tradedIn + sheet.tradedOut) * 100) / 100 : sheet.room;
        const carry = Math.round(Math.min(room, max == null ? room : max) * 100) / 100;
        if (!(carry > 0)) continue;
        await tx.insert(hostedCapLedger).values({ leagueId, franchiseId: f.id, season: nextSeason, entryType: "adjustment", amount: String(carry), ref: { rollover: season, room, kind: "cap_rollover" } });
        out.capCarried++;
      }
    }

    // 2b. Extra FAAB by Finish: each team's FAAB for next season is the budget plus what its finish earned,
    // written here so a run that stops partway writes none, and never twice for one season (faabByFinish.ts).
    finishBonus = await grantFinishBonusesTx(tx, locked, season, snap, actorUserId, nowMs, (line) => out.warnings.push(line));

    const releases: { franchiseId: string; playerId: string; why: string; slot?: string | null }[] = [];
    // 3. Keeper leagues: nobody leaves here. Managers declare keepers for the
    // coming season AFTER rollover, by the keeper deadline; applyKeeperCuts (keeperCuts.ts) releases the rest
    // at that deadline or when the startup draft is scheduled. Releasing here cut rosters on last spring's flags.
    const rosters: HostedRosterRow[] = await rosterRowsOf(tx, leagueId);
    // 4b. Redraft: new rosters every year. With no keepers and no contracts, every rostered player
    // goes back to the pool here, before next season's draft is scheduled, so that draft runs over the full
    // pool with empty rosters. Dynasty and unknown types keep everyone (rolloverRosterRule).
    if (rolloverRosterRule(league) === "release_all") {
      for (const r of rosters) releases.push({ franchiseId: r.franchiseId, playerId: r.playerId, why: "redraft", slot: r.slot ?? null });
    }
    // 4c. Contract mode: every deal counts down a year on its own (its years run from its start season). A
    // deal that does not cover next season runs out here, but its player stays on his team for the Decision Window
    // (step 2): Tag or Let Go, and the window's close lets go anyone not tagged (contractOffseason.ts). A
    // rookie deal still in a Minors spot waits: its first season moves to next season (the rookie clock, D7).
    // Rules v2: a deal that continues takes the escalator's raise where its player out-earned his
    // salary this season. The raise is written on the contract, so Undo Rollover (which puts hosted_contracts back
    // from the backup) restores the old salary.
    const contractWork = await contractRolloverPlanFor(tx, league, rosters, earned);
    if (contractWork) {
      const { plan, raises } = contractWork;
      const key = (c: { franchiseId: string; playerId: string }) => `${c.franchiseId}:${c.playerId}`;
      const mine = (c: { franchiseId: string; playerId: string }) => and(eq(hostedContracts.leagueId, leagueId), eq(hostedContracts.franchiseId, c.franchiseId), eq(hostedContracts.playerId, c.playerId));
      for (const c of plan.paused) await tx.update(hostedContracts).set({ startSeason: c.startSeason }).where(mine(c));
      // The every-player-kept model: a floating player is kept on his row for next season. A rookie who was up
      // and an in-season pickup become standard: from here on each simply floats (a rookie's first season up is done).
      for (const c of plan.renewing) await tx.update(hostedContracts).set({ startSeason: nextSeason }).where(mine(c));
      const retype = plan.renewing.filter((c) => c.contractType !== "standard");
      if (retype.length && await contractsV2On(tx)) {
        for (const c of retype) await tx.update(hostedContractsV2).set({ contractType: "standard" }).where(and(eq(hostedContractsV2.leagueId, leagueId), eq(hostedContractsV2.franchiseId, c.franchiseId), eq(hostedContractsV2.playerId, c.playerId)));
      }
      for (const r of raises) await tx.update(hostedContracts).set({ salary: String(r.to) }).where(mine(r.contract));
      const paused = new Set(plan.paused.map(key));
      const raiseOf = new Map(raises.map((r) => [key(r.contract), r]));
      heldDeals = plan.expiring.length;
      raised = rolloverRaisesCount(raises, true);
      // Contract history: each deal the rollover counts down (or whose rookie clock waits), raises or holds. A counted-down
      // row carries the salary he goes on at; where that is a raise, `paid` keeps what he was paid in the season that
      // ended (the Front Office's Paid reads it). Undo Rollover removes these rows.
      await recordContractEvents(tx, league, [
        ...plan.expiring.map((c) => ({ playerId: c.playerId, franchiseId: c.franchiseId, event: "held" as const, season, salary: c.salary, years: c.years, startSeason: c.startSeason, actorUserId })),
        ...plan.renewing.map((c) => {
          const r = raiseOf.get(key(c));
          return { playerId: c.playerId, franchiseId: c.franchiseId, event: "renewed" as const, season: nextSeason, salary: r ? r.to : c.salary, years: 1, startSeason: nextSeason, actorUserId, detail: { ...(r ? { paid: r.from } : {}) } };
        }),
        ...plan.continuing.map(({ contract: c, leftNext }) => {
          const r = raiseOf.get(key(c));
          return { playerId: c.playerId, franchiseId: c.franchiseId, event: "counted_down" as const, season: season + 1, salary: r ? r.to : c.salary, years: c.years, startSeason: c.startSeason, actorUserId, detail: { yearsLeft: leftNext, ...(paused.has(key(c)) ? { rookieClock: true } : {}), ...(r ? { paid: r.from } : {}) } };
        }),
        ...raises.map((r) => ({ playerId: r.contract.playerId, franchiseId: r.contract.franchiseId, event: "raised" as const, season: season + 1, salary: r.to, years: r.contract.years, startSeason: r.contract.startSeason, actorUserId, detail: { from: r.from, raise: r.raise, earned: r.earned, earnedSeason: season, terms: r.terms, ...(r.rookie ? { rookie: true } : {}) } })),
      ], nowMs);
      // The league log: one line a raise, written with the rollover (Undo Rollover takes them back out).
      if (raises.length) {
        const names = await playerNamesFor(tx, raises.map((r) => r.contract.playerId));
        const teamName = await teamNameMap(tx, leagueId);
        await tx.insert(hostedLeagueAudit).values(raises.map((r) => ({
          leagueId, actorUserId, action: "contract_raised", createdAt: new Date(nowMs),
          payload: { playerId: r.contract.playerId, name: names[r.contract.playerId] ?? null, franchiseId: r.contract.franchiseId, franchiseName: teamName.get(r.contract.franchiseId) ?? null, season, forSeason: nextSeason, from: r.from, to: r.to, raise: r.raise, earned: r.earned, rookie: r.rookie, terms: r.terms },
        })));
      }
    }
    out.released += await releaseToPool(tx, leagueId, releases, { rollover: season }, nowMs);
    // No keeper raise here: the keeper cut is the one raise point. A raise at rollover too raised a kept
    // salary twice (flags set before rollover, then the cut). Flags reset for next season's declarations. A dynasty
    // salary league keeps every player unless his team releases him, so every flag starts on and its
    // release cut opens for the new season (keeperCuts.keeperCutState reads keepers.releaseSeason).
    const releaseCut = keeperCutKind(league) === "releases";
    await tx.update(hostedRosters).set({ keeper: releaseCut }).where(eq(hostedRosters.leagueId, leagueId));

    // Trade engine plan 6.2: finish and usage conditions settle from this season's final standings and stats, on next season's picks (TR3).
    try { const r = await resolveConditions(tx, league, season, snap.standings, actorUserId, nowMs); out.conditionsResolved = r.resolved; } catch (e) { console.warn("[rollover] pick conditions:", reasonOf(e)); }
    // 5. Last season's picks close (step 7 puts the coming seasons' picks on the board).
    const lastDraft: { id: string } | undefined = (await tx.select({ id: hostedDrafts.id }).from(hostedDrafts).where(and(eq(hostedDrafts.leagueId, leagueId), eq(hostedDrafts.status, "complete"))).orderBy(desc(hostedDrafts.createdAt)).limit(1))[0];
    if (lastDraft) await tx.update(hostedDraftPicks).set({ usedByDraftId: lastDraft.id }).where(and(eq(hostedDraftPicks.leagueId, leagueId), lte(hostedDraftPicks.season, season), isNull(hostedDraftPicks.usedByDraftId)));

    // 6. Settings: calendar moves a year; playoff seeds, champion and the draft poll clear.
    const nextSettings: Record<string, unknown> = { ...spreadOf(s) };
    const shifted = rolloverCalendar(savedCalendar(s), season);
    if (shifted) nextSettings.calendar = shifted; else delete nextSettings.calendar;
    // A contract league's Decision Window (step 2) opens now and closes 14 days later; the commissioner can move the close.
    if (contractWork) nextSettings.calendar = { ...spreadOf(nextSettings.calendar), decisionClose: shiftIsoDay(etDate(nowMs), DECISION_WINDOW_DAYS) };
    nextSettings.playoffs = playoffsForNewSeason(fieldAt(s, "playoffs"));
    delete nextSettings.draftPoll;
    // A guillotine league starts the new season with every team alive, its periods built from the new calendar.
    delete nextSettings.guillotineCuts;
    if (fieldAt(s, "guillotine")) nextSettings.guillotine = guillotineForNewSeason(fieldAt(s, "guillotine"));
    // Prize paid marks and picked side winners belong to the season just archived.
    if (fieldAt(s, "prizes")) nextSettings.prizes = resetPrizesForNextSeason(s);
    // Cap growth: the ceiling rises on rollover by the wizard's rule; capAmount is always this season's cap.
    if (cap && out.capNext != null && out.capNext !== cap.config.capAmount) nextSettings.cap = { ...spreadOf(fieldAt(s, "cap")), capAmount: out.capNext, ...((fieldAt(s, "cap") as Record<string, unknown>).total != null ? { total: out.capNext } : {}) };
    if (luxuryTaxBooked) nextSettings.cap = { ...spreadOf(nextSettings.cap), luxuryTaxBooked };
    nextSettings.history = withRollover(fieldAt(s, "history"), { season, at: new Date(nowMs).toISOString(), champion: snap.awards.champion });
    // Keeper customization: the keeper ledger's frozen cost rounds clear and players who left the league are pruned; seasons kept carry.
    // A keeper price frozen at the cut that no auction used becomes the price the next keep raises from.
    const released = new Set(releases.map((r) => r.playerId));
    const staying = new Set(rosters.filter((r) => !released.has(r.playerId)).map((r) => String(r.playerId)));
    nextSettings.keeperLedger = await rollLedgerForward(tx, league, s, staying, nowMs);
    if (releaseCut) nextSettings.keepers = { ...spreadOf(fieldAt(s, "keepers")), releaseSeason: nextSeason, releaseOpenedAt: new Date(nowMs).toISOString() };
    // The season plan (KE10, KE11): a chosen Start On or End On moves to the new year, and the plan is applied for that
    // year, so Opening Day, the trade deadline, Playoffs Start and Season Ends land where the plan puts them, not on last
    // year's dates plus a year. A plan the new season cannot hold keeps the shifted dates, and the commissioner is told.
    if (fieldAt(nextSettings, "schedule", "plan")) {
      const rolled = rolledSeasonDates(nextSettings, (nextSettings.calendar ?? null) as LeagueCalendar | null, nextSeason, etDate(nowMs));
      nextSettings.schedule = rolled.schedule;
      if (rolled.problem) out.warnings.push(`${rolled.problem} Change the ${nextSeason} season plan under Settings > Season > Season Calendar.`);
      else if (rolled.planned && rolled.calendar) nextSettings.calendar = rolled.calendar;
    }
    // Guillotine (X04): the calendar moved a year and may hold fewer full weeks than the league has cuts (the 2030
    // default holds 25). Rollover never stops on it; the commissioner is told, and Settings > Season checks the fix.
    const cutProblem = guillotineProblem(nextSettings, guillotineFacts({ ...league, seasonYear: nextSeason }, nextSettings));
    if (cutProblem) out.warnings.push(`${cutProblem} Change the ${nextSeason} season dates under Settings > Season > Season Calendar, or nobody is cut.`);
    await tx.update(hostedLeagues).set({ settings: nextSettings, updatedAt: new Date(nowMs) }).where(eq(hostedLeagues.id, leagueId));
    const [auditRow]: { id: string }[] = await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "season_rollover", createdAt: new Date(nowMs), payload: { season, nextSeason, released: releases.length, capNext: out.capNext, capCarried: out.capCarried, auto: actorUserId === "system", awards: snap.awards, backupId, ...(contractWork ? { contractsExpired: contractWork.plan.expiring.length, salariesRaised: raised.count, raiseTotal: raised.total, ...(raised.drops ? { salariesDropped: raised.drops } : {}) } : {}) } }).returning({ id: hostedLeagueAudit.id });
    auditId = auditRow?.id ?? null;
    await advance(tx, locked.state);
  });
  bumpLeague(leagueId);
  if (taxBooked) await postSystemMessage(db, leagueId, luxuryTaxBookedLine(nextSeason)).catch(() => {});
  await announceFinishBonuses(db, leagueId, finishBonus, nowMs);

  // 7. Future picks (own transaction, idempotent). WP7 7.2: a failure here is a warning the commissioner reads, not a silent zero.
  const rookieDraft: { rounds: number } | undefined = (await db.select({ rounds: hostedDrafts.rounds }).from(hostedDrafts).where(and(eq(hostedDrafts.leagueId, leagueId), eq(hostedDrafts.type, "rookie"))).orderBy(desc(hostedDrafts.createdAt)).limit(1))[0];
  const pickRounds = futurePickRounds(league, rookieDraft?.rounds);
  // X08: a league that redrafts every season gets only the coming draft's picks; every other league its whole horizon.
  const seasons = rolloverPickSeasons(league, nextSeason);
  try { out.picksCreated = (await generatePicks(db, leagueId, seasons, pickRounds, actorUserId)).created; }
  catch (e) { out.picksCreated = 0; out.warnings.push(`Future picks were not created: ${reasonOf(e)}`); }

  // 8. Dues for next season.
  const dues = opts.duesAmount != null ? Number(opts.duesAmount) : fieldAt(s, "dues", "amount") != null ? Number(fieldAt(s, "dues", "amount")) : 0;
  // An explicit 0 from the rollover form means no dues next season, even when the league saved an amount.
  const duesOff = opts.duesAmount != null && !(Number(opts.duesAmount) > 0);
  if (!duesOff && (dues > 0 || duesConfigured(s))) {
    try { out.duesOpened = (await openDuesSeason(db, leagueId, nextSeason, dues)).opened; }
    catch (e) { out.duesOpened = 0; out.warnings.push(`Next season's dues were not opened: ${reasonOf(e)}`); }
  }
  if (out.warnings.length && auditId) {
    await db.update(hostedLeagueAudit).set({ payload: sql`${hostedLeagueAudit.payload} || ${JSON.stringify({ warnings: out.warnings })}::jsonb` }).where(eq(hostedLeagueAudit.id, auditId)).catch((e: unknown) => console.warn("[rollover] audit warnings:", reasonOf(e)));
  }

  // 8b and 9 (the matchups' season, the state and the year) ran inside the main transaction (KE18).
  // The archive keeps what was played; the league reads the commissioner's decision (seasonAwardsAsDecided).
  const championName = seasonAwardsAsDecided(snap.awards, league, season).championName ?? null;
  const champ = championName ? `${championName} took the ${season} title. ` : "";
  // A contract league holds its expiring deals for the Decision Window instead of releasing them (step 2).
  const raisedWords = rolloverRaisedWords(raised, cap?.config.capUnit ?? "$");
  const raisedLine = raisedWords ? `, ${raisedWords}` : "";
  const movedLine = heldDeals != null ? `${heldDeals} expiring contract${heldDeals === 1 ? " is" : "s are"} held for the Decision Window${raisedLine}` : `${out.released} player${out.released === 1 ? " is a free agent" : "s are free agents"}`;
  await postSystemMessage(db, leagueId, `${champ}The league rolled over to ${nextSeason}: ${movedLine}, picks through ${seasons[seasons.length - 1]} on the board.`).catch(() => {});
  if (out.warnings.length) await postSystemMessage(db, leagueId, `Rollover finished with warnings: ${out.warnings.join(" ")}`).catch(() => {});
  await notifySeasonRolledOver(db, leagueId, { season, nextSeason, released: out.released, championName }, nowMs);
  return out;
}

/** What every season list reads: the archive rows (newest first), each season's imported detail kinds and source, and
 *  the seasons with final matchups of their own. `on` is false (and nothing else is read) without the archive table.
 *  The season lists here and the franchise history (server/hosted/franchiseHistory) read it. A season in `skip` (the
 *  commissioner left it out, historyEdits) is in none of the three. */
export async function loadSeasonSources(db: HostedDb, leagueId: string, skip: readonly number[] = [], /** The league's settings: its commissioner's podium decisions, which every list of titles and finishes reads. */ settings?: unknown) {
  if (!(await tableExists(db, SEASON_ARCHIVE_TABLE))) return { on: false, archiveRows: [] as SeasonArchiveRow[], history: new Map<number, { kinds: HistoryKind[]; source: string | null }>(), finals: new Set<number>() };
  const kept = (season: unknown) => !skip.includes(Number(season));
  const stored = (await db.select().from(hostedSeasonArchive).where(eq(hostedSeasonArchive.leagueId, leagueId)).orderBy(desc(hostedSeasonArchive.season))) as SeasonArchiveRow[];
  const archiveRows = stored.filter((r) => kept(r.season)).map((r) => withPodiumDecision(r, settings));
  // Yahoo full import: which seasons carry matchups, a draft, moves and rosters.
  const history = new Map(Array.from(await historyRowsBySeason(db, leagueId)).filter(([season]) => kept(season)));
  // Oct 13 2026: a season played here reads its own final matchups.
  const finals = new Set(Array.from(await seasonsWithFinals(db, leagueId)).filter(kept));
  return { on: true, archiveRows, history, finals };
}

/** The seasons a league's commissioner left out of League History (historyEdits). */
export const skippedSeasons = (league: { settings?: unknown }) => historyEdits(league.settings).skip;

const archiveLineCount = (standings: unknown) => (Array.isArray(standings) ? standings.length : 0);

export type SeasonSources = Awaited<ReturnType<typeof loadSeasonSources>>;

/** What the season read (archivedSeasonDetail) shows for one archive row: the imported kinds, plus the standings and
 *  matchups the archive and the league's own finals add. Every season list reads it the same way. */
export function archiveRowDetail(src: SeasonSources, r: { season: number | string; standings: unknown }): HistoryKind[] {
  const season = Number(r.season);
  return archivedDetailKinds(src.history.get(season)?.kinds ?? [], { archiveLines: archiveLineCount(r.standings), finals: src.finals.has(season) });
}

/** The reigning champion's franchise id (shared reigningChampion over the newest archive row the league shows), or null.
 *  One small read, for the league meta every screen loads. */
export async function reigningChampionId(db: HostedDb, league: { id: string; settings?: unknown }, current: readonly { id: string; name: string }[]): Promise<string | null> {
  if (!(await tableExists(db, SEASON_ARCHIVE_TABLE))) return null;
  const skip = skippedSeasons(league);
  const rows = (await db.select({ season: hostedSeasonArchive.season, standings: hostedSeasonArchive.standings, awards: hostedSeasonArchive.awards })
    .from(hostedSeasonArchive).where(eq(hostedSeasonArchive.leagueId, league.id)).orderBy(desc(hostedSeasonArchive.season)).limit(skip.length + 1)) as Pick<SeasonArchiveRow, "season" | "standings" | "awards">[];
  const newest = rows.find((r) => !skip.includes(Number(r.season)));
  return newest ? reigningChampion(withPodiumDecision(newest, league.settings), current, cleanAliases(fieldAt(league.settings, "historyAliases"))) : null;
}

/** One season in seasonHistory's list: an archive row with what its season read shows, or an imported season still in progress. */
export interface SeasonHistoryEntry { season: number; standings: unknown; awards: SeasonArchiveRow["awards"]; rolledAt: Date | null; detail: HistoryKind[]; inProgress?: boolean }

/** Archived seasons, newest first, without the ones the commissioner left out. */
export async function seasonHistory(db: HostedDb, league: { id: string; settings?: unknown }) {
  const src = await loadSeasonSources(db, league.id, skippedSeasons(league), league.settings);
  if (!src.on) return { on: false, seasons: [] as SeasonHistoryEntry[] };
  // Oct 13 2026: `detail` is what the season read (archivedSeasonDetail) shows, so a season played here (the archive's
  // standings and its own final matchups) and a pasted or standings-only season reach the Season picker and the sheet.
  const seasons: SeasonHistoryEntry[] = src.archiveRows.map((r) => ({ season: r.season, standings: r.standings, awards: r.awards, rolledAt: r.rolledAt, detail: archiveRowDetail(src, r) }));
  // A season with detail but no archive row (still in progress on Yahoo) is listed too, without standings.
  for (const [season, h] of src.history) if (!seasons.some((s) => Number(s.season) === season)) seasons.push({ season, standings: [], awards: {}, rolledAt: null, detail: h.kinds, inProgress: true });
  seasons.sort((a, b) => Number(b.season) - Number(a.season));
  return { on: true, seasons };
}

/** The season list before it meets a viewer: each season's place for every current franchise (`finishes`), which the
 *  history parts turn into the viewer's own `myFinish`. `bytes` is the JSON length, for the cache's size cap. */
export interface SeasonsListBase {
  on: boolean;
  seasonYear: number;
  live: { season: number; state: string } | null;
  seasons: (Omit<HistorySeasonRow, "myFinish"> & { finishes: Record<string, number> })[];
  titles: TitleCount[];
  bytes: number;
}

/**
 * The League History list: every archived season with its podium, source and each
 * current franchise's place, newest first, plus the title counts and the league's own season while one is under way.
 * It reads what seasonHistory reads, so `detail` matches it. A season with imported detail and no archive row is listed
 * as in progress only when it is before the league's season; the live row covers the league's own season. `titles` is
 * recap.recordBook's input (every archived season), so the two counts agree. The league's history aliases link past
 * teams on read, for the places and the titles alike.
 */
export async function seasonSummaries(db: HostedDb, league: { id: string; seasonYear: number; state: string; settings?: unknown }, current: readonly { id: string; name: string }[]): Promise<SeasonsListBase> {
  const src = await loadSeasonSources(db, league.id, skippedSeasons(league), league.settings);
  const seasonYear = Number(league.seasonYear);
  const archived = new Set(src.archiveRows.map((r) => Number(r.season)));
  const live = !NO_SEASON_STATES.has(league.state) && !archived.has(seasonYear) ? { season: seasonYear, state: league.state } : null;
  const seasons: SeasonsListBase["seasons"] = [];
  let titles: TitleCount[] = [];
  if (src.on) {
    const teams = [...current];
    const aliases = cleanAliases(fieldAt(league.settings, "historyAliases"));
    for (const r of src.archiveRows) {
      const season = Number(r.season);
      const hist = src.history.get(season);
      const row = { standings: r.standings, awards: r.awards };
      seasons.push({
        season,
        inProgress: false,
        detail: archiveRowDetail(src, r),
        source: seasonSource(row, hist?.source),
        podium: archivedPodium(row),
        teams: archiveLineCount(r.standings),
        finishes: Object.fromEntries(seasonFinishes(row, teams, aliases)),
      });
    }
    for (const [season, h] of src.history) {
      if (archived.has(season) || season >= seasonYear) continue;
      seasons.push({ season, inProgress: true, detail: h.kinds, source: seasonSource(null, h.source), podium: null, teams: 0, finishes: {} });
    }
    seasons.sort((a, b) => b.season - a.season);
    titles = titleCounts(src.archiveRows, teams, (id) => current.find((f) => f.id === id)?.name, aliases);
  }
  const base = { on: src.on, seasonYear, live, seasons, titles };
  return { ...base, bytes: JSON.stringify(base).length };
}

/** The seasons whose matchups are stamped (rollover stamps a season's rows; migration 0072) and have a final result. */
async function seasonsWithFinals(db: HostedDb, leagueId: string): Promise<Set<number>> {
  const cols = await matchupColumns(db);
  if (!cols.seasonYear) return new Set();
  const rows: { season: number | null }[] = await db.select({ season: hostedMatchups.seasonYear }).from(hostedMatchups)
    .where(and(eq(hostedMatchups.leagueId, leagueId), eq(hostedMatchups.status, "final"), isNotNull(hostedMatchups.seasonYear))).groupBy(hostedMatchups.seasonYear);
  return new Set(rows.map((r) => Number(r.season)));
}

/** A final hosted_matchups row as matchupColumns reads it: the later columns only where their migrations ran. */
type FinalRow = { franchiseA: string; franchiseB: string | null; week: number; seasonYear?: number | null; result?: unknown; playoffRound?: number | null; bracket?: string | null };

/** One stamped season's final matchups, in week order. */
async function seasonFinals(db: HostedDb, leagueId: string, season: number): Promise<SeasonFinal[]> {
  const cols = await matchupColumns(db);
  if (!cols.seasonYear) return [];
  return db.select(cols).from(hostedMatchups)
    .where(and(eq(hostedMatchups.leagueId, leagueId), eq(hostedMatchups.seasonYear, season), eq(hostedMatchups.status, "final"))).orderBy(asc(hostedMatchups.week)) as Promise<SeasonFinal[]>;
}

/**
 * The final matchups of the league's completed seasons played here: stamped with a season before the league's own,
 * season then week order. Rows are stamped when they are created (seasonEngine matchupSeasonPatch), so the season under
 * way is stamped too and is left out here. Round and bracket read null where their columns are missing (migrations
 * 0037 and 0039). Empty without the season_year column.
 */
export async function stampedFinals(db: HostedDb, league: { id: string; seasonYear: number }): Promise<PastFinal[]> {
  const cols = await matchupColumns(db);
  if (!cols.seasonYear) return [];
  const rows: FinalRow[] = await db.select(cols).from(hostedMatchups)
    .where(and(eq(hostedMatchups.leagueId, league.id), eq(hostedMatchups.status, "final"), lt(hostedMatchups.seasonYear, Number(league.seasonYear))))
    .orderBy(asc(hostedMatchups.seasonYear), asc(hostedMatchups.week));
  return rows.map((r): PastFinal => ({
    franchiseA: String(r.franchiseA), franchiseB: r.franchiseB ? String(r.franchiseB) : null, week: Number(r.week), season: Number(r.seasonYear),
    result: (r.result ?? null) as StoredResult | null, playoffRound: r.playoffRound ?? null, bracket: r.bracket ?? null,
  }));
}

/**
 * One past season for League History: the imported detail (seasonDetail),
 * with standings built from the season's archive row and matchups from the league's own final matchups wherever the
 * import has none, in the imported shapes the client renders. Only an archived season gets them, so the league's
 * season under way never does. `fromArchive` names the kinds built that way. An imported season reads exactly as before.
 * `opts.kinds` reads only those kinds; asking for standings also reads the matchups,
 * which the standings built from the archive need for points for and the playoff field.
 */
/** The seeds a played season's playoffs started with, by franchise id. Null when the playoffs left none.
 */
async function playoffSeedsOf(db: HostedDb, leagueId: string, season: number): Promise<Record<string, number> | null> {
  const rows: Pick<AuditRow, "payload" | "createdAt">[] = await db.select({ payload: hostedLeagueAudit.payload, createdAt: hostedLeagueAudit.createdAt }).from(hostedLeagueAudit)
    .where(and(eq(hostedLeagueAudit.leagueId, leagueId), eq(hostedLeagueAudit.action, "playoffs_started")));
  const row = rows.find((r) => new Date(r.createdAt).getUTCFullYear() === season);
  const seeds = fieldAt(row?.payload, "seeds");
  return seeds && typeof seeds === "object" && Object.keys(seeds).length ? seeds as Record<string, number> : null;
}

/** One past season as archivedSeasonDetail reads it: seasonDetail's read (seasonHistoryRead.ts), then what the archive and the league's own finals add. */
export interface ArchivedSeasonDetail {
  season: number; on: boolean; importedAt?: Date | string | null;
  archive: { standings: unknown; awards: NonNullable<ArchivedSeasonRow["awards"]> | null; rolledAt: Date | string | null } | null;
  standings: HistoryStandings | null; matchups: HistoryMatchups | null; draft: HistoryDraft | null; transactions: HistoryTransactions | null; rosters: HistoryRosters | null;
  /** The commissioner's podium for the season, when the league's settings were passed and hold one. */
  podiumDecision?: PodiumOverride;
  /** A season played here: its moves by team, from the league's own transactions. */
  movesByTeam?: Record<string, number>;
  /** The kinds built from the archive row and the league's own finals. */
  fromArchive: HistoryKind[];
}

export async function archivedSeasonDetail(db: HostedDb, leagueId: string, season: number, opts: { kinds?: readonly HistoryKind[]; /** The league's settings: its commissioner's adjustments to the season read here. */ settings?: unknown } = {}) {
  const kinds = opts.kinds ? Array.from(new Set<HistoryKind>([...opts.kinds, ...(opts.kinds.includes("standings") ? ["matchups" as const] : [])])) : null;
  const want = (k: HistoryKind) => !kinds || kinds.includes(k);
  const out: ArchivedSeasonDetail = await seasonDetail(db, leagueId, season, kinds ? { kinds } : {});
  // With the league's settings, the season reads as the league does: its commissioner's podium on the archive row.
  const decided = podiumOverrideFor(opts.settings, season);
  if (decided) {
    if (out.archive) out.archive = { ...out.archive, awards: awardsWithPodium(out.archive.awards, decided) };
    out.standings = standingsWithPodium(out.standings, decided);
    out.podiumDecision = decided;
  }
  const built: HistoryKind[] = [];
  if (out.archive && (!out.matchups || !out.standings)) {
    const lines: ArchiveLine[] = Array.isArray(out.archive.standings) ? out.archive.standings : [];
    const finals = out.matchups || !want("matchups") ? [] : await seasonFinals(db, leagueId, season);
    if (finals.length) {
      // Names as the archive has them that season; a team missing from it reads under its current name.
      const franchises: { id: string; name: string }[] = await teamNamesOf(db, leagueId);
      const current = new Map<string, string>(franchises.map((f) => [String(f.id), String(f.name)] as [string, string]));
      const archived = new Map(lines.filter((l) => l.franchiseId).map((l) => [String(l.franchiseId), l] as [string, ArchiveLine]));
      const teamOf = (fid: string) => { const l = archived.get(fid); return { name: l?.name ?? current.get(fid) ?? "Team", manager: l?.manager ?? null }; };
      const matchups = matchupsFromFinals(finals, teamOf);
      if (matchups) { out.matchups = matchups; built.push("matchups"); }
    }
    if (!out.standings && want("standings")) {
      const standings = standingsFromArchive(lines, out.archive.awards, { matchups: out.matchups, playoffField: playoffFieldOf(finals) });
      if (standings) {
        const seeds = await playoffSeedsOf(db, leagueId, season);
        // Points for is rebuilt from the games, which hold a score adjustment but not a team's own.
        const adjusted = historyRowsAdjusted(standings, teamAdjustmentsFor(opts.settings, season));
        out.standings = seeds ? { ...adjusted, rows: adjusted.rows.map((r) => ({ ...r, playoffSeed: seeds[r.teamKey] ?? null })) } : adjusted;
        built.push("standings");
      }
    }
    // A season played here keeps its moves in the league's transactions, not in an import. A pasted season has none,
    // so it keeps showing no count rather than a row of zeros.
    if (built.includes("standings") && !out.transactions && want("transactions")) {
      const until = out.archive.rolledAt ? new Date(out.archive.rolledAt) : null;
      const moves = await seasonMovesByTeam(db, leagueId, season, { until });
      if (Object.keys(moves).length) out.movesByTeam = moves;
    }
  }
  out.fromArchive = built;
  return out;
}

/** A roster row as the keeper sheet reads it. `seat` is the row's slot. */
type KeeperRow = Pick<HostedRosterRow, "playerId" | "keeper" | "acquiredAt" | "acquiredVia"> & { seat: HostedRosterRow["slot"] };

/**
 * Keeper declarations (extra): a team's roster with keeper flags, the count and the deadline. `values` (Keeper and Dynasty
 * Values, Phase 2; the sheet's read, not the declare step's): each player's next season after the raise and his surplus.
 */
export async function keepersState(db: HostedDb, league: SeasonLeague, franchiseId: string | null, nowMs = clockNow(), opts: { values?: boolean } = {}) {
  const s: unknown = league.settings ?? {};
  const count = Number(fieldAt(s, "keepers", "count") ?? 0);
  const cal = resolveCalendar(savedCalendar(s), league.seasonYear, league.mode === "postseason" ? "postseason" : "season");
  // Open through 11:59:59 PM Eastern on the deadline day, in standard time too (a Mar 1 deadline is EST).
  const deadlineMs = etEndOfDayMs(cal.keeperDeadline);
  // `seat` (not `slot`, so the cost read below prices him as it always has): a Minors player keeps free where the league says so.
  const rows: KeeperRow[] = franchiseId ? await db.select({ playerId: hostedRosters.playerId, keeper: hostedRosters.keeper, acquiredAt: hostedRosters.acquiredAt, acquiredVia: hostedRosters.acquiredVia, seat: hostedRosters.slot }).from(hostedRosters).where(and(eq(hostedRosters.leagueId, league.id), eq(hostedRosters.franchiseId, franchiseId))) : [];
  const [names, marks] = await Promise.all([playerNamesFor(db, rows.map((r) => r.playerId)), prospectMarksFor(db, rows.map((r) => String(r.playerId)))]);
  const minorsFree = keeperRules(s).minorsFree;
  // How many teams have declared, counts only (the My Team rail's Keepers card, Oct 14 2026); who kept whom stays private.
  const byTeam = count > 0 ? await rosterCountsByTeam(db, league.id).catch(() => new Map<string, { n: number; keepers: number }>()) : new Map<string, { n: number; keepers: number }>();
  // KE10: a list saved empty on purpose counts as declared where the league's minimum allows it.
  const teams = { declared: Array.from(byTeam.entries()).filter(([fid, t]) => keepersDeclared(t.keepers, { count, min: fieldAt(s, "keepers", "min") as number | null | undefined }, keepersSaved(s, fid, Number(league.seasonYear)))).length, of: byTeam.size };
  // KE6: once this season's cut ran, every flag is reset and the roster is the kept players, so the page
  // reads "locked", not "0 declared". `lockedKept` is the team's count until a draft or the season adds to its roster.
  const locked = count > 0 && Number(fieldAt(s, "keepers", "cutSeason")) === Number(league.seasonYear);
  // Drafted before the deadline: every player drafted stays, so there is nothing to declare until next season.
  const drafted = count > 0 && !locked && draftedBeforeKeepers(league, cal, etDate(nowMs));
  const daysLeft = keyDates(cal, etDate(nowMs)).find((k) => k.key === "keeperDeadline")?.daysAway ?? null;
  // A dynasty salary league releases instead of declaring: every player stays unless his team unchecks him,
  // open from the rollover (keepers.releaseSeason) to the deadline, once a season.
  const kind = keeperCutKind(league);
  const releaseOpen = kind === "releases" && Number(fieldAt(s, "keepers", "releaseSeason")) === Number(league.seasonYear) && Number(fieldAt(s, "keepers", "cutSeason")) !== Number(league.seasonYear);
  const mode: "keep" | "release" | null = kind === "releases" ? "release" : count > 0 ? "keep" : null;
  // In the release window a player added since the rollover is this season's signing (carriedIntoRelease): he shows as
  // kept and `signed` tells the page he cannot be released here (a plain drop releases him).
  // Beside each box, what keeping him costs: his salary after the raise or
  // his keeper round. A signing keeps the salary he signed for, since the release cut never raises him.
  const costs = await playerCostsFor(db, league, rows);
  // Before the deadline (Phase 2, surface 10): his salary after the raise and his surplus at it; in a release, the players
  // worth less than their new salary are under water. A signing keeps his salary, so he carries no surplus line here.
  const read = opts.values !== false && mode && rows.length
    ? await outlooksFor(db, league, rows.map((r) => ({ ...r, franchiseId })), { costs, teams: Number(league.teamCount) || 12 }).catch((e: unknown) => { console.warn("[keepersState] keeper values unavailable:", reasonOf(e)); return null; })
    : null;
  const players = rows.map((r) => {
    const signed = mode === "release" && !carriedIntoRelease(s, r);
    const view = costs.get(String(r.playerId))?.view ?? null;
    const o = read && !signed ? read.outlooks.get(String(r.playerId)) : null;
    const v = o ? keeperSheetValue(read!.ctx, o, { release: mode === "release" }) : null;
    return {
      playerId: r.playerId, keeper: !!r.keeper || signed, name: names[r.playerId] ?? r.playerId, cost: view ? (signed ? view.cell : view.keep) : null, ...(signed ? { signed: true } : {}),
      // Dec 9 2026: the sheet counts a free Minors keeper outside the limit (keeperSheetCanAdd), and draws the orange P and
      // purple M. Each key rides along only when true, as `signed` does.
      ...(isMinorsSlot(r.seat) ? { minors: true, ...(minorsFree ? { free: true } : {}) } : {}),
      ...(marks.get(String(r.playerId))?.prospect ? { prospectMark: true } : {}), ...(marks.get(String(r.playerId))?.inMinors ? { minorsMark: true } : {}),
      ...(v?.sub ? { value: v.sub } : {}), ...(v?.underWater ? { underWater: true } : {}),
    };
  });
  const under = players.filter((p) => p.underWater).length;
  const values = read ? { note: keeperSheetNote(read.ctx), underWater: under, line: under ? underWaterLine(under) : null } : null;
  // The kept count stands until a draft adds to the roster. A league in the offseason with this season's cut behind it
  // has usually played the season (the rollover moves it to predraft and the next year), so it asks whether a draft
  // started since the cut.
  const state = String(league.state);
  const beforeDraft = locked && !!franchiseId && (state === "setup" || state === "predraft" || (state === "offseason"
    && !(await db.select({ id: hostedDrafts.id }).from(hostedDrafts).where(and(eq(hostedDrafts.leagueId, league.id), gt(hostedDrafts.startedAt, new Date((fieldAt(s, "keepers", "cutAt") ?? 0) as string | number)))).limit(1)).length));
  return {
    count, mode, deadline: cal.keeperDeadline, drafted, open: !locked && !drafted && (count > 0 || releaseOpen) && nowMs <= deadlineMs, deadlineMs, daysLeft, teams, players, values,
    locked, lockedSeason: locked ? Number(league.seasonYear) : null, lockedKept: beforeDraft ? rows.length : null,
    // KE10: this team's list was saved for the season (an empty list saved on purpose reads as declared).
    saved: !!franchiseId && keepersSaved(s, franchiseId, Number(league.seasonYear)),
  };
}

/**
 * Players and declared keepers per team, when the rosters table is there (fun kinds never fill it). Shared by the
 * invite preview's seat cards and the commissioner's Members screen.
 */
export async function rosterCountsByTeam(db: HostedDb, leagueId: string): Promise<Map<string, { n: number; keepers: number }>> {
  const counts = new Map<string, { n: number; keepers: number }>();
  if (!(await tableExists(db, "hosted_rosters").catch(() => false))) return counts;
  const rows: { franchiseId: string; n: string; keepers: string }[] = await db.select({ franchiseId: hostedRosters.franchiseId, n: sql<string>`count(*)`, keepers: sql<string>`count(*) filter (where ${hostedRosters.keeper})` }).from(hostedRosters).where(eq(hostedRosters.leagueId, leagueId)).groupBy(hostedRosters.franchiseId);
  for (const r of rows) counts.set(r.franchiseId, { n: Number(r.n), keepers: Number(r.keepers) });
  return counts;
}

/**
 * The longest keeper list a save takes: far past any roster (every id must be on the team's roster to be kept), so
 * each per-player check and write below runs a bounded number of times.
 */
export const KEEPER_LIST_MAX = 500;

/** Declare a team's keepers. `opts.commissioner` lets the commissioner declare for any team after the deadline (keeper customization). */
export async function declareKeepers(db: HostedDb, league: SeasonLeague & { settings: unknown }, franchiseId: string, playerIdsSent: string[], nowMs = clockNow(), opts: { commissioner?: boolean } = {}) {
  // Each player once, as the app's save sends them (appDynastyWrites.ts).
  const playerIds = Array.from(new Set(playerIdsSent.map(String)));
  if (playerIds.length > KEEPER_LIST_MAX) throw err("too_many_keepers", `A keeper list names at most ${KEEPER_LIST_MAX} players`);
  const st = await keepersState(db, league, franchiseId, nowMs, { values: false });
  // KE6: after this season's cut a save would only write flags nothing reads. Undo Keeper Cut reopens them.
  if (Number(fieldAt(league.settings, "keepers", "cutSeason")) === Number(league.seasonYear)) throw err("keepers_locked", `${st.mode === "release" ? "Salaries" : "Keepers"} are locked for ${league.seasonYear}.`);
  // A dynasty salary league sends the players it keeps the same way; the rest are its releases.
  if (st.mode === "release") {
    if (!st.open && !opts.commissioner) throw err("keeper_deadline", "Releases open at the rollover and close at the deadline.");
  } else if (st.count === 0) throw err("no_keepers", "this league does not keep players");
  // Player pool: under a grace or immediate rule a player outside the pool cannot be kept.
  const pool = resolvePool(league.settings);
  if (pool.mode !== "all" && pool.crossLeague !== "keep") {
    for (const pid of playerIds) {
      const c = await checkPool(db, league.settings, pid, pool);
      if (!c.ok) throw err("keeper_outside_pool", `${c.message ?? "That player is outside the pool."} He cannot be kept.`);
    }
  }
  // Some spots are only for prospect or rookie-eligible players.
  const rules = keeperRules(league.settings);
  if (rules.prospectSpots > 0 && playerIds.length) {
    const rows: Pick<HostedRosterRow, "playerId" | "slot">[] = await teamSlotsOf(db, league.id, franchiseId);
    const picked = rows.filter((r) => playerIds.includes(r.playerId));
    const flags = await prospectFlags(db, league, picked);
    const problem = keeperProblem(picked.map((r) => ({ slot: r.slot, prospect: flags.get(r.playerId) === true })), rules);
    if (problem) throw err("too_many_keepers", problem);
  }
  // Keeper customization: position caps, years limits and a cost that passed the first round.
  if (playerIds.length) {
    const problem = await keeperSetProblemFor(db, league, franchiseId, playerIds);
    if (problem) throw err("too_many_keepers", problem);
  }
  return setKeepers(db, league.id, franchiseId, playerIds, opts.commissioner ? null : st.deadlineMs, nowMs);
}

/** Prospect or rookie eligible, by this league's Minors slot rules or MLB rookie status. */
export async function prospectFlags(db: HostedDb, league: Parameters<typeof rosterStatusFor>[1], rows: { playerId: string; slot: string | null }[]): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>();
  if (!rows.length) return out;
  const st = await rosterStatusFor(db, league, rows).catch(() => new Map<string, RosterStatus>());
  for (const r of rows) { const s = st.get(r.playerId); out.set(r.playerId, !!s && (s.minorsOk || s.rookie)); }
  return out;
}
