/**
 * Where the draft room's pick toast goes (draft room overhaul, Nov 1 2026). Pure.
 *
 * The mock keeps its stack: up to three, bottom right, except on the desktop Command Center, where the stack sat on top
 * of the Draft Board: every pick is in the Picks list under the Queue there (room/PickFeed.tsx), so
 * the toast is for screen readers only, except a trade's confirmation. Every live room shows one toast at a time for 3 seconds, never
 * over the rail or a phone's bars: on a desktop under the sticky header at the player list's right edge (the spot is
 * measured when the toast shows, toastSpot); on a phone above the season room's bottom tabs, above the Pro Table's
 * tabs, or above the plain room's mobile bar. Option B's three panels have no spot to spare and show every
 * pick in the ticker and the feed, so there the toast is for screen readers only, except a trade's confirmation.
 */

export const MOCK_TOAST_MS = 3500;
export const MOCK_MAX_TOASTS = 3;
export const LIVE_TOAST_MS = 3000;

export type ToastPlace = "stack" | "under-header" | "screen-reader" | "above-tabs" | "above-pro-tabs" | "above-bar";

export interface ToastSpot { top: number; right: number }

const BOX = "pointer-events-none fixed z-40 flex w-72 max-w-[calc(100vw-1.5rem)] flex-col gap-1";

export function toastPlace(o: { live: boolean; phone: boolean; phoneTabs: boolean; phonePro: boolean; feedShowsIt?: boolean }): ToastPlace {
  if (!o.live) return o.feedShowsIt && !o.phone ? "screen-reader" : "stack";
  if (!o.phone) return o.feedShowsIt ? "screen-reader" : "under-header";
  if (o.phoneTabs) return "above-tabs";
  return o.phonePro ? "above-pro-tabs" : "above-bar";
}

/** The toast box's classes for a place. The mock's stack keeps its classes exactly as before. */
export function toastClass(place: ToastPlace, phonePro: boolean): string {
  switch (place) {
    case "stack": return `pointer-events-none fixed ${phonePro ? "bottom-40" : "bottom-20"} right-3 z-40 flex w-72 max-w-[calc(100vw-1.5rem)] flex-col gap-1 md:bottom-28`;
    case "under-header": return BOX;
    case "screen-reader": return "sr-only";
    // The tabs are 58px over the safe area, on the footer ad's height.
    case "above-tabs": return `${BOX} right-3 bottom-[calc(66px+env(safe-area-inset-bottom)+var(--fr-ad-footer-h,0px))]`;
    case "above-pro-tabs": return `${BOX} right-3 bottom-40`;
    case "above-bar": return `${BOX} right-3 bottom-20`;
  }
}

/** The desktop spot: 8px under the header's bottom edge, 8px in from the list's right edge (12px from the window's
 *  right when there is no list on screen). */
export function toastSpot(headBottom: number | null, colRight: number | null, viewportWidth: number): ToastSpot {
  return {
    top: Math.max(8, Math.round((headBottom ?? 0) + 8)),
    right: colRight != null && colRight > 0 ? Math.max(12, Math.round(viewportWidth - colRight + 8)) : 12,
  };
}
