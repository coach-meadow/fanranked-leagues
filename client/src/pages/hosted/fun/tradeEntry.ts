/**
 * Why this manager cannot start a trade now, or null (TRADE-1, TRADE-10): best ball, the viewer's own team lock, or the
 * trade window the trades list sends. Every entry that opens the trade builder reads it first. Its own module (moved
 * from TradesPanel.tsx, Dec 14 2026) so the Trade Block reads it without loading the trade flow's screens and styles.
 */
import { useQuery } from "@tanstack/react-query";
import { tradeEntryBlock } from "@shared/hosted/trades";
import { bestBallLeagueOn } from "@shared/hosted/bestBallLeague";

export function useTradeEntryBlock(leagueId: string, settings: any, franchiseId: string | null): string | null {
  const { data } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/trades`], enabled: !bestBallLeagueOn(settings) });
  return tradeEntryBlock({ settings, franchiseId, window: data?.window });
}
