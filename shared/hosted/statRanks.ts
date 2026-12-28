/**
 * Where players place by their stats alone, for a site that prices nobody: a rank among hitters or among pitchers and one
 * among everyone, with no dollars. Pure.
 */
import { isPitcherPosition, type LastSeasonPlayer } from "./lastSeasonRank";

export type StatRanks = Map<string, { rank: number; overallRank: number; kind: "H" | "P" }>;

/** The players with a line, placed in the order given. One who plays both ways places with the hitters. */
export function placesOf(order: readonly Pick<LastSeasonPlayer, "id" | "positions" | "bat" | "arm">[]): StatRanks {
  const out: StatRanks = new Map();
  const placed = { H: 0, P: 0 };
  for (const p of order) {
    if (!p.bat && !p.arm) continue;
    const kind = p.positions.length ? (p.positions.every(isPitcherPosition) ? "P" : "H") : p.bat ? "H" : "P";
    out.set(p.id, { rank: ++placed[kind], overallRank: out.size + 1, kind });
  }
  return out;
}
