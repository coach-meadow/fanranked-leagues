/**
 * The one reload that moves a tab onto a fresh build after a deploy replaced its hashed chunks (main.tsx's
 * vite:preloadError handler, and the ErrorBoundary for the link failures Vite never raises).
 *
 * Why the boundary has to know a reload is under way: main.tsx cancels Vite's preload error so the page
 * can reload instead of crashing, and a cancelled error makes Vite resolve the lazy page's import with `undefined`.
 * React.lazy then throws "Cannot read properties of undefined (reading 'default')" in the instant before the browser
 * navigates, which reached the logs as a crash (several a day, on any page) and could flash the error card. While a
 * reload is under way the boundary shows its quiet updating state and reports nothing.
 */

/** The sessionStorage guard that allows one automatic reload per 15 seconds, so a broken chunk can't loop. */
export const CHUNK_RELOAD_KEY = "fr_chunk_reload";

let underway = false;

/** Reload onto the fresh build, and remember that this page is going away. */
export function startChunkReload(reload: () => void = () => window.location.reload()): void {
  underway = true;
  reload();
}

/** True once startChunkReload ran: anything that fails from here on is the old build on its way out. */
export function chunkReloadUnderway(): boolean {
  return underway;
}
