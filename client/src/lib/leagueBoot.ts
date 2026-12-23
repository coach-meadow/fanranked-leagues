/**
 * League page bootstrap. Two halves of one idea: a hosted
 * league page should not wait for its code before asking for its data.
 *
 * - client/src/boot/earlyLeague.js (inlined into <head>) starts the league's
 *   requests while the HTML parses and parks them on window.__frEarly.
 * - takeEarlyResponse() lets the default query function adopt one of those
 *   in-flight responses instead of sending the same request again. Query keys
 *   are untouched: the component asks for the key it always asked for, and the
 *   fetch it would have made is simply already running.
 * - startLeagueBootRecorder() (leagueBootRecorder.ts) notes which /api/hosted/ keys the page fetched
 *   in its first seconds, per path, so the next visit can start all of them at
 *   once instead of only the meta. It also notes the league's kind and the
 *   layout it drew (phone or desktop), so the next visit preloads only that
 *   format's chunk.
 */

interface EarlyEntry { p: Promise<Response>; auth: string | null; fid: string | null; t: number }
type EarlyMap = Record<string, EarlyEntry | undefined>;

/** An early response is only adopted this soon after the page started it. */
export const EARLY_MAX_AGE_MS = 20_000;

function earlyMap(): EarlyMap | null {
  return typeof window !== "undefined" ? ((window as any).__frEarly as EarlyMap | undefined) ?? null : null;
}

/**
 * The response the early loader already started for this exact URL, if it was
 * sent with the headers the app is about to send. Each entry is handed out once.
 * A network failure resolves to null so the caller falls back to its own fetch.
 */
export function takeEarlyResponse(url: string, headers: Record<string, string>, map: EarlyMap | null = earlyMap(), now = Date.now()): Promise<Response | null> | null {
  const e = map?.[url];
  if (!map || !e) return null;
  delete map[url];
  if (now - e.t > EARLY_MAX_AGE_MS) return null;
  if (headers["X-Admin-View-As"] || headers["x-fr-view-as"]) return null;
  const auth = headers.Authorization?.startsWith("Bearer ") ? headers.Authorization.slice(7) : null;
  if (auth !== e.auth || (headers["x-franchise-id"] ?? null) !== e.fid) return null;
  return e.p.then((r) => r, () => null);
}
