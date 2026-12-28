/**
 * Live scoring streams: the server side of GET
 * /api/hosted/leagues/:id/live. One Server-Sent Events connection per open
 * league page; the bus (liveBus.ts) says when the ledger moved for a player
 * the league rosters, and every stream on that league gets one "scores"
 * event carrying the current week's scoreboard (the same rows GET /scoreboard
 * returns, from the season engine's previewWeek) and the changed players' day
 * lines (ledger playerTotals). The payload is built once per league per push
 * and shared by every stream watching it.
 *
 * Buffering: the response sets Cache-Control no-transform and
 * X-Accel-Buffering no so Cloudflare and nginx-style proxies pass bytes
 * straight through, and server/index.ts keeps compression() off
 * text/event-stream (gzip would hold events until its buffer filled). Every
 * write still calls res.flush() when compression put one there.
 */
import type { LiveBus, LeagueScoresEvent } from "./liveBus";
import { trackSseStream } from "../lib/sseRegistry";

export interface ScoresPayload {
  leagueId: string;
  dates: string[];
  franchiseIds: string[];
  /** The current week, shaped exactly like GET /api/hosted/leagues/:id/scoreboard; null for a One and Done pool (no weekly scoreboard). */
  scoreboard: { week: number | null; matchups: any[] } | null;
  /** date -> playerId -> that day's stat line, for the changed players only. */
  players: Record<string, Record<string, Record<string, number>>>;
  at: number;
}

export interface LiveStreamOptions {
  bus: LiveBus;
  buildPayload: (leagueId: string, event: LeagueScoresEvent) => Promise<ScoresPayload | null>;
  maxPerUser?: number;
  heartbeatMs?: number;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (t: unknown) => void;
}

export const LIVE_MAX_PER_USER = 4;
export const LIVE_HEARTBEAT_MS = 25_000;

export interface LiveStreams {
  /** Starts the stream; false when the client has already gone, or (with a 429 sent) when the user is at the cap. `view`, which may be async, is what this viewer gets of each shared payload; null sends nothing. */
  open(req: any, res: any, who: { leagueId: string; userId: string; view?: (payload: ScoresPayload) => unknown }): boolean;
  connections(userId?: string): number;
}

export function createLiveStreams(opts: LiveStreamOptions): LiveStreams {
  const maxPerUser = opts.maxPerUser ?? LIVE_MAX_PER_USER;
  const heartbeatMs = opts.heartbeatMs ?? LIVE_HEARTBEAT_MS;
  const every = opts.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const stop = opts.clearInterval ?? ((t) => clearInterval(t as any));
  const perUser = new Map<string, number>();
  // One payload per bus event, however many streams are on the league.
  const built = new WeakMap<LeagueScoresEvent, Promise<ScoresPayload | null>>();
  const payloadFor = (e: LeagueScoresEvent) => {
    let p = built.get(e);
    if (!p) {
      p = opts.buildPayload(e.leagueId, e).catch((err) => { console.error("[live] payload failed:", err); return null; });
      built.set(e, p);
    }
    return p;
  };

  return {
    open(req, res, { leagueId, userId, view }) {
      // A client can hang up while the route is still reading, and its close event does not fire twice, so a stream
      // opened now would keep its slot, bus listener and heartbeat for the life of the process.
      if (req.socket?.destroyed || res.destroyed || res.writableEnded) return false;
      const have = perUser.get(userId) ?? 0;
      if (have >= maxPerUser) {
        res.status(429).json({ error: "Too many live connections. Close another tab and try again." });
        return false;
      }
      perUser.set(userId, have + 1);

      res.status(200);
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders?.();
      trackSseStream(res); // shutdown ends it; the browser reconnects to the new instance

      let closed = false;
      const write = (chunk: string) => {
        if (closed) return;
        try { res.write(chunk); res.flush?.(); } catch { /* socket gone; close handler cleans up */ }
      };
      // retry: the browser's own reconnect delay if the socket drops mid-stream.
      write(`retry: 5000\nevent: ready\ndata: ${JSON.stringify({ leagueId })}\n\n`);

      const unsubscribe = opts.bus.subscribe(leagueId, async (event) => {
        const payload = await payloadFor(event);
        if (!payload || closed) return;
        const body = view ? await view(payload) : payload;
        if (body != null) write(`event: scores\ndata: ${JSON.stringify(body)}\n\n`);
      });
      const heartbeat = every(() => write(": ping\n\n"), heartbeatMs);

      const cleanup = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        stop(heartbeat);
        const n = (perUser.get(userId) ?? 1) - 1;
        if (n <= 0) perUser.delete(userId); else perUser.set(userId, n);
      };
      req.on("close", cleanup);
      res.on?.("close", cleanup);
      return true;
    },

    connections(userId) {
      if (userId) return perUser.get(userId) ?? 0;
      let n = 0;
      for (const v of Array.from(perUser.values())) n += v;
      return n;
    },
  };
}

/** The current week's live tally: the rows GET /scoreboard serves, from the season engine. */
export async function scoreboardFor(db: any, leagueId: string, today: string): Promise<{ week: number | null; matchups: any[] }> {
  const { currentWeek, previewWeek } = await import("./seasonEngine");
  const week = await currentWeek(db, leagueId, today);
  if (week == null) return { week: null, matchups: [] };
  const rows = await previewWeek(db, leagueId, week);
  return {
    week,
    matchups: rows.map((r: any) => ({
      id: r.matchup.id,
      franchiseA: r.matchup.franchiseA,
      franchiseB: r.matchup.franchiseB,
      startsOn: r.matchup.startsOn,
      endsOn: r.matchup.endsOn,
      status: r.matchup.status,
      live: r.live,
      // Before its first day a week has no score yet: an all-zero tally read as "In Progress" with a Team of the Week.
      result: String(r.matchup.startsOn) > today ? null : r.result,
    })),
  };
}

export const SCOREBOARD_TTL_MS = 30_000;

/**
 * The scoreboard through the shared league cache (speed pass, Sep 26 2026): computed once per league,
 * day and version and served to every viewer. A league write drops it; a stat sync write serves it
 * stale for a few seconds while one recompute runs; a sample league (frozen clock) keeps it for hours.
 * `force` recomputes now and stores the result, which the live push uses so its payload is fresh and
 * the next GET /scoreboard reads what the push sent.
 */
export async function cachedScoreboard(db: any, league: { id: string; visibility?: string | null }, today: string, opts: { force?: boolean } = {}): Promise<{ week: number | null; matchups: any[] }> {
  const { cachedLeagueRead } = await import("./leagueReadCache");
  return cachedLeagueRead("scoreboard", league.id, [today], { ttlMs: SCOREBOARD_TTL_MS, ledger: true, sample: league.visibility === "sample", force: opts.force }, () => scoreboardFor(db, league.id, today));
}

/** The real payload: the scoreboard plus each changed player's line for each changed date. */
export async function buildScoresPayload(db: any, leagueId: string, event: LeagueScoresEvent, today: string, opts: { scoreboard?: (leagueId: string, today: string) => Promise<{ week: number | null; matchups: any[] } | null> } = {}): Promise<ScoresPayload> {
  const { playerTotals } = await import("./scoring/ledger");
  const scoreboard = await (opts.scoreboard ?? ((id: string, day: string) => scoreboardFor(db, id, day)))(leagueId, today);
  const players: ScoresPayload["players"] = {};
  for (const date of event.dates) {
    const lines = await playerTotals(db, event.playerIds, date, date);
    players[date] = Object.fromEntries(Array.from(lines.entries()));
  }
  return { leagueId, dates: event.dates, franchiseIds: event.franchiseIds, scoreboard, players, at: Date.now() };
}

/** A league's kind never changes: read once per process. */
const kinds = new Map<string, string | null>();
async function leagueKind(db: any, leagueId: string): Promise<string | null> {
  if (kinds.has(leagueId)) return kinds.get(leagueId) ?? null;
  const { eq } = await import("drizzle-orm");
  const { hostedLeagues } = await import("../../shared/models/hostedLeagues");
  const [row] = await db.select({ kind: hostedLeagues.kind }).from(hostedLeagues).where(eq(hostedLeagues.id, leagueId));
  kinds.set(leagueId, row?.kind ?? null);
  return row?.kind ?? null;
}

let singleton: LiveStreams | null = null;

/** The process-wide stream registry on the process-wide bus. */
export async function liveStreams(): Promise<LiveStreams> {
  if (singleton) return singleton;
  const [{ liveBus }, { db }, { clockNow }, { etDate }] = await Promise.all([
    import("./liveBus"), import("../db"), import("../lib/clock"), import("../../shared/hosted/etTime"),
  ]);
  singleton = createLiveStreams({
    bus: liveBus(),
    // The push recomputes the scoreboard (force) and leaves it in the shared cache for GET /scoreboard.
    buildPayload: (leagueId, event) => buildScoresPayload(db, leagueId, event, etDate(clockNow()), {
      // A One and Done pool has no weekly scoreboard: its push only tells the page which dates moved.
      scoreboard: async (id, day) => ((await leagueKind(db, id)) === "one_and_done" ? null : cachedScoreboard(db, { id }, day, { force: true })),
    }),
  });
  return singleton;
}
