/**
 * Every ad unit off while a page is mounted, on a route that otherwise carries them: the Hosted Leagues on Phones views
 *, which
 * only an admin with the hosted phone switch on sees.
 *
 That hook rewrites the page classes on every route change and would drop the class, so
 * while a hold is up a MutationObserver puts it straight back. This file is imported only by lazy page code, never by
 * App.tsx, and imports nothing from the entry's modules, so the entry bundle does not grow by a byte. Holds are
 * counted, so two views at once share it.
 *
 * On the last release the class goes back to what the route had: present if it was there when the first hold began
 * and the route hook never took it away while held (an ad-free route such as /leagues/sample keeps it), absent
 * otherwise. On a route change React runs this release before the route hook's effect, which then sets the new
 * route's classes as always.
 */
import { useEffect } from "react";

export const AD_FREE_CLASS = "adthrive-disable-all";

/** What a hold needs from the page: the element carrying the class and a class watcher. */
export interface AdFreeEnv {
  body: { classList: { add(c: string): void; remove(c: string): void; contains(c: string): boolean } };
  /** Calls `fn` whenever the body's class attribute changes; returns the way to stop. */
  watch: (fn: () => void) => () => void;
}

/** A counter of holds over one page; `hold()` returns the release. Pure over `env`, so it is unit tested. */
export function adFreeHolds(env: AdFreeEnv): { hold: () => () => void; held: () => number } {
  let n = 0;
  let stop: (() => void) | null = null;
  // Whether the route wants the class by itself: it had it before the first hold, and the route hook has not removed it.
  let routeHad = false;
  const keep = () => {
    if (n > 0 && !env.body.classList.contains(AD_FREE_CLASS)) { routeHad = false; env.body.classList.add(AD_FREE_CLASS); }
  };
  return {
    held: () => n,
    hold: () => {
      n += 1;
      if (n === 1) { routeHad = env.body.classList.contains(AD_FREE_CLASS); keep(); stop = env.watch(keep); }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        n -= 1;
        if (n > 0) return;
        stop?.();
        stop = null;
        if (!routeHad) env.body.classList.remove(AD_FREE_CLASS);
      };
    },
  };
}

let holds: ReturnType<typeof adFreeHolds> | null = null;

function browserHolds(): ReturnType<typeof adFreeHolds> | null {
  if (typeof document === "undefined" || !document.body) return null;
  holds ??= adFreeHolds({
    body: document.body,
    watch: (fn) => {
      if (typeof MutationObserver === "undefined") return () => {};
      const mo = new MutationObserver(fn);
      mo.observe(document.body, { attributes: true, attributeFilter: ["class"] });
      return () => mo.disconnect();
    },
  });
  return holds;
}

/** No ad units while the calling page is mounted and `on` is true. */
export function useAdFreeWhile(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    return browserHolds()?.hold();
  }, [on]);
}
