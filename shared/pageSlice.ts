/**
 * Page math, pure (League History parts, Oct 14 2026): which rows a 1-based page covers. It moved here from the
 * client's pager.ts so the server's moves pages and the client's boards share one clamp rule; the body is unchanged.
 */

export interface PageSlice { page: number; pages: number; start: number; end: number; total: number }

/** Clamp a 1-based page into range and return the row window (start inclusive, end exclusive). */
export function pageSlice(total: number, page: number, size: number): PageSlice {
  const pages = Math.max(1, Math.ceil(Math.max(0, total) / size));
  const p = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  const start = total === 0 ? 0 : (p - 1) * size;
  return { page: p, pages, start, end: Math.min(total, start + size), total };
}
