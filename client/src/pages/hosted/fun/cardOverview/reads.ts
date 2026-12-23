/**
 * The Overview's own reads, each beside the card's profile and none of them part of it: the player page's
 * public reads, on the URLs (and so the cache entries) the player page uses. Each loads with the tab and fails on its
 * own; a failed read shows in its section and never blocks the card. In-my-leagues is the signed-in reader's own
 * (a reader with no session gets a 401, and the table keeps this league's row). One read is the league's: Frank's seven
 * seasons in this league's settings (`sevenYearUrl`, the card's /seven-year), as every league screen prices Frank.
 */
import { useQuery } from "@tanstack/react-query";
import { playerUrls } from "@/hooks/queries/players.keys";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import type { BoardHistory, PlayerInMyLeagues, PlayerPagePayload } from "@shared/baseball/playerPage";
import type { PlayerSevenYear } from "@shared/baseball/sevenYearSeasons";
import type { PlayerNewsItem } from "@shared/models/playerNews";
import type { ArticleHit } from "@shared/blog/articlePlayers";
import type { StatSeason } from "@shared/playerStatsCard";
import type { CardSevenYear, PlayerMarketAdp } from "@shared/hosted/cardOverview";
import type { SeasonBox } from "@shared/hosted/seasonBox";

const STALE = 5 * 60_000;
/** The player page's news read asks for twelve; the same URL shares its cache. */
const NEWS_LIMIT = 12;

export interface StatsRead { hittingSeasons?: StatSeason[]; pitchingSeasons?: StatSeason[] }
export interface PercentilesRead { hitting?: Record<string, Record<string, number>>; pitching?: Record<string, Record<string, number>> }

const useRead = <T,>(url: string, enabled = true) => useQuery<T>({ queryKey: [url], staleTime: STALE, enabled: HAS_PLAYER_PAGES && enabled, retry: false });

/** Every read the Overview draws from, for one player; the offseason view's own three only in the offseason. */
export function useOverviewReads(playerId: string, o: { offseason: boolean; sevenYearUrl: string; season: number }) {
  return {
    page: useRead<PlayerPagePayload>(playerUrls.page(playerId, "baseball")),
    boards: useRead<BoardHistory>(playerUrls.boardHistory(playerId, "dynasty")),
    stats: useRead<StatsRead>(playerUrls.stats(playerId)),
    percentiles: useRead<PercentilesRead>(playerUrls.statPercentiles(playerId)),
    news: useRead<{ items: PlayerNewsItem[] }>(playerUrls.news(playerId, NEWS_LIMIT)),
    articles: useRead<{ articles: ArticleHit[] }>(`/api/blog/by-player/${playerId}`),
    // The offseason view's tiles and tables only.
    // His season off the box score ledger: the season categories' values.
    box: useRead<SeasonBox>(playerUrls.seasonBox(playerId, o.season), o.offseason),
    seven: useRead<CardSevenYear>(o.sevenYearUrl, o.offseason),
    // Frank's public set, for his age under each season's bar only (never its dollars).
    ages: useRead<PlayerSevenYear>(playerUrls.sevenYear(playerId), o.offseason),
    adp: useRead<{ adp: PlayerMarketAdp | null }>(playerUrls.marketAdp(playerId), o.offseason),
    mine: useRead<PlayerInMyLeagues>(playerUrls.inMyLeagues(playerId), o.offseason),
  };
}
export type OverviewReads = ReturnType<typeof useOverviewReads>;
