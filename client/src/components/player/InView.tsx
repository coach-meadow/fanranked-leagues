/**
 * Mount `children` only once the slot scrolls near the viewport, holding a
 * fixed-height placeholder until then (and while a lazy chunk loads) so the
 * page never shifts. Pair with React.lazy for heavy chart code: the chart
 * chunk is not requested until a visitor can actually see the chart.
 */
import { Suspense, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

export function InView({
  height,
  children,
  rootMargin = "200px",
}: {
  /** Placeholder height in px; match the chart's rendered height. */
  height: number;
  children: ReactNode;
  /** How far outside the viewport to start loading. */
  rootMargin?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // No IntersectionObserver (old browsers, tests): render straight away.
  const [shown, setShown] = useState(() => typeof IntersectionObserver === "undefined");

  useEffect(() => {
    if (shown) return;
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { rootMargin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shown, rootMargin]);

  const placeholder = <div style={{ height }} aria-hidden="true" />;
  return (
    <div ref={ref} style={{ minHeight: height }}>
      {shown ? <Suspense fallback={placeholder}>{children}</Suspense> : placeholder}
    </div>
  );
}

/**
 * True once the element has come within `rootMargin` of the viewport, and
 * true from then on. Straight away where there is no IntersectionObserver
 * (old browsers, tests).
 */
export function useNearViewport<T extends Element>(rootMargin = "600px"): [RefObject<T>, boolean] {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (near) return;
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near, rootMargin]);
  return [ref, near];
}

/**
 * Mount `children` (and so start their requests) only once the slot scrolls
 * near the viewport. Until then it holds `height`, a rough guess, so the page
 * below keeps its place; once mounted the slot takes the children's own
 * height. Use this for a card whose height depends on its data or that may
 * render nothing; InView keeps the reserved height, which suits a chart of a
 * known size.
 */
export function Deferred({ height, children, rootMargin }: { height: number; children: ReactNode; rootMargin?: string }) {
  const [ref, near] = useNearViewport<HTMLDivElement>(rootMargin);
  return (
    <div ref={ref} style={near ? undefined : { minHeight: height }} data-deferred={near ? undefined : ""}>
      {near ? children : null}
    </div>
  );
}
