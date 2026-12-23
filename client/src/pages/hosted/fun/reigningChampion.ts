/**
 * The reigning champion's gold ring. The league meta names the champion's team (server rollover.ts reigningChampionId); FunLeague
 * provides it, and the team Avatar rings that team wherever it is passed the team's id.
 */
import { createContext, useContext } from "react";

export const ReigningChampionContext = createContext<string | null>(null);

/** The reigning champion's franchise id, or null outside a league or when the league has none. */
export const useReigningChampion = (): string | null => useContext(ReigningChampionContext);

/** The gold of the League History podium's champion ring (PastSeasonHome), one place for both. */
export const CHAMPION_RING_COLOR = "ring-[#e8c547]";

/** The ring classes for a team circle of `size` px: the gold ring when `teamId` is the reigning champion, else "". */
export function useChampionRing(teamId: string | null | undefined, size: number): string {
  const champion = useReigningChampion();
  return !!teamId && teamId === champion ? `${size >= 36 ? "ring-[3px]" : "ring-2"} ${CHAMPION_RING_COLOR}` : "";
}
