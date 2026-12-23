/**
 * Draft pool provider (FR-DFT-6): resolves a draft's pool_filter into
 * (a) a membership check for pick validation and (b) a ranked id list for
 * autopick best-available. Rankings come from the existing consensus
 * pipeline (getPlayersWithRankings, 5-min cached) so the pool inherits
 * FanRanked's ordering for free (FR-FRK-1).
 */
import { db } from "../db";
import { clockNow } from "../lib/clock";
import { eq } from "drizzle-orm";
import { currentRookieClass } from "@shared/hosted/rookieClass";
import { rookieClassPlayerIds } from "./rookieClass";
import { getPlayersWithRankings } from "../storage/players.storage";
import { hiddenTwoWayIds, canonicalPlayerId, twoWayRule, type TwoWayRule } from "./twoWay";
import { hostedLeagues } from "../../shared/models/hostedLeagues";
import { playerInLeaguePool, resolveCopies, unavailableIds, type PoolMoves, type PoolSettings } from "@shared/hosted/playerPool";
import { addOnGame } from "./addOnGames";
import { draftHeldRows } from "./draftHolds";
import { poolMovesOf } from "@shared/hosted/commishOverrides";
import { poolBoardOf, type PoolBoard } from "@shared/hosted/preDraft";
import { rosteredOwnersOf } from "./rows";
import { valuePlaces } from "./valueOrder";

export { poolBoardOf, type PoolBoard };

export interface PoolFilter {
  kind: "universe" | "fypd" | "custom" | "unrostered";
  /** Plan 7.9: set from the league rule when the draft is made; "one" (default) hides two-way pitcher records. */
  twoWay?: "one" | "two";
  /** Player pool: copied from settings.pool when the draft is made; a League Settings change replaces it until the draft starts. Absent = all of MLB. */
  pool?: PoolSettings;
  classYear?: number;
  playerIds?: string[]; // custom
  /** unrostered (plan 4.3 supplemental drafts): everyone not on a roster in this league. */
  leagueId?: string;
  /**
   * DS4: a full-season startup draft made while no team held a player. Its unrostered pool was the whole pool then, so
   * Pick Impact and the invite read it as the full pool (leagueRoomHookup, invitePreview). Dropped at the start when the
   * league holds players by then (settleStartupPoolAtStart).
   */
  wholePool?: boolean;
  /** Copies of each player: frozen from settings.pool.copies; an unrostered pool keeps a player until this many teams hold him. Absent = 1. */
  copies?: number;
  /**
   * Reserve drafts: the pool is further limited to these ids, the minors-eligible players, frozen when
   * the draft is made and rebuilt when it starts (refreshMinorsPools, X09). The MiLB list also keeps every player the
   * MLB-only draft it runs beside left out, so no player falls between the two drafts.
   */
  only?: string[];
  /**
   * MLB-only startup drafts: the startup half of separate MLB and MiLB drafts. Every player who
   * qualifies for this league's minors spot is left out (`exclude`, frozen when the draft is made and rebuilt when it
   * starts: refreshMinorsPools, X09); they go to the MiLB (reserve) draft instead. `mlbOnly` is the flag the Rules
   * tab and the schedule form read.
   */
  mlbOnly?: boolean;
  exclude?: string[];
  /** Draft options (order kind, round clocks, days off, pick-from-queue teams): see shared/hosted/draftMath DraftOptions. */
  options?: import("@shared/hosted/draftMath").DraftOptions;
  /**
   * The board the pool is ordered by (Best Ball 40 plan F4, Oct 15 2026): "season_long" for a public room or a redraft
   * league, frozen when its draft is made. Absent = the dynasty consensus board, as every other league.
   */
  board?: "season_long";
}

type BoardRow = { name?: unknown; consensusRank?: number | null; seasonLongRank?: number | null };
const MAX_RANK = Number.MAX_SAFE_INTEGER;
/**
 * Pure: best first on a board. The dynasty board orders by the dynasty consensus rank. The season-long board orders
 * by the season-long rank, and the players it does not rank (fewer than half its sources rank them: most prospects)
 * follow in dynasty order, so late picks never fall to the alphabet. Ties and the unranked go by name.
 */
export function compareOnBoard(board: PoolBoard): (a: BoardRow, b: BoardRow) => number {
  const name = (a: BoardRow, b: BoardRow) => String(a.name).localeCompare(String(b.name));
  const dyn = (a: BoardRow, b: BoardRow) => (a.consensusRank ?? MAX_RANK) - (b.consensusRank ?? MAX_RANK);
  if (board === "dynasty") return (a, b) => dyn(a, b) || name(a, b);
  return (a, b) => (a.seasonLongRank ?? MAX_RANK) - (b.seasonLongRank ?? MAX_RANK) || dyn(a, b) || name(a, b);
}

/** Pure: a site's own values first, best at the top, then the players they leave out in the board's order. No places, no change. */
export function valuesFirst(places: ReadonlyMap<string, number> | null, compare: ReturnType<typeof compareOnBoard>): (a: BoardRow & { id: string }, b: BoardRow & { id: string }) => number {
  if (!places) return compare;
  const place = (p: { id: string }) => places.get(p.id) ?? MAX_RANK;
  return (a, b) => place(a) - place(b) || compare(a, b);
}

/**
 * Pure: each pooled player's place on a board, 1 at the top, numbered over this pool as the room numbers its own rank.
 * Rank By reads this; a pool's own order, and so autopick, never does. `held`: players already on a
 * team, off the pool, each placed between the pool's players around him (placesBeside). `values`: the site's own places, if any.
 */
export function boardPlaces(rows: readonly (BoardRow & { id: string })[], pool: Pick<DraftPool, "has">, board: PoolBoard, held: ReadonlySet<string> = new Set(), values: ReadonlyMap<string, number> | null = null): Record<string, number> {
  const ordered = rows.filter((p) => pool.has(p.id) || held.has(p.id)).sort(valuesFirst(values, compareOnBoard(board))).map((p) => p.id);
  return placesBeside(ordered, (id) => pool.has(id), held);
}

/**
 * Pure: places down a board's order. Each player `onBoard` counts up from 1; a `held` player sits between the counted players around him as a half place (4.5x after 4),
 * keeping the board's order among themselves. The room never shows a half place as a rank.
 */
export function placesBeside(ordered: readonly string[], onBoard: (id: string) => boolean, held: ReadonlySet<string>): Record<string, number> {
  const out: Record<string, number> = {};
  let n = 0;
  let seq = 0;
  for (const id of ordered) {
    if (out[id] != null) continue;
    if (onBoard(id)) out[id] = ++n;
    else if (held.has(id)) out[id] = n + 0.5 + Math.min(seq++, 4e6) / 1e7;
  }
  return out;
}

export interface DraftPool {
  has(playerId: string): boolean;
  /** Best-first id list for autopick. */
  rankedIds: string[];
  size: number;
}

/** The draft the pool belongs to, when the caller has it: a custom pool reads its league's rules and field. */
export interface PoolContext {
  leagueId?: string | null;
  /** Read rosters and the rookie class through this handle (a caller's open transaction) instead of the shared pool. */
  db?: unknown;
}

export async function resolveDraftPool(filter: PoolFilter, ctx: PoolContext = {}): Promise<DraftPool> {
  const h = (ctx.db as typeof db | undefined) ?? db;
  const row = ctx.leagueId ? await leagueFor(ctx.leagueId, h) : null;
  const league = filter.kind === "custom" ? row : null;
  // A draft row freezes its pool; a commissioner's Pool Status override counts anyway, read live, so a change reaches a draft under way.
  const moves = poolMovesOf(row?.settings);
  // A rookie draft's class leaves out players a team in the league already holds (DR1), as an unrostered pool does.
  const rosterLeague = filter.kind === "fypd" ? (filter.leagueId ?? row?.id ?? null) : null;
  const copies = Math.max(1, Number(filter.copies) || resolveCopies(row?.settings));
  let pool = await resolveDraftPoolInner(filter, league, h, moves, rosterLeague ? { leagueId: rosterLeague, copies } : null, row?.id ?? filter.leagueId ?? null);
  // A side game may narrow its pool as it stands today (addOnGames.ts): a Playoff Draft drops a club that is out.
  if (league) pool = await addOnGame(league.kind)?.narrowPool?.(db as any, pool, league) ?? pool;
  return restrictPool(moves ? restrictPool(pool, { exclude: Array.from(moves.out) }) : pool, filter);
}

/**
 * Pure: a pool narrowed by the ids frozen into the draft row. `only` keeps just those ids (reserve drafts);
 * `exclude` drops those ids (MLB-only startup drafts). Every reader (picks, autopick, queues, search, the
 * clock worker) goes through resolveDraftPool, so this is the one place both rules apply.
 */
export function restrictPool(pool: DraftPool, filter: Pick<PoolFilter, "only" | "exclude">): DraftPool {
  const only = Array.isArray(filter.only) ? new Set(filter.only) : null;
  const exclude = Array.isArray(filter.exclude) && filter.exclude.length ? new Set(filter.exclude) : null;
  if (!only && !exclude) return pool;
  const keep = (id: string) => (!only || only.has(id)) && (!exclude || !exclude.has(id));
  const rankedIds = pool.rankedIds.filter(keep);
  return { has: (id) => keep(id) && pool.has(id), rankedIds, size: rankedIds.length };
}

type LeagueRow = { id: string; kind: string | null; seasonYear: number; settings: any };
async function leagueFor(leagueId: string, h: typeof db): Promise<LeagueRow | null> {
  try {
    const [row] = await h.select({ id: hostedLeagues.id, kind: hostedLeagues.kind, seasonYear: hostedLeagues.seasonYear, settings: hostedLeagues.settings }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
    return (row as LeagueRow) ?? null;
  } catch { return null; }
}

/** The ids every copy of which a team in the league holds: off an unrostered pool, and off a rookie draft's class. */
async function rosteredIds(h: typeof db, leagueId: string, copies: number): Promise<Set<string>> {
  const rows = await rosteredOwnersOf(h, leagueId);
  // Rosters fill pick by pick: a running draft's picks are on rosters already. The pool keeps them, as it
  // did when rosters filled at the end, so the board still ranks them and a pick of one reads as taken; the draft takes
  // its own picks off the board itself. A keeper seated in the draft's slots was on his roster before it and stays off.
  const picked = new Set((await draftHeldRows(h, leagueId, undefined, { madeOnly: true })).map((r) => `${r.franchiseId}:${r.playerId}`));
  const held = picked.size ? rows.filter((r) => !picked.has(`${r.franchiseId}:${r.playerId}`)) : rows;
  // With copies, a player stays in the pool until every copy is held; the draft engine keeps a team off its own players.
  return new Set(unavailableIds(held, null, Math.max(1, copies)));
}

async function resolveDraftPoolInner(filter: PoolFilter, league: LeagueRow | null, h: typeof db, moves: PoolMoves | null, rosters: { leagueId: string; copies: number } | null = null, valuedFor: string | null = null): Promise<DraftPool> {
  if (filter.kind === "custom" && Array.isArray(filter.playerIds)) {
    // Two-way rule (plan 7.9): a custom pool holds one record per two-way player, the hitter record under "one",
    // so Ohtani can never be drafted twice (DH to one team, SP to another). A pick of the pitcher record
    // matches and lands as the hitter record.
    const rule: TwoWayRule = filter.twoWay === "two" || filter.twoWay === "one" ? filter.twoWay : league ? twoWayRule(league.settings) : "one";
    const hidden = hiddenTwoWayIds(rule);
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const raw of filter.playerIds) {
      const id = canonicalPlayerId(String(raw), rule);
      if (hidden.has(id) || seen.has(id)) continue;
      seen.add(id); ids.push(id);
    }
    return { has: (id) => seen.has(canonicalPlayerId(id, rule)), rankedIds: ids, size: seen.size };
  }

  const all = await getPlayersWithRankings("dynasty", { db: h });
  const hidden = hiddenTwoWayIds(filter.twoWay === "two" ? "two" : "one");
  // The league's pool (AL only, NL only, custom clubs) narrows every ranked pool; the rookie class included.
  const pool = filter.pool ?? null;
  const places = await valuePlaces(valuedFor, all);
  const bySort = [...all].filter((p: any) => !hidden.has(p.id) && playerInLeaguePool(p, pool, moves)).sort(valuesFirst(places, compareOnBoard(poolBoardOf(filter))));

  if (filter.kind === "unrostered" && filter.leagueId) {
    const rostered = await rosteredIds(h, filter.leagueId, Number(filter.copies) || 1);
    const ids = bySort.map((p: any) => p.id as string).filter((id) => !rostered.has(id));
    const set = new Set(ids);
    return { has: (id) => set.has(id), rankedIds: ids, size: set.size };
  }

  if (filter.kind === "fypd") {
    const year = filter.classYear ?? currentRookieClass(new Date(clockNow()));
    // The class: the seeded MLB draft class and everyone stamped a first-year player that season (./rookieClass.ts).
    const classIds = await rookieClassPlayerIds(h, year);
    // In a restricted pool a class member drafted by a club outside it is not draftable here.
    const inPool = pool && pool.mode !== "all" ? new Set(all.filter((p: any) => playerInLeaguePool(p, pool, moves)).map((p: any) => p.id as string)) : null;
    // A first-year player a team already holds (a free-agent add, an in-season MiLB pick) is not drafted again (DR1).
    const rostered = rosters ? await rosteredIds(h, rosters.leagueId, rosters.copies) : null;
    const classSet = new Set(classIds.filter((id) => (!inPool || inPool.has(id)) && !rostered?.has(id)));
    const rankedIds = bySort.filter((p: any) => classSet.has(p.id)).map((p: any) => p.id);
    // Class members with no consensus rank still belong to the pool.
    const rankedSet = new Set(rankedIds);
    classSet.forEach((id) => { if (!rankedSet.has(id)) rankedIds.push(id); });
    return { has: (id) => classSet.has(id), rankedIds, size: classSet.size };
  }

  const universe = new Set(bySort.map((p: any) => p.id as string));
  return { has: (id) => universe.has(id), rankedIds: bySort.map((p: any) => p.id), size: universe.size };
}
