/** The League tab's Trade Block table: which column its rows are sorted by, and in what order. */
import type { DeskSort } from "./DesktopShell";

export interface BlockRow { id: string; fid: string; wants: string; note: string; p?: { name?: string | null; dollars?: number | null } | null }

/** A tap on a column's head: the column on show turns around; a new one starts high to low for dollars, else A to Z. */
export const nextBlockSort = (now: DeskSort, key: string): DeskSort =>
  now.key === key ? { key, dir: now.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "dollars" ? "desc" : "asc" };

/** The rows in the sorted column's order. A blank goes last either way, and equal rows keep the order they came in (best value first). */
export function sortBlockRows<R extends BlockRow>(rows: readonly R[], sort: DeskSort, teamName: (id: string) => string): R[] {
  const dir = sort.dir === "asc" ? 1 : -1;
  const value = (r: R): number | string | null =>
    sort.key === "dollars" ? r.p?.dollars ?? null : (sort.key === "team" ? teamName(r.fid) : sort.key === "wants" ? r.wants || r.note : r.p?.name ?? r.id) || null;
  return [...rows].sort((a, b) => {
    const x = value(a), y = value(b);
    if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
    return dir * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y)));
  });
}
