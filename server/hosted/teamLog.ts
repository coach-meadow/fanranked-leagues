/**
 * The Team Log backfill:
 * who each team actually started, every day of every imported Yahoo season,
 * and what each player put up while he was started.
 *
 * - One Yahoo call per date: the league's rosters with every player's slot
 *   (getLeagueRostersAt), turned at once into derived stints (shared/hosted/
 *   teamLog.ts). Dates go in order and the row keeps a cursor, so a stopped
 *   job continues after the last date it saved and never counts one twice. A
 *   finished past season is marked complete and never read again.
 * - Lines: each player's MLB game log (statsapi, once per player and season)
 *   summed over the days he sat in an active slot, per hold, on the league's
 *   own scoring days only, with the games he played each day and his line over the hold's
 *   other days (the bench, IL and minors). A complete season added up under
 *   an older rule (TEAM_LOG_LINES) is added up again, a few a tick, from the
 *   game logs alone.
 * - Check: a few team-weeks per season against Yahoo's own weekly totals; the
 *   match rate is kept on the row ("verified against Yahoo").
 * - Volume: calls one at a time with a pause between, at most `budget` calls
 *   a tick; a Yahoo throttle pauses the league until the next morning. The
 *   token is the importing commissioner's, read through yahooApiRequest (the
 *   shared getValidToken; nothing here refreshes a token itself).
 * - The season in progress reads only yesterday each morning (one call).
 * - A season played here is built the same way from hosted_lineups, once a
 *   day (also when there is nothing to build yet).
 * - A settled league (every Yahoo season complete, its own season checked
 *   today) is idle in the tick: it never reads the stints or makes the player
 *   resolver, which is itself made only when a run resolves a player
 *.
 *
 * Runs from the trade-history-team-log job (server/jobs/tradeHistoryTeamLog.jobs.ts)
 * and from the commissioner's Start in league Settings, History Tools.
 */
import { sql } from "drizzle-orm";
import type { HostedDb } from "./core/db";
import { outsideHostsIfAny, type HostTeamReads } from "./outsideHosts";
import { tableExists } from "./schemaProbe";
import { clockNow } from "../lib/clock";
import { mapLimit } from "../lib/mapLimit";
import { SEASON_HISTORY_TABLE } from "../../shared/models/hostedSeasonHistory";
import { windowFor } from "./tradeHistoryValues";
import { leagueStints } from "./tradeHistoryStints";
import { seasonIsFinal, compactName, lastAndInitial } from "../../shared/hosted/tradeHistoryPricing";
import { isScoringSlot } from "../../shared/hosted/rosterSlots";
import {
  TEAM_LOG_KIND, TEAM_LOG_VERSION, TEAM_LOG_LINES, TEAM_LOG_STATE_SEASON, emptySeason, logIndex, appendDay, computeHolds, teamLine, checkTeamWeek, summarize, verified,
  dateAt, dayIndex, nextDate, ownSeasonCheckedToday, teamLogSettled, type TeamLogSeason, type TeamLogState, type DayRoster, type GameRow, type Side,
} from "../../shared/hosted/teamLog";
import { rowsOf } from "./rows";

const isoDay = (msv: number) => new Date(msv).toISOString().slice(0, 10);
export const isRateLimit = (e: any) => e?.name === "YahooRateLimitError" || /rate limited/i.test(String(e?.message ?? ""));
const isTransient = (e: any) => /\(5\d\d\)|timeout|ECONNRESET|fetch failed/i.test(String(e?.message ?? ""));
/** Yahoo is down for a moment (a 503 "UDB validation unavailable", Sep 27 2026): leave the league queued for the next tick. */
class YahooUnavailable extends Error { constructor(m: string) { super(m); this.name = "YahooUnavailable"; } }

/** One Yahoo read, tried again twice on a 5xx or a timeout (a throttle is left to yahooApiRequest's backoff). */
async function yahooCall<T>(deps: TeamLogDeps, fn: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await fn(); }
    catch (e: any) {
      if (!isTransient(e) || isRateLimit(e)) throw e;
      if (i >= 2) throw new YahooUnavailable(String(e?.message ?? e).slice(0, 200));
      await deps.sleep(i === 0 ? 5_000 : 15_000);
    }
  }
}
export const isAuthProblem = (e: any) => /\(401\)|\(403\)|No valid Yahoo access token|reconnect your Yahoo/i.test(String(e?.message ?? ""));

// ── Dependencies ────────────────────────────────────────────────────────────

export interface TeamLogDeps {
  rostersAt(userId: string, leagueKey: string, date: string): Promise<{ teamKey: string; players: { playerId: string; name: string; positionType: string | null; selectedPosition: string | null }[] }[]>;
  gameWeeks(userId: string, gameKey: string): Promise<{ week: number; start: string; end: string }[]>;
  teamWeekStats(userId: string, teamKey: string, week: number): Promise<Record<string, string>>;
  gameLog(season: number, mlbamId: number, group: "hitting" | "pitching"): Promise<GameRow[]>;
  sleep(ms: number): Promise<void>;
  /** Pause after each Yahoo call. */
  pauseMs: number;
}

export async function defaultTeamLogDeps(): Promise<TeamLogDeps> {
  const hosts = outsideHostsIfAny();
  // The league's own season needs only the game logs; a site with no imports has no Yahoo to read.
  const noYahoo = async (): Promise<never> => { throw new Error("This site does not read Yahoo leagues."); };
  const api: HostTeamReads = hosts ? await hosts.teamReads() : { getLeagueRostersAt: noYahoo, getGameWeeks: noYahoo, getTeamWeekStats: noYahoo };
  const { getGameLog } = await import("../lib/playerGameLog");
  return {
    rostersAt: api.getLeagueRostersAt, gameWeeks: api.getGameWeeks, teamWeekStats: api.getTeamWeekStats,
    gameLog: (season, id, group) => getGameLog(season, id, group),
    sleep: (msv) => new Promise((r) => setTimeout(r, msv)),
    pauseMs: 1_200,
  };
}

// ── Stored rows ─────────────────────────────────────────────────────────────

export async function loadTeamLogSeason(db: HostedDb, leagueId: string, season: number): Promise<TeamLogSeason | null> {
  const r = rowsOf(await db.execute(sql`select data from hosted_season_history where league_id = ${leagueId} and kind = ${TEAM_LOG_KIND} and season = ${season}`));
  const d = r[0]?.data as TeamLogSeason | undefined;
  return d && d.v === TEAM_LOG_VERSION ? d : null;
}

/** Every season's Team Log for a league (the walker reads these), season 0's progress left out. */
export async function loadTeamLogs(db: HostedDb, leagueId: string): Promise<Map<number, TeamLogSeason>> {
  const out = new Map<number, TeamLogSeason>();
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return out;
  const r = rowsOf(await db.execute(sql`select season, data from hosted_season_history where league_id = ${leagueId} and kind = ${TEAM_LOG_KIND} and season <> ${TEAM_LOG_STATE_SEASON}`));
  for (const x of r) if (x.data?.v === TEAM_LOG_VERSION) out.set(Number(x.season), x.data as TeamLogSeason);
  return out;
}

async function saveRow(db: HostedDb, leagueId: string, season: number, data: unknown) {
  await db.execute(sql`insert into hosted_season_history (league_id, season, kind, source, data)
    values (${leagueId}, ${season}, ${TEAM_LOG_KIND}, 'fanranked', ${JSON.stringify(data)}::jsonb)
    on conflict (league_id, season, kind) do update set data = excluded.data, source = 'fanranked', imported_at = now()`);
}

export async function loadTeamLogState(db: HostedDb, leagueId: string): Promise<TeamLogState | null> {
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return null;
  const r = rowsOf(await db.execute(sql`select data from hosted_season_history where league_id = ${leagueId} and kind = ${TEAM_LOG_KIND} and season = ${TEAM_LOG_STATE_SEASON}`));
  return (r[0]?.data as TeamLogState) ?? null;
}

/** A league's imported Yahoo closing rosters: the one filter both readers below share. */
const yahooRosters = (leagueId: string) => sql`league_id = ${leagueId} and kind = 'rosters' and source = 'yahoo'`;

/** The imported Yahoo seasons, season numbers only (no jsonb read). */
export async function yahooSeasons(db: HostedDb, leagueId: string): Promise<number[]> {
  const r = rowsOf(await db.execute(sql`select season from hosted_season_history where ${yahooRosters(leagueId)} order by season`));
  return r.map((x) => Number(x.season));
}

/** The imported Yahoo seasons of a league and each one's league key (read from the stored closing rosters). */
export async function yahooSeasonKeys(db: HostedDb, leagueId: string): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const r = rowsOf(await db.execute(sql`select season, data->'teams'->0->>'teamKey' tk from hosted_season_history where ${yahooRosters(leagueId)}`));
  for (const x of r) { const m = /^(\d+\.l\.\d+)\.t\.\d+$/.exec(String(x.tk ?? "")); if (m) out.set(Number(x.season), m[1]); }
  return out;
}

// ── Players to MLB ids ──────────────────────────────────────────────────────

/**
 * MLBAM ids for the players on the rosters: the FanRanked id the import matched (or the Yahoo id memo), else
 * a name match against the players with an MLB line that season on the right side of the ball. A player
 * with no line that season has nothing to count anyway.
 */
export async function makeResolver(db: HostedDb, playerIds: Record<string, string>) {
  const { loadProviderIdMemo } = await import("../sync/providerPlayerIds");
  const memo = await loadProviderIdMemo("yahoo", "baseball").catch(() => null);
  const mlbOfId = new Map<string, number | null>();
  const registers = new Map<number, { full: Map<string, number[]>; li: Map<string, number[]> }>();
  const idToMlb = async (ids: string[]) => {
    const need = ids.filter((x) => !mlbOfId.has(x));
    for (let i = 0; i < need.length; i += 400) {
      const chunk = need.slice(i, i + 400);
      const r = rowsOf(await db.execute(sql`select p.id, coalesce(nullif(p.mlbam_id, ''), m.mlbam_id::text) mlb from players p left join player_id_map m on m.internal_player_id = p.id where p.id in (${sql.join(chunk.map((x) => sql`${x}`), sql`, `)})`));
      for (const x of chunk) mlbOfId.set(x, null);
      for (const x of r) if (x.mlb && Number(x.mlb)) mlbOfId.set(String(x.id), Number(x.mlb));
    }
  };
  const register = async (season: number) => {
    let reg = registers.get(season);
    if (reg) return reg;
    reg = { full: new Map(), li: new Map() };
    const r = rowsOf(await db.execute(sql`select s.mlbam_id, s.player_type, m.name_first, m.name_last from player_component_seasons s join player_id_map m on m.mlbam_id = s.mlbam_id where s.season = ${season} and s.level = 'MLB' and s.source = 'statsapi'`));
    for (const x of r) {
      const side = x.player_type === "pitcher" ? "P" : "H";
      const full = `${side}|${compactName(`${x.name_first ?? ""} ${x.name_last ?? ""}`)}`;
      const l = lastAndInitial(`${x.name_first ?? ""} ${x.name_last ?? ""}`);
      const li = `${side}|${l.last}|${l.initial}`;
      for (const [map, k] of [[reg.full, full], [reg.li, li]] as const) { const a = map.get(k) ?? []; if (!a.includes(Number(x.mlbam_id))) a.push(Number(x.mlbam_id)); map.set(k, a); }
    }
    registers.set(season, reg);
    return reg;
  };
  return {
    async resolve(season: number, list: { ref: string; yahooId: string | null; name: string; side: Side }[]): Promise<Map<string, number | null>> {
      const out = new Map<string, number | null>();
      const pid = (x: { ref: string; yahooId: string | null }) => playerIds[x.ref] ?? (memo && x.yahooId ? memo.rescue(x.yahooId)?.id : null) ?? (x.ref.startsWith("p:") ? x.ref.slice(2) : null);
      await idToMlb(Array.from(new Set(list.map(pid).filter((x): x is string => !!x))));
      const reg = await register(season);
      for (const x of list) {
        const id = pid(x);
        const byId = id ? mlbOfId.get(id) ?? null : null;
        if (byId) { out.set(x.ref, byId); continue; }
        const full = reg.full.get(`${x.side}|${compactName(x.name)}`);
        if (full?.length === 1) { out.set(x.ref, full[0]); continue; }
        const l = lastAndInitial(x.name);
        const li = !full?.length ? reg.li.get(`${x.side}|${l.last}|${l.initial}`) : null;
        out.set(x.ref, li?.length === 1 ? li[0] : null);
      }
      return out;
    },
  };
}

export type TeamLogResolver = Awaited<ReturnType<typeof makeResolver>>;

/** makeResolver on the first resolve: a run that resolves nobody never loads the Yahoo id memo or a register. */
export function lazyResolver(make: () => Promise<TeamLogResolver>): TeamLogResolver {
  let p: Promise<TeamLogResolver> | null = null;
  return { resolve: async (season, list) => (await (p ??= make())).resolve(season, list) };
}

// ── Game logs ───────────────────────────────────────────────────────────────

/**
 * Game logs for every player in the row with an MLB id, a few at a time, each tried three times. `failed`
 * counts the ones that never came: a finished season is not marked complete until all of them do.
 */
async function gameLogs(row: TeamLogSeason, deps: TeamLogDeps, only?: Set<number>): Promise<Map<number, GameRow[]> & { failed?: number }> {
  const out: Map<number, GameRow[]> & { failed?: number } = new Map();
  out.failed = 0;
  const todo = row.players.map((p, i) => ({ p, i })).filter(({ p, i }) => p.mlbam && (!only || only.has(i)));
  await mapLimit(todo, 6, async ({ p, i }) => {
    for (let a = 0; ; a++) {
      try { out.set(i, await deps.gameLog(row.season, p.mlbam!, p.side === "P" ? "pitching" : "hitting")); break; }
      catch { if (a >= 2) { out.set(i, []); out.failed!++; break; } await deps.sleep(1_000 * (a + 1)); }
    }
  });
  return out;
}

/** Players with an active day in the row. */
const activePlayers = (row: TeamLogSeason) => new Set(row.segs.filter((s) => s[4] === "a").map((s) => s[0]));

// ── One Yahoo season ────────────────────────────────────────────────────────

export interface StepContext {
  db: HostedDb;
  league: { id: string };
  userId: string;
  deps: TeamLogDeps;
  teamOwner: Record<string, string>;
  resolver: TeamLogResolver;
  persist: boolean;
  nowMs: number;
  /** Yahoo calls this tick may still make; shared across seasons and leagues. */
  budget: { left: number; used: number };
  /** Complete seasons this tick may still add up again under TEAM_LOG_LINES (each reads every starter's game log). */
  relines: { left: number };
  log?: (line: string) => void;
}

/** Lines added up under an older rule than TEAM_LOG_LINES (a row, or a season's progress entry). */
export const linesStale = (v: number | null | undefined) => (v ?? 1) < TEAM_LOG_LINES;

/**
 * A head-to-head season's own days: its first imported matchup week's first day to its last week's last day, inside
 * the window; null for a roto season (no matchups), which scores the window.
 */
export async function scoredRange(db: HostedDb, leagueId: string, season: number, window: { start: string; end: string }): Promise<{ start: string; end: string } | null> {
  const r = rowsOf(await db.execute(sql`select data->'weeks' weeks from hosted_season_history where league_id = ${leagueId} and season = ${season} and kind = 'matchups'`));
  const weeks = (Array.isArray(r[0]?.weeks) ? r[0].weeks : []).filter((w: any) => typeof w?.start === "string" && typeof w?.end === "string");
  if (!weeks.length) return null;
  const start = weeks.map((w: any) => String(w.start).slice(0, 10)).sort()[0];
  const end = weeks.map((w: any) => String(w.end).slice(0, 10)).sort().pop()!;
  return { start: start > window.start ? start : window.start, end: end < window.end ? end : window.end };
}

/** The last date to read: yesterday (after the morning's stat corrections), never past the season's end. */
export function readThrough(windowEnd: string, nowMs: number): string {
  const y = isoDay(nowMs - 34 * 3_600_000);
  return y < windowEnd ? y : windowEnd;
}

/**
 * Read a Yahoo season forward from its cursor as far as the budget allows. When it reaches the end of a
 * finished season, add up the lines, check a few team-weeks against Yahoo, and mark it complete. The season
 * in progress gets its lines refreshed whenever a new date came in.
 */
export async function stepYahooSeason(ctx: StepContext, season: number, leagueKey: string, row0?: TeamLogSeason | null): Promise<TeamLogSeason> {
  const { db, deps } = ctx;
  const nowIso = new Date(ctx.nowMs).toISOString();
  const w = await windowFor(db, season);
  const row = row0 ?? (await loadTeamLogSeason(db, ctx.league.id, season)) ?? emptySeason(season, "yahoo", { start: w.start, end: w.end }, leagueKey, nowIso);
  const reline = row.complete && linesStale(row.linesV);
  if (row.complete && !reline) return row;
  if (reline) { if (ctx.relines.left <= 0) return row; ctx.relines.left--; }
  const through = readThrough(row.window.end, ctx.nowMs);
  const idx = logIndex(row);
  let read = 0;
  while (ctx.budget.left > 0) {
    const date = row.cursor ? nextDate(row.cursor) : row.window.start;
    if (date > through) break;
    let teams;
    try { teams = await yahooCall(deps, () => deps.rostersAt(ctx.userId, leagueKey, date)); }
    catch (e) { if (ctx.persist && read > 0) await saveRow(db, ctx.league.id, season, row); throw e; }
    ctx.budget.left--; ctx.budget.used++; row.calls++;
    if (deps.pauseMs > 0) await deps.sleep(deps.pauseMs);
    const seen = new Map<string, { ref: string; yahooId: string; name: string; side: Side }>();
    for (const t of teams) for (const p of t.players) {
      const ref = `y:${p.playerId}`;
      if (!idx.player.has(ref)) seen.set(ref, { ref, yahooId: p.playerId, name: p.name, side: sideOf(p.positionType, p.name) });
    }
    const mlb = seen.size ? await ctx.resolver.resolve(season, Array.from(seen.values())) : new Map<string, number | null>();
    const day: DayRoster[] = teams.map((t) => ({
      owner: ctx.teamOwner[t.teamKey] ?? `yh:${t.teamKey}`, teamKey: t.teamKey,
      players: t.players.map((p) => ({ ref: `y:${p.playerId}`, name: p.name, side: sideOf(p.positionType, p.name), slot: p.selectedPosition, mlbam: mlb.get(`y:${p.playerId}`) ?? null })),
    }));
    appendDay(row, idx, date, day);
    read++;
    row.updatedAt = nowIso;
    if (ctx.persist && read % 10 === 0) await saveRow(db, ctx.league.id, season, row);
  }
  const finished = row.cursor != null && row.cursor >= row.window.end && seasonIsFinal({ season, start: row.window.start, end: row.window.end }, isoDay(ctx.nowMs));
  let logsOk = true, added = false;
  if (read > 0 || (finished && !row.complete) || !row.holds?.length || reline) {
    if (row.cursor) {
      const scored = await scoredRange(db, ctx.league.id, season, row.window);
      // Every player held, a bench player's line too (TEAM_LOG_LINES 3: the Team Log's Not in Your Lineup).
      const logs = await gameLogs(row, deps);
      logsOk = !logs.failed;
      // A complete season keeps the lines it has until every game log comes; one that never came leaves the season
      // to be added up again.
      if (logsOk || !reline) {
        row.scored = scored;
        row.holds = computeHolds(row, logs);
        row.linesAt = nowIso;
        if (logsOk) row.linesV = TEAM_LOG_LINES;
        added = true;
      }
    }
  }
  if (finished && logsOk && !row.checksum && ctx.budget.left >= 7) row.checksum = await checkSeason(ctx, row, leagueKey);
  if (finished && logsOk && row.checksum) row.complete = true;
  if (ctx.persist && (read > 0 || row.complete || added)) await saveRow(db, ctx.league.id, season, row);
  ctx.log?.(`${season}: ${read} date${read === 1 ? "" : "s"} read, through ${row.cursor ?? "none"}${reline ? ", lines added up again" : ""}${row.complete ? ", complete" : ""}`);
  return row;
}

/** A Yahoo player's side: "(Pitcher)" and "(Batter)" split a two-way player; otherwise Yahoo's position type. */
function sideOf(positionType: string | null, name: string): Side {
  if (/\(pitcher\)\s*$/i.test(name)) return "P";
  if (/\(batter\)\s*$/i.test(name)) return "H";
  return String(positionType ?? "").toUpperCase() === "P" ? "P" : "H";
}

/** Three weeks (a quarter, half and three quarters in) and two teams each, against Yahoo's weekly totals. */
export async function checkSeason(ctx: StepContext, row: TeamLogSeason, leagueKey: string, opts: { weeks?: number; teamsPerWeek?: number } = {}) {
  const gameKey = leagueKey.split(".l.")[0];
  const cats = await seasonCategories(ctx.db, ctx.league.id, row.season);
  const weeks = (await yahooCall(ctx.deps, () => ctx.deps.gameWeeks(ctx.userId, gameKey))).filter((x) => x.start >= row.window.start && x.end <= row.window.end);
  ctx.budget.left--; ctx.budget.used++; row.calls++;
  if (ctx.deps.pauseMs > 0) await ctx.deps.sleep(ctx.deps.pauseMs);
  const nW = opts.weeks ?? 3, nT = opts.teamsPerWeek ?? 2;
  const picks = weeks.length ? Array.from(new Set(Array.from({ length: nW }, (_, i) => weeks[Math.min(weeks.length - 1, Math.floor(((i + 1) * weeks.length) / (nW + 1)))]))) : [];
  const owners = Object.entries(row.teamKeys ?? {}).map(([o, tk]) => ({ o: Number(o), tk })).sort((a, b) => a.tk.localeCompare(b.tk));
  const logs = await gameLogs(row, ctx.deps, activePlayers(row));
  const samples = [];
  for (let wi = 0; wi < picks.length; wi++) {
    for (let k = 0; k < nT && owners.length; k++) {
      if (ctx.budget.left <= 0) break;
      const t = owners[(wi * nT + k + row.season) % owners.length];
      const yahoo = await yahooCall(ctx.deps, () => ctx.deps.teamWeekStats(ctx.userId, t.tk, picks[wi].week));
      ctx.budget.left--; ctx.budget.used++; row.calls++;
      if (ctx.deps.pauseMs > 0) await ctx.deps.sleep(ctx.deps.pauseMs);
      samples.push(checkTeamWeek(t.tk, picks[wi].week, cats, teamLine(row, t.o, picks[wi].start, picks[wi].end, logs), yahoo));
    }
  }
  return summarize(samples);
}

async function seasonCategories(db: HostedDb, leagueId: string, season: number): Promise<string[]> {
  const r = rowsOf(await db.execute(sql`select data->'categories' c from hosted_season_history where league_id = ${leagueId} and kind = 'standings' and season = ${season}`));
  const c = r[0]?.c;
  return Array.isArray(c) ? c.map(String) : [];
}

// ── A season played here ────────────────────────────────────────────────────

/**
 * A FanRanked season from hosted_lineups: each day's lineup (a "D<date>" row, else the week's "W<week>-<season>"
 * row), scoring slots active. Rebuilt whole each time (it is our own data); `coverage` is the share of days
 * so far with any lineup set.
 */
export async function buildNativeSeason(db: HostedDb, league: { id: string; seasonYear?: number | null; settings?: any }, season: number, refOf: (playerId: string) => string, nowMs: number): Promise<TeamLogSeason | null> {
  const w = await windowFor(db, season);
  const through = readThrough(w.end, nowMs);
  if (through < w.start) return null;
  const lineups = rowsOf(await db.execute(sql`select franchise_id, period_key, assignments from hosted_lineups where league_id = ${league.id} and (period_key like ${`D${season}-%`} or period_key like ${`W%-${season}`})`));
  if (!lineups.length) return null;
  const weeks = rowsOf(await db.execute(sql`select distinct week, to_char(starts_on, 'YYYY-MM-DD') s, to_char(ends_on, 'YYYY-MM-DD') e from hosted_matchups where league_id = ${league.id} and starts_on >= ${w.start}::date and ends_on <= ${w.end}::date`)).map((x) => ({ week: Number(x.week), start: String(x.s), end: String(x.e) }));
  const byKey = new Map<string, Map<string, Record<string, string[]>>>();
  for (const l of lineups) { const m = byKey.get(String(l.period_key)) ?? new Map(); m.set(String(l.franchise_id), l.assignments ?? {}); byKey.set(String(l.period_key), m); }
  const custom = Array.isArray(league.settings?.roster?.customSlots) ? league.settings.roster.customSlots : [];
  const ids = Array.from(new Set(lineups.flatMap((l) => Object.values<string[]>(l.assignments ?? {}).flat()))).map(String);
  const meta = new Map<string, { name: string; side: Side; mlbam: number | null }>();
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400);
    const r = rowsOf(await db.execute(sql`select p.id, p.name, p.positions, coalesce(nullif(p.mlbam_id, ''), m.mlbam_id::text) mlb from players p left join player_id_map m on m.internal_player_id = p.id where p.id in (${sql.join(chunk.map((x) => sql`${x}`), sql`, `)})`));
    for (const x of r) {
      const pos: string[] = Array.isArray(x.positions) ? x.positions.map((p: string) => String(p).toUpperCase()) : [];
      const pitcher = pos.length > 0 && pos.every((p) => p === "SP" || p === "RP" || p === "P");
      meta.set(String(x.id), { name: String(x.name ?? ""), side: pitcher ? "P" : "H", mlbam: x.mlb && Number(x.mlb) ? Number(x.mlb) : null });
    }
  }
  const row = emptySeason(season, "native", { start: w.start, end: w.end }, null, new Date(nowMs).toISOString());
  const idx = logIndex(row);
  let due = 0;
  for (let d = 0; dateAt(w.start, d) <= through; d++) {
    const date = dateAt(w.start, d);
    due++;
    const wk = weeks.find((x) => x.start <= date && date <= x.end);
    const daily = byKey.get(`D${date}`);
    const weekly = wk ? byKey.get(`W${wk.week}-${season}`) : undefined;
    const franchises = new Set([...(daily?.keys() ?? []), ...(weekly?.keys() ?? [])]);
    const teams: DayRoster[] = [];
    for (const f of franchises) {
      const a = daily?.get(f) ?? weekly?.get(f) ?? {};
      teams.push({ owner: f, players: Object.entries(a).flatMap(([slot, list]) => (Array.isArray(list) ? list : []).map((pid) => {
        const m = meta.get(String(pid));
        return { ref: refOf(String(pid)), name: m?.name ?? "", side: m?.side ?? "H", slot: isScoringSlot(slot, custom) ? "ACTIVE" : slot, mlbam: m?.mlbam ?? null };
      })) });
    }
    if (!teams.length) { row.cursor = date; continue; }
    appendDay(row, idx, date, teams);
  }
  row.coverage = due ? row.days / due : 0;
  row.holds = computeHolds(row, await gameLogs(row, await defaultTeamLogDeps()));
  row.linesAt = new Date(nowMs).toISOString();
  row.linesV = TEAM_LOG_LINES;
  row.complete = seasonIsFinal({ season, start: w.start, end: w.end }, isoDay(nowMs)) && row.coverage >= 0.95;
  return row;
}

// ── The league's run ────────────────────────────────────────────────────────

const running = new Set<string>();
/** Complete seasons added up again per tick, across leagues: each reads several hundred game logs from statsapi. */
const RELINES_PER_TICK = 2;

/** Queue a league's backfill (the commissioner's Start, or a finished Yahoo import). */
export async function queueTeamLog(db: HostedDb, league: any, by: string | null): Promise<TeamLogState> {
  const prior = await loadTeamLogState(db, league.id);
  const userId = league.settings?.yahooImport?.userId ?? prior?.userId ?? null;
  const now = new Date(clockNow()).toISOString();
  const state: TeamLogState = {
    v: 1, seasons: {}, calls: 0, ...(prior ?? {}), status: prior?.status === "running" && running.has(league.id) ? "running" : "queued",
    userId, requestedBy: by, requestedAt: now, updatedAt: now, pausedUntil: null, error: null, importFinishedAt: league.settings?.yahooImport?.finishedAt ?? prior?.importFinishedAt ?? null,
  };
  await saveRow(db, league.id, TEAM_LOG_STATE_SEASON, state);
  return state;
}

export interface LeagueRunResult { leagueId: string; calls: number; seasons: number; status: TeamLogState["status"]; throttled: boolean }

/**
 * Move one league's Team Log forward within the budget: its Yahoo seasons oldest first, then its own
 * season from hosted_lineups once a day. A throttle pauses it until tomorrow morning; a lost Yahoo
 * connection fails it until the commissioner starts it again.
 */
export async function runLeagueTeamLog(db: HostedDb, league: any, opts: { deps?: TeamLogDeps; budget: { left: number; used: number }; relines?: { left: number }; nowMs?: number; persist?: boolean; seasons?: number[]; log?: (line: string) => void } ): Promise<LeagueRunResult> {
  const nowMs = opts.nowMs ?? clockNow();
  const persist = opts.persist !== false;
  const nowIso = new Date(nowMs).toISOString();
  const state: TeamLogState = (await loadTeamLogState(db, league.id)) ?? { v: 1, status: "queued", userId: league.settings?.yahooImport?.userId ?? null, updatedAt: nowIso, calls: 0, seasons: {} };
  const out: LeagueRunResult = { leagueId: league.id, calls: 0, seasons: 0, status: state.status, throttled: false };
  if (running.has(league.id)) return out;
  running.add(league.id);
  const before = opts.budget.used;
  try {
    const deps = opts.deps ?? (await defaultTeamLogDeps());
    const keys = await yahooSeasonKeys(db, league.id);
    const st = await leagueStints(db, league, { persist: false, nowMs });
    const refById = new Map<string, string>();
    for (const [ref, id] of Object.entries(st.replay.playerIds)) if (!refById.has(id)) refById.set(id, ref);
    state.status = "running"; state.startedAt ??= nowIso; state.updatedAt = nowIso; state.error = null;
    if (!state.userId) state.userId = league.settings?.yahooImport?.userId ?? null;
    if (persist) await saveRow(db, league.id, TEAM_LOG_STATE_SEASON, state);
    const ctx: StepContext = { db, league, userId: String(state.userId ?? ""), deps, teamOwner: st.replay.teamOwner, resolver: lazyResolver(() => makeResolver(db, st.replay.playerIds)), persist, nowMs, budget: opts.budget, relines: opts.relines ?? { left: RELINES_PER_TICK }, log: opts.log };
    const seasons = Array.from(keys.keys()).filter((y) => !opts.seasons || opts.seasons.includes(y)).sort((a, b) => a - b);
    for (const season of seasons) {
      if (!state.userId) { state.status = "failed"; state.error = "No Yahoo connection to read the league with. Import the league from Yahoo, then start the Team Log."; break; }
      const w = await windowFor(db, season);
      const cur = state.seasons[String(season)];
      if (cur?.complete && (!linesStale(cur.lines) || ctx.relines.left <= 0)) continue;
      if (opts.budget.left <= 0 && !cur?.complete) break;
      const row = await stepYahooSeason(ctx, season, keys.get(season)!, null);
      out.seasons++;
      state.seasons[String(season)] = seasonProgress(row, w.end, nowMs);
    }
    // A season played here (not imported), rebuilt once a day from the league's own lineups.
    const own = Number(league.seasonYear);
    if (own && !keys.has(own) && (!opts.seasons || opts.seasons.includes(own))) {
      const stamp = isoDay(nowMs);
      if (!ownSeasonCheckedToday(state, own, stamp)) {
        let failed = false;
        const row = await buildNativeSeason(db, league, own, (id) => refById.get(id) ?? `p:${id}`, nowMs).catch((e) => { failed = true; opts.log?.(`native ${own}: ${e?.message ?? e}`); return null; });
        if (row) {
          if (persist) await saveRow(db, league.id, own, row);
          const w = await windowFor(db, own);
          state.seasons[String(own)] = { ...seasonProgress(row, w.end, nowMs), builtOn: stamp };
        }
        // Built, or nothing to build yet: not again today. A thrown build tries again next tick.
        if (!failed) state.ownCheckedOn = { season: own, on: stamp };
      }
    }
    if (state.status === "running") {
      const all = Object.entries(state.seasons).filter(([y]) => keys.has(Number(y)));
      state.status = all.every(([, s]) => s.complete || s.read >= s.due) ? "done" : "queued";
    }
  } catch (e: any) {
    if (isRateLimit(e)) {
      out.throttled = true;
      state.status = "paused";
      const t = new Date(nowMs); t.setUTCDate(t.getUTCDate() + 1); t.setUTCHours(10, 0, 0, 0);
      state.pausedUntil = t.toISOString();
      state.error = "Yahoo asked us to slow down; picking up again tomorrow morning.";
    } else if (e instanceof YahooUnavailable) {
      state.status = "queued";
      state.error = "Yahoo was unavailable for a moment; it tries again on the next run.";
    } else if (isAuthProblem(e)) {
      state.status = "failed";
      state.error = "Yahoo no longer accepts the importing commissioner's connection. Reconnect Yahoo, then start the Team Log again.";
    } else {
      state.status = "failed";
      state.error = String(e?.message ?? e).slice(0, 300);
      console.error("[team-log]", league.id, e);
    }
  } finally {
    running.delete(league.id);
    out.calls = opts.budget.used - before;
    state.calls += out.calls;
    state.updatedAt = new Date(clockNow()).toISOString();
    out.status = state.status;
    if (persist) await saveRow(db, league.id, TEAM_LOG_STATE_SEASON, state).catch((e) => console.error("[team-log] state save:", e));
  }
  return out;
}

function seasonProgress(row: TeamLogSeason, end: string, nowMs: number) {
  const through = readThrough(end, nowMs);
  const due = Math.max(0, dayIndex(row.window.start, through) + 1);
  const read = row.cursor ? Math.max(0, dayIndex(row.window.start, row.cursor) + 1) : 0;
  const c = row.checksum;
  return { due, read, complete: row.complete, source: row.source, verified: c ? verified(c) : null, matched: c ? `${c.matchedCats} of ${c.cats} categories in ${c.teamWeeks} team-weeks` : null, lines: row.linesV ?? 1 };
}

/**
 * The job's tick: every league with a finished Yahoo import (or a commissioner's Start) moves forward, one
 * at a time, within `budget` Yahoo calls. Paused leagues wait for their morning; failed ones for a new Start
 * or a newer import.
 */
export async function runTeamLogTick(db: HostedDb, opts: { budget?: number; only?: string; nowMs?: number; deps?: TeamLogDeps } = {}): Promise<{ leagues: number; calls: number; throttled: boolean; idle: number }> {
  if (!(await tableExists(db, SEASON_HISTORY_TABLE))) return { leagues: 0, calls: 0, throttled: false, idle: 0 };
  const nowMs = opts.nowMs ?? clockNow();
  const budget = { left: opts.budget ?? 150, used: 0 };
  const relines = { left: RELINES_PER_TICK };
  // teamLogAvailable (shared/hosted/teamLog.ts) in SQL: the database picks the leagues.
  const leagues = rowsOf(await db.execute(sql`select * from hosted_leagues where settings->'yahooImport'->>'status' = 'done' and settings->'yahooImport'->>'userId' is not null ${opts.only ? sql`and id = ${opts.only}` : sql``}`));
  let n = 0, throttled = false, idle = 0;
  for (const raw of leagues) {
    if (budget.left <= 0 || throttled) break;
    const league = { ...raw, settings: raw.settings ?? {}, seasonYear: raw.season_year ?? raw.seasonYear };
    const s = await loadTeamLogState(db, league.id);
    const importAt = league.settings?.yahooImport?.finishedAt ?? null;
    const newerImport = !!importAt && (!s?.importFinishedAt || importAt > s.importFinishedAt);
    if (!s || newerImport) { await queueTeamLog(db, league, null); }
    else if (s.status === "paused" && s.pausedUntil && Date.parse(s.pausedUntil) > nowMs) continue;
    else if (s.status === "failed") continue; // until a commissioner's Start (or a newer import) queues it again
    else {
      const yahoo = await yahooSeasons(db, league.id), own = Number(league.seasonYear) || null;
      if (teamLogSettled(s, yahoo, own, isoDay(nowMs))) {
        // Nothing to read today: no stints, resolver or Yahoo deps. A Start on a finished log goes back to done at once.
        if (s.status !== "done" || s.error) await saveRow(db, league.id, TEAM_LOG_STATE_SEASON, { ...s, status: "done", error: null, updatedAt: new Date(nowMs).toISOString() });
        idle++;
        continue;
      }
      // Only lines to add up again, and this tick has added up its share: a later tick does it.
      if (relines.left <= 0 && teamLogSettled(s, yahoo, own, isoDay(nowMs), false)) { idle++; continue; }
    }
    const r = await runLeagueTeamLog(db, league, { deps: opts.deps, budget, relines, nowMs });
    n++;
    if (r.throttled) throttled = true;
  }
  return { leagues: n, calls: budget.used, throttled, idle };
}
