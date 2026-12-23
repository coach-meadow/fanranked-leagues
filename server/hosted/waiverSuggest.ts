/**
 * Waiver suggestions (task B5): rank the free-agent pool against a roster's
 * actual holes. Pure — callers inject the ranked pool and roster, the route
 * wires it to getPlayersWithRankings + hosted_rosters. The moat move: no
 * host platform shows FanRanked staff ranks against YOUR open slots.
 */

export interface RankedFA {
  id: string;
  name: string;
  positions: string[];
  /** Staff-board order, 1 = best. */
  rank: number;
}

export interface RosteredPlayer {
  playerId: string;
  positions: string[];
}

export interface WaiverSuggestion {
  id: string;
  name: string;
  positions: string[];
  rank: number;
  reason: string;
  /** True when this player fills a slot the roster can't currently cover. */
  fillsHole: boolean;
}

const NON_POSITIONAL = new Set(["BN", "IL", "IR", "IL60", "IR60", "MiLB", "NA", "TAXI", "UTIL", "DH", "CI", "MI", "IF"]);

/** Positions where the roster has fewer eligible players than lineup slots. */
export function rosterHoles(roster: RosteredPlayer[], slots: Record<string, number>): Map<string, number> {
  const holes = new Map<string, number>();
  for (const [slot, count] of Object.entries(slots)) {
    if (NON_POSITIONAL.has(slot) || count <= 0) continue;
    const eligible = roster.filter((p) =>
      slot === "P"
        ? p.positions.includes("SP") || p.positions.includes("RP")
        : p.positions.includes(slot),
    ).length;
    if (eligible < count) holes.set(slot, count - eligible);
  }
  return holes;
}

export function suggestWaivers(
  pool: RankedFA[],
  roster: RosteredPlayer[],
  slots: Record<string, number>,
  limit = 10,
): WaiverSuggestion[] {
  const holes = rosterHoles(roster, slots);
  const scored = pool.map((fa) => {
    const fills = Array.from(holes.keys()).filter((slot) =>
      slot === "P"
        ? fa.positions.includes("SP") || fa.positions.includes("RP")
        : fa.positions.includes(slot),
    );
    // Staff rank is the base; filling a genuine hole beats ~40 rank spots.
    const score = fa.rank - (fills.length > 0 ? 40 : 0);
    const reason = fills.length > 0
      ? `Fills your open ${fills.join("/")} slot${fills.length > 1 ? "s" : ""}`
      : "Best player available";
    return { id: fa.id, name: fa.name, positions: fa.positions, rank: fa.rank, reason, fillsHole: fills.length > 0, score };
  });
  scored.sort((a, b) => a.score - b.score || a.rank - b.rank);
  return scored.slice(0, limit).map(({ score, ...s }) => { void score; return s; });
}
