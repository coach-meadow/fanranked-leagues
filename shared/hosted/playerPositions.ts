/**
 * How a player's positions read on a hosted league screen. One home for the rule, shared by the league app
 * (client AppShell re-exports these) and the TV draft board.
 */

/** Positions as shown on a player: DH is not one, unless it is all he has. */
export const posList = (positions: string[] | null | undefined): string[] => { const all = positions ?? []; const rest = all.filter((p) => String(p).toUpperCase() !== "DH"); return rest.length ? rest : all; };

/** The position a player is listed at first (a two-way player reads as his primary). */
export const primaryPos = (positions: string[] | null | undefined) => posList(positions)[0] ?? "UT";
