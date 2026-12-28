/**
 * The Players board: one slot's whole dynasty board, built once per league,
 * slot, range and day and kept in the league read cache, and the per-request steps every caller shares to lay one
 * league over it and answer one page. Moved here from hostedFun.routes.ts unchanged so a synced
 * league's Players tab (server/leagues/syncLeagueLookPlayers.ts) reads the same board the hosted dynasty board does.
 *
 * The pure filter, sort and page rules are ./playersQuery.ts; the schedule and range extras ./playersData.ts.
 */
import { createHash } from "crypto";
import { db } from "../../db";
import { getIlByMlbam, getMinorsMlbamSet } from "../../lib/ilStatus";
import { getValueLines } from "../frankValues";
import { cachedLeagueRead } from "../leagueReadCache";
import { isSample } from "../leagueViewer";
import { twoWayRule, hiddenTwoWayIds, partnerOf } from "../twoWay";
import { isPitcherStat, scoringContext } from "@shared/hosted/scoringFormats";
import { shiftIsoDay } from "@shared/hosted/etTime";
import { prospectMarkFlags } from "@shared/hosted/prospectMarks";
import { resolvePool, poolLabel, poolShort, poolTeams } from "@shared/hosted/playerPool";
import { dynastyAvailableRows, dynastyPoolSeason } from "./dynastyShell";
import { floorRead } from "@shared/hosted/scoringExtras";
import { dynastyUniverse } from "./dynastyUniverse";
import { projectedHook, applyProjected, PROJ_RANGE } from "./playersProjected";
import { ownershipFor } from "./ownership";
import { milbSummaries } from "./milbLines";
import { playersExtras } from "./playersData";
import { parseRange } from "./playersRange";
import { gamesBetween } from "./daySchedule";
import { teamIdFor, abbrevFor } from "./mlbTeams";
import { queryBoard, searchBoards, schedFor, type BoardQuery, type QueryCtx, type QueryResult } from "./playersQuery";

/** Player ids on the IL today, for the dynasty board's IL pool: the universe's MLBAM ids against the cached statsapi IL map. */
async function dynastyIlIds(league: any, ilMap: Map<number, unknown>): Promise<Set<string>> {
  const out = new Set<string>();
  if (!ilMap.size) return out;
  for (const p of await dynastyUniverse(twoWayRule(league.settings))) if (p.mlbamId != null && ilMap.has(p.mlbamId)) out.add(p.id);
  return out;
}

/**
 * One slot's Players board, the whole of it, before anything that depends on rosters or on the reader
 *. Cached in the league read cache per league, slot, range, day and the league
 * settings it is built from: a settings change builds a new one at once, a roster move keeps it (nothing on it says who
 * holds whom; percent rostered and the week's adds count every league and are at most the TTL old), a stat sync serves it stale for a moment while one rebuild runs, and a sample
 * league keeps it for hours. At most PLAYERS_BOARD_MAX boards stay in memory (a dynasty hitter board is a
 * few thousand rows).
 */
export interface PlayersBoard {
  field: boolean;
  rows: any[];
  slotCats: string[];
  categories: string[];
  capabilities: string[];
  rangeMeta: any;
  window7: any;
  /** Players are ranked by their stats and none has a dollar value, so the board shows no $ (dynastyUniverse.ts statRanks). */
  noDollars?: true;
  probablesThrough?: string | null;
  teamSched7: Record<string, any>;
  fieldTeams: string[];
  statsSeason?: number;
  latestRound?: string | null;
  fieldFinal?: boolean;
  fieldNote?: string | null;
}
export const PLAYERS_BOARD_TTL_MS = 2 * 60_000;
export const PLAYERS_BOARD_MAX = 48;

/**
 * The range a board is built for, as the board reads it: Projected, or the stat range parseRange serves (season for
 * anything else). Keying the cache on this instead of the raw `?range=` builds the same board, while a junk value
 * cannot add an entry and push real boards out of the shared cache. The synced league's board uses it
 * (server/leagues/syncLeagueLookPlayers.ts), and so does the hosted GET /fun/available (playersAnswer.ts).
 */
export function boardRange(range: unknown): string {
  return range === PROJ_RANGE ? PROJ_RANGE : parseRange(range);
}

/**
 * What a board is built from on the league's side, as one short key: the whole league row it reads, less the watch
 * lists, which are laid over per request and written every time a member stars a player.
 */
export function boardLeagueKey(league: any): string {
  const { watchlists: _watchlists, ...settings } = league.settings ?? {};
  return createHash("sha1").update(JSON.stringify([league.seasonYear, league.kind, league.mode, league.teamCount, league.leagueType, settings])).digest("base64");
}

export function dynastyPlayersBoard(league: any, game: any, slot: "H" | "P", range: string, today: string): Promise<PlayersBoard> {
  return cachedLeagueRead("players-board", league.id, [slot, range, today, boardLeagueKey(league)], { ttlMs: PLAYERS_BOARD_TTL_MS, ledger: true, sample: isSample(league), survivesWrites: !isSample(league), maxForName: PLAYERS_BOARD_MAX }, async () => {
    const [ilMap, minorsSet] = await Promise.all([getIlByMlbam().catch(() => new Map<number, unknown>()), getMinorsMlbamSet().catch(() => new Set<number>())]);
    const ilIds = await dynastyIlIds(league, ilMap);
    // Every level and every owner at once, each row tagged with its pools (lv) and whether his club is in the league's pool.
    let rows: any[] = await dynastyAvailableRows(league, game, [], "all", slot, { pool: "all", onIl: ilIds, tagPools: true });
    // Two-way rule (plan 7.9): one record shows both sides' positions; the pitcher record stays hidden.
    { const tw = twoWayRule(league.settings); const hidden = hiddenTwoWayIds(tw); const byId = new Map<string, any>(rows.map((r: any) => [r.id, r])); rows = rows.filter((r: any) => !hidden.has(r.id)).map((r: any) => { const p = partnerOf(r.id, tw); const pr = p ? byId.get(p) : null; return pr ? { ...r, positions: Array.from(new Set([...(r.positions ?? []), ...(pr.positions ?? [])])) } : r; }); }
    // Stats: Projected: range=proj swaps ytd/cats/points for Frank's rest-of-season line; no projection, no stats, sorted last.
    const proj = await projectedHook(db, today, range, (s) => getValueLines(s, "ros", "season"));
    let projById: Map<string, any> | null = null;
    if (proj.active) { const a = applyProjected(rows, slot, proj.idx, { cats: (game.categories ?? []).map((c: string) => String(c).toUpperCase()), weights: game.weights ?? {}, twoWay: twoWayRule(league.settings), ctx: scoringContext(league.settings) }); rows = a.rows; projById = a.byId; }
    // Hardening plan 4.6: percent rostered across in-season leagues and this week's adds and drops.
    const own = await ownershipFor(db as any, rows.map((r) => r.id)).catch(() => new Map());
    const categories: string[] = (game.categories ?? []).map((c: string) => String(c).toUpperCase());
    const slotCats = categories.filter((c) => (slot === "P") === isPitcherStat(c, scoringContext(league.settings)));
    const upcoming = await gamesBetween(db as any, today, shiftIsoDay(today, 2));
    const nextByTeam = new Map<number, any>();
    for (const g of upcoming as any[]) { if (!nextByTeam.has(g.homeTeamId)) nextByTeam.set(g.homeTeamId, g); if (!nextByTeam.has(g.awayTeamId)) nextByTeam.set(g.awayTeamId, g); }
    const nextFor = (teamAbbrev: string) => { const tid = teamIdFor(teamAbbrev); const g = tid != null ? nextByTeam.get(tid) : null; if (!g) return null; const home = g.homeTeamId === tid; return { gamePk: g.gamePk ?? null, opp: home ? (g.awayAbbrev ?? abbrevFor(g.awayTeamId)) : (g.homeAbbrev ?? abbrevFor(g.homeTeamId)), home, date: String(g.gameDate).slice(0, 10), start: g.startUtc ?? null, status: g.status ?? null }; };
    // The game on the day an add takes effect. Today's and tomorrow's game per club.
    const byTeamDate = new Map<string, any>();
    for (const g of upcoming as any[]) { const d = String(g.gameDate).slice(0, 10); for (const tid of [g.homeTeamId, g.awayTeamId]) { const k = `${tid}:${d}`; if (!byTeamDate.has(k)) byTeamDate.set(k, g); } }
    const gameMemo = new Map<string, any>();
    const gameOn = (teamAbbrev: string, d: string) => {
      const mk = `${teamAbbrev}|${d}`;
      if (gameMemo.has(mk)) return gameMemo.get(mk);
      const tid = teamIdFor(teamAbbrev); const g = tid != null ? byTeamDate.get(`${tid}:${d}`) : null;
      let out: any = null;
      if (g) {
        const home = g.homeTeamId === tid; const status = String(g.status ?? "Scheduled");
        const final = /^(Final|Game Over|Completed Early)/i.test(status);
        const live = !final && !/^(Scheduled|Pre-Game|Warmup|Postponed|Cancelled|Canceled|Suspended)/i.test(status);
        out = { gamePk: g.gamePk ?? null, opp: home ? (g.awayAbbrev ?? abbrevFor(g.awayTeamId)) : (g.homeAbbrev ?? abbrevFor(g.homeTeamId)), home, date: d, start: g.startUtc ?? null, status, live, final };
      }
      gameMemo.set(mk, out);
      return out;
    };
    const tomorrow = shiftIsoDay(today, 1);
    // Team view marks: the IL, prospect and minors badges the roster rows carry.
    // The minors line is the stats season's (the season the board's stats and its "Minors <season>" heads name), not the
    // league's own year: a league rolled over to next season has no minor league games in it yet.
    const statsSeason = await dynastyPoolSeason(league);
    const prospectIds = rows.filter((r) => r.prospect).map((r) => r.id);
    const milb = prospectIds.length ? await milbSummaries(db as any, prospectIds, statsSeason).catch(() => new Map()) : new Map();
    // Players tab data: ?range=l30|l14|l7 ledger lines, the week ahead per club, capabilities, probables.
    const extras = await playersExtras(db as any, { league, range, today, slot, categories, weights: game.weights ?? {}, ctx: scoringContext(league.settings), statsSeason: floorRead(league.settings) ? statsSeason : undefined });
    const isMinor = (r: any) => { const mlb = Number(r.mlbamId); return (!!mlb && minorsSet.has(mlb)) || (!!r.prospect && !r.hasLine); };
    const out = rows.map((r) => {
      const mlb = Number(r.mlbamId);
      const games = { today: gameOn(r.team, today), tomorrow: gameOn(r.team, tomorrow) };
      const ms = milb.get(r.id);
      const d = extras.decorate({
        id: r.id, name: r.name, team: r.team, club: r.club ?? null, positions: r.positions, rank: r.rank, dollars: r.dollars, rate: r.rate ?? null, net: r.net ?? null, rateRank: r.rateRank ?? null, netRank: r.netRank ?? null, overallRank: r.overallRank ?? null, overallRateRank: r.overallRateRank ?? null, overallNetRank: r.overallNetRank ?? null, unpriced: !!r.unpriced, hasLine: !!r.hasLine,
        consensusRank: r.consensusRank ?? null, age: r.age ?? null, eta: r.eta ?? null, milb: ms ? { level: ms.level, line: ms.line, stats: ms.stats } : null, alive: true,
        rosteredPct: own.get(r.id)?.rosteredPct ?? null, addsWeek: own.get(r.id)?.addsWeek ?? 0, dropsWeek: own.get(r.id)?.dropsWeek ?? 0,
        points: projById ? projById.get(r.id)?.points ?? null : r.points,
        // `next` is read only when he has no game today or tomorrow, so it rides along only then.
        ...(games.today || games.tomorrow ? {} : { next: nextFor(r.team) }), games,
        ytd: projById ? projById.get(r.id)?.ytd ?? null : r.ytd,
        onIl: !!mlb && ilMap.has(mlb), ...prospectMarkFlags(!!r.prospect, mlb, minorsSet),
        lv: r.lv, inLeaguePool: r.inLeaguePool,
      }, { minor: isMinor(r), mlbamId: Number.isFinite(mlb) && mlb > 0 ? mlb : null });
      // The dynasty board reads ytd only (cats duplicates its category keys; a range line sets both).
      delete (d as any).cats;
      return d;
    });
    return {
      field: true, rows: out, slotCats, categories,
      capabilities: [...proj.capabilities, ...extras.meta.capabilities], rangeMeta: proj.rangeMeta ?? extras.meta.rangeMeta, window7: extras.meta.window7,
      ...(extras.meta.probablesThrough !== undefined ? { probablesThrough: extras.meta.probablesThrough } : {}),
      ...(rows.some((r) => r.rank != null) && rows.every((r) => r.dollars == null) ? { noDollars: true as const } : {}),
      teamSched7: extras.teamSched7(), fieldTeams: Array.from(new Set(out.map((r: any) => r.team).filter(Boolean))).sort() as string[],
      statsSeason,
    };
  });
}

// ── One league over the board, one page ─────────────────────────────────────

/**
 * The board as one league sees it: a player whose club is outside the league's pool drops off unless a team here
 * holds him, and the rows `touched` names get the league's own fields (owner, waivers, injury tag) laid over a copy,
 * so the cached board is never changed.
 */
export function leagueBoardRows(rows: any[], rostered: ReadonlySet<string>, touched: ReadonlySet<string>, lay: (r: any) => Record<string, unknown>): any[] {
  return rows.filter((r) => r.inLeaguePool !== false || rostered.has(r.id)).map((r) => (touched.has(r.id) ? { ...r, ...lay(r) } : r));
}

/**
 * One request's matches: a list of ids another owner ranked (Streams, Who Is Hot) from the slot, one player by id (the
 * player card's Add hand-off) from either slot, a search across both slots, or the
 * slot's board under every filter. `overlay` lays the league over
 * a board's rows (leagueBoardRows); the other slot's board is read only when a search or an id needs it.
 */
export async function boardMatches(board: PlayersBoard, otherBoard: () => Promise<PlayersBoard>, overlay: (rows: any[]) => any[], bq: BoardQuery, ctx: QueryCtx): Promise<QueryResult<any>> {
  const otherSlot: "H" | "P" = bq.slot === "H" ? "P" : "H";
  if (bq.ids) {
    // The caller's own ranking: each listed player's row from this slot's board, in the caller's order.
    const at = new Map(bq.ids.map((id, i) => [id, i] as const));
    const rows = overlay(board.rows.filter((x: any) => at.has(x.id))).sort((a: any, b: any) => at.get(a.id)! - at.get(b.id)!);
    return { total: rows.length, players: rows.map((r) => ({ ...r, kind: bq.slot })), page: 1, pages: 1, poolCounts: null };
  }
  if (bq.id) {
    const both = [board, await otherBoard()];
    const hit = both.map((b, i) => ({ b, r: b.rows.find((x: any) => x.id === bq.id), kind: i === 0 ? bq.slot : otherSlot })).find((x) => x.r);
    return { total: hit ? 1 : 0, players: hit ? overlay([hit.r]).map((r) => ({ ...r, kind: hit.kind })) : [], page: 1, pages: 1, poolCounts: null };
  }
  if (bq.q) {
    const other = await otherBoard();
    const boards = [{ slot: bq.slot, rows: overlay(board.rows) }, { slot: otherSlot, rows: overlay(other.rows) }];
    return searchBoards(boards, bq, ctx);
  }
  return queryBoard(overlay(board.rows), bq, ctx);
}

/** The fields every board answer starts with (a countOnly answer is these alone). */
export function boardAnswerBase(kind: string, board: PlayersBoard, bq: BoardQuery, result: QueryResult<any>) {
  return {
    kind, fieldPending: false, slot: bq.slot, slotCats: board.slotCats, scope: bq.show === "all" || bq.show === "team" || bq.show === "watch" ? "all" : "fa", show: bq.show, pool: bq.level,
    total: result.total, matched: result.total, page: result.page, pages: result.pages, pageSize: bq.pageSize, poolCounts: result.poolCounts,
    capabilities: board.capabilities, rangeMeta: board.rangeMeta, window7: board.window7, ...(board.noDollars ? { noDollars: true } : {}), ...(board.probablesThrough !== undefined ? { probablesThrough: board.probablesThrough } : {}),
  };
}

/** The page's rows as the client reads them: the board's own tags off, the league's fields always present, then the caller's. */
export function boardPageRows(page: any[], extra: (r: any) => Record<string, unknown>): any[] {
  return page.map(({ lv: _lv, inLeaguePool: _inLeaguePool, ...r }: any) => ({ ...r, owner: r.owner ?? null, waiversUntil: r.waiversUntil ?? null, claimRunsAt: r.claimRunsAt ?? null, ...extra(r) }));
}

/** The week ahead for the clubs on the page; a search or an id mixes slots, so the other board's clubs count too. */
export async function boardPageSched(board: PlayersBoard, otherBoard: () => Promise<PlayersBoard>, bq: BoardQuery, players: { team?: string | null; schedTeam?: string }[]) {
  const all = bq.q || bq.id ? { ...(await otherBoard()).teamSched7, ...board.teamSched7 } : board.teamSched7;
  return schedFor(all, players);
}

/** The league's player pool for the board's chip (AL Only, NL Only, custom clubs), or null for all of MLB. */
export function boardLeaguePool(settings: any): { mode: string; label: string; short: string | null; teams: string[] | null } | null {
  const lp = resolvePool(settings);
  return lp.mode === "all" ? null : { mode: lp.mode, label: poolLabel(lp), short: poolShort(lp), teams: poolTeams(lp) };
}
