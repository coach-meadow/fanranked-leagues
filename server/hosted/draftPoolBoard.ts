/**
 * The draft room's available players on the draft's whole board, for every draft but a Football Playoff Draft (whose
 * pool is fbRoomPool's): the rows GET /api/hosted/drafts/:id/pool sends (hosted.routes.ts), before its MLB Only scope.
 * Moved out of that route unchanged so the app's paged pool (server/mobile/appDraft.ts) reads the same rows.
 *
 * Copies of each player: a player leaves this team's board once it has him or every copy is held. A
 * room lists its Frank-priced order, the one its autopick takes (F4b); every other draft the pool's own. Each row carries
 * its place on the whole board (draftPoolRows), IL and prospect tags, the market's ADP where the draft reads it, ages
 * in season leagues, and a commissioner's position override.
 */
import { withOverridePositions } from "../../shared/hosted/commishOverrides";
import { isSeasonKind } from "../../shared/hosted/funRules";
import { resolveCopies, unavailableIds } from "../../shared/hosted/playerPool";
import { marketAdpForDraft } from "../baseball/adpService";
import { getPlayersWithRankings } from "../storage/players.storage";
import type { HostedDb } from "./core/db";
import { draftPoolRows, type PoolRow } from "./draftPoolRows";
import { draftPoolTags, type DraftPoolTag } from "./draftPoolTags";
import { boardRankedIds } from "./fun/projectedOrder";
import { playerRowsFor } from "./transactions";
import { withLeagueOutfield } from "./eligibility";
import type { DraftPool } from "./pool";
import { rosteredOwnersOf } from "./rows";

export interface DraftPoolBoardInput {
  league: { id: string; kind?: string | null; leagueType?: string | null; seasonYear: number; settings: any };
  draft: { type?: string | null };
  /** The viewer's team, for copies: a team never sees a player it already has. */
  mineId: string | null;
  pool: DraftPool;
  /** The draft's picks so far. */
  taken: { playerId: string; franchiseId: string }[];
}

export interface DraftPoolBoard {
  rows: (PoolRow & { posOverride?: boolean })[];
  /** Players off this team's board: drafted, or held in every copy. */
  takenSet: Set<string>;
  tags: Map<string, DraftPoolTag>;
  pickedRanks: Record<string, number>;
  pickedAges: Record<string, number>;
  /** Drafted players' market ADP, where the draft reads ADP (draftPoolRows). */
  pickedAdp: Record<string, number>;
}

/** `extras`: a format's own column per available player (Long Ball distance, the Playoff Draft's next series); the route's funPoolExtras. */
export async function draftPoolBoard(db: HostedDb, x: DraftPoolBoardInput, extras: (league: DraftPoolBoardInput["league"], ids: string[]) => Promise<Map<string, unknown>>): Promise<DraftPoolBoard> {
  const { league, draft, mineId, pool, taken } = x;
  const copies = resolveCopies(league.settings);
  const held: { playerId: string; franchiseId: string }[] = copies > 1 ? await rosteredOwnersOf(db, league.id) : [];
  const takenSet = copies > 1 ? new Set(unavailableIds([...taken, ...held], mineId, copies)) : new Set(taken.map((t) => t.playerId));
  const board = await boardRankedIds(db, league, pool.rankedIds);
  const availableIds = board.filter((id) => !takenSet.has(id));
  // Hydrate with names/teams/positions + FanRanked rank for the room UI
  // (FR-FRK-1). getPlayersWithRankings is 5-min cached, so this is cheap.
  const all = await getPlayersWithRankings("dynasty");
  const byId = new Map(all.map((p: any) => [p.id, p]));
  // IL and prospect tags: still draftable, just denoted. The drafted players ride along so
  // the board and recent picks can wear the same tags.
  // The market's ADP, where the draft shows it (marketAdpForDraft): the ADP column and Best Value. The room loads without it.
  const [extra, tags, adp] = await Promise.all([
    extras(league, availableIds),
    draftPoolTags(db, [...availableIds, ...taken.map((t) => t.playerId)]).catch((e) => { console.warn("[hosted] draft pool tags:", e?.message ?? e); return new Map<string, DraftPoolTag>(); }),
    marketAdpForDraft(league, draft).catch((e) => { console.warn("[hosted] draft pool ADP:", e?.message ?? e); return null; }),
  ]);
  // Ranks on the whole board, so they hold still as players are drafted (draftPoolRows); ages for season leagues.
  const { rows: poolRows, pickedRanks, pickedAges, pickedAdp } = draftPoolRows(board, takenSet, byId as Map<string, any>, tags, extra, { withAge: isSeasonKind(league.kind), adp });
  // A league with LF / CF / RF spots lists each player's earned LF, CF and RF (withLeagueOutfield), then the overrides.
  const rows = withOverridePositions(await withLeagueOutfield(db, league, poolRows, (r) => r.id), league.settings, (r) => r.id);
  return { rows, takenSet, tags, pickedRanks, pickedAges, pickedAdp };
}

/** A player already on a team in the league, off the draft's board: the room's Show All Players lists him, dimmed. */
export interface RosteredBoardRow {
  id: string; name: string; team: string | null; positions: string[]; club?: string | null; age?: number | null;
  /** His place among the board's players by the dynasty consensus: between two board ranks (4.5 sits after rank 4). */
  rank: number | null;
  franchiseId: string;
}

/**
 * Pure: where a player off the board sits among it, by consensus rank. `boardConsensus` is each board player's
 * consensus rank in board order; the player sorts after every board player ranked at or above him, and before the
 * next one. Two of them between the same board players keep their consensus order. Null with no rank.
 */
export function placeAmongBoard(boardConsensus: readonly (number | null)[], consensus: number | null): number | null {
  if (consensus == null) return null;
  let after = 0;
  boardConsensus.forEach((c, i) => { if (c != null && c <= consensus) after = i + 1; });
  return after + 0.5 + Math.min(consensus, 4e6) / 1e7;
}

/**
 * The players already on a team in a season league that the draft's board leaves out, by the team that holds each:
 * a player the draft already took is the board's own (its picks); a player two teams hold (copies) lists once.
 */
export async function heldOffBoard(db: HostedDb, league: DraftPoolBoardInput["league"], pool: DraftPool, takenIds: ReadonlySet<string>): Promise<Map<string, string>> {
  const holder = new Map<string, string>();
  if (!isSeasonKind(league.kind)) return holder;
  const held: { playerId: string; franchiseId: string }[] = await rosteredOwnersOf(db, league.id);
  for (const h of held) if (!pool.has(h.playerId) && !takenIds.has(h.playerId) && !holder.has(h.playerId)) holder.set(h.playerId, h.franchiseId);
  return holder;
}

/**
 * The players already on a team in a season league that the draft's board leaves out, placed among the board by the dynasty consensus.
 */
export async function rosteredBoardRows(db: HostedDb, league: DraftPoolBoardInput["league"], pool: DraftPool, takenIds: ReadonlySet<string>): Promise<(RosteredBoardRow & { posOverride?: boolean })[]> {
  const holder = await heldOffBoard(db, league, pool, takenIds);
  if (!holder.size) return [];
  const [info, all, board] = await Promise.all([
    playerRowsFor(db, Array.from(holder.keys()), { club: true, age: true }),
    getPlayersWithRankings("dynasty"),
    boardRankedIds(db, league, pool.rankedIds),
  ]);
  const consensus = new Map<string, number | null>(all.map((p: any) => [p.id, p.consensusRank ?? null]));
  const boardConsensus = board.map((id) => consensus.get(id) ?? null);
  const out: RosteredBoardRow[] = [];
  for (const [id, franchiseId] of Array.from(holder)) {
    const p: any = info[id];
    if (!p) continue;
    out.push({ id, name: p.name ?? "", team: p.team ?? null, positions: p.positions ?? [], ...(p.club ? { club: p.club } : {}), ...(p.age != null ? { age: p.age } : {}), rank: placeAmongBoard(boardConsensus, consensus.get(id) ?? null), franchiseId });
  }
  // The league's LF / CF / RF and a commissioner's position override, as on the board's own rows (draftPoolBoard).
  return withOverridePositions(await withLeagueOutfield(db, league, out, (r) => r.id), league.settings, (r) => r.id);
}

/** The pool without its minor leaguers (MLB Only), keeping any the caller has queued. Pure. */
export function mlbScopeRows<T extends { id: unknown; prospect?: unknown }>(rows: T[], queued: Set<string>): { rows: T[]; hidden: number } {
  const kept = rows.filter((r) => !r.prospect || queued.has(String(r.id)));
  return { rows: kept, hidden: rows.length - kept.length };
}
