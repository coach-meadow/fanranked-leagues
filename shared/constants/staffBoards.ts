/**
 * FanRanked's own boards (the staff's hand-ranked lists, scraperType "manual"). They live at their own pages and stay
 * out of the default consensus; a Pro member can add one to a custom consensus where a board below names it.
 */

/** The FanRanked Staff dynasty board (/rankings/source/staff-rankings). */
export const STAFF_DYNASTY_SLUG = "staff-rankings";

/** The staff board a Pro member may add to each consensus board. */
export const STAFF_CONSENSUS_BOARD_SLUGS: Readonly<Partial<Record<string, string>>> = {
  dynasty: STAFF_DYNASTY_SLUG,
};

/** A staff board's page, which is also its `url` in ranking_sources. */
export const staffBoardPath = (slug: string) => `/rankings/source/${slug}`;

/** The staff dynasty board's public page (the path the board's own URL redirects to). */
export const STAFF_DYNASTY_PAGE = "/dynasty-rankings";

/** The staff dynasty board opened at a player's row, his note in full (PublicRanking's `?player=` deep link). */
export const staffNotePath = (playerId: string) => `${STAFF_DYNASTY_PAGE}?player=${encodeURIComponent(playerId)}`;

/**
 * The staff board `mode`'s consensus can add, found in a source list (/api/sources): the live, published manual source
 * at that board's page. Undefined when the mode has none or it is not live.
 */
export function staffConsensusSource<
  T extends { url?: string | null; scraperType?: string | null; isActive?: boolean | null; isDraft?: boolean | null; modesSupported?: string[] | null },
>(sources: readonly T[], mode: string): T | undefined {
  const slug = STAFF_CONSENSUS_BOARD_SLUGS[mode];
  if (!slug) return undefined;
  const path = staffBoardPath(slug);
  return sources.find(
    (s) => s.url === path && s.scraperType === "manual" && !!s.isActive && !s.isDraft && (s.modesSupported ?? []).includes(mode),
  );
}

