/**
 * The Players screen's stat line grid: the rank pinned on the left (40px),
 * then the lead cell (H/AB, IP or a prospect's level, 60px), every category the league scores, and the value pinned on
 * the right (56px). A rate stat (AVG, ERA, WHIP) is 48px; a counting stat is at least 40px and grows to fill the line
 * when every stat fits, so the cells give no width of their own and every row and the head size the same. A head
 * wider than its track (a league's own category, "Runs Plus RBI") sets that track's least width, so it never runs
 * into the next head. Past the
 * screen's width the middle scrolls sideways, one scroll for the head and every row. Layout only: which stats show is
 * the server's (the board's slotCats, through lineCats).
 */
import { isRateStat } from "@shared/hosted/playersFilters";

const RANK = "40px";
const LEAD = "60px";
const RATE = "48px";
const COUNT = "minmax(40px,1fr)";
const VALUE = "56px";

/** The grid-template-columns for the rank, a lead cell, these stat keys and the value; `minPx` is a head's least width. */
export function playersGrid(statKeys: readonly string[], minPx: Readonly<Record<string, number>> = {}): string {
  const track = (k: string) => {
    const min = Math.ceil(minPx[k] ?? 0);
    if (isRateStat(k)) return min > 48 ? `${min}px` : RATE;
    return min > 40 ? `minmax(${min}px,1fr)` : COUNT;
  };
  return [RANK, LEAD, ...statKeys.map(track), VALUE].join(" ");
}
