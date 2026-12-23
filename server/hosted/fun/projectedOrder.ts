/**
 * Best available by projected points: a Playoff Draft points league ranks its players by projected
 * playoff points in the room, so the autopick and the automated draft take the best available in the same order when
 * the queue is empty. A player on the injured list projects to zero, as the room shows him. A public Best Ball 40 room
 * ranks by Frank's projected season points under its scoring (roomBoard.ts), and its board lists
 * the same order. Players with no projection follow in the pool's own (consensus) order. A Football Playoff Draft
 * takes Frank's playoff board order (fb/draftBoard.ts). Roto leagues and the other kinds keep the pool's order.
 */
import { sql } from "drizzle-orm";
import type { HostedDb } from "../core/db";
import { addOnGame } from "../addOnGames";
import { isPublicRoom } from "@shared/hosted/publicRooms";
import { roomProjectedPoints } from "../roomBoard";
import { isFootballKind } from "@shared/hosted/funRules";
import { outsideGame } from "../outsideGame";

/** Projected points first, highest to lowest; ties and unprojected players keep their place in `ids`. Pure. */
export function orderByProjection(ids: string[], points: Map<string, number>): string[] {
  const pos = new Map(ids.map((id, i) => [id, i]));
  const projected = ids.filter((id) => points.has(id));
  const rest = ids.filter((id) => !points.has(id));
  projected.sort((a, b) => points.get(b)! - points.get(a)! || pos.get(a)! - pos.get(b)!);
  return [...projected, ...rest];
}

const TTL_MS = 10 * 60_000;
const cache = new Map<string, { at: number; promise: Promise<string[]> }>();

const rowsOf = (r: any): any[] => r?.rows ?? r ?? [];

async function load(db: HostedDb, leagueId: string, ids: string[]): Promise<string[]> {
  const lr = rowsOf(await (db as any).execute(sql`select kind, settings, season_year from hosted_leagues where id = ${leagueId}`));
  // A Football Playoff Draft takes the latest Field snapshot's order, Out and Doubtful players last (spec 5.5, D3b).
  if (lr.length && isFootballKind(lr[0].kind)) return outsideGame().autopickOrder({ id: leagueId, seasonYear: Number(lr[0].season_year), settings: lr[0].settings }, ids);
  if (lr.length && isPublicRoom(lr[0].settings)) return orderByProjection(ids, await roomProjectedPoints({ seasonYear: Number(lr[0].season_year), settings: lr[0].settings }, ids));
  return await addOnGame(lr[0]?.kind)?.autopickOrder?.(db, { id: leagueId, settings: lr[0].settings }, ids) ?? ids;
}

/** The pool's ranked ids in projected-points order for a Playoff Draft points league or a room; else unchanged. Never throws. */
export function projectedRankedIds(db: HostedDb, leagueId: string | null | undefined, ids: string[]): Promise<string[]> {
  if (!leagueId || ids.length === 0) return Promise.resolve(ids);
  const key = `${leagueId}|${ids.length}|${ids[0]}|${ids[ids.length - 1]}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.promise;
  const promise = load(db, leagueId, ids).catch((e) => { console.warn("[projected-order]", e?.message ?? e); cache.delete(key); return ids; });
  cache.set(key, { at: Date.now(), promise });
  return promise;
}

/**
 * The order a draft room's board lists the pool in: a room's Frank-priced order, the same one its autopick takes
 * (F4b). Every other draft lists the pool's own order.
 */
export function boardRankedIds(db: HostedDb, league: { id: string; settings: any }, ids: string[]): Promise<string[]> {
  return isPublicRoom(league.settings) ? projectedRankedIds(db, league.id, ids) : Promise.resolve(ids);
}
