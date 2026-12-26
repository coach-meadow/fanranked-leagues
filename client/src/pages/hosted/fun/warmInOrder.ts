import type { Preloadable } from "./lazyPart";

/** How long a tap holds the warm-up, so the tab it opens has the connection to itself. */
const TAP_HOLD_MS = 3_000;

/**
 * Loads `parts` in order, each one after the last has arrived, `whenIdle` before each. All at once they took a slow
 * phone's whole connection: a tab tapped as the page appeared waited 6 s behind the code of every other tab. A tap (`hold`) starts nothing: the tab it opens asks for its own code. Returns the hold and the stop.
 */
export function warmInOrder(parts: readonly Preloadable[], whenIdle: (fn: () => void) => () => void, holdMs = TAP_HOLD_MS): { hold: () => void; stop: () => void } {
  let i = 0, loading = false, stopped = false;
  let held: ReturnType<typeof setTimeout> | null = null;
  let cancel = () => {};
  const arm = () => {
    cancel();
    if (stopped || loading || held || i >= parts.length) return;
    cancel = whenIdle(() => {
      loading = true;
      parts[i++].preload().catch(() => { /* retried on render */ }).then(() => { loading = false; arm(); });
    });
  };
  arm();
  return {
    hold: () => {
      cancel();
      if (held) clearTimeout(held);
      held = stopped ? null : setTimeout(() => { held = null; arm(); }, holdMs);
    },
    stop: () => { stopped = true; cancel(); if (held) clearTimeout(held); },
  };
}
