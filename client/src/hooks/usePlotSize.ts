import { useEffect, useRef, useState } from "react";

/**
 * A chart's drawn size: the box's own, measured with a ResizeObserver, so a chart draws at its real pixels and its text
 * keeps its size at every window (860 by `minH` before it is measured, and in a static render). The box sets the size;
 * the drawing inside it must not (an absolutely placed svg), or the two grow each other.
 */
export function usePlotSize(minH: number): [React.RefObject<HTMLDivElement>, number, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 860, h: minH });
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const w = Math.round(el.clientWidth), h = Math.max(minH, Math.round(el.clientHeight));
      if (w > 200) setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [minH]);
  return [ref, size.w, size.h];
}
