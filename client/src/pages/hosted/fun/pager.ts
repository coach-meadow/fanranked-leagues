/**
 * Page math for the players board: fifty rows a page, the way
 * the Yahoo player table pages instead of growing as you scroll. Pure so the
 * numbers test without a DOM.
 */
import { pageSlice as sharedPageSlice, type PageSlice } from "@shared/pageSlice";

export const PAGE_SIZE = 50;

export type { PageSlice } from "@shared/pageSlice";

/** Clamp a requested page into range and return the row window it covers (start inclusive, end exclusive). The math
 *  lives in shared/pageSlice; this keeps the board's fifty-a-page default. */
export function pageSlice(total: number, page: number, size = PAGE_SIZE): PageSlice { return sharedPageSlice(total, page, size); }

/** The page numbers a pager shows: first, last, and a window round the current page; null marks a gap. */
export function pageLinks(page: number, pages: number, span = 2): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const out: (number | null)[] = [1];
  const lo = Math.max(2, page - span), hi = Math.min(pages - 1, page + span);
  if (lo > 2) out.push(null);
  for (let i = lo; i <= hi; i++) out.push(i);
  if (hi < pages - 1) out.push(null);
  out.push(pages);
  return out;
}
