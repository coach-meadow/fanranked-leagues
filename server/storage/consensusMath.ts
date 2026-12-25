/**
 * Consensus math for multi-source rank aggregation.
 *
 * The consensus value is a WINSORIZED mean: the single best and
 * single worst rank are clamped to their nearest neighbor before averaging.
 * Penalty ranks for missing a list stay severe by design (maxRank + 1, so a
 * 500-deep list punishes a miss with ~501) — but one extreme value alone can
 * no longer define a player. Two or more bad signals still sink him, because
 * only ONE value gets clamped per side.
 *
 * A missing-list charge counts only when it is worse than the player's own
 * standing on the lists that rank him: a
 * penalty can hurt a player but never help him.
 *
 * Ties between winsorized means break on the plain median of the same ranks
 * (lower median wins), then name — see assignUniqueRanks in
 * players.storage.ts. FRV never orders the consensus.
 *
 * The player page's per-source math over time (the live redraft median, the
 * weekly redraft history, the dynasty move pill, Board Moves) is
 * ./consensusHistory.ts.
 */
import type { SourceRanking } from "@shared/schema";
import { twoWayPartnerId } from "@shared/baseball/twoWayPlayers";
import { isSourceStale } from "@shared/constants/staleness";

/** The rows that vote in a mode's consensus. A stale list stays in a player's breakdown, shown gray, and counts for nothing. */
export const votingRankings = (rows: readonly SourceRanking[], mode: string, now: Date): SourceRanking[] =>
  rows.filter((r) => !isSourceStale(r.source.lastChangedAt, now, mode));

/** Winsorized mean of ranks, rounded for display. Undefined when empty.
 *  With fewer than 3 values there is nothing to clamp against, so it falls
 *  back to the plain mean. */
export function winsorizedAverage(ranks: number[]): number | undefined {
  if (ranks.length === 0) return undefined;
  if (ranks.length < 3) {
    return Math.round(ranks.reduce((a, b) => a + b, 0) / ranks.length);
  }
  const sorted = [...ranks].sort((a, b) => a - b);
  sorted[0] = sorted[1];
  sorted[sorted.length - 1] = sorted[sorted.length - 2];
  return Math.round(sorted.reduce((a, b) => a + b, 0) / sorted.length);
}

/**
 * Bump when the consensus math changes what a board holds for the same inputs.
 * It is part of every board's change stamp (poolStamp in players.storage.ts),
 * so a saved board built under the old rule is rebuilt on the first read after
 * the deploy instead of being served until a scrape lands.
 *
 * 3: a redraft position board ranks a player on half its lists (redraftListsNeeded).
 * 4: a redraft position board ranks a player on a third of its lists (positionListsNeeded).
 * 5: a two-way record no dynasty list ranks takes its dynasty value from the published staff board, else the redraft
 *    lists (twoWayDynastyVoice).
 */
export const CONSENSUS_RULE_VERSION = 5;

/**
 * The missing-list charges that count for a player.
 *
 * A player a list leaves off is charged that list's last rank + 1. On a deep
 * list that is the severe penalty it is meant to be (501 for missing a top
 * 500). But the charge was applied to everyone, so a player whose real ranks
 * run 350 to 430 was handed a 102 by a top 100 that was never going to list
 * him, and it LIFTED him (335 shown, 382 on his real ranks alone). A short
 * list says nothing about a player ranked deeper than it goes.
 *
 * So a charge counts only when it is worse than the player's own standing: the
 * winsorized mean of the ranks he really holds. A star left off a deep list is
 * charged in full, nothing is capped, and two or more counted misses still
 * sink a player. A charge at or better than his standing is dropped.
 *
 * A player with no real rank (dropped by every list that had him) is known
 * only to sit below all of them, so the deepest charge alone counts. Counting
 * the shallow ones too would average him above players the deep lists still
 * rank.
 */
export function chargesThatCount(realRanks: readonly number[], charges: readonly number[]): number[] {
  const standing = winsorizedAverage([...realRanks]);
  if (standing === undefined) return charges.length ? [Math.max(...charges)] : [];
  return charges.filter((c) => c > standing);
}

/** The ranks a player's consensus value is the winsorized mean of: his real ranks, then the charges that count. */
export function consensusRanks(realRanks: readonly number[], charges: readonly number[]): number[] {
  return [...realRanks, ...chargesThatCount(realRanks, charges)];
}

// ── Two-way players ─────────────────────────────────────────────────────────
// A two-way player is two records (shared/baseball/twoWayPlayers.ts): a hitter and a pitcher. Most lists name him
// once, and that one row lands on one of the two records.

/**
 * Whether a list that leaves a player off is charged against him. Not for either record of a two-way player: a list
 * that names him once has ranked him, on the other record, so leaving this one off says nothing about him.
 */
export function chargedForMissingLists(playerId: string): boolean {
  return twoWayPartnerId(playerId) == null;
}

/**
 * Who sets a two-way record's dynasty value when no dynasty list ranks it. Every dynasty list names the player once,
 * on his other record, so this record would sit unranked, below every ranked player.
 *
 * - "staff": FanRanked's Staff Rankings board ranks this record on its published list, so its published rank is his value. The board still stays out of the consensus for everyone else.
 * - "redraft": the staff board does not rank him, so the redraft lists that rank this record on its own speak for
 *   it, on the same math (consensusRanks, winsorizedAverage), rather than leaving him at the bottom again.
 * - null: the dynasty lists decide as for anyone. A record a dynasty list ranks keeps its dynasty ranks, and a player
 *   no dynasty list ranks on either record stays unranked.
 */
export type TwoWayDynastyVoice = "staff" | "redraft";
export function twoWayDynastyVoice(
  playerId: string,
  dynastyListsRanking: (playerId: string) => number,
  publishedStaffRank: number | undefined,
): TwoWayDynastyVoice | null {
  const partner = twoWayPartnerId(playerId);
  if (partner == null || dynastyListsRanking(playerId) > 0 || dynastyListsRanking(partner) === 0) return null;
  return publishedStaffRank != null ? "staff" : "redraft";
}

/**
 * How many of the overall redraft board's lists must rank a player before the board ranks him: at least half of
 * the lists it counts. It keeps a player whom one or two lists carry from landing high on the board. A dynasty or
 * prospect board ranks a player on any list.
 */
export function redraftListsNeeded(listsCounted: number): number {
  return Math.ceil(listsCounted / 2);
}

/**
 * The same bar for a redraft position board, set lower: at least a third of the lists it counts.
 * Half left off players most lists simply do not reach at a position (a top prospect at shortstop on 4 of 10, a
 * starter back from injury on 5 of 11). A third still leaves off the player whom one or two outlets list at a
 * position he barely plays, and a player it lets on is charged for every list that left him out.
 */
export function positionListsNeeded(listsCounted: number): number {
  return Math.ceil(listsCounted / 3);
}

// ── Redraft position boards ─────────────────────────────────────────────────
// A position board (C, 1B, ... RP) is a consensus of position lists, one per expert. An expert who publishes a
// list for the position votes with it. An expert with only an overall redraft list votes with that list cut down
// to the position. Nobody votes twice: a published position list names the overall list it stands in for.

/** One ranked row of a list. */
export interface ListRank { playerId: string; rank: number }

/**
 * An overall list cut down to one position: the players the position's board takes, in the list's order, numbered
 * 1..n. So a top 300 that holds 22 catchers becomes a 22-deep catcher list, and a catcher it leaves out is charged
 * 23, exactly as a published top 22 would charge him.
 */
export function derivePositionList(overall: readonly ListRank[], plays: (playerId: string) => boolean): ListRank[] {
  const kept = overall.filter((e) => plays(e.playerId)).sort((a, b) => a.rank - b.rank);
  return kept.map((e, i) => ({ playerId: e.playerId, rank: i + 1 }));
}

/** What a published position list's scraper_config says: the overall list by the same expert, by source name. */
export function overallListReplacedBy(scraperConfig: string | null | undefined): string | null {
  if (!scraperConfig) return null;
  try {
    const name = (JSON.parse(scraperConfig) as { replacesOverall?: unknown }).replacesOverall;
    return typeof name === "string" && name.trim() ? name.trim() : null;
  } catch {
    return null;
  }
}

/**
 * The overall redraft sources that vote on a position board by a cut of their list: every source counted in the
 * overall redraft consensus, less those whose expert has a published list counted for this position.
 * `overall` and `published` are the sources already found to count (active, not held out, not stale) for the
 * overall board and for the position's mode.
 */
export function derivedListSources<T extends { name: string }>(
  overall: readonly T[],
  published: readonly { scraperConfig?: string | null }[],
): T[] {
  const replaced = new Set(published.map((s) => overallListReplacedBy(s.scraperConfig)).filter((n): n is string => n != null));
  return overall.filter((s) => !replaced.has(s.name));
}

/** What says whether a source's list counts on a board. */
export interface BoardListSource {
  name: string;
  scraperConfig?: string | null;
  modesSupported: readonly string[] | unknown;
  lastChangedAt?: Date | string | null;
  excludeFromConsensus?: boolean | null;
  isDraft?: boolean | null;
}

/**
 * A redraft position board's lists, from the active sources: the lists published for the position that count
 * right now (not held out, not a draft, not stale), and the overall redraft sources that vote by a cut of their
 * list (derivedListSources). The board build and the public source list both read it, so the lists a board is
 * built from are the lists its page credits.
 */
export function positionBoardLists<T extends BoardListSource>(
  sources: readonly T[],
  mode: string,
  now: Date = new Date(),
): { published: T[]; cut: T[] } {
  const counts = (s: T, m: string) =>
    !s.excludeFromConsensus && !s.isDraft && (s.modesSupported as string[]).includes(m) && !isSourceStale(s.lastChangedAt, now, m);
  const published = sources.filter((s) => counts(s, mode));
  return { published, cut: derivedListSources(sources.filter((s) => counts(s, "season_long")), published) };
}

/** Plain median (average of middle two when even), unrounded so it keeps
 *  resolution as a tiebreaker. Undefined when empty. */
export function medianOf(ranks: number[]): number | undefined {
  if (ranks.length === 0) return undefined;
  const sorted = [...ranks].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
