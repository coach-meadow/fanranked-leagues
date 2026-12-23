import { isReadOnlyPost } from "@shared/hosted/readOnlyPosts";
/**
 * Sample league mode: while a visitor is inside a sample
 * league, every request to that league carries the seat they are viewing as
 * (`?as=<franchiseId>`), and every write is stopped before it leaves the
 * browser with the same words the server would answer with. The league page
 * sets this when the meta says `viewer`, and clears it on leave. The commissioner reads the same frozen day with `commissioner` set: no seat on the URL, and writes still go through.
 */
const KEY = "fr:sample-mode";

export interface SampleMode { /** Every id the league is fetched under: the URL number and the UUID. */ ids: string[]; as: string | null; /** The sample's commissioner: writes are not stopped. */ commissioner?: boolean; /** The frozen day (ISO) and instant, so the page reads as that day. */ today?: string | null; nowMs?: number | null }

export const SAMPLE_WRITE_MESSAGE = "Moves are off in the sample league. Start yours and everything here works.";

export function getSampleMode(): SampleMode | null {
  try { const raw = sessionStorage.getItem(KEY); return raw ? (JSON.parse(raw) as SampleMode) : null; } catch { return null; }
}
export function setSampleMode(mode: SampleMode | null) {
  try { if (mode) sessionStorage.setItem(KEY, JSON.stringify(mode)); else sessionStorage.removeItem(KEY); } catch { /* private window */ }
}

const LEAGUE_RE = /^\/api\/hosted\/leagues\/([^/?]+)/;

/** True when the URL is a request to the sample league the visitor is inside. */
export function isSampleLeagueUrl(url: string): boolean {
  const mode = getSampleMode();
  if (!mode) return false;
  const m = LEAGUE_RE.exec(url);
  return !!m && mode.ids.includes(m[1]);
}

/** True when a write to this URL stops in the browser: a visitor inside the sample league, never its commissioner. A what-if only reads (shared/hosted/readOnlyPosts.ts), so it leaves. */
export function sampleWriteBlocked(url: string): boolean {
  return isSampleLeagueUrl(url) && !getSampleMode()?.commissioner && !isReadOnlyPost(url);
}

/** Adds `as=` to a request into the sample league so the viewer's seat follows every call. */
export function sampleUrl(url: string): string {
  const mode = getSampleMode();
  if (!mode?.as || !isSampleLeagueUrl(url) || /[?&]as=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}as=${encodeURIComponent(mode.as)}`;
}

/** The instant the page should treat as now: the sample's frozen clock inside one, the wall clock otherwise. */
export function clientNow(): number {
  const mode = getSampleMode();
  return mode?.nowMs ?? Date.now();
}
/** The ISO day the page should treat as today, or null to use the wall clock. */
export function sampleToday(): string | null {
  return getSampleMode()?.today ?? null;
}
