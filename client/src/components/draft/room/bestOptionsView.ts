/**
 * Best Options as text: the card's tag, and whether the phone's row is open. Pure. The choice and the reasons come from
 * shared/mockDraft/bestOptions.ts.
 */
/** The card's tag lives with the choice (shared/mockDraft/bestOptions.ts), where the app's draft help reads it too. */
export { BEST_TAG } from "@shared/mockDraft/bestOptions";

/** The phone's Best Options bar remembers open or closed per device; it starts closed. */
export const BEST_OPEN_KEY = "fr_room_best_options_open";

export function readBestOpen(): boolean {
  try { return localStorage.getItem(BEST_OPEN_KEY) === "1"; } catch { return false; }
}

export function saveBestOpen(open: boolean): void {
  try { localStorage.setItem(BEST_OPEN_KEY, open ? "1" : "0"); } catch { /* private window: the bar just starts closed */ }
}
