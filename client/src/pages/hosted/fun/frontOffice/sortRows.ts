/** A list sorted by one column, moved from foParts (which re-exports it) so the phone screens sort with the same rule. */
export function sortRows<T>(rows: readonly T[], get: (r: T) => number | string | null | undefined, dir: 1 | -1): T[] {
  return [...rows].sort((a, b) => {
    const x = get(a), y = get(b);
    if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
    if (typeof x === "string" || typeof y === "string") return String(x).localeCompare(String(y)) * -dir;
    return (x - y) * dir;
  });
}

/** A team picker's order: the reader's team first, then the rest as the server sent them.
 */
export const mineFirst = <T extends { mine: boolean }>(teams: readonly T[]): T[] => [...teams.filter((t) => t.mine), ...teams.filter((t) => !t.mine)];
