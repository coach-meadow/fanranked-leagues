/**
 * Recognize the browser errors that mean "this tab is running an old build".
 *
 * A deploy replaces every hashed chunk. A tab loaded before it — iOS Safari
 * keeps tabs alive for days — then fails the moment it lazy-loads a route.
 * Every engine words that failure differently, and the wording splits into two
 * kinds:
 *
 *   FETCH failures — the chunk is gone from the server (404, or the SPA
 *   fallback hands back HTML). Vite raises these as `vite:preloadError`.
 *
 *   LINK failures — the chunk loaded fine, but the importing module wanted a
 *   binding it doesn't export. Vite does NOT raise preloadError for these
 *   (nothing failed to fetch), so the error boundary is the only thing that
 *   can catch them. Safari's "Importing binding name 's' is not found" is one,
 *   and it went unrecognized until Aug 2026 — users got a dead-end error card
 *   instead of the reload that fixes it.
 *
 * Shared so the server can tag `[ClientError]` reports with the same rule and
 * the frequency stays greppable in logs.
 */

const STALE_CHUNK_PATTERNS: RegExp[] = [
  // ── Fetch failures ──
  // Chrome/Edge: "Failed to fetch dynamically imported module: https://…"
  // Firefox:     "error loading dynamically imported module"
  /dynamically imported module/i,
  // Safari: "Importing a module script failed."
  /module script failed/i,
  // Chrome, when a 404 falls through to an HTML page:
  // "'text/html' is not a valid JavaScript MIME type."
  /not a valid javascript mime type/i,
  // Firefox's phrasing of the same situation.
  /mime type mismatch/i,
  // Webpack-era name, still thrown by some dependencies.
  /chunkloaderror/i,

  // ── Link failures (the chunk loaded; its exports didn't match) ──
  // Safari: "Importing binding name 's' is not found."
  /importing binding name/i,
  // Chrome/Edge: "The requested module '/assets/x.js' does not provide an
  // export named 'default'".
  /does not provide an export named/i,
  // Firefox: "The requested module '…' doesn't provide an export named: 's'"
  /doesn't provide an export named/i,
];

/**
 * True when an error message is a stale-build symptom rather than a real bug.
 *
 * Deliberately errs toward matching: a false positive costs one page reload,
 * while a false negative strands the user on an error card that no amount of
 * retrying will clear.
 */
export function isStaleChunkError(message: unknown): boolean {
  if (!message) return false;
  const text = typeof message === "string" ? message : String(message);
  return STALE_CHUNK_PATTERNS.some((pattern) => pattern.test(text));
}
