/**
 * Live scoring without a refresh.
 *
 * One EventSource per league, however many panels ask for it (the matchup
 * sheet, the scoreboard and My Team share it, reference counted). Auth:
 * EventSource cannot send the bearer header this site uses, so the hook
 * first POSTs for a two-minute ticket (a normal authenticated request) and
 * opens /live?t=<ticket>. Chosen over fetch streaming because EventSource
 * parses the frames and handles the socket for us; the ticket keeps the
 * Supabase token out of URLs and logs.
 *
 * On a "scores" push the scoreboard cache is replaced with the pushed rows,
 * and the matchup recap/detail, standings and the day view for a changed
 * date are refetched (liveScoreKeys.ts). While connected, callers slow their
 * own polling to LIVE_FALLBACK_MS. The stream closes when the tab is hidden
 * and reopens when it is shown; a dropped stream retries with backoff
 * (2s doubling to a minute). Sample leagues never change, so they never
 * connect; neither does admin view-as (writes, the ticket POST included,
 * are off there).
 */
import { useEffect, useSyncExternalStore } from "react";
import { queryClient, apiRequest, ApiError } from "@/lib/queryClient";
import { apiPath } from "@/lib/discordActivity";
import { isSampleLeagueUrl } from "@/lib/sampleMode";
import { getViewAs } from "@/lib/adminViewAs";
import { getLeagueViewAs } from "@/lib/leagueViewAs";
import { etToday } from "./AppShell";
import { liveKeyAction } from "./liveScoreKeys";

interface Conn {
  refs: number;
  es: EventSource | null;
  connected: boolean;
  attempt: number;
  timer: ReturnType<typeof setTimeout> | null;
  stopped: boolean; // not allowed (not a member, signed out): no retries until the page mounts again
  opening: boolean;
}

const conns = new Map<string, Conn>();
const subscribers = new Set<() => void>();
const notify = () => { for (const s of Array.from(subscribers)) s(); };

const backoffMs = (attempt: number) => Math.min(60_000, 2_000 * 2 ** attempt) + Math.floor(Math.random() * 1_000);

function applyScores(leagueId: string, payload: any) {
  const dates: string[] = Array.isArray(payload?.dates) ? payload.dates : [];
  const today = etToday();
  const cache = queryClient.getQueryCache();
  for (const q of cache.getAll()) {
    const action = liveKeyAction(q.queryKey[0], leagueId, dates, today);
    if (action === "patch_scoreboard" && payload?.scoreboard) queryClient.setQueryData(q.queryKey, payload.scoreboard);
  }
  queryClient.invalidateQueries({ predicate: (q) => liveKeyAction(q.queryKey[0], leagueId, dates, today) === "refetch" });
}

function close(c: Conn) {
  c.es?.close();
  c.es = null;
  if (c.timer) { clearTimeout(c.timer); c.timer = null; }
  if (c.connected) { c.connected = false; notify(); }
}

function schedule(leagueId: string, c: Conn) {
  if (c.timer || c.stopped || c.refs <= 0) return;
  c.timer = setTimeout(() => { c.timer = null; open(leagueId); }, backoffMs(c.attempt++));
}

async function open(leagueId: string) {
  const c = conns.get(leagueId);
  if (!c || c.refs <= 0 || c.stopped || c.es || c.opening) return;
  if (typeof document !== "undefined" && document.hidden) return;
  c.opening = true;
  let ticket: string;
  try {
    const res = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/live/ticket`);
    ticket = (await res.json()).ticket;
  } catch (e) {
    c.opening = false;
    const status = e instanceof ApiError ? e.status : 0;
    if (status === 401 || status === 403 || status === 404) { c.stopped = true; return; }
    schedule(leagueId, c);
    return;
  }
  c.opening = false;
  // Unmounted or hidden while the ticket was in flight.
  if (c.refs <= 0 || c.es || (typeof document !== "undefined" && document.hidden)) return;
  const es = new EventSource(apiPath(`/api/hosted/leagues/${leagueId}/live?t=${encodeURIComponent(ticket)}`));
  c.es = es;
  es.addEventListener("ready", () => { c.attempt = 0; if (!c.connected) { c.connected = true; notify(); } });
  es.addEventListener("scores", (ev) => {
    try { applyScores(leagueId, JSON.parse((ev as MessageEvent).data)); } catch { /* a bad frame is skipped */ }
  });
  // The browser would retry with the same (soon expired) ticket; take over and reconnect with a fresh one.
  es.onerror = () => { if (c.es !== es) return; close(c); schedule(leagueId, c); };
}

let visibilityBound = false;
function bindVisibility() {
  if (visibilityBound || typeof document === "undefined") return;
  visibilityBound = true;
  document.addEventListener("visibilitychange", () => {
    for (const [leagueId, c] of Array.from(conns.entries())) {
      if (document.hidden) { close(c); c.attempt = 0; }
      else if (c.refs > 0) open(leagueId);
    }
  });
}

function acquire(leagueId: string) {
  bindVisibility();
  let c = conns.get(leagueId);
  if (!c) { c = { refs: 0, es: null, connected: false, attempt: 0, timer: null, stopped: false, opening: false }; conns.set(leagueId, c); }
  c.refs++;
  if (c.refs === 1) c.stopped = false;
  open(leagueId);
}

function release(leagueId: string) {
  const c = conns.get(leagueId);
  if (!c) return;
  c.refs--;
  if (c.refs <= 0) { close(c); conns.delete(leagueId); }
}

/** Live scores for a league while `enabled` (a week in progress, today's roster). Returns whether the stream is up. */
export function useLiveScores(leagueId: string | null | undefined, enabled = true): { connected: boolean } {
  const allowed = !!leagueId && enabled && !isSampleLeagueUrl(`/api/hosted/leagues/${leagueId}`) && !getViewAs() && !getLeagueViewAs(leagueId);
  useEffect(() => {
    if (!allowed || !leagueId) return;
    acquire(leagueId);
    return () => release(leagueId);
  }, [allowed, leagueId]);
  const connected = useSyncExternalStore(
    (cb) => { subscribers.add(cb); return () => { subscribers.delete(cb); }; },
    () => (allowed && !!leagueId ? conns.get(leagueId)?.connected ?? false : false),
    () => false,
  );
  return { connected };
}

/** The small Live mark shown while scores are streaming. */
export function LiveBadge({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-semibold text-primary ${className}`} title="Scores update on their own while games are on">
      <span className="relative inline-flex h-1.5 w-1.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60" />
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-primary" />
      </span>
      Live
    </span>
  );
}
