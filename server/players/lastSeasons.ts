/**
 * Last 3 Years, the live draft room's third stats source: every player's last three completed MLB regular seasons, combined into one line per side in ledger
 * keys. Real past stats only; no projection feeds it.
 *
 * Built on the season source's own reads: each season's ungated value lines from getActualLines ("display": every
 * player with a line, however short, so a part-time season still counts toward his three), in that module's cache,
 * and the combining rule in shared/hosted/ledgerLines.ts (combinedSeasonLedger: counting stats summed, rates left
 * to derive from the summed parts).
 */
import { combinedSeasonLedger, type CombinedLedger } from "@shared/hosted/ledgerLines";
import { getActualLines } from "./actualLines";

/** How many completed seasons the source covers. */
export const LAST_SEASONS_COUNT = 3;

export interface LastSeasonsPayload extends CombinedLedger {
  /** The seasons asked for that have any line, oldest first. */
  seasons: number[];
}

/** The combined lines for these seasons (recentCompletedMlbSeasons). A season with no lines yet adds nothing. */
export async function getLastSeasonsLedger(seasons: readonly number[]): Promise<LastSeasonsPayload> {
  const reads = await Promise.all(seasons.map((s) => getActualLines(s, "display")));
  const had = seasons.filter((_, i) => reads[i].hitters.length + reads[i].pitchers.length > 0);
  return { seasons: had, ...combinedSeasonLedger(reads) };
}
