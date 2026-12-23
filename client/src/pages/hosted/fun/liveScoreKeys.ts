/**
 * Which cached queries a live "scores" push touches. Pure, so
 * it runs under node:test. The scoreboard is patched in place from the push;
 * the matchup recap/detail, standings and the team-day view for a changed
 * date are refetched (only the ones on screen actually fetch). A One and Done
 * pool refetches its standings and the day views for a changed date.
 */
import { isLeagueKey } from "./leagueKeys";

export type LiveKeyAction = "patch_scoreboard" | "refetch" | null;

/** How long the page's own polling waits while the live stream is connected: a safety net, not the feed. */
export const LIVE_FALLBACK_MS = 3 * 60_000;

/** The polling interval to use: the normal one without a stream, the long fallback with one. */
export const liveInterval = (connected: boolean, normalMs: number) => (connected ? LIVE_FALLBACK_MS : normalMs);

export function liveKeyAction(key: unknown, leagueId: string, dates: string[], today: string): LiveKeyAction {
  const k = String(key ?? "");
  if (!isLeagueKey(k, leagueId)) return null;
  const path = k.replace(/^\/api\/hosted\/leagues\/[^/?]+/, "");
  if (path === "/scoreboard") return "patch_scoreboard";
  if (/^\/matchups\/[^/?]+\/(recap|detail)$/.test(path)) return "refetch";
  if (path === "/standings" || path.startsWith("/standings?")) return "refetch";
  // One and Done: the standings, and the pick cards and the pool's picks for a changed date.
  if (path === "/fun/standings" || path.startsWith("/fun/standings?")) return "refetch";
  const oadDay = /^\/fun\/day\/(\d{4}-\d{2}-\d{2})(\/league)?$/.exec(path);
  if (oadDay) return dates.includes(oadDay[1]) ? "refetch" : null;
  if (path.startsWith("/fun/team-day")) {
    const q = new URLSearchParams(path.split("?")[1] ?? "");
    const date = q.get("date") ?? today;
    const span = q.get("span");
    // Team Page Views: Frank's projected lines and a past season's MLB line never move with a live score.
    if (q.get("proj") || (span && /^\d{4}$/.test(span))) return null;
    // A one-day view refetches when its day changed; a range view when a changed day falls on or before its end.
    if (!span || span === "1") return dates.includes(date) ? "refetch" : null;
    return dates.some((d) => d <= date) ? "refetch" : null;
  }
  return null;
}

/** One and Done: how often a day view with a game on re-reads, for the inning and the score. */
export const OAD_LIVE_POLL_MS = 60_000;

/** A One and Done day payload with a game being played, or a locked pick still waiting on its final. */
export function oadDayLive(day: { games?: { live?: boolean }[]; picks?: { status?: string }[] } | undefined | null): boolean {
  if (!day) return false;
  return (day.games ?? []).some((g) => !!g.live) || (day.picks ?? []).some((p) => p.status === "locked");
}

/** How often the day's MLB games re-read while one is on or about to start (Tonight in MLB, the Live Games rail). */
export const GAMES_POLL_MS = 60_000;
/** A game starting within this long counts as about to start. */
export const GAMES_SOON_MS = 60 * 60_000;
const GAMES_STALE_MS = 6 * 3_600_000;

/**
 * The games poll, game-aware (speed build, Oct 3 2026; it used to read every minute all day): every minute while a
 * game is live or one starts within the hour; before that, one read timed for an hour before the next first pitch;
 * none once every game is final (or there are none). Until the first answer it keeps the minute.
 */
export function gamesPollMs(games: { live?: boolean; final?: boolean; start?: string | null }[] | undefined | null, nowMs: number): number | false {
  if (!games) return GAMES_POLL_MS;
  if (games.some((g) => !!g.live)) return GAMES_POLL_MS;
  let next = Infinity;
  for (const g of games) {
    if (g.final) continue;
    const at = g.start ? Date.parse(g.start) : NaN;
    // Six hours past its start and neither live nor final: postponed or suspended, nothing left to watch today.
    if (Number.isFinite(at) && at < nowMs - GAMES_STALE_MS) continue;
    // A game with no start time, or one past its start that is not live yet (a delay), keeps the minute.
    if (!Number.isFinite(at) || at <= nowMs + GAMES_SOON_MS) return GAMES_POLL_MS;
    next = Math.min(next, at);
  }
  return Number.isFinite(next) ? Math.max(GAMES_POLL_MS, next - GAMES_SOON_MS - nowMs) : false;
}
