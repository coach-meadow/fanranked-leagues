import { useEffect, useState } from "react";

/** Where a sideways scroller stands: wider than its box, scrolled off its start, more to see past its right edge. */
export interface ScrollEdges { over: boolean; left: boolean; right: boolean }

const NONE: ScrollEdges = { over: false, left: false, right: false };
/** Subpixel widths round, so a box within 2px of its content reads as fitting. */
const SLACK = 2;

export function scrollEdges(el: { scrollLeft: number; scrollWidth: number; clientWidth: number }): ScrollEdges {
  const over = el.scrollWidth > el.clientWidth + SLACK;
  return { over, left: over && el.scrollLeft > SLACK, right: over && el.scrollLeft + el.clientWidth < el.scrollWidth - SLACK };
}

/**
 * Follows a sideways scroller's edges through scrolls and through resizes of the box or its content (a wider
 * table, a narrower window). Pass the returned ref to the scrolling element.
 */
export function useScrollEdges<T extends HTMLElement>(): [(el: T | null) => void, ScrollEdges] {
  const [el, setEl] = useState<T | null>(null);
  const [edges, setEdges] = useState<ScrollEdges>(NONE);
  useEffect(() => {
    if (!el) return;
    const read = () => {
      const next = scrollEdges(el);
      setEdges((prev) => (prev.over === next.over && prev.left === next.left && prev.right === next.right ? prev : next));
    };
    read();
    el.addEventListener("scroll", read, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    if (ro) { ro.observe(el); for (const child of Array.from(el.children)) ro.observe(child); }
    return () => { el.removeEventListener("scroll", read); ro?.disconnect(); };
  }, [el]);
  return [setEl, el ? edges : NONE];
}
