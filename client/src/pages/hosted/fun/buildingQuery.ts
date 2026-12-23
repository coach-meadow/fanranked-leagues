/**
 * Reads that can answer { building: true } while the server builds them (League History and the trade report;
 * history speed pass, Oct 13 2026). A building answer never replaces data already on screen: the old data stays,
 * marked `refreshing`, and the query polls until a real answer lands. The server marks an answer `refreshing`
 * itself when it serves its last build while a newer one runs.
 */
import { replaceEqualDeep, type Query } from "@tanstack/react-query";

export interface BuildingAnswer { building?: boolean; refreshing?: boolean }

export const BUILDING_POLL_MS = 4_000;

/** structuralSharing for a building read: keep what is on screen through a building answer. */
export function keepWhileBuilding(old: unknown, next: unknown): unknown {
  const o = old as BuildingAnswer | undefined, n = next as BuildingAnswer | undefined;
  if (n?.building && o && !o.building) return o.refreshing ? o : { ...o, refreshing: true };
  return replaceEqualDeep(old, next);
}

/** refetchInterval for a building read: poll while it builds or refreshes, and stop once a poll fails. */
export function pollWhileBuilding<T extends BuildingAnswer>(query: Query<T, any, any, any>): number | false {
  if (query.state.status === "error") return false;
  const d = query.state.data;
  return d?.building || d?.refreshing ? BUILDING_POLL_MS : false;
}

/** Whether to show a load error: only when nothing loaded is on screen to keep showing. */
export function showLoadError(q: { error: unknown; data?: BuildingAnswer }): boolean {
  return !!q.error && (!q.data || !!q.data.building);
}

/** The two options together, spread into useQuery. */
export const buildingQuery = { structuralSharing: keepWhileBuilding, refetchInterval: pollWhileBuilding } as const;
