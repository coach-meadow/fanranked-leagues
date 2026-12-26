/**
 * Day schedule mirror (spec §3.3): game times, status, postseason round and
 * probables for the dates hosted leagues care about. Fed by statsapi; pure
 * parser is fixture-tested. Locks, voids and round multipliers all read this,
 * and the stat syncs read it to tell whether MLB games are being played, so
 * the fun worker refreshes it whether or not any league is in season.
 */
import { and, eq, gte, inArray, isNotNull, lte, or, sql } from "drizzle-orm";
import { asOfClockMs, clockNow, scheduleStatusAsOf } from "../../lib/clock";
import { createBoundedCache } from "../../cache";
import { guardedSet, lastPerKey } from "../../lib/upsertGuard";
import { hostedDaySchedule } from "../../../shared/models/hostedFun";
import type { HostedDb } from "../core/db";
import { abbrevFor, realTeamId, isRealTeam } from "./mlbTeams";
import { fetchWithTimeout } from "../../lib/http";

export interface ScheduleGame {
  gamePk: number;
  gameDate: string;
  gameType: string;
  seriesRound: string | null;
  homeTeamId: number;
  awayTeamId: number;
  homeAbbrev: string | null;
  awayAbbrev: string | null;
  startUtc: Date | null;
  status: string;
  homeProbableMlbam: number | null;
  awayProbableMlbam: number | null;
  /** When the mirror row last changed (a refresh moves it only when a column did), so no earlier than the game went final. Read from the table; a parsed feed row has none. */
  updatedAt?: Date | string | null;
}

/** statsapi gameType -> our round code. F=Wild Card, D=Division, L=LCS, W=World Series. */
export function roundForGameType(gameType: string | undefined, seriesDescription?: string): string | null {
  switch (gameType) {
    case "F": return "WC";
    case "D": return "DS";
    case "L": return "LCS";
    case "W": return "WS";
  }
  const d = (seriesDescription ?? "").toLowerCase();
  if (d.includes("wild card")) return "WC";
  if (d.includes("division")) return "DS";
  if (d.includes("championship")) return "LCS";
  if (d.includes("world series")) return "WS";
  return null;
}

/** home_abbrev / away_abbrev are varchar(6). */
export const ABBREV_MAX = 6;

/**
 * The abbreviation stored for one side of a game. statsapi names an undecided
 * postseason slot after its candidates ("HOU/TEX", Sep 2026), which overflows
 * varchar(6) and used to fail the whole schedule upsert. Keep the feed's value
 * when it fits, else the club's canonical abbreviation, else "TBD".
 */
export function scheduleAbbrev(teamId: number, raw: string | null | undefined): string | null {
  const feed = raw == null ? "" : String(raw).trim();
  if (feed && feed.length <= ABBREV_MAX) return feed;
  const canonical = abbrevFor(teamId);
  if (canonical) return canonical;
  return feed ? "TBD" : null;
}

/** statsapi schedule blob (hydrate=team,probablePitcher) -> rows. Spring games are skipped. */
export function parseScheduleGames(blob: any): ScheduleGame[] {
  const out: ScheduleGame[] = [];
  for (const day of blob?.dates ?? []) {
    const gameDate = String(day?.date ?? "");
    for (const g of day?.games ?? []) {
      const gameType = String(g?.gameType ?? "R");
      if (gameType === "S" || gameType === "E" || gameType === "A") continue; // spring, exhibition, all-star
      const home = g?.teams?.home; const away = g?.teams?.away;
      // An unseeded playoff slot keeps a placeholder id even after MLB fills in the club: map it to the real team.
      const homeTeamId = realTeamId(Number(home?.team?.id), home?.team?.abbreviation); const awayTeamId = realTeamId(Number(away?.team?.id), away?.team?.abbreviation);
      if (!Number.isFinite(homeTeamId) || !Number.isFinite(awayTeamId)) continue;
      out.push({
        gamePk: Number(g.gamePk),
        gameDate,
        gameType,
        seriesRound: roundForGameType(gameType, g?.seriesDescription),
        homeTeamId, awayTeamId,
        homeAbbrev: scheduleAbbrev(homeTeamId, home?.team?.abbreviation),
        awayAbbrev: scheduleAbbrev(awayTeamId, away?.team?.abbreviation),
        // Before MLB announces a time it lists a placeholder (3:33 AM ET) with startTimeTBD; that is no start time.
        startUtc: g?.gameDate && !g?.status?.startTimeTBD ? new Date(g.gameDate) : null,
        status: String(g?.status?.detailedState ?? "Scheduled"),
        homeProbableMlbam: home?.probablePitcher?.id ?? null,
        awayProbableMlbam: away?.probablePitcher?.id ?? null,
      });
    }
  }
  return out;
}

export const isFinalStatus = (s: string) => /^(Final|Game Over|Completed Early)/i.test(s);
/** A game being played right now (plan 5.2): its box score moves, so scores refresh on the in-game cadence. */
export const isLiveStatus = (s: string) => /^(In Progress|Live|Manager Challenge|Umpire Review|Instant Replay|Delayed|Warmup)/i.test(s);
export const isVoidStatus = (s: string) => /^(Postponed|Cancelled|Canceled|Suspended)/i.test(s);
/**
 * A game called off before it was played: postponed or cancelled. It never locks a player, sets
 * the day's or the week's first-game lock, or counts as a game for auto-start. A suspended game began, so it still locks.
 */
export const isCalledOffStatus = (s: string | null | undefined) => /^(Postponed|Cancelled|Canceled)/i.test(String(s ?? ""));
/** Games a member can still pick: a postponed or cancelled game (or one MLB dropped from the feed) is not one. */
export const playableGames = <T extends { status: string }>(games: T[]): T[] => games.filter((g) => !isVoidStatus(g.status));
/** Status written on a postseason game MLB removed from its schedule (an unneeded "if necessary" game). */
export const DROPPED_STATUS = "Cancelled";
/**
 * Why a void pick's game is off, for its card: "postponed" (rain, suspended, or moved to another date) or "no_game"
 * (cancelled, mostly an "if necessary" playoff game a series no longer needs). A team knocked out of
 * the playoffs is not a cancelled game, so the card never says "cancelled".
 */
export const voidReason = (status: string): "postponed" | "no_game" => (/^(Cancelled|Canceled)/i.test(status) ? "no_game" : "postponed");

/** Every gamePk the raw schedule blob lists for the window, parsed or not. */
export function blobGamePks(blob: any): Set<number> {
  const out = new Set<number>();
  for (const day of blob?.dates ?? []) for (const g of day?.games ?? []) { const pk = Number(g?.gamePk); if (Number.isFinite(pk)) out.add(pk); }
  return out;
}

export async function fetchScheduleBlob(fromDate: string, toDate: string): Promise<any> {
  const url = `https://statsapi.mlb.com/api/v1/schedule?sportId=1&startDate=${fromDate}&endDate=${toDate}&hydrate=team,probablePitcher`;
  const res = await fetchWithTimeout(url, { timeoutMs: 20_000 });
  if (!res.ok) throw new Error(`schedule HTTP ${res.status}`);
  return res.json();
}

/** The schedule columns a refresh may change; updatedAt moves only when one of them did. */
const scheduleSet = () => guardedSet(hostedDaySchedule, {
  // Team ids too: a postseason slot is a placeholder club until MLB seeds it, then the real team.
  homeTeamId: sql`excluded.home_team_id`, awayTeamId: sql`excluded.away_team_id`,
  gameDate: sql`excluded.game_date`, gameType: sql`excluded.game_type`, seriesRound: sql`excluded.series_round`, status: sql`excluded.status`,
  startUtc: sql`excluded.start_utc`, homeProbableMlbam: sql`excluded.home_probable_mlbam`, awayProbableMlbam: sql`excluded.away_probable_mlbam`,
  homeAbbrev: sql`excluded.home_abbrev`, awayAbbrev: sql`excluded.away_abbrev`, updatedAt: sql`excluded.updated_at`,
});

/**
 * Upsert the schedule for a date window. Returns rows written. One guarded
 * multi-row statement (unchanged games are not rewritten); if it fails, the
 * per-game loop below runs instead so one bad row only skips that game.
 */
export async function refreshDaySchedule(
  db: HostedDb,
  fromDate: string,
  toDate: string,
  fetcher: (from: string, to: string) => Promise<any> = fetchScheduleBlob,
): Promise<number> {
  const blob = await fetcher(fromDate, toDate);
  // A suspended game is listed on both dates under one gamePk; the later
  // listing wins, as it did when each game was its own statement.
  const games = lastPerKey(parseScheduleGames(blob), (g) => String(g.gamePk));
  let written = 0;
  let batched = false;
  if (games.length > 0) {
    try {
      const at = new Date(clockNow());
      await (db as any)
        .insert(hostedDaySchedule)
        .values(games.map((g) => ({ ...g, updatedAt: at })))
        .onConflictDoUpdate({ target: hostedDaySchedule.gamePk, ...scheduleSet() });
      written = games.length;
      batched = true;
    } catch (e: any) {
      if (String(e?.message ?? e).includes("does not exist")) throw e; // migration pending: the worker disables itself
      console.warn("[hosted-fun] schedule: batch upsert failed, retrying game by game:", e?.message ?? e);
    }
  }
  for (const g of batched ? [] : games) {
    // One bad row (a feed value the columns cannot hold) skips that game, never the rest of the window.
    try {
    await (db as any)
      .insert(hostedDaySchedule)
      .values({ ...g, updatedAt: new Date(clockNow()) })
      .onConflictDoUpdate({ target: hostedDaySchedule.gamePk, ...scheduleSet() });
      written++;
    } catch (e: any) {
      if (String(e?.message ?? e).includes("does not exist")) throw e; // migration pending: the worker disables itself
      console.warn(`[hosted-fun] schedule row ${g.gamePk} (${g.awayAbbrev}@${g.homeAbbrev}) skipped:`, e?.message ?? e);
    }
  }
  try { await cancelDroppedPlayoffGames(db, fromDate, toDate, blobGamePks(blob)); }
  catch (e: any) { console.warn("[hosted-fun] schedule: dropped-game check failed:", e?.message ?? e); }
  return written;
}

/**
 * MLB deletes an unneeded "if necessary" postseason game from the feed (2025
 * gamePk 813067 returns no games). The upsert alone would leave its row
 * "Scheduled" forever: members could pick it and the pick would never score.
 * A postseason row in the fetched window that the feed no longer lists, and
 * that is not final or already void, is marked Cancelled. An empty fetch
 * cancels nothing: a feed hiccup must not wipe the slate.
 */
export async function cancelDroppedPlayoffGames(db: HostedDb, fromDate: string, toDate: string, fetched: Set<number>): Promise<number> {
  if (fetched.size === 0) return 0;
  const rows: ScheduleGame[] = await (db as any).select().from(hostedDaySchedule).where(and(
    isNotNull(hostedDaySchedule.seriesRound), gte(hostedDaySchedule.gameDate, fromDate), lte(hostedDaySchedule.gameDate, toDate),
  ));
  const gone = rows.filter((r) => !fetched.has(Number(r.gamePk)) && !isFinalStatus(r.status) && !isVoidStatus(r.status)).map((r) => Number(r.gamePk));
  if (gone.length === 0) return 0;
  await (db as any).update(hostedDaySchedule).set({ status: DROPPED_STATUS, updatedAt: new Date(clockNow()) }).where(inArray(hostedDaySchedule.gamePk, gone));
  console.log(`[hosted-fun] schedule: ${gone.length} postseason game(s) dropped by MLB marked ${DROPPED_STATUS}: ${gone.join(", ")}`);
  return gone.length;
}

/**
 * The rows as the request's clock sees them. Inside a demo league's clock (server/lib/clock.ts asOf) the mirror already
 * holds the whole 2026 season as played, so a game's status comes from the clock: Final only once its day has counted.
 * Everywhere else the rows go back untouched.
 */
function asOfClock<T extends { gameDate: unknown; startUtc?: unknown; status: string }>(rows: T[]): T[] {
  return asOfClockMs() == null ? rows : rows.map((r) => ({ ...r, status: scheduleStatusAsOf(r) }));
}

export async function gamesOn(db: HostedDb, date: string): Promise<ScheduleGame[]> {
  return asOfClock(await (db as any).select().from(hostedDaySchedule).where(eq(hostedDaySchedule.gameDate, date)));
}

export async function gamesBetween(db: HostedDb, fromDate: string, toDate: string): Promise<ScheduleGame[]> {
  return asOfClock(await (db as any).select().from(hostedDaySchedule)
    .where(and(gte(hostedDaySchedule.gameDate, fromDate), lte(hostedDaySchedule.gameDate, toDate))));
}

/** A pick locks at its game's first pitch; noon ET on the game date while MLB has not announced a time. */
export const lockTimeFor = (g: Pick<ScheduleGame, "startUtc" | "gameDate">): Date =>
  g.startUtc ? new Date(g.startUtc) : new Date(String(g.gameDate).slice(0, 10) + "T16:00:00Z");

/** Earliest first pitch on a date (ms) or null when no games are scheduled. */
export async function earliestLockMs(db: HostedDb, date: string): Promise<number | null> {
  const games = await gamesOn(db, date);
  const t = games.map((g) => g.startUtc?.getTime()).filter((x): x is number => x != null);
  return t.length ? Math.min(...t) : null;
}

/**
 * Whether the mirror lists any MLB game dated fromDate..toDate: the stat syncs' "MLB season" test.
 * The mirror holds regular season and postseason games only (parseScheduleGames skips spring training, exhibition
 * and All-Star games, which hosted scoring never counts). Any status counts: a suspended game has stats to sync.
 */
export async function anyGameBetween(db: HostedDb, fromDate: string, toDate: string): Promise<boolean> {
  const rows = await (db as any).select({ gamePk: hostedDaySchedule.gamePk }).from(hostedDaySchedule)
    .where(and(gte(hostedDaySchedule.gameDate, fromDate), lte(hostedDaySchedule.gameDate, toDate)))
    .limit(1);
  return rows.length > 0;
}

/** A team's first game on a date (doubleheaders lock at game 1). */
export async function teamGameOn(db: HostedDb, date: string, teamId: number): Promise<ScheduleGame | null> {
  const rows: ScheduleGame[] = asOfClock(await (db as any).select().from(hostedDaySchedule).where(and(
    eq(hostedDaySchedule.gameDate, date),
    or(eq(hostedDaySchedule.homeTeamId, teamId), eq(hostedDaySchedule.awayTeamId, teamId)),
  )));
  // A postponed or cancelled row sorts behind a game that will be played the same day.
  rows.sort((a, b) => Number(isVoidStatus(a.status)) - Number(isVoidStatus(b.status)) || (a.startUtc?.getTime() ?? 0) - (b.startUtc?.getTime() ?? 0));
  return rows[0] ?? null;
}

export async function gamesByPk(db: HostedDb, gamePks: number[]): Promise<Map<number, ScheduleGame>> {
  if (gamePks.length === 0) return new Map();
  const rows: ScheduleGame[] = asOfClock(await (db as any).select().from(hostedDaySchedule).where(inArray(hostedDaySchedule.gamePk, gamePks)));
  return new Map(rows.map((r) => [r.gamePk, r]));
}

/**
 * Postseason field: which teams are still alive, derived from the schedule
 * alone. A team is eliminated once a later round has games scheduled and the
 * team appears in none of them (or it never appeared in October at all).
 */
export interface PostseasonField {
  alive: Set<number>;
  /** The round in play: the latest round with a game under way or over. Null until the first pitch of October. */
  latestRound: string | null;
  /** True once any postseason game has started. Before that every field team is alive and no round is "now". */
  started: boolean;
  /** Box Pool swaps (after the Division Series): every DS series decided, or an LCS game under way. */
  swapsOpen: boolean;
}

const ROUND_ORDER = ["WC", "DS", "LCS", "WS"];
const underWay = (g: ScheduleGame) => isLiveStatus(g.status) || isFinalStatus(g.status);

/**
 * The round in play, from games that have actually started. statsapi posts later rounds days ahead with placeholder
 * clubs, so the schedule alone cannot say what round it is.
 */
export function roundInPlay(games: ScheduleGame[]): string | null {
  let latest: string | null = null;
  for (const r of ROUND_ORDER) if (games.some((g) => g.seriesRound === r && underWay(g))) latest = r;
  return latest;
}

/**
 * Box Pool swaps open "after the Division Series": once an LCS game is under way, or earlier, the moment every LCS
 * matchup is filled with real clubs (statsapi fills a slot the day its DS is decided; stale "if necessary" DS rows
 * cannot hold that back).
 */
export function swapsOpenAfterDs(games: ScheduleGame[]): boolean {
  const inPlay = roundInPlay(games);
  if (inPlay === "LCS" || inPlay === "WS") return true;
  const lcs = games.filter((g) => g.seriesRound === "LCS" && !isVoidStatus(g.status));
  return lcs.length > 0 && lcs.every((g) => isRealTeam(Number(g.homeTeamId)) && isRealTeam(Number(g.awayTeamId)));
}

export function aliveTeams(games: ScheduleGame[]): PostseasonField {
  const order = ROUND_ORDER;
  const byRound = new Map<string, Set<number>>();
  for (const g of games) {
    if (!g.seriesRound) continue;
    const s = byRound.get(g.seriesRound) ?? new Set<number>();
    s.add(g.homeTeamId); s.add(g.awayTeamId);
    byRound.set(g.seriesRound, s);
  }
  // The alive set reads the schedule as posted (later rounds included, placeholders handled below); the round in
  // play and "started" read only games that have begun.
  let latest: string | null = null;
  for (const r of order) if (byRound.has(r)) latest = r;
  const inPlay = roundInPlay(games);
  if (!latest) return { alive: new Set(), latestRound: null, started: false, swapsOpen: false };
  const wsGames = games.filter((g) => g.seriesRound === "WS");
  const wsDone = wsGames.length > 0 && wsGames.every((g) => isFinalStatus(g.status) || isVoidStatus(g.status)) && wsGames.length >= 4;
  const alive = new Set(byRound.get(latest)!);
  // Sep 27 2026: statsapi posts the next round early with placeholder clubs (the DS on Oct 3-5 while the Wild Card
  // is still to play). Those slots are still being decided, so the previous round's real clubs stay alive, except
  // a club whose series opponent already holds a place in the later round. Placeholder ids are never alive.
  const latestHasPlaceholder = Array.from(alive).some((id) => !isRealTeam(id));
  const prevRound = order[order.indexOf(latest) - 1];
  if (latestHasPlaceholder && prevRound && byRound.has(prevRound)) {
    for (const g of games) {
      if (g.seriesRound !== prevRound) continue;
      const pair = [Number(g.homeTeamId), Number(g.awayTeamId)];
      if (pair.some((id) => alive.has(id))) continue; // the series is decided: its winner is already in the later round
      for (const id of pair) if (isRealTeam(id)) alive.add(id);
    }
  }
  for (const id of Array.from(alive)) if (!isRealTeam(id)) alive.delete(id);
  if (latest === "WS" && wsDone) {
    // Champion = team with 4 wins; we cannot see scores here, so both remain "alive" until the caller marks it.
  }
  return { alive, latestRound: inPlay, started: inPlay != null, swapsOpen: swapsOpenAfterDs(games) };
}

/**
 * The field as of a date. aliveTeams names the latest round the mirror holds, and statsapi
 * posts the next round early with placeholder clubs, so on Sep 28 it read "DS round" before the Wild Card had
 * started. Here the round is the round of the latest postseason game day on or before `today` (the same rule as
 * currentPlayoffRound). Before the first playoff game there is no round and the field has not started. The alive
 * set is aliveTeams' (it already handles the placeholder rows).
 */
export function fieldOn(games: ScheduleGame[], today: string): { alive: Set<number>; latestRound: string | null; started: boolean } {
  const order = ["WC", "DS", "LCS", "WS"];
  const day = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? "")).slice(0, 10);
  let round: string | null = null;
  let roundDay = "";
  for (const g of games) {
    if (!g.seriesRound) continue;
    const d = day(g.gameDate);
    if (!d || d > today) continue;
    // A later day wins; on the same day the later round wins (a round that starts the day the last one ends).
    if (d > roundDay || (d === roundDay && order.indexOf(g.seriesRound) > order.indexOf(round ?? ""))) { roundDay = d; round = g.seriesRound; }
  }
  const all = aliveTeams(games);
  if (!round) return { alive: all.alive, latestRound: null, started: false };
  return { alive: all.alive, latestRound: round, started: all.started };
}

/** Any game on the date in progress, from the schedule mirror. */
/**
 * A game under way: the mirror says live, or first pitch has passed and it is not over. The
 * mirror refreshes every ten minutes, so without the clock a 7:05 game would read "Scheduled" until 7:15 and
 * the first innings would wait on the slow cadence. Eight hours after first pitch the clock stops vouching.
 */
export const GAME_UNDERWAY_MAX_MS = 8 * 3_600_000;
export function gameUnderway(g: Pick<ScheduleGame, "status" | "startUtc">, nowMs: number): boolean {
  const s = String(g.status ?? "");
  if (isLiveStatus(s)) return true;
  if (isFinalStatus(s) || isVoidStatus(s) || !g.startUtc) return false;
  const start = new Date(g.startUtc).getTime();
  return start <= nowMs && nowMs - start < GAME_UNDERWAY_MAX_MS;
}

export async function anyGameLive(db: HostedDb, date: string): Promise<boolean> {
  const now = clockNow();
  try { return (await gamesOn(db, date)).some((g) => gameUnderway(g, now)); } catch { return false; }
}

// Fresh for six hours (the check below); kept for a week so a failed fetch
// can still answer with the last good copy, as it did before it was bounded.
const AHEAD_KEEP_MS = 7 * 24 * 3_600_000;
const aheadCache = createBoundedCache<{ at: number; games: ScheduleGame[] }>({ name: "mlb-schedule-ahead", maxEntries: 50 });

/** The MLB schedule beyond the rolling table (calendar "later" rows and days left), cached six hours; the last good answer, or nothing, on failure. */
export async function scheduleDaysAhead(fromDate: string, toDate: string, fetcher: (from: string, to: string) => Promise<any> = fetchScheduleBlob): Promise<ScheduleGame[]> {
  const key = `${fromDate}|${toDate}`;
  const hit = aheadCache.get(key);
  if (hit && Date.now() - hit.at < 6 * 3_600_000) return hit.games;
  try {
    const games = parseScheduleGames(await fetcher(fromDate, toDate));
    aheadCache.set(key, { at: Date.now(), games }, AHEAD_KEEP_MS);
    return games;
  } catch {
    return hit?.games ?? [];
  }
}

/**
 * Live scores: the schedule feed carries both team scores once a
 * game starts. They live in memory, refreshed at most once a minute and only
 * when a team page is viewed with a game in progress on that day, so the
 * row can read "Bot 7th 6-1". No column: a restart forgets them until the next
 * view.
 */
export interface GameScore {
  home: number; away: number; inning: string | null;
  /** Team page phone game run: the inning as data, its number and where in it the
   *  game stands, so the row prints "T5" without reading the label. Null until the feed has a linescore.
   */
  half: InningHalf | null; inningNo: number | null;
  /** Live games rail: the linescore's outs, count and runners, null until the feed has them. */
  outs: number | null; balls: number | null; strikes: number | null;
  runners: { first: boolean; second: boolean; third: boolean } | null;
}
const liveScores = new Map<number, GameScore>();
// One clock per date, so a look at yesterday's finals does not hold today's live scores back a minute.
const scoresFetchedAt = new Map<string, number>();
const scoresInFlight = new Map<string, Promise<void>>();

/** Where in the inning a game stands, from the linescore's inningState. */
export type InningHalf = "top" | "bottom" | "middle" | "end";
const HALVES: Record<string, InningHalf> = { Top: "top", Bottom: "bottom", Middle: "middle", End: "end" };

/** The inning as data from the feed's linescore: its number and half; nulls until the feed has one. */
export function inningOf(ls: any): { half: InningHalf | null; inningNo: number | null } {
  const n = Number(ls?.currentInning);
  const half = HALVES[String(ls?.inningState ?? "")] ?? null;
  return half && Number.isInteger(n) && n > 0 ? { half, inningNo: n } : { half: null, inningNo: null };
}

/** "Top 5th", "Bot 5th", "Mid 5th" or "End 5th" from the feed's linescore; null until the feed has one. */
export function inningLabel(ls: any): string | null {
  const ordinal = ls?.currentInningOrdinal;
  const state = String(ls?.inningState ?? "");
  if (!ordinal || !state) return null;
  const half = ({ Top: "Top", Bottom: "Bot", Middle: "Mid", End: "End" } as Record<string, string>)[state] ?? state;
  return `${half} ${ordinal}`;
}

/** Every game in a schedule blob that carries both team scores, with the inning when the blob has linescores. */
export function parseScheduleScores(blob: any): Map<number, GameScore> {
  const out = new Map<number, GameScore>();
  for (const day of blob?.dates ?? []) {
    for (const g of day?.games ?? []) {
      const pk = Number(g?.gamePk);
      const home = g?.teams?.home?.score;
      const away = g?.teams?.away?.score;
      if (Number.isFinite(pk) && typeof home === "number" && typeof away === "number") {
        const ls = g?.linescore;
        const num = (v: unknown) => (typeof v === "number" ? v : null);
        const off = ls?.offense;
        out.set(pk, { home, away, inning: inningLabel(ls), ...inningOf(ls), outs: num(ls?.outs), balls: num(ls?.balls), strikes: num(ls?.strikes), runners: off ? { first: !!off.first, second: !!off.second, third: !!off.third } : null });
      }
    }
  }
  return out;
}

export function rememberScores(scores: Map<number, GameScore>): void {
  for (const [pk, sc] of scores) liveScores.set(pk, sc);
}

export const scoreFor = (gamePk: number): GameScore | null => liveScores.get(gamePk) ?? null;

export async function fetchDayScoresBlob(date: string): Promise<any> {
  const res = await fetchWithTimeout(`https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=${date}&hydrate=linescore`, { timeoutMs: 10_000 });
  if (!res.ok) throw new Error(`schedule HTTP ${res.status}`);
  return res.json();
}

/** Refresh the scores for a date unless the last fetch is younger than maxAgeMs. One fetch at a time; a failed fetch keeps the last scores and waits out the same minute. */
export async function refreshScores(date: string, maxAgeMs = 60_000, fetcher: (date: string) => Promise<any> = fetchDayScoresBlob): Promise<void> {
  if (clockNow() - (scoresFetchedAt.get(date) ?? 0) < maxAgeMs) return;
  let flight = scoresInFlight.get(date);
  if (!flight) {
    flight = (async () => {
      try { rememberScores(parseScheduleScores(await fetcher(date))); }
      catch { /* keep what we have */ }
      finally { scoresFetchedAt.set(date, clockNow()); scoresInFlight.delete(date); }
    })();
    scoresInFlight.set(date, flight);
  }
  await flight;
}

/** First Wild Card game start = entry lock. Null until the schedule is known. */
export function entryLockAt(games: ScheduleGame[]): Date | null {
  const wc = games.filter((g) => g.seriesRound === "WC" && g.startUtc).map((g) => g.startUtc!.getTime());
  if (wc.length === 0) return null;
  return new Date(Math.min(...wc));
}
