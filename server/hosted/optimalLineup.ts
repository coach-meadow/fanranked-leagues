/**
 * Optimal lineup points and points left on the bench.
 *
 * For points leagues that seat a lineup every game day: what the best legal
 * lineup from each day's pool (everyone not on the IL or in the minors, bench
 * included) would have scored, against what the seated starters did score.
 * Bench points = optimal - actual. Read only: it never touches a result.
 * The pick is the best ball engine's (bestBallLineup), valued by the league's
 * own points weights, so the two always agree on what "best" means. Optimal is
 * always picked per day. In a best ball league the actual points are the lineup
 * best ball counted (a weekly league's held lineup), not the seat.
 */
import { and, asc, isNull } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { hostedMatchups } from "../../shared/models/hostedMatchups";
import type { HostedDb } from "./core/db";
import { scoresByDay, startersByDay, bestBallStartersByDay, bestBallOn, bestBallValuer, daysBetween, type BestBallDayPick } from "./dayLineups";
import { playerDailyLines } from "./fun/roundTotals";
import { twoWayRule, expandForScoring } from "./twoWay";
import { etDate } from "./scoring/statSync";
import { matchupScope } from "./seasonEngine";
import { columnExists } from "./schemaProbe";
import { SAMPLE_TTL_MS, leagueVersion, onLeagueBump } from "./leagueReadCache";
import { isSample } from "./leagueViewer";
import { pointsScore, scoringContext, sumStatLines, categoryValue, isPointsFormat, isH2HLeague, DEFAULT_POINTS_WEIGHTS, DEFAULT_ROTO_CATS, type StatLine } from "../../shared/hosted/scoringFormats";
import { lineupEfficiency, biggestMiss, categoryCost, pointsCost, swappedWeek, efficiencyRanks, type MissCost, type GradeDay, type GradePlayer, type VoidsOf } from "../../shared/hosted/lineupGrade";
import { resolveRules, rulesOn, capsOn, minimumVoids } from "../../shared/hosted/rules";
import { isPitcherOnlyPos } from "../../shared/hosted/rosterSlots";
import { resolveCalendar } from "../../shared/hosted/calendar";
import { bestBallPeriods } from "../../shared/hosted/bestBallLeague";
import { isDynasty } from "./fun/dynastyShell";
import { eligiblePositionsFor } from "./eligibility";
import { playerNamesFor, playerRowsFor, type PlayerRow } from "./transactions";
import { optimalPointsOn, optimalSide, leagueScoringRead, exclusionKey, settingsOn, zeroZeroOf, type OptimalSide } from "../../shared/hosted/scoringExtras";

/** Applies to a points league that seats a lineup each game day. A weekly-roster league without day seats gets nothing. */
export function optimalApplies(league: any): boolean {
  return optimalPointsOn(league?.settings) && scoresByDay(league);
}

/**
 * Actual and optimal points per franchise over a window (days after today are skipped: no stats yet).
 * Each day scores separately, the starters seated that day against the best lineup from that day's pool.
 */
export async function optimalForWindow(db: HostedDb, league: any, franchiseIds: string[], fromDate: string, toDate: string, nowMs = clockNow()): Promise<Map<string, OptimalSide>> {
  const out = new Map<string, OptimalSide>();
  if (!optimalApplies(league) || franchiseIds.length === 0) return out;
  const today = etDate(nowMs);
  const days = daysBetween(fromDate, toDate).filter((d) => d <= today);
  if (days.length === 0) { for (const fid of franchiseIds) out.set(fid, optimalSide(0, 0)); return out; }
  const points = await dailyPoints(db, league, franchiseIds, days, today);
  for (const fid of franchiseIds) out.set(fid, windowSide(points, fid, days));
  return out;
}

type DayPoints = (franchiseId: string, date: string) => { actual: number; optimal: number };

/** One window's side: each day's actual and optimal points summed in day order. */
function windowSide(points: DayPoints, fid: string, days: string[]): OptimalSide {
  let actual = 0, optimal = 0;
  for (const d of days) { const p = points(fid, d); actual += p.actual; optimal += p.optimal; }
  return optimalSide(actual, optimal);
}

/**
 * Each team's actual and optimal points on each of these days (days must be today or earlier). The season total used to run a full window per week, and each window read the
 * snapshots, seated every team, built every team's pools and read the ledger twice per team. This reads
 * them once over all the days, with one ledger read for every team's starters; per day values are the same.
 */
async function dailyPoints(db: HostedDb, league: any, franchiseIds: string[], dayList: string[], today: string): Promise<DayPoints> {
  const value = pointsValuer(league);
  const lines = await dailyLines(db, league, franchiseIds, dayList, today, value);
  const memo = new Map<string, { actual: number; optimal: number }>();
  return (fid, d) => {
    const k = `${fid}|${d}`;
    let p = memo.get(k);
    if (!p) { const l = lines(fid, d); p = { actual: value(l.actual), optimal: value(l.optimal) }; memo.set(k, p); }
    return p;
  };
}

/** A points league's value of a line: its own weights. */
function pointsValuer(league: any): (line: StatLine) => number {
  const weights: Record<string, number> = league.settings?.scoring?.weights ?? DEFAULT_POINTS_WEIGHTS;
  const sctx = scoringContext(league.settings);
  return (line: StatLine) => pointsScore(line, weights, sctx);
}

/**
 * playerDailyLines for the reads of one computation: a player already read over the same days is not read again (every
 * team's best lineups come from its pool, and the seated starters are nearly all in one). The lines are shared: read only.
 */
function sharedDailyLines(): typeof playerDailyLines {
  const byWindow = new Map<string, { asked: Set<string>; daily: Awaited<ReturnType<typeof playerDailyLines>> }>();
  return async (db, playerIds, fromDate, toDate, exclude) => {
    const key = `${fromDate}|${toDate}`;
    const held = byWindow.get(key) ?? { asked: new Set<string>(), daily: new Map() };
    byWindow.set(key, held);
    const fresh = playerIds.filter((id) => !held.asked.has(id));
    for (const [id, days] of await playerDailyLines(db, fresh, fromDate, toDate, exclude)) held.daily.set(id, days);
    for (const id of fresh) held.asked.add(id);
    return held.daily;
  };
}

/** One team's day: the lines its counted lineup and the best lineup add up to, who each started, and any of them's line. */
interface DayLines { actual: StatLine; optimal: StatLine; seated: string[]; best: string[]; lineOf: (id: string) => StatLine }

/**
 * Each team's day lines (dailyPoints and Lineup Grade): the seated starters' lines (a best ball league's counted
 * pick), against the best lineup `value` picks from the day's pool (bestBallStartersByDay, always per day). One
 * ledger read for every team's starters and best lineups together.
 */
async function dailyLines(db: HostedDb, league: any, franchiseIds: string[], dayList: string[], today: string, value: (line: StatLine) => number): Promise<(franchiseId: string, date: string) => DayLines> {
  const days = Array.from(new Set(dayList)).sort();
  const first = days[0], last = days[days.length - 1];
  const ex = leagueScoringRead(league);
  const tw = twoWayRule(league.settings);
  // A best ball league scores its pick, never the seat: the actual side reads that pick.
  const bestBall = bestBallOn(league);
  const seated = bestBall ? () => new Set<string>() : await startersByDay(db, league, franchiseIds, first, last);
  const read = sharedDailyLines();
  const bests = new Map<string, Map<string, BestBallDayPick>>();
  const counteds = new Map<string, Map<string, BestBallDayPick>>();
  for (const fid of franchiseIds) {
    bests.set(fid, await bestBallStartersByDay(db, league, fid, days, today, { value, exclude: ex, period: "day", daily: read }));
    if (bestBall) counteds.set(fid, await bestBallStartersByDay(db, league, fid, days, today, { exclude: ex, daily: read }));
  }
  const ids = new Set<string>();
  for (const fid of franchiseIds) for (const d of days) {
    for (const id of seated(fid, d)) ids.add(id);
    for (const id of bests.get(fid)?.get(d)?.starters ?? []) ids.add(id);
  }
  const daily = ids.size ? await read(db, expandForScoring(Array.from(ids), tw), first, last, ex) : new Map();
  const lineOn = (d: string) => (id: string): StatLine => sumStatLines(expandForScoring([id], tw).map((rid) => daily.get(rid)?.get(d)?.line ?? {}));
  return (fid, d) => {
    const best = bests.get(fid)?.get(d);
    const counted = counteds.get(fid)?.get(d);
    const sat = counted ? counted.starters : Array.from(seated(fid, d));
    const actual = counted ? counted.totals ?? {} : sumStatLines(expandForScoring(sat, tw).map((rid) => daily.get(rid)?.get(d)?.line ?? {}));
    return { actual, optimal: best?.totals ?? {}, seated: sat, best: best?.starters ?? [], lineOf: lineOn(d) };
  };
}

const SEASON_TTL_MS = 10 * 60_000;
const seasonCache = new Map<string, { at: number; rows: SeasonOptimalRow[] }>();
export function resetOptimalCache() { seasonCache.clear(); seasonInFlight.clear(); }
/** Forget one league's remembered bench and grade reads (every key starts with the league id): the demo advance. */
export function forgetLeagueOptimal(leagueId: string) {
  const prefix = `${leagueId}|`;
  for (const k of Array.from(seasonCache.keys())) if (k.startsWith(prefix)) seasonCache.delete(k);
  for (const k of Array.from(gradeCache.keys())) if (k.startsWith(prefix)) gradeCache.delete(k);
}

export interface SeasonOptimalRow extends OptimalSide { franchiseId: string }

/**
 * Season to date for every team: the regular-season weeks' days through today. Remembered for ten
 * minutes per league, so the standings column costs one computation per window.
 */
export async function seasonOptimal(db: HostedDb, league: any, franchiseIds: string[], nowMs = clockNow()): Promise<SeasonOptimalRow[] | null> {
  if (!optimalApplies(league)) return null;
  const key = `${league.id}|${exclusionKey(leagueScoringRead(league))}|${JSON.stringify(league.settings?.scoring?.weights ?? null)}`;
  const hit = seasonCache.get(key);
  if (hit && Date.now() - hit.at < SEASON_TTL_MS) return hit.rows;
  // A cold cache hit by several managers at once computes once.
  const flightKey = `${key}|${franchiseIds.join(",")}`;
  const pending = seasonInFlight.get(flightKey);
  if (pending) return pending;
  const run = computeSeasonOptimal(db, league, franchiseIds, nowMs)
    .then((rows) => { seasonCache.set(key, { at: Date.now(), rows }); return rows; })
    .finally(() => seasonInFlight.delete(flightKey));
  seasonInFlight.set(flightKey, run);
  return run;
}

const seasonInFlight = new Map<string, Promise<SeasonOptimalRow[]>>();

async function computeSeasonOptimal(db: HostedDb, league: any, franchiseIds: string[], nowMs: number): Promise<SeasonOptimalRow[]> {
  const hasRound = await columnExists(db, "hosted_matchups", "playoff_round");
  const scope = await matchupScope(db, league);
  const weeks: { startsOn: string; endsOn: string }[] = await (db as any)
    .select({ startsOn: hostedMatchups.startsOn, endsOn: hostedMatchups.endsOn })
    .from(hostedMatchups)
    .where(hasRound ? and(scope, isNull(hostedMatchups.playoffRound)) : scope)
    .orderBy(asc(hostedMatchups.startsOn));
  // Every distinct regular-season window that has started, scored as its own window exactly as before;
  // the per day points behind them are read once for all the windows together.
  const today = etDate(nowMs);
  const seen = new Set<string>();
  const windows: string[][] = [];
  for (const w of weeks) {
    const k = `${w.startsOn}|${w.endsOn}`;
    if (seen.has(k)) continue;
    seen.add(k);
    if (String(w.startsOn) > today) continue;
    windows.push(daysBetween(String(w.startsOn), String(w.endsOn)).filter((d) => d <= today));
  }
  const allDays = windows.flat();
  const points = allDays.length && franchiseIds.length ? await dailyPoints(db, league, franchiseIds, allDays, today) : null;
  const totals = new Map<string, { actual: number; optimal: number }>(franchiseIds.map((f) => [f, { actual: 0, optimal: 0 }]));
  for (const days of windows) {
    for (const fid of franchiseIds) {
      const s = points && days.length ? windowSide(points, fid, days) : optimalSide(0, 0);
      const t = totals.get(fid)!; t.actual += s.actual; t.optimal += s.optimal;
    }
  }
  return franchiseIds.map((fid) => ({ franchiseId: fid, ...optimalSide(totals.get(fid)!.actual, totals.get(fid)!.optimal) }));
}

/** One matchup's two sides, for the matchup page. Null when the league is not a daily points league. */
export async function matchupOptimal(db: HostedDb, league: any, m: { franchiseA: string; franchiseB: string | null; startsOn: string; endsOn: string }, nowMs = clockNow()): Promise<{ a: OptimalSide; b: OptimalSide | null } | null> {
  if (!optimalApplies(league)) return null;
  const fids = [m.franchiseA, m.franchiseB].filter(Boolean) as string[];
  const r = await optimalForWindow(db, league, fids, String(m.startsOn), String(m.endsOn), nowMs);
  return { a: r.get(m.franchiseA) ?? optimalSide(0, 0), b: m.franchiseB ? r.get(m.franchiseB) ?? optimalSide(0, 0) : null };
}


// ── Lineup Grade ──────────────────────────────────────────

/**
 * Lineup Grade applies where a manager seats a lineup every game day: a dynasty league that scores by day. Best ball
 * seats itself, so there is nothing to grade.
 */
export function lineupGradeApplies(league: any): boolean {
  return isDynasty(league) && scoresByDay(league) && !bestBallOn(league);
}

export interface LineupGradeWeek { week: number; startsOn: string; endsOn: string; efficiency: number | null; days: { date: string; efficiency: number | null }[] }
export interface LineupGradeRow {
  franchiseId: string;
  efficiency: number | null;
  actual: number;
  optimal: number;
  /** 1 = the best season efficiency in the league. */
  rank: number;
  /** Categories leagues with matchups: categories the best lineup would have won that the team did not. */
  catsLost: number | null;
  /** Points leagues: points the best lineup would have added. */
  benchPoints: number | null;
  /** Head-to-head: weeks the team lost or tied that the best lineup wins. */
  flipped: number | null;
  lastWeek: LineupGradeWeek | null;
}
export interface MissPlayer { id: string; line: StatLine; pitcher: boolean }
export type { MissCost };
export interface LineupGradeMiss { date: string; sat: MissPlayer; started: MissPlayer; cost: MissCost | null }
export interface LeagueLineupGrades {
  kind: "categories" | "points";
  h2h: boolean;
  /** Whether the bench cost is counted: never with a games, starts or innings cap, which the day lines cannot replay. */
  costs: boolean;
  rows: LineupGradeRow[];
  misses: Record<string, LineupGradeMiss | null>;
}

const GRADE_TTL_MS = 10 * 60_000;
const gradeCache = new Map<string, { at: number; ttlMs: number; out: LeagueLineupGrades }>();
/** The sample leagues with a grade held for hours: a write to one drops it. */
const sampleGrades = new Set<string>();
onLeagueBump((id) => {
  if (id && sampleGrades.delete(id)) for (const k of Array.from(gradeCache.keys())) if (k.startsWith(`${id}|`)) gradeCache.delete(k);
});
const gradeInFlight = new Map<string, Promise<LeagueLineupGrades>>();
export function resetLineupGradeCache() { gradeCache.clear(); gradeInFlight.clear(); sampleGrades.clear(); }

/**
 * Every team's Lineup Grade over the season's finished days: season efficiency and rank, last finished week's
 * efficiency day by day, and that week's biggest miss; in head-to-head, what the bench cost each finished week.
 * Remembered for ten minutes per league (finished days change only with a stat correction), a sample league's for hours:
 * it is frozen, so only a write to it (onLeagueBump) changes it. Kept here and not in cachedLeagueRead, where a write
 * anywhere on the site would drop every sample's grade and have it worked out again. Null where it does not apply.
 */
export async function leagueLineupGrades(db: HostedDb, league: any, franchiseIds: string[], nowMs = clockNow()): Promise<LeagueLineupGrades | null> {
  if (!lineupGradeApplies(league) || franchiseIds.length === 0) return null;
  const today = etDate(nowMs);
  const key = `${league.id}|${today}|${franchiseIds.join(",")}|${JSON.stringify(league.settings?.scoring ?? null)}|${JSON.stringify(league.settings?.rules ?? null)}`;
  const hit = gradeCache.get(key);
  if (hit && Date.now() - hit.at < hit.ttlMs) return hit.out;
  const pending = gradeInFlight.get(key);
  if (pending) return pending;
  const version = leagueVersion(league.id);
  const run = computeLineupGrades(db, league, franchiseIds, today)
    .then((out) => {
      // A write while it was worked out: kept no longer than any league's.
      const frozen = isSample(league) && leagueVersion(league.id) === version;
      if (frozen) sampleGrades.add(league.id);
      gradeCache.set(key, { at: Date.now(), ttlMs: frozen ? SAMPLE_TTL_MS : GRADE_TTL_MS, out });
      return out;
    })
    .finally(() => gradeInFlight.delete(key));
  gradeInFlight.set(key, run);
  return run;
}

interface GradeWindow { week: number; startsOn: string; endsOn: string; opponents: Map<string, string[]> }

/** The weeks to grade: a head-to-head league's matchup weeks (playoffs included), else the calendar's Monday-to-Sunday weeks. */
async function gradeWindows(db: HostedDb, league: any, h2h: boolean, today: string): Promise<GradeWindow[]> {
  if (!h2h) {
    const cal = resolveCalendar(league.settings?.calendar, Number(league.seasonYear), league.mode === "postseason" ? "postseason" : "season");
    return bestBallPeriods(cal).filter((w) => w.startsOn < today).map((w) => ({ week: w.week, startsOn: w.startsOn, endsOn: w.endsOn, opponents: new Map<string, string[]>() }));
  }
  const rows: { week: number; startsOn: string; endsOn: string; franchiseA: string; franchiseB: string | null }[] = await (db as any)
    .select({ week: hostedMatchups.week, startsOn: hostedMatchups.startsOn, endsOn: hostedMatchups.endsOn, franchiseA: hostedMatchups.franchiseA, franchiseB: hostedMatchups.franchiseB })
    .from(hostedMatchups).where(await matchupScope(db, league)).orderBy(asc(hostedMatchups.startsOn));
  const byWindow = new Map<string, GradeWindow>();
  for (const r of rows) {
    const startsOn = String(r.startsOn), endsOn = String(r.endsOn);
    if (startsOn >= today) continue;
    const k = `${startsOn}|${endsOn}`;
    const w = byWindow.get(k) ?? { week: Number(r.week), startsOn, endsOn, opponents: new Map<string, string[]>() };
    // Several opponents a week: every game's opponent is kept, not the last.
    if (r.franchiseB) {
      w.opponents.set(r.franchiseA, [...(w.opponents.get(r.franchiseA) ?? []), r.franchiseB]);
      w.opponents.set(r.franchiseB, [...(w.opponents.get(r.franchiseB) ?? []), r.franchiseA]);
    }
    byWindow.set(k, w);
  }
  return Array.from(byWindow.values());
}

/** A week with several opponents: the costs of the single games added up. Points are the same swap, so the largest stands; the week flips if any game does. */
function mergeMissCosts(costs: MissCost[]): MissCost {
  const flipped = costs.some((c) => c.flipped);
  if (costs[0].kind === "points") return { kind: "points", points: Math.max(...costs.map((c) => (c as { points: number }).points)), flipped };
  const cats = costs as Extract<MissCost, { kind: "categories" }>[];
  const sum = (pick: (c: (typeof cats)[number]) => { w: number; l: number; t: number }) => cats.reduce((a, c) => ({ w: a.w + pick(c).w, l: a.l + pick(c).l, t: a.t + pick(c).t }), { w: 0, l: 0, t: 0 });
  return { kind: "categories", lost: cats.flatMap((c) => c.lost), actual: sum((c) => c.actual), would: sum((c) => c.would), flipped };
}

async function computeLineupGrades(db: HostedDb, league: any, franchiseIds: string[], today: string): Promise<LeagueLineupGrades> {
  const format = String(league.settings?.scoring?.format ?? "h2h_categories");
  const points = isPointsFormat(format);
  const h2h = isH2HLeague(league.settings);
  const rules = resolveRules(league.settings?.rules);
  const costs = h2h && !capsOn(rules);
  const sctx = scoringContext(league.settings);
  const cats: string[] = league.settings?.scoring?.categories ?? DEFAULT_ROTO_CATS;
  // A week reads the minimums as they stood the day it ended (rulesOn), as week scoring did.
  const voidsOf = (endsOn: string): VoidsOf => { const asOf = rulesOn(league.settings, endsOn); return (t) => (format === "h2h_categories" ? minimumVoids(t, asOf, sctx) : undefined); };
  const zeroOpts = (endsOn: string) => (zeroZeroOf(settingsOn(league.settings, endsOn)) === "skip" ? { skipZeroZero: true } : undefined);
  const value = points ? pointsValuer(league) : bestBallValuer(league);
  // Finished days only: hindsight needs the day's games over.
  const windows = (await gradeWindows(db, league, h2h, today))
    .map((w) => ({ ...w, days: daysBetween(w.startsOn, w.endsOn).filter((d) => d < today) }))
    .filter((w) => w.days.length > 0);
  const allDays = windows.flatMap((w) => w.days);
  const lines = allDays.length ? await dailyLines(db, league, franchiseIds, allDays, today, value) : null;
  // Which side of the lineup a player fills: a pitcher has no hitter position.
  const playerIds = new Set<string>();
  if (lines) for (const fid of franchiseIds) for (const d of allDays) { const l = lines(fid, d); for (const id of l.seated) playerIds.add(id); for (const id of l.best) playerIds.add(id); }
  const positions = await eligiblePositionsFor(db, league, Array.from(playerIds)).catch(() => new Map<string, string[]>());
  const isPitcher = (id: string) => { const p = positions.get(id); return !!p && p.length > 0 && isPitcherOnlyPos(p); };

  // Each team's week: the counted and best lines summed, their values, and each day's values.
  type TeamWeek = { mine: StatLine; best: StatLine; actual: number; optimal: number; days: { date: string; actual: number; optimal: number }[] };
  const weekOf = (fid: string, days: string[]): TeamWeek => {
    const out: TeamWeek = { mine: {}, best: {}, actual: 0, optimal: 0, days: [] };
    const mines: StatLine[] = [], bests: StatLine[] = [];
    for (const d of days) {
      const l = lines!(fid, d);
      const a = value(l.actual), o = Math.max(a, value(l.optimal));
      mines.push(l.actual); bests.push(l.optimal);
      out.actual += a; out.optimal += o; out.days.push({ date: d, actual: a, optimal: o });
    }
    out.mine = sumStatLines(mines); out.best = sumStatLines(bests);
    return out;
  };
  const rows: LineupGradeRow[] = [];
  const misses: Record<string, LineupGradeMiss | null> = {};
  for (const fid of franchiseIds) {
    let actual = 0, optimal = 0, catsLost = 0, flipped = 0;
    let last: { w: (typeof windows)[number]; tw: TeamWeek } | null = null;
    for (const w of windows) {
      const tw = weekOf(fid, w.days);
      actual += tw.actual; optimal += tw.optimal;
      const finished = w.endsOn < today;
      if (!finished) continue;
      last = { w, tw };
      const opps = w.opponents.get(fid);
      if (!costs || !opps?.length) continue;
      // One cost per opponent played, summed.
      for (const opp of opps) {
        const theirs = weekOf(opp, w.days);
        if (points) {
          const c = pointsCost(tw.actual, theirs.actual, tw.optimal - tw.actual);
          if (c.flipped) flipped++;
        } else {
          const c = categoryCost({ mine: tw.mine, opp: theirs.mine }, tw.best, cats, sctx, voidsOf(w.endsOn), zeroOpts(w.endsOn));
          catsLost += c.lost.length;
          if (c.flipped) flipped++;
        }
      }
    }
    rows.push({
      franchiseId: fid,
      efficiency: lineupEfficiency(actual, optimal),
      actual: Math.round(actual * 100) / 100,
      optimal: Math.round(optimal * 100) / 100,
      rank: 0,
      catsLost: costs && !points ? catsLost : null,
      benchPoints: points ? Math.round((optimal - actual) * 100) / 100 : null,
      flipped: costs ? flipped : null,
      lastWeek: last ? { week: last.w.week, startsOn: last.w.startsOn, endsOn: last.w.endsOn, efficiency: lineupEfficiency(last.tw.actual, last.tw.optimal), days: last.tw.days.map((d) => ({ date: d.date, efficiency: lineupEfficiency(d.actual, d.optimal) })) } : null,
    });
    misses[fid] = last ? weekMiss(last, fid) : null;
  }
  const ranks = efficiencyRanks(rows);
  for (const r of rows) r.rank = ranks.get(r.franchiseId) ?? rows.length;
  return { kind: points ? "points" : "categories", h2h, costs, rows, misses };

  function weekMiss(last: { w: (typeof windows)[number]; tw: TeamWeek }, fid: string): LineupGradeMiss | null {
    const player = (l: DayLines, id: string): GradePlayer => { const line = l.lineOf(id); return { id, line, value: value(line), pitcher: isPitcher(id) }; };
    const days: GradeDay[] = last.w.days.map((d) => {
      const l = lines!(fid, d);
      const seated = new Set(l.seated), best = new Set(l.best);
      return { date: d, sat: l.best.filter((id) => !seated.has(id)).map((id) => player(l, id)), started: l.seated.filter((id) => !best.has(id)).map((id) => player(l, id)) };
    });
    const miss = biggestMiss(days);
    if (!miss) return null;
    const opps = last.w.opponents.get(fid);
    let cost: MissCost | null = null;
    if (costs && opps?.length) {
      // One cost per opponent played: lost categories and records add up, and the swap flips the week if it flips any game.
      const costs1: MissCost[] = opps.map((opp) => {
        const theirs = weekOf(opp, last.w.days);
        return points
          ? { kind: "points", ...pointsCost(last.tw.actual, theirs.actual, miss.gap) } as MissCost
          : { kind: "categories", ...categoryCost({ mine: last.tw.mine, opp: theirs.mine }, swappedWeek(last.tw.mine, miss), cats, sctx, voidsOf(last.w.endsOn), zeroOpts(last.w.endsOn)) } as MissCost;
      });
      cost = costs1.length === 1 ? costs1[0] : mergeMissCosts(costs1);
    }
    const strip = (p: GradePlayer): MissPlayer => ({ id: p.id, line: p.line, pitcher: p.pitcher });
    return { date: miss.date, sat: strip(miss.sat), started: strip(miss.started), cost };
  }
}

/** `stats`: in a categories league, the line in the league's categories, in league order. */
export interface MissPlayerView extends MissPlayer { name: string; /** His MLB club, for the badge beside his name. */ team?: string | null; positions: string[]; stats?: Record<string, number | null> }
export interface LineupGradeView {
  applies: boolean;
  kind?: LeagueLineupGrades["kind"];
  h2h?: boolean;
  costs?: boolean;
  rows?: LineupGradeRow[];
  /** The asked-for team's biggest miss last week, with names, positions and both lines (innings as IP for the box). */
  miss?: (Omit<LineupGradeMiss, "sat" | "started"> & { sat: MissPlayerView; started: MissPlayerView }) | null;
}

/** The League page's read: every team's row, and one team's biggest miss with the players named. */
export async function lineupGradeView(db: HostedDb, league: any, franchiseIds: string[], franchiseId: string | null, nowMs = clockNow()): Promise<LineupGradeView> {
  const grades = await leagueLineupGrades(db, league, franchiseIds, nowMs);
  if (!grades) return { applies: false };
  const raw = franchiseId ? grades.misses[franchiseId] ?? null : null;
  let miss: LineupGradeView["miss"] = null;
  if (raw) {
    const ids = [raw.sat.id, raw.started.id];
    const [names, clubs, positions] = await Promise.all([playerNamesFor(db, ids), playerRowsFor(db, ids).catch((): Record<string, PlayerRow> => ({})), eligiblePositionsFor(db, league, ids).catch(() => new Map<string, string[]>())]);
    const sctx = scoringContext(league.settings);
    const cats: string[] = league.settings?.scoring?.categories ?? DEFAULT_ROTO_CATS;
    const stats = (line: StatLine) => (grades.kind === "categories" ? Object.fromEntries(cats.map((c) => [c, categoryValue(c, line, sctx)])) : undefined);
    const view = (p: MissPlayer): MissPlayerView => ({ ...p, line: { ...p.line, IP: Number(p.line.OUTS ?? 0) / 3 + Number(p.line.IP ?? 0) }, name: names[p.id] ?? "A player", team: clubs[p.id]?.team ?? null, positions: positions.get(p.id) ?? [], stats: stats(p.line) });
    miss = { ...raw, sat: view(raw.sat), started: view(raw.started) };
  }
  return { applies: true, kind: grades.kind, h2h: grades.h2h, costs: grades.costs, rows: grades.rows, miss };
}
