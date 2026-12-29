/**
 * Players tab "Stats: Projected": rest-of-season projected
 * totals from FanRanked's own model (Frank, the anchored ROS engine the
 * projection-v3-ros-daily job writes to player_projections under model
 * version v3.0.0-ros). No outside projection system ever reaches this view.
 *
 * The lines are the Player Values "ros" basis (projections/lab/valueLines.ts),
 * which already carries the engine's counting line forward into the
 * components OBP, SLG, hits, holds and QS leagues score, using each player's
 * own season mix at his projected volume. This module adds the freshness gate
 * and turns a line into the board's `ytd` / `cats` shape, with every rate
 * computed from the projected components.
 *
 * Freshness: the daily job upserts, so a player the engine stopped projecting
 * keeps his last row. Only rows from the latest run count; anyone else reads
 * as "no projection" (null stats, sorted last).
 *
 * Gating: the "proj" capability is on only while the regular season has games
 * left, the latest run is recent, and at least one player projects playing
 * time. Off-season (and the season's final day, when every line is zero) it
 * is off and the UI shows Coming soon.
 *
 * The My Team page reads the same lines for its projected periods (Team Page
 * Views, Oct 29 2026): Rest of Season whole, or cut to today or the next seven
 * days by each player's share of his club's remaining games (projectedTeamWindow).
 */
import { sql } from "drizzle-orm";
import { type StatLine as ValLine, isStarter } from "../frankPricing";
import { loadTeamWeeks } from "../frankValues";
import { sumStatLines, type ScoringContext, type StatLine } from "@shared/hosted/scoringFormats";
import type { ProjPeriod } from "@shared/hosted/teamDayRange";
import { partnerOf, type TwoWayRule } from "../twoWay";
import { valueLineCat, valueLineOwns, valueLinePoints } from "./dynastyUniverse";
import { roundStat } from "@shared/hosted/numberFormats";
import { enrichProjected, projectedLedgerLine, statedRates, unstatedKeys, type LineRole } from "@shared/hosted/ledgerLines";
import { unstatedOnAll } from "./rangeLines";
import type { HostedDb } from "../core/db";
import { isVoidStatus, type ScheduleGame } from "./daySchedule";
import { scheduleForWindow } from "./playersSchedule";
import { teamIdFor } from "./mlbTeams";


export const PROJ_RANGE = "proj";
export const PROJ_LABEL = "Projected Rest of Season";
export const ROS_MODEL_VERSION = "v3.0.0-ros";

export interface RosStatus {
  season: number;
  /** True when the Players tab may offer "Projected". */
  available: boolean;
  /** Effective date of the projection (today, ET) and the last regular-season game day. */
  from: string;
  to: string | null;
  /** Date (UTC) of the latest ROS run, or null when there is none for the season. */
  runDate: string | null;
  /** Player ids from the latest run. */
  fresh: Set<string>;
}

const shift = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** How old the latest run may be before the view calls projections unavailable (the job runs daily). */
const MAX_RUN_AGE_DAYS = 3;

/** Pure gate, so the tests can prove each off switch. */
export function rosAvailable(today: string, seasonEnd: string | null, runDate: string | null, anyPlayingTime: boolean): boolean {
  if (!seasonEnd || !runDate) return false;
  if (today > seasonEnd) return false;
  if (runDate < shift(today, -MAX_RUN_AGE_DAYS)) return false;
  return anyPlayingTime;
}

const statusCache = new Map<string, { at: number; promise: Promise<RosStatus> }>();
const STATUS_TTL_MS = 60 * 60 * 1000;

/**
 * The season's ROS status in one query: latest run time, the ids it wrote,
 * whether anyone projects playing time, and the regular season's last game
 * day. Cached per season and day (an hour, so the morning run shows up).
 */
export function rosStatus(db: any, season: number, today: string): Promise<RosStatus> {
  const key = `${season}|${today}`;
  const hit = statusCache.get(key);
  if (hit && Date.now() - hit.at < STATUS_TTL_MS) return hit.promise;
  const promise = loadRosStatus(db, season, today);
  statusCache.set(key, { at: Date.now(), promise });
  promise.catch(() => { if (statusCache.get(key)?.promise === promise) statusCache.delete(key); });
  return promise;
}

export function clearRosStatusCache(): void { statusCache.clear(); }

async function loadRosStatus(db: any, season: number, today: string): Promise<RosStatus> {
  const r: any = await db.execute(sql`
    with mx as (select max(updated_at) m from player_projections where season = ${season} and model_version = ${ROS_MODEL_VERSION}),
         se as (select max(game_date) d from mlb_games where season = ${season} and game_type = 'R')
    select pp.player_id,
           (coalesce((pp.projected_stats->>'pa')::float, 0) + coalesce((pp.projected_stats->>'ip')::float, 0)) > 0 as live,
           to_char(mx.m, 'YYYY-MM-DD') as run_date,
           to_char(se.d, 'YYYY-MM-DD') as season_end
    from mx cross join se
    left join player_projections pp
      on pp.season = ${season} and pp.model_version = ${ROS_MODEL_VERSION} and pp.updated_at >= mx.m - interval '12 hours'`);
  const rows: any[] = r.rows ?? r;
  const fresh = new Set<string>();
  let anyLive = false;
  for (const row of rows) {
    if (row.player_id == null) continue;
    fresh.add(String(row.player_id));
    if (row.live === true || row.live === "t") anyLive = true;
  }
  const runDate = rows[0]?.run_date ? String(rows[0].run_date) : null;
  const seasonEnd = rows[0]?.season_end ? String(rows[0].season_end) : null;
  return { season, available: rosAvailable(today, seasonEnd, runDate, anyLive), from: today, to: seasonEnd, runDate, fresh };
}

/** The range meta the response carries for range=proj. */
export function projRangeMeta(status: Pick<RosStatus, "from" | "to">) {
  return { range: PROJ_RANGE, from: status.from, to: status.to ?? status.from, label: PROJ_LABEL };
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

const RATES_3 = new Set(["AVG", "OBP", "SLG", "OPS"]);
const RATES_2 = new Set(["ERA", "WHIP", "K9"]);
const round = (cat: string, v: number) => (RATES_3.has(cat) ? r3(v) : RATES_2.has(cat) ? r2(v) : r1(v));

/**
 * A league category off an enriched projected line, rounded for display; null where the model has no number. A key
 * the value line names reads as before; any other category (K%, R+RBI, a league's own formula) is worked out from the
 * projected components the way the board's season line is (valueLineCat, Dec 9 2026: every one read "-"), and stays
 * blank where the line states nothing it reads. A pitcher's walks, hits allowed, at-bats against and blown saves are on
 * his value line (valueLines, Dec 29 2026), so BB/9, H/9, BAA and NSVH read; a line without them is still blank.
 */
export function projectedCat(stats: Record<string, number | null>, cat: string, role: LineRole, ctx?: ScoringContext | null): number | null {
  // valueStat reads Number(null) as 0; a blank component must stay blank.
  const present: Record<string, number> = {};
  for (const [k, x] of Object.entries(stats)) if (x != null) present[k] = x;
  const key = String(cat).toUpperCase();
  const v = valueLineCat(present, key, role, ctx);
  if (v == null) return null;
  return valueLineOwns(key, role) ? round(key, v) : roundStat(key, v, ctx?.custom.get(key)?.def.precision);
}

/** The fixed stat columns the Players tab reads off `ytd`, projected. */
function projectedLead(s: Record<string, number | null>, role: LineRole): Record<string, number | null> {
  const g = s.games != null ? Math.round(s.games) : null;
  if (role === "H") {
    return {
      G: g, PA: s.pa != null ? Math.round(s.pa) : null, AB: s.ab != null ? r1(s.ab) : null, H: s.hits != null ? r1(s.hits) : null,
      R: s.runs ?? null, HR: s.hr ?? null, RBI: s.rbi ?? null, SB: s.sb ?? null, BB: s.bb != null ? r1(s.bb) : null, SO: s.so != null ? r1(s.so) : null,
      AVG: s.avg != null ? r3(s.avg) : null, OBP: s.obp != null ? r3(s.obp) : null, SLG: s.slg != null ? r3(s.slg) : null, OPS: s.ops != null ? r3(s.ops) : null,
    };
  }
  return {
    G: g, IP: s.ip != null ? r1(s.ip) : null, W: s.wins ?? null, L: s.losses ?? null, SV: s.saves ?? null, HLD: s.holds ?? null,
    SVHD: s.svhld != null ? r1(s.svhld) : null, QS: s.qs ?? null, K_P: s.so ?? null, K: s.so ?? null,
    ERA: s.era != null ? r2(s.era) : null, WHIP: s.whip != null ? r2(s.whip) : null, K9: s.k9 != null ? r2(s.k9) : null, ER: s.er != null ? r1(s.er) : null,
  };
}

export interface ProjectedStats {
  ytd: Record<string, number | null> | null;
  cats: Record<string, number | null> | null;
  points: number | null;
}

export interface ProjectionIndex { hitters: Map<string, ValLine>; pitchers: Map<string, ValLine> }

/** The ROS value lines by player id, restricted to the latest run. */
export function indexProjections(lines: { hitters: ValLine[]; pitchers: ValLine[] }, fresh: Set<string>): ProjectionIndex {
  const hitters = new Map<string, ValLine>(), pitchers = new Map<string, ValLine>();
  for (const l of lines.hitters) if (fresh.has(String(l.playerId))) hitters.set(String(l.playerId), l);
  for (const l of lines.pitchers) if (fresh.has(String(l.playerId))) pitchers.set(String(l.playerId), l);
  return { hitters, pitchers };
}

/**
 * One board row's projected stats for the slot it sits in: ytd (lead
 * columns plus the league's categories), cats, and projected points under
 * the league's weights (his twin's pitcher line added under the "one"
 * two-way rule, as the season engine scores him). All null without a
 * projection on this side of the ball.
 */
export function projectedFor(
  id: string, slot: "H" | "P", idx: ProjectionIndex,
  opts: { cats: string[]; weights?: Record<string, number>; twoWay?: TwoWayRule; ctx?: ScoringContext | null },
): ProjectedStats {
  const own = (slot === "H" ? idx.hitters : idx.pitchers).get(id);
  if (!own) return { ytd: null, cats: null, points: null };
  const s = enrichProjected(own.stats as Record<string, any>, slot);
  const cats: Record<string, number | null> = {};
  for (const c of opts.cats) cats[c] = projectedCat(s, c, slot, opts.ctx);
  const scoring: { stats: Record<string, any>; role: LineRole }[] = [];
  const ids = [id];
  const partner = opts.twoWay ? partnerOf(id, opts.twoWay) : null;
  if (partner) ids.push(partner);
  for (const pid of ids) {
    const h = idx.hitters.get(pid), p = idx.pitchers.get(pid);
    if (h) scoring.push({ stats: enrichProjected(h.stats as Record<string, any>, "H"), role: "H" });
    if (p) scoring.push({ stats: enrichProjected(p.stats as Record<string, any>, "P"), role: "P" });
  }
  const points = opts.weights && Object.keys(opts.weights).length ? valueLinePoints(scoring, opts.weights, opts.ctx) : null;
  return { ytd: { ...projectedLead(s, slot), ...cats }, cats, points };
}

/** Stable partition: rows with a projection keep their order, rows without one follow in theirs. */
export function projectedLast<T>(rows: T[], has: (r: T) => boolean): T[] {
  const yes: T[] = [], no: T[] = [];
  for (const r of rows) (has(r) ? yes : no).push(r);
  return yes.concat(no);
}

/**
 * The route hook: capabilities for every request ("proj" only when the model
 * has something to show), and for range=proj the indexed ROS lines plus the
 * range meta. Never throws: a failed status read just leaves "proj" off.
 * `loadLines` is injected so the tests skip the value-line loader.
 */
export async function projectedHook(
  db: any, today: string, range: unknown,
  loadLines: (season: number) => Promise<{ hitters: ValLine[]; pitchers: ValLine[] }>,
): Promise<{ active: boolean; idx: ProjectionIndex; capabilities: string[]; rangeMeta: ReturnType<typeof projRangeMeta> | null }> {
  const season = Number(today.slice(0, 4));
  const active = String(range ?? "") === PROJ_RANGE;
  const empty: ProjectionIndex = { hitters: new Map(), pitchers: new Map() };
  let status: RosStatus;
  try { status = await rosStatus(db, season, today); } catch (err) {
    console.warn("[hosted-fun] ROS status failed:", err);
    return { active, idx: empty, capabilities: [], rangeMeta: active ? projRangeMeta({ from: today, to: null }) : null };
  }
  const capabilities = status.available ? [PROJ_RANGE] : [];
  if (!active) return { active, idx: empty, capabilities, rangeMeta: null };
  let idx = empty;
  if (status.available) {
    try { idx = indexProjections(await loadLines(season), status.fresh); } catch (err) { console.warn("[hosted-fun] ROS lines failed:", err); }
  }
  return { active, idx, capabilities, rangeMeta: projRangeMeta(status) };
}

/**
 * Projected stats for a board's rows, and the rows re-ordered so players with
 * no projection sit last (the board's own order kept on both sides).
 */
export function applyProjected<T extends { id: string }>(
  rows: T[], slot: "H" | "P", idx: ProjectionIndex,
  opts: { cats: string[]; weights?: Record<string, number>; twoWay?: TwoWayRule; ctx?: ScoringContext | null },
): { rows: T[]; byId: Map<string, ProjectedStats> } {
  const byId = new Map<string, ProjectedStats>();
  for (const r of rows) byId.set(r.id, projectedFor(r.id, slot, idx, opts));
  return { rows: projectedLast(rows, (r) => byId.get(r.id)?.ytd != null), byId };
}

// ── The My Team page's projected periods (Team Page Views, Oct 29 2026) ─────────────────────────────────────────────

/**
 * The days a projected period covers. Frank's daily ROS run (11:00 UTC) projects the games dated after its run day,
 * so Rest of Season starts the day after the run (tomorrow once the morning run has landed, today before it) and
 * ends with the regular season. Today is today's games; Next 7 Days is tomorrow and the six days after it, cut at the
 * season's last day.
 */
/** The projected periods cut from the ROS run; next season reads its own set (projectedNextSeason). */
export type WindowPeriod = Exclude<ProjPeriod, "next">;

export function projPeriodWindow(period: WindowPeriod, today: string, runDate: string | null, seasonEnd: string | null): { from: string; to: string } {
  if (period === "today") return { from: today, to: today };
  if (period === "n7") {
    const from = shift(today, 1), to = shift(today, 7);
    return { from, to: seasonEnd && seasonEnd >= from && seasonEnd < to ? seasonEnd : to };
  }
  const afterRun = shift(runDate ?? today, 1);
  const from = afterRun > today ? afterRun : today;
  return { from, to: seasonEnd && seasonEnd >= from ? seasonEnd : from };
}

/** One club's regular-season games in a window, how many have an announced probable, and each announced starter's starts. */
export interface ClubWindow { games: number; announced: number; starts: Map<number, number> }

type WindowGame = Pick<ScheduleGame, "gameDate" | "gameType" | "status" | "homeTeamId" | "awayTeamId" | "homeProbableMlbam" | "awayProbableMlbam">;

/** Each club's games in the window from the day schedule. Postponed and cancelled games do not count, nor postseason games (the ROS line is the regular season). */
export function clubWindows(games: readonly WindowGame[], window: { from: string; to: string }): Map<number, ClubWindow> {
  const out = new Map<number, ClubWindow>();
  for (const g of games) {
    const d = String(g.gameDate).slice(0, 10);
    if (d < window.from || d > window.to || g.gameType !== "R" || isVoidStatus(String(g.status ?? ""))) continue;
    for (const [tid, probable] of [[g.homeTeamId, g.homeProbableMlbam], [g.awayTeamId, g.awayProbableMlbam]] as [number, number | null][]) {
      const c = out.get(tid) ?? { games: 0, announced: 0, starts: new Map<number, number>() };
      c.games++;
      if (probable != null) { c.announced++; c.starts.set(Number(probable), (c.starts.get(Number(probable)) ?? 0) + 1); }
      out.set(tid, c);
    }
  }
  return out;
}

/** The share of a remaining-season line that falls in a window: the club's games in it over its games left. */
export function gameShare(windowGames: number, remainingGames: number): number {
  if (!(remainingGames > 0) || !(windowGames > 0)) return 0;
  return Math.min(1, windowGames / remainingGames);
}

/**
 * A starter's share: his starts expected in the window over his projected starts remaining. An announced probable is
 * a start for him or none; a game with no probable yet counts at his projected rate (projected starts over the club's
 * games left). So with no probables announced it is the game share, and with no projected starts the game share
 * stands in.
 */
export function starterShare(club: { games: number; announced: number; own: number }, projectedStarts: number | null | undefined, remainingGames: number): number {
  const starts = Number(projectedStarts);
  if (!(starts > 0) || !(remainingGames > 0)) return gameShare(club.games, remainingGames);
  const rate = Math.min(1, starts / remainingGames);
  const expected = club.own + Math.max(0, club.games - club.announced) * rate;
  return Math.min(1, expected / starts);
}

/**
 * One side's share of its ROS line in a window. A starter (Frank's rule, pace.isStarter: three innings an outing;
 * the ROS line's games are his outings left) goes by starts; hitters and relievers by the club's games.
 */
export function lineShare(role: LineRole, stats: ValLine["stats"], club: ClubWindow | undefined, remainingGames: number, mlbamId: number | null): number {
  const games = club?.games ?? 0;
  if (role === "P" && isStarter(stats)) {
    return starterShare({ games, announced: club?.announced ?? 0, own: mlbamId != null ? club?.starts.get(mlbamId) ?? 0 : 0 }, stats.games, remainingGames);
  }
  return gameShare(games, remainingGames);
}

/** A ledger line times a share, to the hundredth. Every ledger key is a counting component (rates derive from them), so each scales alike. */
export function scaleLine(line: StatLine, share: number): StatLine {
  const out: StatLine = {};
  for (const [k, v] of Object.entries(line)) out[k] = r2(v * share);
  return out;
}

/**
 * A side's ROS line in ledger keys for the team page (projectedLedgerLine), with a starter's starts (GS): his ROS
 * games are his outings left, and a starter's outings are his starts (pace.isStarter). A reliever's line carries
 * none, so the page's Starts column reads blank for him rather than zero (Team Page Views, Oct 29 2026).
 */
export function projectedSideLine(stats: ValLine["stats"], role: LineRole): StatLine {
  const line = projectedLedgerLine(stats, role);
  const games = Number(stats.games ?? 0);
  if (role === "P" && line.GS == null && games > 0 && isStarter(stats)) line.GS = games;
  return line;
}

/** The projected lead columns the team page shows after H/AB and before IP: plate appearances and starts. */
export const PROJECTED_LEAD = { hitters: ["PA"], pitchers: ["GS"] } as const;

/** A projected row's lead values, read off his line: null where the line has none (a reliever's starts), never zero. */
export function projectedLeadStats(line: StatLine, pitcher: boolean): Record<string, number | null> {
  return Object.fromEntries((pitcher ? PROJECTED_LEAD.pitchers : PROJECTED_LEAD.hitters).map((k) => [k, line[k] ?? null]));
}

export interface ProjectedLines {
  lines: Map<string, StatLine>;
  /** Projected games in the window. */
  gp: Map<string, number>;
  /** The rates his line states (a share does not move a rate). */
  rates: Map<string, Record<string, number>>;
  /**
   * The ledger keys his line does not state: catStats leaves a category that reads one blank. A pitcher's walks and hits stay unknown though his line splits WHIP into
   * them for points (projectedLedgerLine), so BB/9 never reads off the league's walk share.
   */
  unknown: Map<string, string[]>;
}

/**
 * The roster's projected lines in the team-day view's shape (rangeLines.rangeLinesFor's): each side's ROS line in
 * ledger keys (projectedSideLine: a starter's starts included), times its share; a two-way player sums both sides. A side with no share (no game
 * or start in the window) is left out, and a player left with no side has no line, so his row reads blank, as does a
 * player the latest run did not project.
 */
export function projectedWindowLines(ids: Iterable<string>, idx: ProjectionIndex, shareOf: (id: string, role: LineRole, stats: ValLine["stats"]) => number): ProjectedLines {
  const lines = new Map<string, StatLine>();
  const gp = new Map<string, number>();
  const rates = new Map<string, Record<string, number>>();
  const unknown = new Map<string, string[]>();
  for (const id of Array.from(ids)) {
    const sides: StatLine[] = [];
    const unstated: string[][] = [];
    let games = 0;
    let stated: Record<string, number> = {};
    for (const role of ["H", "P"] as const) {
      const own = (role === "H" ? idx.hitters : idx.pitchers).get(id);
      if (!own) continue;
      const stats = own.stats;
      const share = shareOf(id, role, stats);
      if (!(share > 0)) continue;
      const line = projectedSideLine(stats, role);
      sides.push(scaleLine(line, share));
      games = Math.max(games, Number(stats.games ?? 0) * share);
      const enriched = enrichProjected(stats, role);
      stated = { ...stated, ...statedRates(enriched) };
      // A starter's starts are his outings left (projectedSideLine), stated or not.
      unstated.push(unstatedKeys(enriched, role).filter((k) => !(k === "GS" && line.GS != null)));
    }
    if (!sides.length) continue;
    lines.set(id, sumStatLines(sides));
    gp.set(id, r1(games));
    rates.set(id, stated);
    unknown.set(id, unstatedOnAll(unstated));
  }
  return { lines, gp, rates, unknown };
}

export interface ProjectedTeamWindow extends ProjectedLines {
  /** False off-season or when the daily run is stale: the lines are empty, not zero, so the page can say so. */
  available: boolean;
  from: string;
  to: string;
  /** With an explicit `window` only: the players the latest run projects at all (a line in the window or not). */
  projectedIds?: Set<string>;
}

export interface ProjectedWindowDeps {
  /** Each club's regular-season games dated after `after` (the ROS run day): the games the ROS line spreads over. */
  remaining: (season: number, after: string) => Promise<Map<number, number>>;
  /** The schedule's games in a window, with the announced probables. */
  windowGames: (db: HostedDb, window: { from: string; to: string }) => Promise<ScheduleGame[]>;
}

const windowDeps: ProjectedWindowDeps = {
  remaining: async (season, after) => {
    const weeks = await loadTeamWeeks(season, after);
    return new Map(Array.from(weeks, ([tid, ws]) => [tid, ws.reduce((n, w) => n + w.games.length, 0)] as [number, number]));
  },
  windowGames: (db, window) => scheduleForWindow(db, window),
};

/**
 * The team page's projected period for a roster: Frank's ROS lines from the latest run (the Players tab's gate and
 * freshness rule), whole for Rest of Season, else cut to the window by each side's share. `loadLines` is injected as
 * in projectedHook; `deps` lets the tests stand in for the schedule reads. `window` (Optimize Lineup) names the days
 * outright in place of the period's, for a day ahead or a weekly lineup's week; the answer then also says which of the
 * players the run projects at all (`projectedIds`), so a player with no line in the window reads as idle, not unknown.
 */
export async function projectedTeamWindow(
  db: any,
  opts: { today: string; period: WindowPeriod; players: { id: string; team: string | null; mlbamId: number | string | null }[]; window?: { from: string; to: string } },
  loadLines: (season: number) => Promise<{ hitters: ValLine[]; pitchers: ValLine[] }>,
  deps: ProjectedWindowDeps = windowDeps,
): Promise<ProjectedTeamWindow> {
  const season = Number(opts.today.slice(0, 4));
  const status = await rosStatus(db, season, opts.today);
  const window = opts.window && opts.period !== "ros" ? { from: opts.window.from, to: opts.window.to } : projPeriodWindow(opts.period, opts.today, status.runDate, status.to);
  if (!status.available || !status.runDate) return { available: false, ...window, lines: new Map(), gp: new Map(), rates: new Map(), unknown: new Map() };
  const idx = indexProjections(await loadLines(season), status.fresh);
  const ids = opts.players.map((p) => p.id);
  const projectedIds = opts.window ? new Set(ids.filter((id) => idx.hitters.has(id) || idx.pitchers.has(id))) : undefined;
  if (opts.period === "ros") return { available: true, ...window, ...projectedWindowLines(ids, idx, () => 1), ...(projectedIds ? { projectedIds } : {}) };
  const [remaining, games] = await Promise.all([deps.remaining(season, status.runDate), deps.windowGames(db, window)]);
  const clubs = clubWindows(games, window);
  const who = new Map(opts.players.map((p) => [p.id, p]));
  const shareOf = (id: string, role: LineRole, stats: ValLine["stats"]) => {
    const p = who.get(id);
    const tid = teamIdFor(p?.team);
    if (tid == null) return 0;
    const mlbam = p?.mlbamId != null && Number.isFinite(Number(p.mlbamId)) ? Number(p.mlbamId) : null;
    return lineShare(role, stats, clubs.get(tid), remaining.get(tid) ?? 0, mlbam);
  };
  return { available: true, ...window, ...projectedWindowLines(ids, idx, shareOf), ...(projectedIds ? { projectedIds } : {}) };
}

/**
 * Next season on the team page (Team Page Views, "2027"): each player's full-season line from Frank's provisional
 * preseason set for that season, whole, the same lines the off-season league pages read (valueLines "preseason").
 * `loadLines` answers null while that set is not in the database (leagueProjectionSet.preseasonReady); then the
 * period has no lines and the page says so. Every line in the set counts: it is one run, so none is stale.
 */
export async function projectedNextSeason(
  ids: Iterable<string>,
  season: number,
  loadLines: (season: number) => Promise<{ hitters: ValLine[]; pitchers: ValLine[] } | null>,
): Promise<ProjectedLines & { available: boolean }> {
  const lines = await loadLines(season);
  if (!lines) return { available: false, lines: new Map(), gp: new Map(), rates: new Map(), unknown: new Map() };
  const all = new Set([...lines.hitters, ...lines.pitchers].map((l) => String(l.playerId)));
  return { available: true, ...projectedWindowLines(ids, indexProjections(lines, all), () => 1) };
}
