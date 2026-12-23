/** A player's season rows as GET /api/players/:id/stats sends them, and the order the cards read them in. */
import type { StatSeason } from "@shared/playerStatsCard";

export interface PlayerStatsPayload {
  hittingSeasons?: StatSeason[];
  pitchingSeasons?: StatSeason[];
  hittingCareer?: StatSeason | null;
  pitchingCareer?: StatSeason | null;
}

export type Kind = "hitter" | "pitcher";

/** Newest season first. */
export function seasonsOf(stats: PlayerStatsPayload | undefined, kind: Kind): StatSeason[] {
  const rows = (kind === "pitcher" ? stats?.pitchingSeasons : stats?.hittingSeasons) ?? [];
  return [...rows].sort((a, b) => Number(b.season) - Number(a.season));
}
