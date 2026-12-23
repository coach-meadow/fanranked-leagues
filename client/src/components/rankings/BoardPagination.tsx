import { ChevronLeft, ChevronRight } from "lucide-react";

/**
 * The page chips under a ranking board: "‹ Prev 1–50 51–100 … Next ›". Moved out of the staff board
 * (PublicRanking) and the three consensus boards, which each carried the same markup, so the 2027
 * Projections board could use it too.
 *
 * `phoneCompact`: phones get "‹ 1 2 … 15 ›" instead of every range
 * chip, and the range chips show from md up. Without it the range chips show at every width.
 *
 * `compact` (the draft room's per-section pagers, Nov 1 2026): "‹ 1 2 … 15 ›" at every width, for a list
 * with too many pages for a chip each.
 */
export function BoardPagination({
  page,
  pageCount,
  label,
  onPage,
  phoneCompact = false,
  compact = false,
}: {
  /** Current page, 1-based. */
  page: number;
  pageCount: number;
  /** A page's chip text, e.g. "1–50". */
  label: (p: number) => string;
  onPage: (p: number) => void;
  phoneCompact?: boolean;
  compact?: boolean;
}) {
  if (pageCount <= 1) return null;
  if (compact) return <PhonePages page={page} pageCount={pageCount} onPage={onPage} always />;
  const navBtn = "rounded border border-border px-2 py-1 text-xs font-medium text-muted-foreground hover:text-foreground disabled:opacity-40";
  const ranges = (
    <div
      className={`${phoneCompact ? "hidden" : "flex"} flex-wrap items-center justify-center gap-1.5 px-3 py-3${phoneCompact ? " md:flex" : ""}`}
      data-testid="board-pagination"
    >
      <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)} className={navBtn}>
        ‹ Prev
      </button>
      {Array.from({ length: pageCount }, (_, i) => i + 1).map((p) => (
        <button
          key={p}
          type="button"
          onClick={() => onPage(p)}
          className={`rounded border px-2 py-1 font-mono text-xs tabular-nums ${
            p === page
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border text-muted-foreground hover:text-foreground"
          }`}
        >
          {label(p)}
        </button>
      ))}
      <button type="button" disabled={page >= pageCount} onClick={() => onPage(page + 1)} className={navBtn}>
        Next ›
      </button>
    </div>
  );
  if (!phoneCompact) return ranges;
  return (
    <>
      {ranges}
      <PhonePages page={page} pageCount={pageCount} onPage={onPage} />
    </>
  );
}

/**
 * Phones: the first and last page always show; the current page (plus the next one near the start, the one
 * before near the end) fills the middle, with an ellipsis for each gap.
 */
function PhonePages({ page, pageCount, onPage, always = false }: { page: number; pageCount: number; onPage: (p: number) => void; always?: boolean }) {
  const set = new Set<number>([1, pageCount, page]);
  if (page <= 2) set.add(2);
  if (page >= pageCount - 1) set.add(pageCount - 1);
  const pages = Array.from(set).filter((p) => p >= 1 && p <= pageCount).sort((a, b) => a - b);
  const items: (number | "gap")[] = [];
  pages.forEach((p, i) => {
    if (i > 0 && p - pages[i - 1] > 1) items.push("gap");
    items.push(p);
  });
  const pageBtn = "min-w-8 shrink-0 whitespace-nowrap rounded border px-2.5 py-1.5 text-center text-xs font-medium tabular-nums";
  return (
    <nav aria-label="Board pages" className={`flex items-center justify-center gap-1.5 px-3 py-3${always ? "" : " md:hidden"}`} data-testid="board-pagination-phone">
      <button
        type="button"
        aria-label="Previous page"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
        className={`${pageBtn} border-border px-2 text-muted-foreground disabled:opacity-40`}
      >
        <ChevronLeft className="h-4 w-4" />
      </button>
      {items.map((p, i) =>
        p === "gap" ? (
          <span key={`gap${i}`} aria-hidden className="px-0.5 text-xs text-muted-foreground">…</span>
        ) : (
          <button
            key={p}
            type="button"
            aria-label={`Page ${p}`}
            aria-current={p === page ? "page" : undefined}
            onClick={() => onPage(p)}
            className={`${pageBtn} ${
              p === page
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border text-muted-foreground hover:text-foreground"
            }`}
          >
            {p}
          </button>
        ),
      )}
      <button
        type="button"
        aria-label="Next page"
        disabled={page >= pageCount}
        onClick={() => onPage(page + 1)}
        className={`${pageBtn} border-border px-2 text-muted-foreground disabled:opacity-40`}
      >
        <ChevronRight className="h-4 w-4" />
      </button>
    </nav>
  );
}
