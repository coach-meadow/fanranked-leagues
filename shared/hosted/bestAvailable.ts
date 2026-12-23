/**
 * Best Available: the League home card's free agents. The board's first page of free agents, then the
 * best of them by Player Value; a player with no value yet is left out. The desktop card shows five hitters and three
 * pitchers, the phone three and two, as does the iPhone app.
 */

/** Free agents read from the top of the board before the best by value are picked. */
export const BEST_AVAILABLE_POOL = 25;

export const BEST_AVAILABLE_COUNT = { desktop: { H: 5, P: 3 }, phone: { H: 3, P: 2 } } as const;

/** The best `n` by Player Value, highest first. */
export function bestByDollars<T extends { dollars?: number | string | null }>(players: readonly T[], n: number): T[] {
  return players.filter((x) => x.dollars != null).sort((a, b) => Number(b.dollars) - Number(a.dollars)).slice(0, n);
}
