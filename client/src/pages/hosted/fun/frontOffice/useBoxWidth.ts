/** A box's width as drawn, so a chart fills it and its words keep their size; `first` until it is measured, never under `least`. */
import { useEffect, useRef, useState, type RefObject } from "react";

export function useBoxWidth(first: number, least = 200): [RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(first);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => { const n = Math.floor(e.contentRect.width); if (n > 0) setW(Math.max(least, n)); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [least]);
  return [ref, w];
}
