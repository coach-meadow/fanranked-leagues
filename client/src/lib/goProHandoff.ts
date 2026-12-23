/**
 * Remembers which Go Pro button sent a visitor to a Go Pro page, so the checkout they start there is credited to that
 * button (shared/goProPlacement.ts says why; goProPageCredit.ts reads it back). sessionStorage only: one tab, gone
 * when it closes, never in the URL (the Go Pro pages keep one canonical address). Every page's analytics loads this,
 * so it stays small: the reading side is its own module.
 */

export const GO_PRO_HANDOFF_KEY = "fr_gopro_from";

/** How long a remembered Go Pro click still earns the checkout. */
export const GO_PRO_HANDOFF_TTL_MS = 30 * 60_000;

export type HandoffStorage = Pick<Storage, "getItem" | "setItem">;

export function sessionStore(): HandoffStorage | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null; // storage blocked
  }
}

/** Keep a Go Pro click's placement, unless it was made on a Go Pro page itself or in the admin. */
export function rememberGoProPlacement(
  placement: string,
  pagePath: string | undefined,
  now: number = Date.now(),
  storage: HandoffStorage | null = sessionStore(),
): void {
  if (!storage || !placement || pagePath === undefined) return;
  if (/^\/(?:pro|supporter|football\/supporter)\/?$|^\/admin(?:\/|$)/i.test(pagePath)) return;
  try {
    storage.setItem(GO_PRO_HANDOFF_KEY, JSON.stringify({ placement, at: now }));
  } catch {
    /* storage full or blocked: the checkout falls back to the page's own placement */
  }
}
