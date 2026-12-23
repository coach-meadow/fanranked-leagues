/**
 * One small popover for the desktop Players toolbar: the filter menus, More Filters and
 * the Columns menu. A click outside or Esc closes it, and focus goes back to the button that opened it.
 * The open panel stays inside the window: on a tablet the toolbar wraps, so a button can sit
 * near either edge, and a panel anchored to it slides sideways just enough to keep EDGE px from the edge.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/** The least gap between an open panel and the window's left or right edge. */
const EDGE = 16;

/** How far a panel spanning left..right must slide to sit inside a window `width` wide; its left edge wins when it cannot fit. */
export function panelShift(left: number, right: number, width: number): number {
  const over = Math.max(0, right - (width - EDGE));
  return left - over < EDGE ? EDGE - left : over > 0 ? -over : 0;
}

export function usePopover() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const close = useCallback((refocus = true) => {
    setOpen(false);
    if (refocus) requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || triggerRef.current?.contains(t)) return;
      close(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(true); } };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    // Focus the first control inside so a keyboard user lands in the panel.
    requestAnimationFrame(() => {
      const first = panelRef.current?.querySelector<HTMLElement>("[data-autofocus]");
      (first ?? panelRef.current)?.focus();
    });
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open, close]);
  const fit = useCallback(() => {
    const el = panelRef.current;
    if (!el) return;
    el.style.translate = "";
    const r = el.getBoundingClientRect();
    const dx = Math.round(panelShift(r.left, r.right, window.innerWidth));
    el.style.translate = dx ? `${dx}px 0` : "";
  }, []);
  // After every render while open: the caller may move the panel (More Filters picks a side) or change its width.
  useLayoutEffect(() => { if (open) fit(); });
  useEffect(() => {
    if (!open) return;
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [open, fit]);
  return { open, setOpen, toggle: () => setOpen((v) => !v), close, triggerRef, panelRef };
}
