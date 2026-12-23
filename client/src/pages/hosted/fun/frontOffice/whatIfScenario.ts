/**
 * The Front Office what-if's scenario as the Try It buttons build it (pure: which buttons are on, never a number). The
 * server prices it (POST front-office/what-if) and refuses what the league's rules do not allow.
 */
import type { FoScenario } from "@shared/hosted/frontOfficeTypes";

export const NO_CHANGES: FoScenario = {};

/** How many choices the scenario holds; none is today's books. (No extensions since the Nov 17 2026 rules: a what-if is cuts and targets.) */
export const changesIn = (s: FoScenario) => (s.cuts?.length ?? 0) + (s.targets?.length ?? 0);

/** The scenario with a cut switched on or off. */
export function toggleCut(s: FoScenario, playerId: string): FoScenario {
  const cuts = s.cuts ?? [];
  return { ...s, cuts: cuts.includes(playerId) ? cuts.filter((id) => id !== playerId) : [...cuts, playerId] };
}

/** The scenario with a free agent signed for `years`, or let go when that is the term already tried. */
export function toggleTarget(s: FoScenario, playerId: string, years: number): FoScenario {
  const had = (s.targets ?? []).find((t) => t.playerId === playerId);
  const rest = (s.targets ?? []).filter((t) => t.playerId !== playerId);
  return { ...s, targets: had?.years === years ? rest : [...rest, { playerId, years }] };
}

/**
 * A what-if's rows in the order the team's rows had before it. Rows the team did not have, the auction targets, follow in the order sent.
 */
export function steadyRows<T extends { playerId: string }>(before: readonly { playerId: string }[], rows: readonly T[]): T[] {
  const place = new Map(before.map((r, i) => [r.playerId, i]));
  const at = (r: T, i: number) => place.get(r.playerId) ?? before.length + i;
  return rows.map((r, i) => ({ r, k: at(r, i) })).sort((a, b) => a.k - b.k).map((x) => x.r);
}
