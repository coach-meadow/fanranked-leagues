/**
 * Season engine (FR-SCR-5, FR-ONB-5): H2H schedule generation, matchup
 * scoring off the ledger + lineups, season standings for every format, and
 * the league lifecycle state machine.
 */
import { and, asc, eq, or, isNull, gte, lte, type SQL } from "drizzle-orm";
import { clockNow } from "../lib/clock";

import { etMidnightMs } from "../../shared/hosted/etTime";
import { isReserveSlot, isMinorsSlot, isNonScoringSlot, slotRank, isPitcherSeat } from "../../shared/hosted/rosterSlots";
import { hostedMatchups, type HostedMatchup } from "../../shared/models/hostedMatchups";
import { hostedLeagues, hostedFranchises, hostedLeagueAudit, type HostedFranchise } from "../../shared/models/hostedLeagues";
import { hostedLineups, hostedRosters, type HostedRosterRow } from "../../shared/models/hostedRosters";
import { type HostedDb } from "./core/db";
import { err } from "./core/errors";
import { franchiseTotals, lastLedgerDay, playerTotalsByDay, playerTotalsForRuns } from "./scoring/ledger";
import { ledgerRows } from "./scoring/foldedLedger";
import { starterRuns } from "../../shared/hosted/teamDayTotals";
import { playerDailyTotals } from "./fun/roundTotals";
import { players } from "../../shared/models/players";
import { inArray } from "drizzle-orm";
import { resolveRules, rulesOn, matchupRules, capWindowOf, capByGames, minimumVoids, underIpMinimum, underGamesMinimum, hitterGamePlayed, type DayLine, capBySlot, capsOn, capPitching, capCountOrder, slotCapOf, seatedLine, type PitchDay, type LeagueRules } from "../../shared/hosted/rules";
import { fieldAt, spreadOf } from "../../shared/hosted/jsonRead";
import { leagueScoringRead, exclusionKey, medianGameOn, medianModeOf, medianRecord, pointsVsMedian, categoriesVsMedian, settingsOn, zeroZeroOf, zeroZeroMarks, type GameExclusion, type PointsMedianSide, type CategoryMedianSide } from "../../shared/hosted/scoringExtras";
import { finalSeasonRead, seasonClosedAt } from "../../shared/hosted/seasonOver";
import { leagueScoringWindows } from "../../shared/hosted/seasonWindow";
import { resolveDivisions, divisionOf, h2hModeOf, matchupRecord, resolveTiebreakers, rankStandings, divisionPairings, validateCustomMatchups, withByeRows, opponentsPerPeriodOf, breakMatchupTie, matchupTiebreakersApply, matchupTiebreakersOf, playoffTiebreakersOf, type StandingRow, type Tiebreaker, type CustomMatchup, type MatchupTiebreaker } from "../../shared/hosted/standings";
import { matchupSide, toiletBowlFormatOf } from "../../shared/hosted/bracket";
import { adjustedResult, applyRotoAdjustments, applySeasonPointAdjustments, applyTeamAdjustments, baseResult, markAdjustedRows, matchupAdjustmentFor, readsWholeSeason, teamAdjustmentsFor, type ResultAdjustment } from "../../shared/hosted/commishOverrides";
import { columnExists, tableExists } from "./schemaProbe";
import { isReadKey } from "../../shared/hosted/scoringExtras";
import { resolveMilbScoring } from "../../shared/hosted/milbScoring";
import { isH2h } from "@shared/hosted/setup";
import { resolveCalendar, type LeagueCalendar } from "@shared/hosted/calendar";
import { seasonModeApplies } from "@shared/hosted/seasonMode";
import { hostedScoringEvents } from "../../shared/models/hostedScoring";
import { milbLinesFor } from "./milbScoring";
import { sumStatLines as sumLines } from "../../shared/hosted/scoringFormats";
import { dayMarkFor, zeroDays, penaltyTotal, rangesSkipping } from "../../shared/hosted/legalityEnforcement";
import { validateWindows } from "@shared/hosted/scoringPeriods";
import { bumpLeague } from "./leagueReadCache";
import { scoredWindowsFor } from "./seasonMode";
import { clampToWindows } from "../../shared/hosted/calendar";
import { captureWeekRules, settingsForWeek, weekRulesFor, withWeekRules, type WeekRules } from "../../shared/hosted/weekRules";
import { leagueById, leagueSettingsOf, lockLeagueSettings, requireLeague, rosterRowsOf, teamIdsOf, teamPlayerIdsOf, teamRowsInOrder, savedRulesOf } from "./rows";

/** Matchup columns every deployment has (0033); playoff_round (0037) and bracket (0039) may be missing in prod. */
const MATCHUP_BASE = { id: hostedMatchups.id, leagueId: hostedMatchups.leagueId, week: hostedMatchups.week, franchiseA: hostedMatchups.franchiseA, franchiseB: hostedMatchups.franchiseB, startsOn: hostedMatchups.startsOn, endsOn: hostedMatchups.endsOn, status: hostedMatchups.status, result: hostedMatchups.result };

/** MATCHUP_BASE with the later columns this database has (matchupColumns). */
type MatchupColumns = typeof MATCHUP_BASE & { playoffRound?: typeof hostedMatchups.playoffRound; bracket?: typeof hostedMatchups.bracket; seasonYear?: typeof hostedMatchups.seasonYear };

/**
 * A hosted_matchups row as matchupColumns reads it: the 0033 columns always, the later ones only where they exist,
 * and the stored result in the shape scoring writes it.
 */
export type MatchupRow = Pick<HostedMatchup, "id" | "leagueId" | "week" | "franchiseA" | "franchiseB" | "startsOn" | "endsOn" | "status"> & { result: WeekResult | null } & Partial<Pick<HostedMatchup, "playoffRound" | "bracket" | "seasonYear">>;

/**
 * The league as scoring reads it: the hosted_leagues row, or the parts of it a caller outside this module holds.
 * `settings` is jsonb with no schema, so every read of it goes through its owner or jsonRead.
 */
export type ScoringLeague = { id: string; seasonYear: number; settings: unknown; kind?: string | null; mode?: string | null; state?: string | null };

/** One side's league median game on a stored result. */
type MedianSide = PointsMedianSide | CategoryMedianSide;

/**
 * A matchup's result as this module computes and stores it (hosted_matchups.result). `kind` is "bye", "h2h_points"
 * (`a`, `b`, `winner`) or "h2h_categories" (`wins`, `losses`, `ties`, `perCategory`); a final week adds its marks.
 */
export type WeekResult = {
  kind: string;
  a?: number; b?: number; winner?: "a" | "b" | "tie";
  penalties?: { a: number; b: number };
  wins?: number; losses?: number; ties?: number; perCategory?: H2HCategoryResult["perCategory"];
  ipMinimum?: { a: boolean; b: boolean };
  gamesMinimum?: { a: boolean; b: boolean; need: number };
  penaltyNote?: string;
  median?: { a?: MedianSide; b?: MedianSide };
  adjusted?: ResultAdjustment;
  zeroZero?: number; notCounted?: true;
  tiebreak?: MatchupTiebreaker;
};

/** A week's matchup with the result scoring gives it. */
type ScoredMatchup = { matchup: MatchupRow; result: WeekResult };


/** Every hosted_matchups column that exists today. playoff_round (0037) and bracket (0039)
 *  are probed so a full-row read never fails on a database that has not had those
 *  migrations; callers that need them read `row.playoffRound ?? null` / `row.bracket ?? null`. */
export async function matchupColumns(db: HostedDb): Promise<MatchupColumns> {
  const cols: MatchupColumns = { ...MATCHUP_BASE };
  if (await columnExists(db, "hosted_matchups", "playoff_round")) cols.playoffRound = hostedMatchups.playoffRound;
  if (await columnExists(db, "hosted_matchups", "bracket")) cols.bracket = hostedMatchups.bracket;
  if (await columnExists(db, "hosted_matchups", "season_year")) cols.seasonYear = hostedMatchups.seasonYear;
  return cols;
}

/**
 * This season's matchups only (hardening plan 1.1). Rows stamped with an older season are the
 * archive; unstamped rows count as current until the backfill in migration 0072 runs. Without
 * the column, the season is the calendar year the week ends in.
 */
export async function matchupScope(db: HostedDb, league: { id: string; seasonYear: number }): Promise<SQL> {
  if (await columnExists(db, "hosted_matchups", "season_year")) {
    return and(eq(hostedMatchups.leagueId, league.id), or(eq(hostedMatchups.seasonYear, league.seasonYear), isNull(hostedMatchups.seasonYear)))!;
  }
  return and(eq(hostedMatchups.leagueId, league.id), gte(hostedMatchups.endsOn, `${league.seasonYear}-01-01`), lte(hostedMatchups.endsOn, `${league.seasonYear}-12-31`))!;
}

export async function matchupScopeById(db: HostedDb, leagueId: string): Promise<SQL> {
  const [league]: { id: string; seasonYear: number }[] = await db.select({ id: hostedLeagues.id, seasonYear: hostedLeagues.seasonYear }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  return league ? matchupScope(db, league) : eq(hostedMatchups.leagueId, leagueId);
}

/** The season stamp for a new matchup row, once the column exists. */
export async function matchupSeasonPatch(db: HostedDb, seasonYear: number | null | undefined): Promise<{ seasonYear?: number }> {
  return seasonYear != null && (await columnExists(db, "hosted_matchups", "season_year")) ? { seasonYear: Number(seasonYear) } : {};
}

/** Rollover: stamp this season's rows before the year advances, so they become the archive. */
export async function stampMatchupSeason(db: HostedDb, leagueId: string, seasonYear: number): Promise<number> {
  if (!(await columnExists(db, "hosted_matchups", "season_year"))) return 0;
  const rows: { id: string }[] = await db.update(hostedMatchups).set({ seasonYear }).where(and(eq(hostedMatchups.leagueId, leagueId), isNull(hostedMatchups.seasonYear))).returning({ id: hostedMatchups.id });
  return rows.length;
}
import {
  h2hCategories, h2hPoints, pointsScore, roundPoints, rotoStandings, sumStatLines, type StatLine,
  DEFAULT_POINTS_WEIGHTS, DEFAULT_ROTO_CATS, isPointsFormat, scoringContext, isPitcherStat, type H2HCategoryResult,
} from "../../shared/hosted/scoringFormats";
import { twoWayRule, expandForScoring } from "./twoWay";
import { FIELDING_KEYS } from "../../shared/hosted/statCatalog";
import { franchiseStints, heldLineupDays } from "./rosterHistory";
import { scoresByDay, countedSeatsByDay, countedFromSeats, countedDaySettled, daysBetween, seatsOnDays, bestBallOn, bestBallStartersByDay, type DaySeats } from "./dayLineups";
import { gameFor, customSlotsFor } from "./fun/dynastyShell";
import { etDate } from "./scoring/statSync";

/** Finished game days, per matchup side pair (hardening plan 1.6). */
const DAY_TOTALS_TTL_MS = 10 * 60_000;
const dayTotalsCache = new Map<string, { at: number; totals: Map<string, StatLine> }>();
/** Test hook and correction hook: forget every remembered day. */
export function resetDayTotalsCache() { dayTotalsCache.clear(); }
/** Forget one league's remembered days (every key starts with the league id): a stored result never reads a stale day (A8). */
export function forgetLeagueDayTotals(leagueId: string) {
  const prefix = `${leagueId}|`;
  for (const k of Array.from(dayTotalsCache.keys())) if (k.startsWith(prefix)) dayTotalsCache.delete(k);
}
/** A remembered entry while it is fresh, else undefined. */
function freshDayTotals(key: string): Map<string, StatLine> | undefined {
  const hit = dayTotalsCache.get(key);
  return hit && Date.now() - hit.at < DAY_TOTALS_TTL_MS ? hit.totals : undefined;
}
/** Remember an entry; past a few thousand entries the stale ones go first, so the map never grows without bound. */
function rememberDayTotals(key: string, totals: Map<string, StatLine>) {
  if (dayTotalsCache.size >= 20_000) {
    const now = Date.now();
    for (const [k, v] of Array.from(dayTotalsCache.entries())) if (now - v.at >= DAY_TOTALS_TTL_MS) dayTotalsCache.delete(k);
  }
  dayTotalsCache.set(key, { at: Date.now(), totals });
}

// ── Schedule generation (circle-method round robin) ──────────────────────────

export interface WeekWindow { week: number; startsOn: string; endsOn: string }

const SCHEDULE_INSERT_BATCH = 500;

export function roundRobinPairings(franchiseIds: string[], weeks: number): { week: number; a: string; b: string | null }[] {
  const ids = [...franchiseIds];
  const odd = ids.length % 2 === 1;
  if (odd) ids.push("__BYE__");
  const n = ids.length;
  const rounds = n - 1;
  const out: { week: number; a: string; b: string | null }[] = [];
  let rotation = ids.slice(1);
  for (let week = 1; week <= weeks; week++) {
    const r = (week - 1) % rounds;
    void r;
    const current = [ids[0], ...rotation];
    for (let i = 0; i < n / 2; i++) {
      const a = current[i];
      const b = current[n - 1 - i];
      if (a === "__BYE__") out.push({ week, a: b, b: null });
      else if (b === "__BYE__") out.push({ week, a, b: null });
      else out.push({ week, a, b });
    }
    rotation = [rotation[rotation.length - 1], ...rotation.slice(0, rotation.length - 1)];
  }
  return out;
}

/**
 * The season's pairings when each team plays `perPeriod` opponents a period: a period takes that many
 * rounds of the same round robin, so no pair meets twice in a period and every pair meets as evenly as the season
 * allows (22 weeks of 7 games in a 30-team league: 5 or 6 meetings). Past one opponent there are no bye rows: in an
 * odd league the team sitting out a round just plays one game fewer that period, except that playing every other
 * team takes every round, one more than the count, so nobody comes up short.
 */
export function periodPairings(franchiseIds: string[], periods: number, perPeriod: number): { week: number; a: string; b: string | null }[] {
  if (perPeriod <= 1) return roundRobinPairings(franchiseIds, periods);
  const n = franchiseIds.length;
  const rounds = n % 2 === 1 && perPeriod === n - 1 ? n : perPeriod;
  return roundRobinPairings(franchiseIds, periods * rounds)
    .filter((p) => p.b != null)
    .map((p) => ({ ...p, week: Math.ceil(p.week / rounds) }));
}

/** A league asking for several opponents a period needs the 0120 index (the table probe answers for an index too). */
async function requireSeveralOpponentsIndex(db: HostedDb): Promise<void> {
  if (!(await tableExists(db, "hosted_matchups_game_idx"))) throw err("not_ready", "Several opponents a period opens once migration 0120 is applied");
}

export async function generateSchedule(db: HostedDb, leagueId: string, windows: WeekWindow[], opts: { divisionWeeks?: number } = {}) {
  // Custom scoring periods: windows may be any length, but never out of order or overlapping.
  const badWindows = validateWindows(windows);
  if (badWindows) throw err("bad_request", badWindows);
  return db.transaction((tx: HostedDb) => generateScheduleTx(tx, leagueId, windows, opts));
}

/** generateSchedule inside the caller's transaction (a rebuild deletes and builds in one, SP3). */
async function generateScheduleTx(tx: HostedDb, leagueId: string, windows: WeekWindow[], opts: { divisionWeeks?: number } = {}) {
  {
    const lgRow = await requireLeague(tx, leagueId);
    // Hardening plan 1.1: only this season's rows block a new schedule; last season's are the archive.
    const existing: { id: string }[] = await tx.select({ id: hostedMatchups.id }).from(hostedMatchups).where(await matchupScope(tx, lgRow)).limit(1);
    if (existing.length > 0) throw err("schedule_exists", "league already has a schedule");
    const seasonPatch = await matchupSeasonPatch(tx, lgRow.seasonYear);
    const franchises: HostedFranchise[] = await teamRowsInOrder(tx, leagueId);
    if (franchises.length < 2) throw err("too_small", "need at least 2 franchises");
    const byWeek = new Map(windows.map((w) => [w.week, w]));
    // Division weeks (plan 2.6): the last N weeks pair division rivals.
    const lg = await leagueById(tx, leagueId);
    const divisions = resolveDivisions(lg?.settings);
    const ids: string[] = franchises.map((f) => f.id);
    const dw = divisions ? Math.max(0, Math.min(windows.length - 1, Number(opts.divisionWeeks ?? fieldAt(lg?.settings, "schedule", "divisionWeeks") ?? 0))) : 0;
    const asked = opponentsPerPeriodOf(lg?.settings);
    if (asked > ids.length - 1) throw err("bad_request", `${asked} opponents a period needs at least ${asked + 1} teams`);
    if (asked > 1 && dw > 0) throw err("bad_request", "Division weeks need one opponent a period");
    if (asked > 1) await requireSeveralOpponentsIndex(tx);
    let pairings: { week: number; a: string; b: string | null }[] = periodPairings(ids, windows.length - dw, asked);
    if (dw > 0 && divisions) {
      const start = windows.length - dw + 1;
      pairings = [...pairings, ...divisionPairings(divisions, ids, dw, start)];
      for (const id of ids) if (divisionOf(divisions, id) == null) for (let w = start; w <= windows.length; w++) pairings.push({ week: w, a: id, b: null });
    }
    const rows: (typeof hostedMatchups.$inferInsert)[] = [];
    for (const p of pairings) {
      const w = byWeek.get(p.week);
      if (!w) continue;
      rows.push({
        leagueId, week: p.week, franchiseA: p.a, franchiseB: p.b,
        startsOn: w.startsOn, endsOn: w.endsOn, ...seasonPatch,
      });
    }
    // A season of several opponents a period runs to thousands of rows, so they go in batches.
    for (let i = 0; i < rows.length; i += SCHEDULE_INSERT_BATCH) await tx.insert(hostedMatchups).values(rows.slice(i, i + SCHEDULE_INSERT_BATCH));
    return { inserted: rows.length, weeks: windows.length };
  }
}

/** Throw the season's schedule away and build it again (onboarding gap 3, Sep 24 2026): only while no week has been scored. */
export async function rebuildSchedule(db: HostedDb, leagueId: string, windows: WeekWindow[], opts: { divisionWeeks?: number } = {}) {
  // Refuse bad windows before the delete, or the old schedule is gone and nothing replaces it.
  const badWindows = validateWindows(windows);
  if (badWindows) throw err("bad_request", badWindows);
  return db.transaction((tx: HostedDb) => rebuildScheduleTx(tx, leagueId, windows, opts));
}

/**
 * rebuildSchedule inside the caller's transaction. The delete and the build are one transaction: a build
 * that fails (a team count too small for the opponents a period) leaves the old schedule as it was.
 */
export async function rebuildScheduleTx(tx: HostedDb, leagueId: string, windows: WeekWindow[], opts: { divisionWeeks?: number } = {}) {
  const badWindows = validateWindows(windows);
  if (badWindows) throw err("bad_request", badWindows);
  const lg = await requireLeague(tx, leagueId);
  const rows: { id: string; status: string }[] = await tx.select({ id: hostedMatchups.id, status: hostedMatchups.status }).from(hostedMatchups).where(await matchupScope(tx, lg));
  if (rows.some((r) => r.status === "final")) throw err("locked", "A week has been scored; the schedule can only be edited week by week now");
  await tx.delete(hostedMatchups).where(await matchupScope(tx, lg));
  return generateScheduleTx(tx, leagueId, windows, opts);
}

/**
 * Build the season's regular schedule again on the dates it already has (SP3), inside the caller's transaction: after
 * the teams or their divisions change. Null when the league has no regular schedule yet. `skipIfScored`: a scored
 * week leaves the schedule as it is (null) instead of refusing the caller's change.
 */
export async function rebuildOnStoredDatesTx(tx: HostedDb, leagueId: string, opts: { skipIfScored?: boolean } = {}): Promise<number | null> {
  const regular: { week: number; startsOn: string; endsOn: string; status: string }[] = await tx.select({ week: hostedMatchups.week, startsOn: hostedMatchups.startsOn, endsOn: hostedMatchups.endsOn, status: hostedMatchups.status })
    .from(hostedMatchups).where(and(await matchupScopeById(tx, leagueId), isNull(hostedMatchups.playoffRound)));
  if (!regular.length) return null;
  if (opts.skipIfScored && regular.some((r) => r.status === "final")) return null;
  const byWeek = new Map<number, { week: number; startsOn: string; endsOn: string }>();
  for (const r of regular) {
    const w = byWeek.get(r.week) ?? { week: r.week, startsOn: String(r.startsOn), endsOn: String(r.endsOn) };
    if (String(r.startsOn) < w.startsOn) w.startsOn = String(r.startsOn);
    if (String(r.endsOn) > w.endsOn) w.endsOn = String(r.endsOn);
    byWeek.set(r.week, w);
  }
  return (await rebuildScheduleTx(tx, leagueId, Array.from(byWeek.values()).sort((a, b) => a.week - b.week))).weeks;
}

// ── Matchup scoring ──────────────────────────────────────────────────────────

/** Players counted for a franchise in a scoring window: the weekly lineup's
 *  non-reserve slots when one is set; otherwise every rostered player not on
 *  IL/minors (the forgiving default so unset lineups still score). */
export async function scoringPlayers(tx: HostedDb, leagueId: string, franchiseId: string, week: number, season: number): Promise<string[]> {
  return (await scoringSeats(tx, leagueId, franchiseId, week, season)).ids;
}

/** scoringPlayers (same players, same order) and the slot each one held for the week: the week's lineup, else the
 *  roster slot now.
 */
export async function scoringSeats(tx: HostedDb, leagueId: string, franchiseId: string, week: number, season: number): Promise<{ ids: string[]; slotOf: Record<string, string> }> {
  const [lineup]: (typeof hostedLineups.$inferSelect)[] = await tx
    .select()
    .from(hostedLineups)
    .where(and(
      eq(hostedLineups.franchiseId, franchiseId),
      eq(hostedLineups.periodKey, `W${week}-${season}`),
    ));
  const slotOf: Record<string, string> = {};
  if (lineup) {
    const assignments = lineup.assignments as Record<string, string[]>;
    const kept = Object.entries(assignments).filter(([slot]) => !isNonScoringSlot(slot));
    for (const [slot, ids] of kept) for (const id of ids ?? []) slotOf[id] ??= slot;
    return { ids: kept.flatMap(([, ids]) => ids), slotOf };
  }
  const roster: HostedRosterRow[] = await tx
    .select()
    .from(hostedRosters)
    .where(and(eq(hostedRosters.leagueId, leagueId), eq(hostedRosters.franchiseId, franchiseId)));
  const kept = roster.filter((r) => !isReserveSlot(r.slot));
  for (const r of kept) if (r.slot) slotOf[r.playerId] ??= String(r.slot);
  return { ids: kept.map((r) => r.playerId), slotOf };
}

/** The days a week's totals are read over: a matchup row, or any window (windowTotals). */
type DayWindow = { startsOn: string; endsOn: string };

/** A matchup week counted through its caps (`rules`, already scaled to the matchup by matchupRules); `leftOut` collects what the caps left out. */
async function cappedWeekTotals(tx: HostedDb, league: ScoringLeague, m: DayWindow, fids: string[], week: number, rules: LeagueRules, leftOut?: Map<string, CapLeftOut[]>): Promise<Map<string, StatLine>> {
  const tw = twoWayRule(league.settings);
  const ex = leagueScoringRead(league);
  const skip = new Map(fids.map((fid) => [fid, new Set(zeroDays(league.settings, fid, m.startsOn, m.endsOn))]));
  if (scoresByDay(league)) return slotCappedFranchiseTotals(tx, league, fids, m.startsOn, m.endsOn, rules, tw, { exclude: ex, skip, leftOut });
  // NF-6: the roster history bounds each team's players to the days it held them, as the uncapped path does (heldDaysFor).
  const lineups: { franchiseId: string; playerIds: string[] }[] = [];
  const counted = new Map<string, Map<string, Set<string>>>();
  for (const fid of fids) {
    const base = await scoringPlayers(tx, league.id, fid, week, league.seasonYear);
    lineups.push(heldCapLineup(fid, base, await heldDaysFor(tx, league, fid, week, base, m.startsOn, m.endsOn), tw, counted));
  }
  return cappedFranchiseTotals(tx, lineups, m.startsOn, m.endsOn, rules, hitterSlotsOf(league), { exclude: ex, skip, counted, leftOut });
}

/**
 * One team's lineup for cappedFranchiseTotals: `base` all window, or, with roster history (`byDay`, heldDays), every
 * player it held on some day, each day's players set in `counted` so a day counts only the players the team held then.
 */
function heldCapLineup(fid: string, base: string[], byDay: Map<string, string[]> | null, tw: ReturnType<typeof twoWayRule>, counted: Map<string, Map<string, Set<string>>>): { franchiseId: string; playerIds: string[] } {
  if (!byDay) return { franchiseId: fid, playerIds: expandForScoring(base, tw) };
  const days = new Map(Array.from(byDay, ([d, ids]) => [d, new Set(expandForScoring(ids, tw))] as const));
  counted.set(fid, days);
  return { franchiseId: fid, playerIds: Array.from(new Set(Array.from(days.values()).flatMap((ids) => Array.from(ids)))) };
}

/**
 * What a matchup's caps left out of each side's score, read through the same counting the
 * score uses (weekTotalsFor), so the box score and the day by day view can leave the same lines out. `rules` are the
 * caps the matchup counted under (matchupRules). Null when the league has no games, starts or innings cap.
 */
export async function matchupCapLeftOut(db: HostedDb, league: ScoringLeague, m: { startsOn: string; endsOn: string; week: number }, fids: string[]): Promise<{ rules: LeagueRules; leftOut: Map<string, CapLeftOut[]> } | null> {
  const rules = matchupRules(resolveRules(savedRulesOf(league.settings)), league.settings, String(m.startsOn), String(m.endsOn));
  if (!capsOn(rules)) return null;
  const leftOut = new Map<string, CapLeftOut[]>(fids.map((fid) => [fid, []]));
  await cappedWeekTotals(db, league, m, fids, m.week, rules, leftOut);
  return { rules, leftOut };
}

/**
 * One week's stat totals for the given franchises (one side for a bye, two for a matchup). Daily-seat
 * leagues sum each game day's starters; weekly leagues sum the week's scoring players. Excluded games
 * and dates (settings.scoring.excludeGames) never count. With a games, starts or innings cap on, the
 * week counts day by day in date order, then by first pitch within a day, through the caps.
 */
async function weekTotalsFor(tx: HostedDb, league: ScoringLeague, m: DayWindow, fids: string[], week: number): Promise<Map<string, StatLine>> {
  const tw = twoWayRule(league.settings);
  const ex = leagueScoringRead(league);
  // SC10: the per-matchup caps scale with the matchup's length (a two-week playoff round counts twice the starts).
  const rules = matchupRules(resolveRules(savedRulesOf(league.settings)), league.settings, String(m.startsOn), String(m.endsOn));
  if (capsOn(rules)) return cappedWeekTotals(tx, league, m, fids, week, rules);
  if (scoresByDay(league)) {
    // Dynasty (SCV acceptance, Sep 3): every game day counts that day's seated
    // starters, the same seat the My Team day view shows and locks.
    // Best ball (P0, Sep 26 2026): the day's best legal lineup from the whole active roster instead.
    const today = etDate(clockNow());
    const acc = new Map<string, StatLine[]>(fids.map((fid) => [fid, []]));
    const exKey = exclusionKey(ex);
    // A weekly best ball day is remembered only once its week is over: a later day of the week can change the held pick.
    const settled = countedDaySettled(league, today);
    // Hardening plan 1.6: a finished day's totals are remembered for ten minutes; only today is
    // recomputed on every poll. A correction lands within one cache window.
    // Illegal-roster enforcement: a team marked "zero_lineup" for the day seats nobody.
    const plan = daysBetween(m.startsOn, m.endsOn).map((day) => {
      const zero = fids.map((fid) => !!dayMarkFor(league.settings, fid, day).zero);
      const cacheKey = `${league.id}|${fids.join("|")}|${day}|${zero.map((z) => (z ? 1 : 0)).join("")}${exKey ? `|${exKey}` : ""}`;
      return { day, zero, cacheKey, totals: (settled(day) ? freshDayTotals(cacheKey) : undefined) ?? null as Map<string, StatLine> | null };
    });
    const missing = plan.filter((p) => !p.totals);
    if (missing.length) {
      const days = missing.map((p) => p.day);
      const counted = await countedPlayersByDay(tx, league, fids, days, today, ex);
      const everyone = Array.from(new Set(Array.from(counted.values()).flatMap((byFid) => Array.from(byFid.values()).flatMap((c) => c.ids))));
      const sorted = [...days].sort();
      const byDay = await playerTotalsByDay(tx, everyone, sorted[0], sorted[sorted.length - 1], ex);
      for (const p of missing) {
        const perPlayer = byDay.get(p.day) ?? new Map<string, StatLine>();
        const dayTotals = new Map<string, StatLine>();
        for (const fid of fids) { const c = counted.get(p.day)?.get(fid); dayTotals.set(fid, sumLines((c?.ids ?? []).map((id) => countedLine(c!, id, perPlayer.get(id))))); }
        p.totals = dayTotals;
        if (settled(p.day)) rememberDayTotals(p.cacheKey, dayTotals);
      }
    }
    for (const p of plan) for (const [fid, line] of p.totals!) acc.get(fid)?.push(line);
    return new Map(Array.from(acc, ([fid, lines]) => [fid, sumLines(lines)]));
  }
  const ids = new Map<string, string[]>();
  const raw = new Map<string, string[]>();
  for (const fid of fids) {
    raw.set(fid, await scoringPlayers(tx, league.id, fid, week, league.seasonYear));
    ids.set(fid, expandForScoring(raw.get(fid)!, tw));
  }
  const totals = await franchiseTotals(tx, fids.map((fid) => ({ franchiseId: fid, playerIds: ids.get(fid)! })), m.startsOn, m.endsOn, ex);
  // Retro moves follow-up: closed days count only the players the roster history says were on the team.
  const heldDone = new Set<string>();
  for (const fid of fids) {
    const byDay = await heldDaysFor(tx, league, fid, week, raw.get(fid)!, m.startsOn, m.endsOn);
    if (!byDay) continue;
    totals.set(fid, await heldRunTotals(tx, byDay, new Set(zeroDays(league.settings, fid, m.startsOn, m.endsOn)), tw, ex));
    heldDone.add(fid);
  }
  // Illegal-roster enforcement: a weekly lineup loses the days its team was marked "zero_lineup".
  for (const fid of fids) {
    if (heldDone.has(fid)) continue;
    const skip = zeroDays(league.settings, fid, m.startsOn, m.endsOn);
    if (skip.length) totals.set(fid, await totalsSkipping(tx, fid, ids.get(fid)!, m.startsOn, m.endsOn, skip, ex));
  }
  return totals;
}

/**
 * Stat totals over any window, counted exactly as a week is (guillotine periods, Oct 12 2026). `periodNumber` names
 * the weekly lineup a weekly-lineup league reads; a daily-seat league ignores it.
 */
export async function windowTotals(db: HostedDb, league: ScoringLeague, fids: string[], startsOn: string, endsOn: string, periodNumber: number): Promise<Map<string, StatLine>> {
  return weekTotalsFor(db, league, { startsOn, endsOn }, fids, periodNumber);
}

/**
 * The players whose ledger lines count for each team on each game day of a daily-seat league (scoresByDay): the
 * day's seated starters or best ball's pick (countedStartersByDay; a weekly best ball league holds one pick all
 * week), or nobody on a day the team is marked "zero_lineup"; each list carries the two-way partners scoring adds
 * (expandForScoring). Week scoring and the My Team totals both read this, so the two never count different players.
 * Map: day to franchise id to player ids.
 */
export async function countedPlayersByDay(tx: HostedDb, league: ScoringLeague, fids: string[], days: string[], today: string, ex?: GameExclusion | null): Promise<Map<string, Map<string, CountedSeats>>> {
  const tw = twoWayRule(league.settings);
  const custom = customSlotsFor(league);
  // Speed pass: the days read their seats once per team instead of a seat read per team per day; best
  // ball picks all the days in one pass too. A day the batch could not seat falls back to the one-day read.
  // The seats come along (R8): a line counted from a pitcher seat counts its pitching only.
  const seats = new Map<string, Map<string, DaySeats>>();
  for (const fid of fids) seats.set(fid, await countedSeatsByDay(tx, league, fid, days, today, ex ?? null).catch(() => new Map<string, DaySeats>()));
  const none: CountedSeats = { ids: [], pitcherSeat: new Set() };
  const out = new Map<string, Map<string, CountedSeats>>();
  for (const day of days) {
    const byFid = new Map<string, CountedSeats>();
    for (const fid of fids) {
      if (dayMarkFor(league.settings, fid, day).zero) { byFid.set(fid, none); continue; }
      const batched = seats.get(fid)?.get(day) ?? (await countedSeatsByDay(tx, league, fid, [day], today, ex ?? null)).get(day) ?? { starters: [], slotOf: {} };
      byFid.set(fid, countedFromSeats(batched, tw, custom));
    }
    out.set(day, byFid);
  }
  return out;
}

/** Who counts for one team on one day (countedPlayersByDay): the ids, two-way partners added, and those of them seated in a pitcher seat. */
export interface CountedSeats { ids: string[]; pitcherSeat: Set<string> }

/** A counted player's line as his seat that day counts it (rules.seatedLine, R8). */
const countedLine = (c: CountedSeats, id: string, line: StatLine | undefined): StatLine => (line ? seatedLine(line, c.pitcherSeat.has(id)) : {});

/**
 * One team's counted lines over a list of days (My Team totals, Oct 9 2026): each player's ledger line over only the
 * days he counted for the team (countedPlayersByDay), the league's excluded games left out, exactly as week scoring
 * reads them. A daily-seat league (scoresByDay) only. `lines` maps player id to his counted line; `countedByDay` lists
 * who counted each day. `ex`: what the read leaves out (the season standings pass seasonExclusion; My Team reads live).
 */
export async function teamCountedLines(db: HostedDb, league: ScoringLeague, franchiseId: string, days: string[], today = etDate(clockNow()), ex: GameExclusion = leagueScoringRead(league)): Promise<{ lines: Map<string, StatLine>; countedByDay: Map<string, string[]> }> {
  const countedByDay = new Map<string, string[]>();
  if (days.length === 0) return { lines: new Map(), countedByDay };
  const counted = await countedPlayersByDay(db, league, [franchiseId], days, today, ex);
  const pitcherSeated = new Map<string, Set<string>>();
  for (const [day, byFid] of Array.from(counted.entries())) {
    countedByDay.set(day, byFid.get(franchiseId)?.ids ?? []);
    pitcherSeated.set(day, byFid.get(franchiseId)?.pitcherSeat ?? new Set());
  }
  // R8: the days a player counted from a pitcher seat are their own runs, read and then cut to their pitching.
  const fromSeat = (pitcher: boolean) => (day: string) => (countedByDay.get(day) ?? []).filter((id) => pitcherSeated.get(day)!.has(id) === pitcher);
  const lines = await playerTotalsForRuns(db, starterRuns(days, fromSeat(false)), ex);
  const pitcherRuns = starterRuns(days, fromSeat(true));
  if (pitcherRuns.length) {
    for (const [id, line] of Array.from((await playerTotalsForRuns(db, pitcherRuns, ex)).entries())) {
      const pitching = seatedLine(line, true);
      lines.set(id, lines.has(id) ? sumLines([lines.get(id)!, pitching]) : pitching);
    }
  }
  return { lines, countedByDay };
}

/**
 * What a season read leaves out of the ledger: the league's excluded dates and games and, once the season has closed
 * (seasonClosedAt), every row written after the close. A :cor:N or :rev:N row written after the close is left out, so the
 * season standings stay where settings.history froze them. An open season reads live.
 */
export function seasonExclusion(league: { settings?: unknown; mode?: string | null; state?: string | null; seasonYear?: number | null } | null | undefined): GameExclusion {
  const ex = leagueScoringRead(league);
  const closedAt = seasonClosedAt(league ?? {});
  return closedAt ? { ...ex, asOf: closedAt } : ex;
}

/**
 * Season totals in a daily-seat league (scoresByDay; A3, Oct 12 2026): each team counts, day by day, only the players
 * countedPlayersByDay names (the day's seated starters, nobody on a zero-lineup day), read through teamCountedLines
 * exactly as week scoring and My Team read them. A benched player never counts, and a traded or dropped player counts
 * for the team only on the days he was seated there. The closed days' total is remembered like a week's finished days
 * (dayTotalsCache, keyed by the last closed day so a new day misses, and by `ex`, so a closed season's as-of read
 * never shares a live entry); today and later are read live, up to the last day with a box score (`lastPlayed`).
 */
async function countedSeasonTotals(db: HostedDb, league: ScoringLeague, fids: string[], from: string, to: string, ex: GameExclusion, lastPlayed: string): Promise<Map<string, StatLine>> {
  const today = etDate(clockNow());
  const days = daysBetween(from, to);
  const closed = days.filter((d) => d < today);
  const live = days.filter((d) => d >= today && d <= lastPlayed);
  const exKey = exclusionKey(ex);
  const teamLine = async (fid: string, list: string[]) => sumLines(Array.from((await teamCountedLines(db, league, fid, list, today, ex)).lines.values()));
  const out = new Map<string, StatLine>();
  for (const fid of fids) {
    const parts: StatLine[] = [];
    if (closed.length) {
      const first = closed[0], last = closed[closed.length - 1];
      const key = `${league.id}|season|${fid}|${first}|${last}|${zeroDays(league.settings, fid, first, last).join(",")}${exKey ? `|${exKey}` : ""}`;
      let line: StatLine | undefined = freshDayTotals(key)?.get(fid);
      if (!line) { line = await teamLine(fid, closed); rememberDayTotals(key, new Map([[fid, line]])); }
      parts.push(line);
    }
    if (live.length) parts.push(await teamLine(fid, live));
    out.set(fid, sumLines(parts));
  }
  return out;
}

/**
 * Per-day scoring players for a weekly-lineup league's window when the roster history says some closed
 * day differs from the week's lineup (a retro move, a drop or trade mid-week), else null.
 */
async function heldDaysFor(tx: HostedDb, league: ScoringLeague, fid: string, week: number, base: string[], from: string, to: string): Promise<Map<string, string[]> | null> {
  return heldDays(tx, league, fid, base, from, to, async () => {
    const [lineup]: { id: string }[] = await tx.select({ id: hostedLineups.id }).from(hostedLineups)
      .where(and(eq(hostedLineups.franchiseId, fid), eq(hostedLineups.periodKey, `W${week}-${league.seasonYear}`)));
    return !!lineup;
  });
}

/**
 * Per-day scoring players over [from, to] bounded by the team's roster history (heldLineupDays), else null when every
 * day equals `base` or the league has no history. `hasLineup` says whether base came from a set lineup; it is only read
 * when the team has stints. Season standings pass no lineup: base is the active roster, and a player who left the
 * team counts on the days he was on it (A3, Oct 12 2026).
 */
async function heldDays(tx: HostedDb, league: ScoringLeague, fid: string, base: string[], from: string, to: string, hasLineup: () => Promise<boolean>): Promise<Map<string, string[]> | null> {
  const stints = await franchiseStints(tx, league.id, fid).catch(() => []);
  if (stints.length === 0) return null;
  const withLineup = await hasLineup();
  const roster: { playerId: string }[] = await teamPlayerIdsOf(tx, league.id, fid);
  return heldLineupDays(base, stints, new Set(roster.map((r) => r.playerId)), withLineup, daysBetween(from, to), etDate(clockNow()));
}

/**
 * One team's totals from its players per day (two-way partners added); days in `skip` count nobody. Each player's
 * consecutive counted days are one run (starterRuns) and the runs are read in batches (playerTotalsForRuns), so a
 * season with many roster moves stays a few ledger reads.
 */
async function heldRunTotals(tx: HostedDb, byDay: Map<string, string[]>, skip: Set<string>, tw: ReturnType<typeof twoWayRule>, ex?: GameExclusion | null): Promise<StatLine> {
  const days = Array.from(byDay.keys()).filter((d) => !skip.has(d));
  const runs = starterRuns(days, (d) => expandForScoring(byDay.get(d) ?? [], tw));
  return sumLines(Array.from((await playerTotalsForRuns(tx, runs, ex)).values()));
}

/** Pure: consecutive days with the same players, skipping the given days, as date runs. */
export function dayRuns(byDay: Map<string, string[]>, skip: Set<string>): { from: string; to: string; ids: string[] }[] {
  const out: { from: string; to: string; ids: string[] }[] = [];
  const key = (ids: string[]) => [...ids].sort().join(",");
  let prevDay: string | null = null;
  for (const d of Array.from(byDay.keys()).sort()) {
    if (skip.has(d)) { prevDay = null; continue; }
    const ids = byDay.get(d)!;
    const last = out[out.length - 1];
    if (last && prevDay === last.to && key(last.ids) === key(ids)) last.to = d;
    else out.push({ from: d, to: d, ids });
    prevDay = d;
  }
  return out;
}

/** Compute one week's results without writing anything. Shared by scoreWeek
 *  (which persists + finalizes) and the live scoreboard (which just shows). */
/** `onlyMatchupId`: score just that pairing when nothing else feeds it (no league median). */
async function computeWeekResults(tx: HostedDb, league: ScoringLeague, week: number, onlyMatchupId?: string): Promise<ScoredMatchup[]> {
  const format = fieldAt(league.settings, "scoring", "format") ?? "h2h_categories";
  const categories = (fieldAt(league.settings, "scoring", "categories") ?? DEFAULT_ROTO_CATS) as string[];
  const weights = (fieldAt(league.settings, "scoring", "weights") ?? DEFAULT_POINTS_WEIGHTS) as Record<string, number>;
  const sctx = scoringContext(league.settings);
  const matchups = (await tx
    .select(await matchupColumns(tx))
    .from(hostedMatchups)
    .where(and(await matchupScope(tx, league), eq(hostedMatchups.week, week)))) as MatchupRow[];
  if (matchups.length === 0) throw err("no_matchups", `no matchups for week ${week}`);
  // League median game: regular-season weeks only, and only when the commissioner turns it on.
  const median = medianGameOn(league.settings) && !matchups.some((m) => m.playoffRound);
  if (onlyMatchupId) {
    const target = matchups.find((m) => m.id === onlyMatchupId);
    // A final pairing reports its stored result, so there is nothing to score.
    if (!target || target.status === "final") return target ? [{ matchup: target, result: target.result as WeekResult }] : [];
  }
  // Weekly innings and starts minimums in head-to-head: a staff under them loses every pitching rate
  // category. The Games Minimum does the same to hitting rates, as it stood the day the matchup ended.
  // SC10: scaled to the matchup's length, as the caps are (matchupRules).
  const rules = matchupRules(rulesOn(league.settings, String(matchups[0].endsOn)), league.settings, String(matchups[0].startsOn), String(matchups[0].endsOn));
  const voidOf = (t: StatLine) => (format === "h2h_categories" ? minimumVoids(t, rules, sctx) : undefined);
  // Count 0-0 Results, as it stood the day the matchup ended; unset, nothing below reads any differently.
  const skipZeroZero = zeroZeroOf(settingsOn(league.settings, String(matchups[0].endsOn))) === "skip";
  const zeroOpts = skipZeroZero ? { skipZeroZero } : undefined;
  const teamTotals = new Map<string, StatLine>();
  const teamPoints = new Map<string, number>();

  // Speed pass: every matchup's totals are read at once (they share nothing), then scored in order.
  const skip = (m: MatchupRow) => !!onlyMatchupId && !median && m.id !== onlyMatchupId;
  // Several opponents a period: one stat line per team, read once and scored against each opponent.
  const shared = teamsRepeat(matchups) ? await sharedWeekTotals(tx, league, matchups.filter((m) => !skip(m)), week) : null;
  const pre = shared ? matchups.map(() => shared) : await Promise.all(matchups.map((m) => (skip(m) ? Promise.resolve(null) : m.franchiseB
    ? weekTotalsFor(tx, league, m, [m.franchiseA, m.franchiseB], week)
    : median ? weekTotalsFor(tx, league, m, [m.franchiseA], week) : Promise.resolve(null))));
  const out: ScoredMatchup[] = [];
  for (const [i, m] of matchups.entries()) {
    // The median game needs every team's week; without it one pairing reads only its two sides.
    if (skip(m)) continue;
    if (!m.franchiseB) {
      if (median) {
        const t = pre[i]!.get(m.franchiseA) ?? {};
        teamTotals.set(m.franchiseA, t);
        teamPoints.set(m.franchiseA, pointsScore(t, weights, sctx) - penaltyTotal(league.settings, m.franchiseA, m.startsOn, m.endsOn).points);
      }
      out.push({ matchup: m, result: { kind: "bye" } });
      continue;
    }
    const totals = pre[i]!;
    const aT = totals.get(m.franchiseA) ?? {};
    const bT = totals.get(m.franchiseB) ?? {};
    let result: WeekResult;
    // Illegal-roster enforcement: "points_penalty" days come off a points week; a category week carries a note.
    const penA = penaltyTotal(league.settings, m.franchiseA, m.startsOn, m.endsOn);
    const penB = penaltyTotal(league.settings, m.franchiseB, m.startsOn, m.endsOn);
    if (format === "h2h_points") {
      const base = h2hPoints(aT, bT, weights, sctx);
      if (penA.points > 0 || penB.points > 0) {
        const a = roundPoints(base.a - penA.points), b = roundPoints(base.b - penB.points);
        result = { kind: "h2h_points", a, b, winner: Math.abs(a - b) < 1e-9 ? "tie" : a > b ? "a" : "b", penalties: { a: penA.points, b: penB.points } };
      } else result = { kind: "h2h_points", ...base };
      teamPoints.set(m.franchiseA, Number(result.a)); teamPoints.set(m.franchiseB, Number(result.b));
    } else {
      const vA = voidOf(aT), vB = voidOf(bT);
      const r = h2hCategories(aT, bT, categories, sctx, vA || vB ? { a: vA, b: vB } : undefined, zeroOpts);
      result = { kind: "h2h_categories", wins: r.wins, losses: r.losses, ties: r.ties, perCategory: r.perCategory };
      if (format === "h2h_categories") {
        const ipA = underIpMinimum(aT, rules), ipB = underIpMinimum(bT, rules);
        if (ipA || ipB) result.ipMinimum = { a: ipA, b: ipB };
        const gamesA = underGamesMinimum(aT, rules), gamesB = underGamesMinimum(bT, rules);
        if (gamesA || gamesB) result.gamesMinimum = { a: gamesA, b: gamesB, need: rules.gamesMinimum };
      }
      if (penA.days > 0 || penB.days > 0) result.penaltyNote = penaltyNote(penA.days, penB.days);
    }
    teamTotals.set(m.franchiseA, aT); teamTotals.set(m.franchiseB, bT);
    out.push({ matchup: m, result });
  }
  if (median) {
    const sides: Map<string, MedianSide> = format === "h2h_points"
      ? pointsVsMedian(teamPoints, zeroOpts).sides
      : categoriesVsMedian(teamTotals, categories, sctx, new Map(Array.from(teamTotals, ([fid, t]) => [fid, voidOf(t)] as [string, readonly string[] | undefined])), zeroOpts).sides;
    // The median game is one game a period, so with several opponents it lands on a team's first row only.
    const placed = new Set<string>();
    const once = (id: string | null) => {
      if (!id || placed.has(id)) return undefined;
      const side = sides.get(id);
      if (side) placed.add(id);
      return side;
    };
    for (const o of out) {
      const a = once(o.matchup.franchiseA);
      const b = once(o.matchup.franchiseB);
      if (a || b) o.result = { ...o.result, median: { ...(a ? { a } : {}), ...(b ? { b } : {}) } };
    }
  }
  // A commissioner's score adjustment goes on last: every re-score carries it, and it moves nobody else's median game.
  const season = Number(league.seasonYear);
  for (const o of out) {
    const adj = o.matchup.franchiseB ? matchupAdjustmentFor(league.settings, season, o.matchup) : null;
    if (adj) o.result = adjustedResult(o.result, adj);
  }
  return out;
}

/**
 * What a final week adds to its results, and a live one never does: the 0-0 marks (a scoreboard before first pitch is
 * no 0-0 result) and the tie-breakers' calls. scoreWeek and rescoreWeek read this; with neither option on, it hands
 * the results back as they came.
 */
async function settleWeek(tx: HostedDb, league: ScoringLeague, week: number, results: ScoredMatchup[]): Promise<ScoredMatchup[]> {
  const marked = results.map((x) => {
    if (!x.result || x.result.kind === "bye" || zeroZeroOf(settingsOn(league.settings, String(x.matchup.endsOn))) !== "skip") return x;
    return { ...x, result: { ...x.result, ...zeroZeroMarks(x.result, !!x.matchup.playoffRound) } };
  });
  return settleTies(tx, league, week, marked);
}

/**
 * Matchup and Playoff Tie-Breakers: a tied matchup in a final week takes the first rule in the league's list
 * that separates the two teams, as the list stood the day the matchup ended. The score stays even; the result carries
 * the winner and the rule, so every reader of a stored result sees the same call. A live scoreboard shows a tie as a tie,
 * or every matchup would read as decided before its first pitch. With no list, nothing is read and the results come back untouched: a regular-season tie stays a tie, and playoffEngine's
 * matchWinner moves the higher seed on, as it always has. A list that separates nobody leaves those same two rules.
 */
async function settleTies(tx: HostedDb, league: ScoringLeague, week: number, results: ScoredMatchup[]): Promise<ScoredMatchup[]> {
  const listOf = (m: MatchupRow) => {
    const s = settingsOn(league.settings, String(m.endsOn));
    return m.playoffRound ? playoffTiebreakersOf(s) : matchupTiebreakersApply(s) ? matchupTiebreakersOf(s) : [];
  };
  const tied = (x: ScoredMatchup) => !!x.matchup.franchiseB && !!x.result && x.result.kind !== "bye" && !x.result.notCounted && listOf(x.matchup).length > 0 && matchupSide(x.result) === "tie";
  if (!results.some(tied)) return results;
  // What the rules compare: the regular season for a playoff week, the weeks before this one for a regular week.
  const playoff = results.some((x) => x.matchup.playoffRound);
  // SC12: Higher in the Standings reads the standings as the league shows them, the commissioner's season adjustments included.
  const table = await h2hTable(tx, league.id, playoff ? undefined : week - 1, { teamAdjustments: true });
  const ranked = playoff ? [] : rankStandings(table.rows, resolveTiebreakers(league.settings), table.h2h, table.draftOrder).map((r) => r.franchiseId);
  const p = spreadOf(fieldAt(league.settings, "playoffs"));
  // A loser-moves-on toilet bowl's tie sends the worse team on, so its seeds read backward: seed 1 there is the worst
  // record. A winner-moves-on one is seeded best record first, so its seeds read as the playoffs' do.
  const toiletBackward = toiletBowlFormatOf(p) === "losers";
  const toiletSeedOf = (id: string) => { const seed = fieldAt(p, "toiletSeeds", id) as number | null | undefined; return seed == null ? null : toiletBackward ? -seed : seed; };
  const seedOf = (m: MatchupRow) => (id: string): number | null | undefined => (!playoff ? ranked.indexOf(id) + 1 || null : m.bracket === "toilet" ? toiletSeedOf(id) : fieldAt(p, "seeds", id) as number | null | undefined);
  return results.map((x) => {
    if (!tied(x) || !x.matchup.franchiseB) return x;
    const call = breakMatchupTie(listOf(x.matchup), x.matchup.franchiseA, x.matchup.franchiseB, { rows: table.rows, h2h: table.h2h, draftOrder: table.draftOrder, seedOf: seedOf(x.matchup) });
    return call ? { ...x, result: { ...x.result, winner: call.winner, tiebreak: call.rule } } : x;
  });
}

/** Whether a team holds more than one row in these matchups of a week. */
function teamsRepeat(matchups: MatchupRow[]): boolean {
  const seen = new Set<string>();
  for (const m of matchups) for (const id of [m.franchiseA, m.franchiseB]) {
    if (!id) continue;
    if (seen.has(id)) return true;
    seen.add(id);
  }
  return false;
}

/** A several-opponent week's one read: every team in these rows, over the dates they share. */
async function sharedWeekTotals(tx: HostedDb, league: ScoringLeague, matchups: MatchupRow[], week: number): Promise<Map<string, StatLine>> {
  const ids = Array.from(new Set(matchups.flatMap((m) => [m.franchiseA, m.franchiseB].filter(Boolean)))) as string[];
  return weekTotalsFor(tx, league, matchups[0], ids, week);
}

/** The category-league note for penalty days (a category week has no points to take). */
function penaltyNote(aDays: number, bDays: number): string {
  const part = (side: string, d: number) => (d > 0 ? `${side} was illegal ${d} day${d === 1 ? "" : "s"}` : null);
  return [part("Team A", aDays), part("Team B", bDays)].filter(Boolean).join("; ") + ". The commissioner decides any penalty.";
}

/** A franchise's totals over [from, to] leaving out the given days (zero-lineup days). */
async function totalsSkipping(db: HostedDb, franchiseId: string, playerIds: string[], from: string, to: string, skip: string[], exclude?: GameExclusion | null): Promise<StatLine> {
  const lines: StatLine[] = [];
  for (const r of rangesSkipping(from, to, skip)) {
    const t = await franchiseTotals(db, [{ franchiseId, playerIds }], r.from, r.to, exclude);
    lines.push(t.get(franchiseId) ?? {});
  }
  return sumLines(lines);
}

/**
 * SC8: the league as a week is scored. A finished week that kept its rules (shared/hosted/weekRules.ts)
 * reads them; any other week reads today's settings. `kept` is null for a week scored on today's rules.
 */
async function weekLeague(tx: HostedDb, league: ScoringLeague, week: number): Promise<{ league: ScoringLeague; kept: WeekRules | null; finished: boolean }> {
  const rows: { status: string }[] = await tx.select({ status: hostedMatchups.status }).from(hostedMatchups).where(and(await matchupScope(tx, league), eq(hostedMatchups.week, week)));
  const finished = rows.length > 0 && rows.every((r) => r.status === "final");
  const kept = finished ? weekRulesFor(league.settings, Number(league.seasonYear), week) : null;
  return { league: kept ? { ...league, settings: settingsForWeek(league.settings, Number(league.seasonYear), week) } : league, kept, finished };
}

/**
 * SC8: note the rules these weeks were scored under (each its own `rules`, or `rulesOf` the settings read under the row
 * lock), so every later re-score reads them. Written under the league row's lock, so no settings save is lost.
 */
export async function keepWeekRules(tx: HostedDb, leagueId: string, season: number, weeks: number[], rulesOf: WeekRules | ((settings: unknown) => WeekRules)): Promise<void> {
  if (weeks.length === 0) return;
  const row = await lockLeagueSettings(tx, leagueId);
  if (!row) return;
  const settings: unknown = row.settings ?? {};
  const rules = typeof rulesOf === "function" ? rulesOf(settings) : rulesOf;
  await tx.update(hostedLeagues).set({ settings: withWeekRules(settings, season, weeks.map((week) => ({ week, rules }))) }).where(eq(hostedLeagues.id, leagueId));
}

/** SC8: the season's finished weeks (every matchup final) with no kept rules yet: the weeks finalized before rules were kept. */
export async function weeksWithoutKeptRules(db: HostedDb, league: { id: string; seasonYear: number; settings: unknown }): Promise<number[]> {
  const rows: { week: number; status: string }[] = await db.select({ week: hostedMatchups.week, status: hostedMatchups.status }).from(hostedMatchups).where(await matchupScope(db, league));
  const open = new Set(rows.filter((r) => r.status !== "final").map((r) => Number(r.week)));
  const weeks = Array.from(new Set(rows.map((r) => Number(r.week)))).filter((w) => !open.has(w));
  return weeks.filter((w) => !weekRulesFor(league.settings, Number(league.seasonYear), w)).sort((a, b) => a - b);
}

export async function scoreWeek(db: HostedDb, leagueId: string, week: number) {
  // A8: a persisted result is computed from the ledger as it stands, never a remembered day.
  forgetLeagueDayTotals(leagueId);
  // Speed pass: a stored result changed, so the league's shared cached reads go.
  const done = await db.transaction(async (tx: HostedDb) => {
    const league = await requireLeague(tx, leagueId);
    // SC8: a week being finalized keeps today's rules; a week already final that kept its rules is scored under them.
    const w = await weekLeague(tx, league, week);
    const results = await settleWeek(tx, w.league, week, await computeWeekResults(tx, w.league, week));
    let scored = 0;
    for (const { matchup, result } of results) {
      await tx.update(hostedMatchups).set({ status: "final", result }).where(eq(hostedMatchups.id, matchup.id));
      if (result.kind !== "bye") scored++;
    }
    if (!w.kept && results.length) await keepWeekRules(tx, league.id, Number(league.seasonYear), [week], captureWeekRules(league.settings));
    return { scored, total: results.length };
  });
  bumpLeague(leagueId);
  return done;
}

/** Recompute a finalized week (stat corrections, hardening plan 0.1) and
 *  rewrite any stored result that changed. Unfinalized matchups are left alone. */
/** JSON with sorted keys, so a stored jsonb result compares equal to a recomputed one. */
function canonical(v: unknown): string {
  const walk = (x: unknown): unknown => Array.isArray(x) ? x.map(walk) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, walk((x as Record<string, unknown>)[k])])) : x;
  return JSON.stringify(walk(v));
}

export async function rescoreWeek(db: HostedDb, leagueId: string, week: number) {
  // A8: a stat correction is what a re-score is for, so no remembered day may hide it.
  forgetLeagueDayTotals(leagueId);
  // Speed pass: a stored result changed, so the league's shared cached reads go.
  const done = await db.transaction(async (tx: HostedDb) => {
    const league = await requireLeague(tx, leagueId);
    // SC8: a finished week is re-scored under the rules it kept. One finalized before rules were kept
    // reads today's, and keeps them from now on.
    const w = await weekLeague(tx, league, week);
    const results = await settleWeek(tx, w.league, week, await computeWeekResults(tx, w.league, week));
    let changed = 0;
    for (const { matchup, result } of results) {
      if (matchup.status !== "final") continue;
      if (canonical(matchup.result ?? null) === canonical(result)) continue;
      await tx.update(hostedMatchups).set({ result }).where(eq(hostedMatchups.id, matchup.id));
      changed++;
    }
    if (!w.kept && w.finished) await keepWeekRules(tx, league.id, Number(league.seasonYear), [week], captureWeekRules(league.settings));
    return { changed, total: results.length };
  });
  bumpLeague(leagueId);
  return done;
}

/**
 * The commissioner's Re-score a Week (the website's POST .../rescore-week and the app's POST /commish/weeks/:week/rescore):
 * rescoreWeek, then one commissioner log row (week_rescored, byHand), written even when no result changed. Log only:
 * the activity feed leaves week_rescored out (shared/hosted/auditText.ts).
 */
export async function rescoreWeekByHand(db: HostedDb, leagueId: string, week: number, actorUserId: string) {
  const out = await rescoreWeek(db, leagueId, week);
  await db.insert(hostedLeagueAudit).values({ leagueId, actorUserId, action: "week_rescored", payload: { week, changed: out.changed, total: out.total, byHand: true }, createdAt: new Date(clockNow()) });
  return out;
}

/**
 * What rescoreWeek would do, without writing (operator dry runs, Oct 9 2026): every matchup of the week with its
 * stored result, the result the ledger supports now, and whether rescoreWeek would rewrite it (final matchups only).
 */
export async function recomputeWeek(db: HostedDb, leagueId: string, week: number): Promise<{ matchup: MatchupRow; stored: WeekResult | null; recomputed: WeekResult; changed: boolean }[]> {
  forgetLeagueDayTotals(leagueId); // A8: the dry run reads what rescoreWeek would.
  const league = await requireLeague(db, leagueId);
  const w = await weekLeague(db, league, week); // SC8: under the rules the week kept, as rescoreWeek reads it.
  const results = await settleWeek(db, w.league, week, await computeWeekResults(db, w.league, week));
  return results.map(({ matchup, result }) => ({
    matchup,
    stored: matchup.result ?? null,
    recomputed: result,
    changed: matchup.status === "final" && canonical(matchup.result ?? null) !== canonical(result),
  }));
}

/** Live, non-persisting results for a week — the scoreboard while games are
 *  still being played. Finalized matchups return their stored result. */
/** `opts.matchupId`: only that pairing (the matchup detail page), scored alone unless the league median needs the whole week. */
export async function previewWeek(db: HostedDb, leagueId: string, week: number, opts: { matchupId?: string } = {}) {
  const league = await requireLeague(db, leagueId);
  const results = await computeWeekResults(db, league, week, opts.matchupId);
  return results.filter(({ matchup }) => !opts.matchupId || matchup.id === opts.matchupId).map(({ matchup, result }) => ({
    matchup,
    result: matchup.status === "final" ? matchup.result as WeekResult : result,
    live: matchup.status !== "final",
  }));
}

/** This season's matchups in week order, or one week's, with every column this database has. */
export async function leagueMatchups(db: HostedDb, league: { id: string; seasonYear: number }, week?: number | null): Promise<MatchupRow[]> {
  const scope = await matchupScope(db, league);
  return db.select(await matchupColumns(db)).from(hostedMatchups).where(week ? and(scope, eq(hostedMatchups.week, week)) : scope).orderBy(asc(hostedMatchups.week)) as Promise<MatchupRow[]>;
}

/** The week whose window contains the given date, else the nearest one. */
export async function currentWeek(db: HostedDb, leagueId: string, isoDate: string): Promise<number | null> {
  const matchups: { week: number; startsOn: string; endsOn: string }[] = await db
    .select({ week: hostedMatchups.week, startsOn: hostedMatchups.startsOn, endsOn: hostedMatchups.endsOn })
    .from(hostedMatchups)
    .where(await matchupScopeById(db, leagueId))
    .orderBy(asc(hostedMatchups.week));
  if (matchups.length === 0) return null;
  const containing = matchups.find((m) => m.startsOn <= isoDate && isoDate <= m.endsOn);
  if (containing) return containing.week;
  const upcoming = matchups.find((m) => m.startsOn > isoDate);
  return upcoming ? upcoming.week : matchups[matchups.length - 1].week;
}

/**
 * W/L/T table from finalized H2H matchups, ranked by the league's
 * tie-breakers (plan 2.6). Category leagues count each category as a game
 * or the week as one game (settings.scoring.h2hMode); every row carries
 * points for, category wins and the division record.
 */
/**
 * `throughWeek` (sample seeder, Sep 26 2026): count only weeks up to and including it, for standings as of a past week.
 * `opts.asPlayed` reads the games as they were played, with no commissioner adjustment: the Grand Prize.
 */
export async function h2hStandings(db: HostedDb, leagueId: string, throughWeek?: number, opts: { asPlayed?: boolean } = {}): Promise<StandingRow[]> {
  const t = await h2hTable(db, leagueId, throughWeek, opts);
  return rankStandings(t.rows, resolveTiebreakers(t.settings), t.h2h, t.draftOrder);
}

/** SC12: the ranked standings with what the seeding rule reads beside them (each pair's record, the draft order, the league's tie-breakers), for the playoff odds. */
export async function h2hSeedingTable(db: HostedDb, leagueId: string): Promise<{ rows: StandingRow[]; h2h: Map<string, { w: number; l: number; t: number }>; draftOrder: string[]; tiebreakers: Tiebreaker[] }> {
  const t = await h2hTable(db, leagueId);
  const tiebreakers = resolveTiebreakers(t.settings);
  return { rows: rankStandings(t.rows, tiebreakers, t.h2h, t.draftOrder), h2h: t.h2h, draftOrder: t.draftOrder, tiebreakers };
}

/** The W/L/T rows before they are ranked, with each pair's record and the draft order: what the standings and the matchup tie-breakers read. */
async function h2hTable(db: HostedDb, leagueId: string, throughWeek?: number, opts: { asPlayed?: boolean; /** SC12: count the season's team adjustments in a table of past weeks too (the matchup tie-breakers' table). */ teamAdjustments?: boolean } = {}): Promise<{ settings: unknown; rows: StandingRow[]; h2h: Map<string, { w: number; l: number; t: number }>; draftOrder: string[] }> {
  const league = await leagueById(db, leagueId);
  const franchises: { id: string }[] = await db.select({ id: hostedFranchises.id }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, leagueId)).orderBy(asc(hostedFranchises.draftPosition));
  const divisions = resolveDivisions(league?.settings);
  // SC8: each finished week counts under the rules it kept (Head-to-Head Record, the median game and
  // how it counts); a week finalized before rules were kept reads today's.
  const weekSettings = new Map<number, unknown>();
  const settingsOfWeek = (week: number) => {
    if (!weekSettings.has(week)) weekSettings.set(week, settingsForWeek(league?.settings, Number(league?.seasonYear), week));
    return weekSettings.get(week);
  };
  const hasRound = await columnExists(db, "hosted_matchups", "playoff_round");
  const matchups = (await db
    .select(hasRound ? { ...MATCHUP_BASE, playoffRound: hostedMatchups.playoffRound } : MATCHUP_BASE)
    .from(hostedMatchups)
    .where(and(await matchupScopeById(db, leagueId), eq(hostedMatchups.status, "final")))) as MatchupRow[];
  const table = new Map<string, StandingRow>();
  const rowOf = (id: string) => { let r = table.get(id); if (!r) { r = { franchiseId: id, w: 0, l: 0, t: 0, pct: 0, pointsFor: 0, catWins: 0, divW: 0, divL: 0, divT: 0, division: divisionOf(divisions, id) }; table.set(id, r); } return r; };
  for (const f of franchises) rowOf(f.id);
  const h2h = new Map<string, { w: number; l: number; t: number }>();
  const record = (a: string, b: string, w: number, l: number, t: number) => {
    const ra = rowOf(a), rb = rowOf(b);
    ra.w += w; ra.l += l; ra.t += t; rb.w += l; rb.l += w; rb.t += t;
    const same = divisions && divisionOf(divisions, a) != null && divisionOf(divisions, a) === divisionOf(divisions, b);
    if (same) { ra.divW += w; ra.divL += l; ra.divT += t; rb.divW += l; rb.divL += w; rb.divT += t; }
    const ab = h2h.get(`${a}|${b}`) ?? { w: 0, l: 0, t: 0 }; ab.w += w; ab.l += l; ab.t += t; h2h.set(`${a}|${b}`, ab);
    const ba = h2h.get(`${b}|${a}`) ?? { w: 0, l: 0, t: 0 }; ba.w += l; ba.l += w; ba.t += t; h2h.set(`${b}|${a}`, ba);
  };
  // League median game: each stored median side adds to that team's record and its "vs Median" column.
  if (medianGameOn(league?.settings)) for (const id of table.keys()) table.get(id)!.vsMedian = { w: 0, l: 0, t: 0 };
  const addMedian = (fid: string | null, side: MedianSide | undefined, week: number) => {
    if (!fid || !side) return;
    const rec = medianRecord(side, medianModeOf(settingsOfWeek(week)));
    const row = rowOf(fid);
    const vm = row.vsMedian ?? (row.vsMedian = { w: 0, l: 0, t: 0 });
    vm.w += rec.w; vm.l += rec.l; vm.t += rec.t;
    row.w += rec.w; row.l += rec.l; row.t += rec.t;
  };
  // Several opponents a period: a team's points are the same in each game, so Points For takes the week once. A
  // commissioner's score adjustment sits on one game, so it counts on whichever game it is.
  const pointsCounted = new Set<string>();
  const addPointsFor = (id: string, week: number, points: number, adjustment: number) => {
    const key = `${week}|${id}`;
    rowOf(id).pointsFor += pointsCounted.has(key) ? adjustment : points;
    pointsCounted.add(key);
  };
  for (const m of matchups) {
    if (throughWeek != null && Number(m.week) > throughWeek) continue;
    const r = opts.asPlayed ? baseResult(m.result) : m.result;
    if (r?.median && !m.playoffRound && medianGameOn(settingsOfWeek(Number(m.week)))) { addMedian(m.franchiseA, r.median.a, Number(m.week)); addMedian(m.franchiseB, r.median.b, Number(m.week)); }
    if (!r || r.kind === "bye" || !m.franchiseB || m.playoffRound) continue;
    if (r.notCounted) continue; // A 0-0 matchup in a league that does not count those is no game for anyone (zeroZeroMarks).
    if (r.kind === "h2h_points") {
      addPointsFor(m.franchiseA, Number(m.week), Number(r.a ?? 0), Number(r.adjusted?.a ?? 0));
      addPointsFor(m.franchiseB, Number(m.week), Number(r.b ?? 0), Number(r.adjusted?.b ?? 0));
    } else {
      rowOf(m.franchiseA).catWins += Number(r.wins ?? 0); rowOf(m.franchiseB).catWins += Number(r.losses ?? 0);
      rowOf(m.franchiseA).pointsFor += Number(r.wins ?? 0); rowOf(m.franchiseB).pointsFor += Number(r.losses ?? 0);
    }
    const rec = matchupRecord(r, h2hModeOf(settingsOfWeek(Number(m.week))));
    record(m.franchiseA, m.franchiseB, rec.w, rec.l, rec.t);
  }
  // Commissioner adjustments count in a table of the whole season, as played or as of a past week they do not.
  const adjust = opts.asPlayed || (throughWeek != null && !opts.teamAdjustments) ? [] : teamAdjustmentsFor(league?.settings, Number(league?.seasonYear));
  const scoreAdjusted = opts.asPlayed ? [] : matchups.filter((m) => m.result?.adjusted).flatMap((m) => [m.franchiseA, m.franchiseB] as string[]);
  // Only the league's teams stand (SP3): a matchup against a team since removed adds to its opponent's record, never a row of its own.
  const current = new Set(franchises.map((f) => f.id));
  const rows = markAdjustedRows(applyTeamAdjustments(Array.from(table.values()).filter((r) => current.has(r.franchiseId)), adjust, (fieldAt(league?.settings, "scoring", "format") ?? "h2h_categories") as string), scoreAdjusted).map((r) => ({ ...r, pct: r.w + r.l + r.t > 0 ? (r.w + r.t / 2) / (r.w + r.l + r.t) : 0 }));
  return { settings: league?.settings, rows, h2h, draftOrder: franchises.map((f) => f.id) };
}

/**
 * Commissioner rewrites whole weeks of the regular season (plan 2.6). Final
 * weeks stay; the week's dates carry over from the schedule already there.
 */
export async function setCustomSchedule(db: HostedDb, leagueId: string, matchups: CustomMatchup[], dates: Record<number, { startsOn: string; endsOn: string }> = {}) {
  return db.transaction(async (tx: HostedDb) => {
    const franchises: { id: string }[] = await teamIdsOf(tx, leagueId);
    const schedLeague = await leagueSettingsOf(tx, leagueId);
    const perPeriod = opponentsPerPeriodOf(schedLeague?.settings, franchises.length);
    const bad = validateCustomMatchups(matchups, franchises.map((f) => f.id), perPeriod);
    if (bad) throw err("bad_request", bad);
    // SP10: a team the week leaves out has the bye (a row of its own), never no row at all.
    matchups = withByeRows(matchups, franchises.map((f) => f.id), perPeriod);
    const weeks = Array.from(new Set(matchups.map((m) => m.week)));
    const customScope = await matchupScopeById(tx, leagueId);
    const customPatch = await matchupSeasonPatch(tx, (await tx.select({ seasonYear: hostedLeagues.seasonYear }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId)))[0]?.seasonYear);
    let replaced = 0;
    for (const week of weeks) {
      const hasRound = await columnExists(tx, "hosted_matchups", "playoff_round");
      const existing = (await tx.select(hasRound ? { ...MATCHUP_BASE, playoffRound: hostedMatchups.playoffRound } : MATCHUP_BASE).from(hostedMatchups).where(and(customScope, eq(hostedMatchups.week, week)))) as MatchupRow[];
      if (existing.some((m) => m.status === "final")) throw err("bad_state", `week ${week} is already final`);
      if (existing.some((m) => m.playoffRound)) throw err("bad_state", `week ${week} is a playoff week`);
      const win = dates[week] ?? (existing[0] ? { startsOn: existing[0].startsOn, endsOn: existing[0].endsOn } : null);
      if (!win) throw err("bad_request", `week ${week} needs startsOn and endsOn`);
      if (dates[week]) {
        // Custom periods: moved dates stay in order and clear of every other period.
        const bad = validateWindows([{ week, startsOn: win.startsOn, endsOn: win.endsOn }]);
        if (bad) throw err("bad_request", bad);
        const others: { week: number; startsOn: string; endsOn: string }[] = await tx.select({ week: hostedMatchups.week, startsOn: hostedMatchups.startsOn, endsOn: hostedMatchups.endsOn }).from(hostedMatchups).where(customScope);
        const clash = others.find((o) => o.week !== week && String(o.startsOn) <= win.endsOn && win.startsOn <= String(o.endsOn));
        if (clash) throw err("bad_request", `those dates overlap period ${clash.week}`);
      }
      for (const m of existing) await tx.delete(hostedMatchups).where(eq(hostedMatchups.id, m.id));
      for (const m of matchups.filter((x) => x.week === week)) {
        await tx.insert(hostedMatchups).values({ leagueId, week, franchiseA: m.a, franchiseB: m.b, startsOn: win.startsOn, endsOn: win.endsOn, ...customPatch });
        replaced++;
      }
    }
    await tx.insert(hostedLeagueAudit).values({ leagueId, actorUserId: "commissioner", action: "schedule_edited", payload: { weeks, matchups: replaced } });
    return { weeks, matchups: replaced };
  });
}

const PITCH_ONLY = new Set(["P", "SP", "RP"]);
const NON_HITTER_SLOTS = new Set(["SP", "RP", "P", "BN", "IL", "IR", "IL60", "IR60", "MiLB", "MILB", "NA", "TAXI"]);

/** The league's starting hitter slots and how many of each (settings.roster.slots). */
function hitterSlotsOf(league: { settings: unknown }): Record<string, number> {
  const slots = spreadOf(fieldAt(league.settings, "roster", "slots"));
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(slots)) if (Number(n) > 0 && !NON_HITTER_SLOTS.has(k)) out[k] = Number(n);
  return out;
}

/** A team-level hitter games cap: the slot caps times the slot counts. 0 (no cap) when any hitter slot is uncapped. */
function teamHitterCap(rules: LeagueRules, hitterSlots: Record<string, number>): number {
  let cap = 0;
  for (const [slot, n] of Object.entries(hitterSlots)) {
    const c = slotCapOf(rules, slot, false);
    if (c <= 0) return 0;
    cap += c * n;
  }
  return cap;
}

/** `skip`: per team, days that count nobody (zero-lineup). `counted`: per team, the players who count each day (roster
 *  history bounds, A3); a team without an entry counts its whole lineup every day. */
type CapOpts = {
  exclude?: GameExclusion | null; skip?: Map<string, Set<string>>; counted?: Map<string, Map<string, Set<string>>>;
  /** SC5: a head-to-head season read caps each matchup window on its own, under that matchup's rules (capGroups). */
  windows?: CapWindowRules[];
  /** SC4: per team, undated lines (the minor-league line) that count ahead of every dated line, so they use up the caps first. */
  first?: Map<string, StatLine[]>;
  /** When given, per team, every dated line a cap left out (the box score reads them). */
  leftOut?: Map<string, CapLeftOut[]>;
};

/** One player's line on one day that a cap left out of the score: `pitch` for a pitching line, else a hitter game. */
export interface CapLeftOut { key: string; date: string; line: StatLine; pitch: boolean }

/** Files the lines a cap left out under the team (dated lines only; an undated minor-league line has no row). */
function noteLeftOut(opts: CapOpts, fid: string, lines: readonly { key?: string; date: string; line: StatLine }[], pitch: boolean): void {
  if (!opts.leftOut) return;
  const list = opts.leftOut.get(fid) ?? [];
  for (const l of lines) if (l.date && l.key) list.push({ key: l.key, date: l.date, line: l.line, pitch });
  opts.leftOut.set(fid, list);
}

/** One matchup window of a head-to-head season read, with the caps that matchup counted under (matchupRules). */
type CapWindowRules = { from: string; to: string; rules: LeagueRules };

/** No games, starts or innings cap: what a line outside every matchup window counts under (SC5). */
const uncappedRules = (rules: LeagueRules): LeagueRules => ({ ...rules, gamesCapPerSlot: 0, gamesCapBySlot: {}, startsMax: 0, ipMax: 0 });

/**
 * SC5: the groups a capped read counts through. With no `windows`, one group under `rules`. With windows
 * (a season read of a head-to-head league, whose caps are per matchup), each matchup window caps its own days under
 * its own rules, as week scoring did; a line in no window (a day no matchup covers, a minor-league line) counts uncapped.
 */
function capGroups<H extends { date: string }, P extends { date: string }>(rules: LeagueRules, windows: CapWindowRules[] | undefined, hit: H[], pitch: P[]): { rules: LeagueRules; hit: H[]; pitch: P[] }[] {
  if (!windows?.length) return [{ rules, hit, pitch }];
  const groups = windows.map((w) => ({ rules: w.rules, hit: [] as H[], pitch: [] as P[] }));
  const loose = { rules: uncappedRules(rules), hit: [] as H[], pitch: [] as P[] };
  const at = (date: string) => { const i = windows.findIndex((w) => date >= w.from && date <= w.to); return i < 0 ? loose : groups[i]; };
  for (const l of hit) at(l.date).hit.push(l);
  for (const l of pitch) at(l.date).pitch.push(l);
  return [...groups, loose];
}

/** SC4: a team's undated lines placed ahead of every day (date ""), each side split as a day's line is. */
function firstLines(lines: StatLine[] | undefined): { hit: StatLine[]; pitch: StatLine[] } {
  const out = { hit: [] as StatLine[], pitch: [] as StatLine[] };
  for (const line of lines ?? []) {
    const { hit, pitch } = splitBySide(line);
    if (hit) out.hit.push(hit);
    if (pitch) out.pitch.push(pitch);
  }
  return out;
}

/** Seats a slot key holds in the league's lineup (OF: 3 is three seats); a games cap is per seat. */
function seatsOf(league: ScoringLeague, slot: string): number {
  const custom = customSlotsFor(league).find((c) => c.key === slot);
  const n = Number(custom ? custom.count : gameFor(league)?.rosterSlots?.[slot] ?? 0);
  return Number.isFinite(n) && n > 1 ? Math.floor(n) : 1;
}

/**
 * A day's line split into its hitting and pitching stats (isPitcherStat); a side with no stat is null. What a per-game
 * read added rides with the side that played, the hitting side when it played, so a day a cap leaves out takes it along.
 */
export function splitBySide(line: StatLine): { hit: StatLine | null; pitch: StatLine | null } {
  let hit: StatLine | null = null, pitch: StatLine | null = null;
  const added: [string, number][] = [];
  for (const [k, v] of Object.entries(line)) {
    if (isReadKey(k)) added.push([k, v]);
    else if (isPitcherStat(k)) (pitch ??= {})[k] = v;
    else (hit ??= {})[k] = v;
  }
  if (added.length) {
    const home: StatLine = pitch && !(hit && hitterGamePlayed(hit)) ? pitch : (hit ??= {});
    for (const [k, v] of added) home[k] = v;
  }
  return { hit, pitch };
}

/** Pitching lines through the per-slot appearance caps (only slots the league lists), then the starts and innings caps. */
function cappedPitching<T extends PitchDay & { slot: string | null }>(lines: T[], rules: LeagueRules, seats: (slot: string) => number = () => 1): { line: StatLine; left: T[] } {
  const kept: T[] = [];
  const left: T[] = [];
  const bySlot = new Map<string, T[]>();
  for (const l of lines) {
    const cap = l.slot ? slotCapOf(rules, l.slot, true) : 0;
    if (cap <= 0) { kept.push(l); continue; }
    const list = bySlot.get(l.slot!) ?? []; list.push(l); bySlot.set(l.slot!, list);
  }
  for (const [slot, list] of bySlot) {
    const cap = slotCapOf(rules, slot, true) * seats(slot);
    let games = 0;
    const sorted = [...list].sort(capCountOrder);
    for (let i = 0; i < sorted.length; i++) {
      const l = sorted[i];
      const g = playedGames(l.line);
      if (games + g > cap) { left.push(...sorted.slice(i)); break; }
      games += g; kept.push(l);
    }
  }
  const out = capPitching(kept, { startsMax: rules.startsMax, ipMax: rules.ipMax });
  return { line: out.line, left: [...left, ...out.left] };
}

/**
 * Games-played cap (plan 1.3): hitter player-games count in date order, then by
 * first pitch within a day, until the team reaches
 * cap x hitter slots, then stop. A team-level cap stands in for the per-slot cap
 * until daily lineups are stored per slot. Pitchers run through the starts and
 * innings caps in the same order. A weekly lineup has no seats, so
 * two lines with the same start count in player id order (Q1).
 */
async function cappedFranchiseTotals(db: HostedDb, lineups: { franchiseId: string; playerIds: string[] }[], fromDate: string, toDate: string, rules: LeagueRules, hitterSlots: Record<string, number>, opts: CapOpts = {}): Promise<Map<string, StatLine>> {
  const all = Array.from(new Set(lineups.flatMap((l) => l.playerIds)));
  const daily = await playerDailyTotals(db, all, fromDate, toDate, opts.exclude);
  const rows: { id: string; positions: string[] | null }[] = all.length ? await db.select({ id: players.id, positions: players.positions }).from(players).where(inArray(players.id, all)) : [];
  const pitcherOnly = new Set<string>(rows.filter((r) => (r.positions ?? []).length > 0 && (r.positions ?? []).every((p) => PITCH_ONLY.has(String(p).toUpperCase()))).map((r) => r.id));
  const out = new Map<string, StatLine>();
  for (const l of lineups) {
    const skip = opts.skip?.get(l.franchiseId);
    const counted = opts.counted?.get(l.franchiseId);
    const hitterDays: DayLine[] = [];
    const pitchDays: (PitchDay & { slot: string | null })[] = [];
    const first = firstLines(opts.first?.get(l.franchiseId));
    for (const line of first.hit) hitterDays.push({ date: "", games: Number(line.G ?? 0), line, key: "" });
    for (const line of first.pitch) pitchDays.push({ date: "", line, key: "", firstPitch: null, slot: null });
    for (const pid of l.playerIds) {
      const days = daily.get(pid);
      if (!days) continue;
      for (const [date, d] of days) {
        if (skip?.has(date)) continue;
        if (counted && !counted.get(date)?.has(pid)) continue;
        if (pitcherOnly.has(pid)) pitchDays.push({ date, line: d.line, key: pid, firstPitch: d.firstPitch, slot: null });
        else hitterDays.push({ date, games: playedGames(d.line), line: d.line, key: pid, firstPitch: d.firstPitch });
      }
    }
    const parts = capGroups(rules, opts.windows, hitterDays, pitchDays).flatMap((g) => {
      const hit = capByGames(g.hit, teamHitterCap(g.rules, hitterSlots)), pitch = cappedPitching(g.pitch, g.rules);
      noteLeftOut(opts, l.franchiseId, hit.left, false); noteLeftOut(opts, l.franchiseId, pitch.left, true);
      return [hit.line, pitch.line];
    });
    out.set(l.franchiseId, sumStatLines(parts));
  }
  return out;
}

/**
 * Games cap per slot (hardening plan 3.3): each hitter slot's player-games count in date
 * order, then by first pitch within a day, lineup order breaking a tie, from the day snapshots until that slot reaches its cap (gamesCapBySlot, else
 * gamesCapPerSlot). A day without a snapshot reads the roster as it sits now. Pitchers run
 * through any pitcher-slot cap, then the starts and innings caps. A best ball league caps
 * the day's best lineup; a day in `skip` (zero-lineup) seats nobody.
 */
async function slotCappedFranchiseTotals(db: HostedDb, league: ScoringLeague, franchiseIds: string[], fromDate: string, toDate: string, rules: LeagueRules, twoWay: ReturnType<typeof twoWayRule>, opts: CapOpts = {}): Promise<Map<string, StatLine>> {
  const today = etDate(clockNow());
  const days = daysBetween(fromDate, toDate);
  const out = new Map<string, StatLine>();
  const best = bestBallOn(league);
  const custom = customSlotsFor(league);
  for (const fid of franchiseIds) {
    const skip = opts.skip?.get(fid);
    const seatDays: { date: string; seats: Record<string, string[]> }[] = [];
    const all = new Set<string>();
    const picks = best ? await bestBallStartersByDay(db, league, fid, days, today, { exclude: opts.exclude }) : null;
    const seated = picks ? null : await seatsOnDays(db, league, fid, days.filter((d) => !skip?.has(d)), today);
    for (const day of days) {
      const seats = skip?.has(day) ? {} : picks ? picks.get(day)?.bySlot ?? {} : seated?.get(day) ?? {};
      seatDays.push({ date: day, seats });
      for (const ids of Object.values(seats)) for (const id of ids ?? []) all.add(id);
    }
    const expanded = expandForScoring(Array.from(all), twoWay);
    const daily = await playerDailyTotals(db, expanded, fromDate, toDate, opts.exclude);
    const hitterDays: (DayLine & { slot: string })[] = [];
    const pitchDays: (PitchDay & { slot: string | null })[] = [];
    const uncapped: StatLine[] = [];
    // SC4: a minors spot is no lineup seat, so its hitting meets no games cap; its pitching meets the staff's caps first.
    const first = firstLines(opts.first?.get(fid));
    uncapped.push(...first.hit);
    for (const line of first.pitch) pitchDays.push({ date: "", line, key: "", firstPitch: null, slot: null });
    for (const { date, seats } of seatDays) {
      // A cap that fills partway through a day counts the game that started first; lineup order breaks a tie (replay Q1): slots in display order,
      // each slot's seats as the day's lineup lists them, never the database's row order.
      let order = 0;
      for (const [slot, ids] of Object.entries(seats).sort(([a], [b]) => slotRank(a) - slotRank(b) || (a < b ? -1 : a > b ? 1 : 0))) {
        const pitchSlot = PITCH_ONLY.has(slot);
        if (NON_HITTER_SLOTS.has(slot) && !pitchSlot) continue;
        for (const pid of ids ?? []) {
          order += 1;
          for (const rid of expandForScoring([pid], twoWay)) {
            const d = daily.get(rid)?.get(date);
            if (!d) continue;
            // Each stat counts on its own side (replay R8), whichever seat holds the player (a two-way player's two
            // records, or one record that carries both): pitching from a hitter seat is not that seat's game, it meets
            // the starts and innings caps only. Hitting from a pitcher seat counts zero;
            // what is left of the hitter side there is fielding, which no games cap governs.
            const { hit, pitch } = splitBySide(seatedLine(d.line, isPitcherSeat(slot, custom)));
            if (pitch) pitchDays.push({ date, line: pitch, key: rid, order, firstPitch: d.firstPitch, slot: pitchSlot ? slot : null });
            if (hit && pitchSlot) uncapped.push(hit);
            else if (hit) hitterDays.push({ date, slot, games: playedGames(hit), line: hit, key: rid, order, firstPitch: d.firstPitch });
          }
        }
      }
    }
    // The cap is per seat, like the weekly path's team cap (cap x slot count): two OF seats score twice the games of one.
    const seats = (slot: string) => seatsOf(league, slot);
    const parts = capGroups(rules, opts.windows, hitterDays, pitchDays).flatMap((g) => {
      const hit = capBySlot(g.hit, (slot) => slotCapOf(g.rules, slot, false) * seats(slot)), pitch = cappedPitching(g.pitch, g.rules, seats);
      noteLeftOut(opts, fid, hit.left, false); noteLeftOut(opts, fid, pitch.left, true);
      return [hit.line, pitch.line];
    });
    out.set(fid, sumStatLines([...parts, ...uncapped]));
  }
  return out;
}

/** Best ball (P0, Sep 26 2026): every game day counts its best ball pick (bestBallStartersByDay: the day's best legal lineup, or in a weekly league the week's, held all week); a day in `skip` (zero-lineup) counts nobody. */
async function bestBallFranchiseTotals(db: HostedDb, league: ScoringLeague, franchises: { id: string }[], fromDate: string, toDate: string, exclude?: GameExclusion | null, skip?: Map<string, Set<string>>): Promise<Map<string, StatLine>> {
  const today = etDate(clockNow());
  const days = daysBetween(fromDate, toDate);
  const out = new Map<string, StatLine>();
  for (const f of franchises) {
    const picks = await bestBallStartersByDay(db, league, f.id, days, today, { exclude });
    const zero = skip?.get(f.id);
    out.set(f.id, sumStatLines(days.filter((d) => !zero?.has(d)).map((d) => picks.get(d)?.totals ?? {})));
  }
  return out;
}

/**
 * A hitter day counts as a game played when it has any nonzero stat other than fielding: the feed now
 * stores putouts, assists and errors, so a defensive substitute with no plate appearance has a line, and without
 * this he would use up a games-cap game. Fielding stats still score when a league counts them. A key that nets to 0
 * (a stat corrected away) is no stat, so a line of only zeros is no game (replay R9); the 2027 fielding keys (CH,
 * CS_C, PB) are fielding too (FIELDING_KEYS, the catalog's Fielding group).
 */
export function playedGames(line: Record<string, number>): number {
  return Object.entries(line).some(([k, v]) => Number(v) !== 0 && !FIELDING_KEYS.has(k) && !isReadKey(k)) ? 1 : 0;
}

/** SC5: each matchup week's window with the caps that week counted under (week scoring's matchupRules). */
async function matchupCapWindows(db: HostedDb, league: ScoringLeague): Promise<CapWindowRules[]> {
  const spans = new Map<number, { from: string; to: string }>();
  for (const m of await leagueMatchups(db, league)) {
    const from = String(m.startsOn), to = String(m.endsOn);
    const cur = spans.get(m.week);
    spans.set(m.week, cur ? { from: from < cur.from ? from : cur.from, to: to > cur.to ? to : cur.to } : { from, to });
  }
  return Array.from(spans.values()).map((w) => ({ ...w, rules: matchupRules(resolveRules(savedRulesOf(league.settings)), league.settings, w.from, w.to) }));
}

/**
 * Whether this league's standings come only from box scores inside its scoring window: a season-format league
 * (seasonModeApplies, the leagues whose reads are cut to Opening Day through Season Ends) scored season-long (roto or
 * points), with no minor-league scoring and no commissioner score adjustment for the season. A head-to-head league
 * reads its matchups, a league with no scoring window counts every day of the year, a minor-league line carries no
 * date and an adjustment is points with no box score behind them, so each of those always computes its standings.
 */
export function standingsNeedBoxScores(league: { kind?: string | null; seasonYear?: number | string | null; mode?: string | null; settings?: unknown }): boolean {
  const year = Number(league.seasonYear);
  if (!seasonModeApplies(league) || !Number.isInteger(year)) return false;
  if (isH2h((fieldAt(league.settings, "scoring", "format") ?? "roto_5x5") as string)) return false;
  if (teamAdjustmentsFor(league.settings, year).length > 0) return false;
  return !resolveMilbScoring(league.settings).enabled;
}

/**
 * Whether nothing can have scored for the league yet: its standings need box scores (standingsNeedBoxScores) and the
 * scoring ledger holds none on or after its first scored day (the calendar's Opening Day, where seasonEngine's scoring
 * window opens). One indexed read; the standings then need not be computed to know they are empty.
 */
export async function nothingScoredYet(db: HostedDb, league: { kind?: string | null; seasonYear?: number | string | null; mode?: string | null; settings?: unknown }): Promise<boolean> {
  if (!standingsNeedBoxScores(league)) return false;
  const first = resolveCalendar(fieldAt(league.settings, "calendar") as LeagueCalendar | null | undefined, Number(league.seasonYear), "season").openingDay;
  const rows: { day: string }[] = await db.select({ day: hostedScoringEvents.gameDate }).from(ledgerRows()).where(gte(hostedScoringEvents.gameDate, first)).limit(1);
  return rows.length === 0;
}

/**
 * Season standings for roto/points formats over a range. Who counts each day:
 *  - a daily-seat league (scoresByDay) counts each day's seated starters, as week scoring does (countedSeasonTotals;
 *    with caps on, slotCappedFranchiseTotals over the day snapshots; best ball, each day's best lineup);
 *  - any other league counts its active roster (reserve slots left out), bounded by the roster history so a player
 *    traded or dropped counts for each team only on the days he was on it (heldDays). With no history, or no move
 *    in the range, that is the active roster over the whole range.
 * A team marked "zero_lineup" for a day counts nobody that day.
 * The range is cut to the league's scored days first (scoredWindowsFor: Opening Day through Season Ends, or the last
 * matchup when playoff weeks run past it; F4, Oct 16 2026), so a caller's Jan 1 to Dec 31 never counts spring or
 * October games: after the close there are no day seats, and the held-roster fallback would seat every rostered
 * player. A range that misses every scored day counts nothing.
 * A closed season (seasonClosedAt: offseason with a settings.history entry for the season year) reads the ledger as it
 * stood at the close (O11), so a stat correction written after the close never moves it; an open season reads live.
 * `opts` (SeasonReadOptions) reads the season under other pitching rules than the league's own, for the Grand Prize.
 * A roto league's season-long minimums (innings, starts, games) count only once the read is the final standings
 *: until then every team's rate categories rank as they stand.
 */
export async function seasonStandings(db: HostedDb, leagueId: string, rangeFrom: string, rangeTo: string, opts: SeasonReadOptions = {}) {
  const league = await requireLeague(db, leagueId);
  const windows = await scoredWindowsFor(db, league);
  const scored = windows ? clampToWindows(rangeFrom, rangeTo, windows) : { from: rangeFrom, to: rangeTo };
  const fromDate = scored?.from ?? rangeFrom, toDate = scored?.to ?? rangeTo;
  const format = (fieldAt(league.settings, "scoring", "format") ?? "roto_5x5") as string;
  const categories = (fieldAt(league.settings, "scoring", "categories") ?? DEFAULT_ROTO_CATS) as string[];
  const weights = (fieldAt(league.settings, "scoring", "weights") ?? DEFAULT_POINTS_WEIGHTS) as Record<string, number>;
  const sctx = scoringContext(league.settings);
  // SC6: teams in draft position order, so a tie on points (after the roto tie-breaker) always ranks the same way.
  const franchises: HostedFranchise[] = await db
    .select()
    .from(hostedFranchises)
    .where(eq(hostedFranchises.leagueId, leagueId))
    .orderBy(asc(hostedFranchises.draftPosition), asc(hostedFranchises.id));
  const rosters: HostedRosterRow[] = await rosterRowsOf(db, leagueId);
  const byFranchise = new Map<string, string[]>();
  const minorsBy = new Map<string, string[]>();
  for (const r of rosters) {
    if (isMinorsSlot(r.slot)) { minorsBy.set(r.franchiseId, [...(minorsBy.get(r.franchiseId) ?? []), r.playerId]); continue; }
    // IR, NA and TAXI hold a player without scoring him.
    if (isReserveSlot(r.slot)) continue;
    const list = byFranchise.get(r.franchiseId) ?? [];
    list.push(r.playerId);
    byFranchise.set(r.franchiseId, list);
  }
  // Rules engine (plan 1.3): games-played cap and innings minimum.
  const rules = withSeasonReadRules(rulesOn(league.settings, toDate), opts);
  const ex = seasonExclusion(league);
  const capping = capsOn(rules);
  // SC5: a head-to-head league's caps are per matchup, so a season read caps each matchup window on its own (scaled to
  // its length, SC10). The Grand Prize's season innings maximum (opts.ipMax) is a season cap and reads the whole range.
  const capWindows = capping && opts.ipMax == null && capWindowOf(format) === "matchup" ? await matchupCapWindows(db, league) : undefined;
  // Minor-league scoring (plan 5.1; SC4, Nov 21 2026): players parked in the minors slot add their MiLB season line at the
  // allowed levels. The line has no dates, so only a whole-season read takes it (a week's or a month's read never
  // gets a season of minor-league stats), and it counts ahead of every MLB day, so it uses up the caps first.
  const milb = resolveMilbScoring(league.settings);
  const milbFirst = new Map<string, StatLine[]>();
  if (scored && milb.enabled && minorsBy.size > 0 && readsWholeSeason(rangeFrom, rangeTo, Number(league.seasonYear))) {
    const lines = await milbLinesFor(db, Array.from(new Set(Array.from(minorsBy.values()).flat())), Number(league.seasonYear), milb);
    for (const [fid, ids] of minorsBy) {
      const add = ids.map((p) => lines.get(p)).filter((x): x is Record<string, number> => !!x);
      if (add.length) milbFirst.set(fid, add);
    }
  }
  const twoWay = twoWayRule(league.settings);
  const fids: string[] = franchises.map((f) => f.id);
  // Illegal-roster enforcement: a "zero_lineup" day counts nobody for that team.
  const skip = new Map(fids.map((fid) => [fid, new Set(scored ? zeroDays(league.settings, fid, fromDate, toDate) : [])]));
  let totals: Map<string, StatLine>;
  // A capped read counts the minor-league lines itself, so it runs even with no box score. A failed read counts every day.
  const lastPlayed = scored ? await lastLedgerDay(db, fromDate, toDate).catch(() => toDate) : null;
  if (!scored || (lastPlayed == null && !(capping && milbFirst.size > 0))) {
    // The range misses every scored day, or none of its days has a box score yet: nobody counts anything.
    totals = new Map();
  } else if (scoresByDay(league)) {
    // Hardening plan 3.3: with daily seats stored, the games cap runs per slot from the day snapshots.
    // Best ball: a season points league seats each day's best legal lineup (capped when caps are on).
    // Stat caps by position: per-slot games caps, starts and innings caps run over the season here.
    totals = capping
      ? await slotCappedFranchiseTotals(db, league, fids, fromDate, toDate, rules, twoWay, { exclude: ex, skip, windows: capWindows, first: milbFirst })
      : bestBallOn(league)
        ? await bestBallFranchiseTotals(db, league, franchises, fromDate, toDate, ex, skip)
        : await countedSeasonTotals(db, league, fids, fromDate, toDate, ex, lastPlayed ?? toDate);
  } else {
    // Roster history bounds (A3): per team, the players who count each day, or null when that is the active roster every day.
    const held = new Map<string, Map<string, string[]> | null>();
    for (const fid of fids) held.set(fid, await heldDays(db, league, fid, byFranchise.get(fid) ?? [], fromDate, toDate, async () => false));
    if (capping) {
      const counted = new Map<string, Map<string, Set<string>>>();
      const lineups = fids.map((fid) => heldCapLineup(fid, byFranchise.get(fid) ?? [], held.get(fid) ?? null, twoWay, counted));
      totals = await cappedFranchiseTotals(db, lineups, fromDate, toDate, rules, hitterSlotsOf(league), { exclude: ex, skip, counted, windows: capWindows, first: milbFirst });
    } else {
      const plain = fids.filter((fid) => !held.get(fid) && skip.get(fid)!.size === 0);
      totals = await franchiseTotals(db, plain.map((fid) => ({ franchiseId: fid, playerIds: expandForScoring(byFranchise.get(fid) ?? [], twoWay) })), fromDate, toDate, ex);
      for (const fid of fids) {
        if (totals.has(fid)) continue;
        const base = byFranchise.get(fid) ?? [];
        const byDay = held.get(fid) ?? new Map(daysBetween(fromDate, toDate).map((d) => [d, base]));
        totals.set(fid, await heldRunTotals(db, byDay, skip.get(fid)!, twoWay, ex));
      }
    }
  }
  // An uncapped read adds the minor-league line here; a capped read already counted it ahead of the MLB days (milbFirst).
  if (!capping) for (const [fid, add] of milbFirst) totals.set(fid, sumLines([totals.get(fid) ?? {}, ...add]));
  // The counted season line per team, when the caller asked for it (the Grand Prize keeps OUTS beside the categories).
  const lines = opts.withLines ? Object.fromEntries(franchises.map((f) => [f.id, totals.get(f.id) ?? {}])) as Record<string, StatLine> : undefined;
  // Commissioner adjustments are season-long: a table of the whole season counts them, a week's or a month's does not.
  const adjust = !opts.asPlayed && readsWholeSeason(rangeFrom, rangeTo, Number(league.seasonYear)) ? teamAdjustmentsFor(league.settings, Number(league.seasonYear)) : [];
  // SC9: a season-long minimum (roto) counts only in the final standings (finalSeasonRead): mid-season
  // every team's rate categories rank as they stand. A head-to-head league's minimums are per matchup and read as before.
  const minimumsCount = capWindowOf(format) !== "season" || opts.final === true || finalSeasonRead({
    from: rangeFrom, to: rangeTo, windows: windows ?? leagueScoringWindows(league), today: etDate(clockNow()), closed: seasonClosedAt(league) != null,
  });
  if (isPointsFormat(format)) {
    return {
      kind: "points" as const,
      standings: applySeasonPointAdjustments<{ franchiseId: string; points: number }>(franchises
        .map((f) => ({ franchiseId: f.id, points: pointsScore(totals.get(f.id) ?? {}, weights, sctx) - (scored ? penaltyTotal(league.settings, f.id, fromDate, toDate).points : 0) }))
        .sort((a, b) => b.points - a.points), adjust),
      ...(lines ? { lines } : {}),
    };
  }
  return {
    kind: "roto" as const,
    standings: applyRotoAdjustments(rotoStandings(
      franchises.map((f) => { const t = totals.get(f.id) ?? {}; return { franchiseId: f.id, totals: t, void: minimumsCount ? minimumVoids(t, rules, sctx) : undefined }; }),
      categories,
      sctx,
    ), adjust),
    ...(lines ? { lines } : {}),
  };
}

/**
 * How a season read may differ from the league's own standings (seasonStandings). The Grand Prize's Redraft contest
 * counts every league's pitching under a 1,400-inning season maximum with no minimum: Standard
 * Roto already plays that, and a Standard H2H Categories league, which has no season cap, is read the same way.
 */
export interface SeasonReadOptions {
  /**
   * The season innings maximum to count pitching under in place of the league's own (rules.ipMax): capPitching's rule,
   * so the outing that would pass it and every outing after it do not count. Turning it on routes the read through the
   * capped path a Standard Roto league already takes.
   */
  ipMax?: number;
  /** Read no innings, starts or games minimum (rules.ipMinimum, rules.gsMinimum, rules.gamesMinimum): no team's rate categories are voided. */
  noMinimums?: boolean;
  /**
   * Read the season as its final standings, so a roto league's season-long minimums count even before its last scored
   * day has passed (SC9): a rollover a commissioner forces early archives the standings that close the season.
   */
  final?: boolean;
  /** Return each team's counted season line as `lines` (franchise id to stat line). */
  withLines?: boolean;
  /** Read the season as played, with no commissioner adjustment. The Grand Prize compares leagues, so no league's commissioner moves it. */
  asPlayed?: boolean;
}

/** The league's resolved rules as a season read with these options counts them. Pure. */
export function withSeasonReadRules(rules: LeagueRules, opts: SeasonReadOptions): LeagueRules {
  if (opts.ipMax == null && !opts.noMinimums) return rules;
  return {
    ...rules,
    ...(opts.ipMax != null ? { ipMax: Math.max(0, opts.ipMax) } : {}),
    ...(opts.noMinimums ? { ipMinimum: 0, gsMinimum: 0, gamesMinimum: 0 } : {}),
  };
}

export type SeasonStandingsResult = Awaited<ReturnType<typeof seasonStandings>>;
/** One team's row of a season standings result, in a points league or in a roto league's totals. */
export type SeasonStandingsRow = { franchiseId: string; points: number; adjusted?: { points: number } };
/** The rows of a season standings result: points leagues return rows, roto returns { categories, totals }. */
export function seasonStandingsRows(s: { standings?: unknown } | null | undefined): SeasonStandingsRow[] {
  const st = s?.standings;
  return Array.isArray(st) ? st : (fieldAt(st, "totals") as SeasonStandingsRow[] | null | undefined) ?? [];
}

// ── Lineup locks (FR-ROS-3) ──────────────────────────────────────────────────

/** When a weekly lineup locks: the instant its matchup week begins. Weeks
 *  are Mon-Sun in US/Eastern, read at midnight Eastern by etMidnightMs in
 *  daylight or standard time. Returns null when
 *  the periodKey has no scheduled week (pre-schedule leagues never lock). */
export async function lineupLockMs(db: HostedDb, leagueId: string, periodKey: string): Promise<number | null> {
  const m = /^W(\d+)-(\d+)$/.exec(periodKey);
  if (!m) return null;
  const week = Number(m[1]);
  const [row]: { startsOn: string }[] = await db
    .select({ startsOn: hostedMatchups.startsOn })
    .from(hostedMatchups)
    .where(and(await matchupScopeById(db, leagueId), eq(hostedMatchups.week, week)))
    .limit(1);
  if (!row) return null;
  return etMidnightMs(String(row.startsOn));
}

// ── League lifecycle (FR-ONB-5) ──────────────────────────────────────────────

// WP8: a draft under way reads `drafting` (predraft -> drafting at the start, -> in_season at the hand-off, -> predraft
// on a reset). in_season -> drafting is the undo of a completed draft's last pick, which reopens the board.
const TRANSITIONS: Record<string, string[]> = {
  setup: ["predraft"],
  predraft: ["drafting", "in_season"],
  drafting: ["in_season", "predraft"],
  in_season: ["offseason", "drafting"],
  offseason: ["predraft"],
};

/**
 * Move a league to `to`, audited. `transitions` is the table of allowed moves: every kind's by default; the Football
 * Playoff Draft passes its own lifecycle (shared/hosted/fbPlayoffDraft.ts FB_LIFECYCLE, through server/hosted/fb/lifecycle.ts).
 */
export async function transitionLeagueState(db: HostedDb, leagueId: string, to: string, actorUserId: string, transitions: Readonly<Record<string, readonly string[]>> = TRANSITIONS) {
  // The draft worker and the hand-off move a league's state outside any request: drop its shared reads.
  const out = await db.transaction(async (tx: HostedDb) => {
    const league = await requireLeague(tx, leagueId);
    const allowed = transitions[league.state] ?? [];
    if (!allowed.includes(to)) throw err("bad_transition", `cannot go ${league.state} -> ${to}`);
    const patch: { state: string; updatedAt: Date; seasonYear?: number } = { state: to, updatedAt: new Date(clockNow()) };
    // Rolling into a new predraft from offseason advances the season year.
    if (league.state === "offseason" && to === "predraft") patch.seasonYear = league.seasonYear + 1;
    await tx.update(hostedLeagues).set(patch).where(eq(hostedLeagues.id, leagueId));
    await tx.insert(hostedLeagueAudit).values({
      leagueId, actorUserId, action: "state_transition", payload: { from: league.state, to },
      // The app clock: the season's start date (the grace clocks) reads it back (a demo league lives in 2026).
      createdAt: patch.updatedAt,
    });
    return { from: league.state, to, seasonYear: patch.seasonYear ?? league.seasonYear };
  });
  bumpLeague(leagueId);
  return out;
}
