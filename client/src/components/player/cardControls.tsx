/**
 * The player page cards' controls:
 *
 * - CardTabs: every row of view pills in a card becomes the site's underline tabs, the title font with a green bar
 *   that slides to the chosen one. The row scrolls sideways when it does not fit, with a fade on the right edge while
 *   there is more to see.
 * - CardInfo: a legend line or an explainer subtitle becomes a small (i) beside the card title. A mouse opens it by
 *   hovering, a keyboard by focus and Enter, a finger by tapping; tapping again or anywhere else closes it.
 * - NavySelect: a pair of choices in a card's title row (Dynasty / Redraft, At 1B / Overall, 2026 / 2025) becomes the
 *   navy dropdown the season pickers already use.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown, Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useScrollEdges } from "@/hooks/use-scroll-edges";
import { FOCUS } from "@/lib/focusRing";
import { cn } from "@/lib/utils";

/* ---- tabs ---- */

/** A layout effect in the browser; a plain effect where React renders to a string (tests), which has no layout. */
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export interface CardTabItem<T extends string> {
  key: T;
  label: string;
}

/**
 * `bleed` (default) runs the row to the edges of a PageCard (its px-3.5 padding); pass false inside a card that has
 * no side padding of its own.
 */
export function CardTabs<T extends string>({
  items,
  active,
  onChange,
  label,
  bleed = true,
  className,
  testId,
}: {
  items: readonly CardTabItem<T>[];
  active: T;
  onChange: (key: T) => void;
  /** Names the row for a screen reader ("Batting views"). */
  label: string;
  bleed?: boolean;
  className?: string;
  testId?: string;
}) {
  const [edgeRef, edges] = useScrollEdges<HTMLDivElement>();
  const rowRef = useRef<HTMLDivElement | null>(null);
  const setRow = useCallback(
    (el: HTMLDivElement | null) => {
      rowRef.current = el;
      edgeRef(el);
    },
    [edgeRef],
  );
  const [bar, setBar] = useState<{ left: number; width: number } | null>(null);

  // The bar sits under the chosen tab; measured, since the words differ in width. Fonts arriving late or the card
  // changing width move the tabs, so a resize measures again.
  const measure = useCallback(() => {
    const btn = rowRef.current?.querySelector<HTMLButtonElement>(`[data-tab-key="${CSS.escape(active)}"]`);
    if (!btn) return;
    setBar((prev) => (prev && prev.left === btn.offsetLeft && prev.width === btn.offsetWidth ? prev : { left: btn.offsetLeft, width: btn.offsetWidth }));
  }, [active]);
  useBrowserLayoutEffect(measure, [measure, items]);
  useEffect(() => {
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(row);
    document.fonts?.ready.then(measure).catch(() => {});
    return () => ro.disconnect();
  }, [measure]);

  // A chosen tab past the row's edge scrolls into view, without moving the page.
  useEffect(() => {
    const row = rowRef.current;
    const btn = row?.querySelector<HTMLButtonElement>(`[data-tab-key="${CSS.escape(active)}"]`);
    if (!row || !btn) return;
    if (btn.offsetLeft < row.scrollLeft || btn.offsetLeft + btn.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollTo({ left: Math.max(0, btn.offsetLeft - 24), behavior: "smooth" });
    }
  }, [active]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const at = items.findIndex((it) => it.key === active);
    const next = items[(at + (e.key === "ArrowRight" ? 1 : -1) + items.length) % items.length];
    e.preventDefault();
    onChange(next.key);
    rowRef.current?.querySelector<HTMLButtonElement>(`[data-tab-key="${CSS.escape(next.key)}"]`)?.focus();
  };

  return (
    <div className={cn("relative", bleed && "-mx-3.5", className)} data-testid={testId}>
      <div
        ref={setRow}
        role="tablist"
        aria-label={label}
        onKeyDown={onKey}
        className="relative flex overflow-x-auto overscroll-x-contain px-1 shadow-[inset_0_-1px_0_hsl(var(--border))] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {items.map((it) => {
          const on = it.key === active;
          return (
            <button
              key={it.key}
              type="button"
              role="tab"
              aria-selected={on}
              tabIndex={on ? 0 : -1}
              data-tab-key={it.key}
              data-testid={testId ? `${testId}-${it.key}` : undefined}
              onClick={() => onChange(it.key)}
              className={cn(
                "h-[46px] flex-none whitespace-nowrap px-3 pt-[3px] font-display text-[21px] leading-none tracking-[0.01em] transition-colors",
                FOCUS,
                on ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {it.label}
            </button>
          );
        })}
        {bar && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 h-[3px] bg-primary transition-[left,width] duration-200 motion-reduce:transition-none"
            style={{ left: bar.left, width: bar.width }}
          />
        )}
      </div>
      {edges.right && <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-[34px] bg-gradient-to-r from-transparent to-card" />}
    </div>
  );
}

/* ---- the (i) note ---- */

/** How long the note stays after the mouse leaves the (i), so it can travel onto the note itself. */
const HOVER_CLOSE_MS = 150;

export function CardInfo({ label, children, testId, className }: { label: string; children: ReactNode; testId?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  // Opened by a click or a tap, it stays until the next click; opened by hovering, it goes when the mouse leaves.
  const [pinned, setPinned] = useState(false);
  const closeTimer = useRef<number | undefined>(undefined);
  const cancelClose = () => window.clearTimeout(closeTimer.current);
  const hoverOpen = (pointerType: string) => {
    if (pointerType !== "mouse") return;
    cancelClose();
    setOpen(true);
  };
  const hoverClose = (pointerType: string) => {
    if (pointerType !== "mouse" || pinned) return;
    cancelClose();
    closeTimer.current = window.setTimeout(() => setOpen(false), HOVER_CLOSE_MS);
  };
  useEffect(() => cancelClose, []);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setOpen(false);
          setPinned(false);
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-expanded={open}
          data-no-touch-target=""
          data-testid={testId}
          onPointerEnter={(e) => hoverOpen(e.pointerType)}
          onPointerLeave={(e) => hoverClose(e.pointerType)}
          onClick={(e) => {
            e.preventDefault();
            cancelClose();
            if (open && !pinned) {
              setPinned(true);
              return;
            }
            setOpen(!open);
            setPinned(!open);
          }}
          className={cn(
            "relative inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full align-middle transition-colors after:absolute after:-inset-2.5 after:content-['']",
            FOCUS,
            open ? "text-secondary dark:text-foreground" : "text-muted-foreground hover:text-secondary dark:hover:text-foreground",
            className,
          )}
        >
          <Info className="h-[15px] w-[15px]" strokeWidth={1.75} aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="bottom"
        collisionPadding={16}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onPointerEnter={(e) => e.pointerType === "mouse" && cancelClose()}
        onPointerLeave={(e) => hoverClose(e.pointerType)}
        className="w-[min(340px,calc(100vw-32px))] p-3 text-[12px] font-normal leading-[1.5] text-foreground"
        data-testid={testId ? `${testId}-note` : undefined}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

/* ---- the league's own columns (the player card) ---- */

/**
 * A column head that is one of the league's categories, on the player card's Stats, Game Log and Splits tabs: a green bar under it and the head in full ink. The player page never passes the league's columns, so it
 * draws none.
 */
export const LEAGUE_COL_MARK = "shadow-[inset_0_-3px_0_hsl(var(--primary))] !text-foreground";

/** The key for LEAGUE_COL_MARK: its green bar and the words League Category. */
export function LeagueCategoryKey({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-[5px] text-[11px] text-muted-foreground", className)} data-testid="league-category-key">
      <span className="block h-[3px] w-3.5 bg-primary" aria-hidden="true" />
      League Category
    </span>
  );
}

/* ---- the navy dropdown ---- */

export function NavySelect<T extends string>({
  options,
  value,
  onChange,
  label,
  testId,
}: {
  options: readonly { key: T; label: string; disabled?: boolean }[];
  value: T;
  onChange: (key: T) => void;
  /** Names the choice for a screen reader ("Season", "Board"). */
  label: string;
  testId?: string;
}) {
  return (
    <label className="relative inline-flex items-center">
      <span className="sr-only">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className={cn(
          "cursor-pointer appearance-none rounded-md border border-secondary bg-secondary py-1 pl-2.5 pr-7 text-[12px] font-bold text-white dark:border-primary dark:bg-primary dark:text-primary-foreground",
          FOCUS,
        )}
        data-testid={testId}
      >
        {options.map((o) => (
          <option key={o.key} value={o.key} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-white dark:text-primary-foreground" aria-hidden />
    </label>
  );
}

/* ---- the sideways table ---- */

/**
 * A table that scrolls sideways inside its card, running to the card's edges
 * (a PageCard's px-3.5), with a fade on the right edge while there is more to
 * see. The Batting tables, Every Split and the Game Log use it.
 */
export function SideScroll({ label, children, className, testId }: { label: string; children: ReactNode; className?: string; testId?: string }) {
  const [ref, edges] = useScrollEdges<HTMLDivElement>();
  return (
    <div className={cn("relative -mx-3.5", className)} data-testid={testId}>
      <div ref={ref} role="region" aria-label={label} tabIndex={edges.over ? 0 : undefined} className={cn("overflow-x-auto overscroll-x-contain", FOCUS)}>
        {children}
      </div>
      {edges.right && <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 z-[2] w-[30px] bg-gradient-to-r from-transparent to-card" />}
    </div>
  );
}
