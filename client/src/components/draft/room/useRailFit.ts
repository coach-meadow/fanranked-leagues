import { useEffect, type RefObject } from "react";

/** The gap between the room's sticky header and the stuck rail: the boards' 20px under the status band. */
export const RAIL_GAP = 20;
/** The rail never gets shorter than this, so My Team and the chat composer both stay usable in a short window. */
export const RAIL_MIN = 420;

/**
 * Sizes the season room's rail and its phone Chat tab to the viewport (boards Main, YourTurn and PhoneChat: the chat
 * composer sits on the bottom edge). Writes CSS variables on the element, never React state, so the room does not
 * re-render as the page scrolls:
 *
 * - `--rail-head`: the room's sticky header height (`head`), for the rail's sticky `top`.
 * - `--rail-top`: where the element's top edge is, for its height (`calc(100vh - var(--rail-top))`).
 *
 * "sticky" (the desktop rail): the top edge in the viewport now, never above the stuck position (the grid's end
 * pushing the rail up must not grow it, or the page would grow with it), and low enough to leave RAIL_MIN.
 * "page" (the phone Chat tab): the top edge on the page, so scrolling never resizes it.
 *
 * Re-measured on scroll and resize (once a frame) and whenever the header or the page changes size.
 */
export function useRailFit(ref: RefObject<HTMLElement | null>, head: RefObject<HTMLElement | null> | null, mode: "sticky" | "page" | null): void {
  useEffect(() => {
    const el = ref.current;
    if (!mode || !el || typeof window === "undefined") return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const headH = head?.current?.offsetHeight ?? 0;
      el.style.setProperty("--rail-head", `${headH}px`);
      const top = el.getBoundingClientRect().top;
      const at = mode === "sticky"
        ? Math.min(Math.max(top, headH + RAIL_GAP), Math.max(headH + RAIL_GAP, window.innerHeight - RAIL_MIN))
        : Math.max(0, top + window.scrollY);
      el.style.setProperty("--rail-top", `${Math.round(at)}px`);
    };
    const queue = () => { if (!frame) frame = requestAnimationFrame(measure); };
    measure();
    if (mode === "sticky") window.addEventListener("scroll", queue, { passive: true });
    window.addEventListener("resize", queue);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(queue);
    if (ro) {
      if (head?.current) ro.observe(head.current);
      ro.observe(document.body);
    }
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", queue);
      window.removeEventListener("resize", queue);
      ro?.disconnect();
    };
  }, [ref, head, mode]);
}
