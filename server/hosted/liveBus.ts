/**
 * Live scoring bus (Fantrax Premium parity, Sep 26 2026). The stat sync
 * (scoring/statSync.ts) tells the bus which players' ledger rows changed on a
 * date; the bus works out which leagues with someone WATCHING roster those
 * players and, after a short per-league debounce, tells that league's live
 * streams (liveStream.ts) to push fresh scores.
 *
 * In-process on purpose: Railway runs one Express instance, and the sync runs
 * inside it. The seam for more instances is publishLedgerChange: a second
 * instance would forward each change over Postgres LISTEN/NOTIFY (or Redis)
 * and call publishLedgerChange on every instance, and nothing else changes.
 *
 * Nothing is resolved when nobody is subscribed, so the sync pays nothing on a
 * quiet night.
 */

import { bumpLedger } from "./leagueReadCache";

export interface LedgerChange {
  date: string; // YYYY-MM-DD the ledger rows are for
  playerIds: string[];
}

/** What a league's streams hear: the dates and the league's own rostered players that changed. */
export interface LeagueScoresEvent {
  leagueId: string;
  dates: string[];
  playerIds: string[];
  franchiseIds: string[];
}

/** For the subscribed leagues only: which of the changed players each league rosters, and on which teams. */
export type ResolveLeagues = (
  playerIds: string[],
  leagueIds: string[],
  date?: string,
) => Promise<Map<string, { playerIds: string[]; franchiseIds: string[] }>>;

export interface LiveBusOptions {
  resolveLeagues: ResolveLeagues;
  debounceMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

type Listener = (e: LeagueScoresEvent) => void;

interface Pending { dates: Set<string>; playerIds: Set<string>; franchiseIds: Set<string>; timer: unknown }

export interface LiveBus {
  subscribe(leagueId: string, listener: Listener): () => void;
  publishLedgerChange(change: LedgerChange): Promise<void>;
  subscribedLeagues(): string[];
  listenerCount(leagueId?: string): number;
  /** Fire every pending league now (tests, shutdown). */
  flush(): void;
}

export const LIVE_DEBOUNCE_MS = 5_000;

export function createLiveBus(opts: LiveBusOptions): LiveBus {
  const debounceMs = opts.debounceMs ?? LIVE_DEBOUNCE_MS;
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as any));
  const listeners = new Map<string, Set<Listener>>();
  const pending = new Map<string, Pending>();

  const fire = (leagueId: string) => {
    const p = pending.get(leagueId);
    if (!p) return;
    pending.delete(leagueId);
    const set = listeners.get(leagueId);
    if (!set || set.size === 0) return;
    const event: LeagueScoresEvent = {
      leagueId,
      dates: Array.from(p.dates).sort(),
      playerIds: Array.from(p.playerIds),
      franchiseIds: Array.from(p.franchiseIds),
    };
    for (const l of Array.from(set)) {
      try { l(event); } catch (err) { console.error("[live-bus] listener failed:", err); }
    }
  };

  return {
    subscribe(leagueId, listener) {
      let set = listeners.get(leagueId);
      if (!set) { set = new Set(); listeners.set(leagueId, set); }
      set.add(listener);
      return () => {
        const s = listeners.get(leagueId);
        if (!s) return;
        s.delete(listener);
        if (s.size === 0) {
          listeners.delete(leagueId);
          const p = pending.get(leagueId);
          if (p) { clearTimer(p.timer); pending.delete(leagueId); }
        }
      };
    },

    async publishLedgerChange(change) {
      const leagueIds = Array.from(listeners.keys());
      const playerIds = Array.from(new Set(change.playerIds));
      if (leagueIds.length === 0 || playerIds.length === 0) return;
      let hits: Map<string, { playerIds: string[]; franchiseIds: string[] }>;
      try {
        hits = await opts.resolveLeagues(playerIds, leagueIds, change.date);
      } catch (err) {
        console.error("[live-bus] league targeting failed:", err);
        return;
      }
      for (const [leagueId, hit] of Array.from(hits.entries())) {
        if (!listeners.has(leagueId) || hit.playerIds.length === 0) continue;
        let p = pending.get(leagueId);
        if (!p) {
          // Trailing debounce from the FIRST change: a burst of dates from one sync tick lands as one push.
          p = { dates: new Set(), playerIds: new Set(), franchiseIds: new Set(), timer: null };
          pending.set(leagueId, p);
          p.timer = setTimer(() => fire(leagueId), debounceMs);
        }
        p.dates.add(change.date);
        for (const id of hit.playerIds) p.playerIds.add(id);
        for (const id of hit.franchiseIds) p.franchiseIds.add(id);
      }
    },

    subscribedLeagues: () => Array.from(listeners.keys()),

    listenerCount(leagueId) {
      if (leagueId) return listeners.get(leagueId)?.size ?? 0;
      let n = 0;
      for (const s of Array.from(listeners.values())) n += s.size;
      return n;
    },

    flush() {
      for (const [leagueId, p] of Array.from(pending.entries())) { clearTimer(p.timer); fire(leagueId); }
    },
  };
}

/** Targeting from hosted_rosters: the current owner of each changed player, in the watched leagues only. */
export function rosterResolver(db: any): ResolveLeagues {
  return async (playerIds, leagueIds) => {
    const { and, inArray } = await import("drizzle-orm");
    const { hostedRosters } = await import("../../shared/models/hostedRosters");
    const rows: { leagueId: string; franchiseId: string; playerId: string }[] = await db
      .select({ leagueId: hostedRosters.leagueId, franchiseId: hostedRosters.franchiseId, playerId: hostedRosters.playerId })
      .from(hostedRosters)
      .where(and(inArray(hostedRosters.leagueId, leagueIds), inArray(hostedRosters.playerId, playerIds)));
    const out = new Map<string, { playerIds: string[]; franchiseIds: string[] }>();
    for (const r of rows) {
      const hit = out.get(r.leagueId) ?? { playerIds: [], franchiseIds: [] };
      if (!hit.playerIds.includes(r.playerId)) hit.playerIds.push(r.playerId);
      if (!hit.franchiseIds.includes(r.franchiseId)) hit.franchiseIds.push(r.franchiseId);
      out.set(r.leagueId, hit);
    }
    return out;
  };
}

/**
 * One and Done targeting: a pool has no rosters, so a changed player hits the members whose
 * locked (or already scored) pick on that date is him.
 */
export function dailyPickResolver(db: any): ResolveLeagues {
  return async (playerIds, leagueIds, date) => {
    const out = new Map<string, { playerIds: string[]; franchiseIds: string[] }>();
    if (!date) return out;
    const { and, eq, inArray } = await import("drizzle-orm");
    const { hostedDailyPicks } = await import("../../shared/models/hostedFun");
    const rows: { leagueId: string; franchiseId: string; playerId: string }[] = await db
      .select({ leagueId: hostedDailyPicks.leagueId, franchiseId: hostedDailyPicks.franchiseId, playerId: hostedDailyPicks.playerId })
      .from(hostedDailyPicks)
      .where(and(inArray(hostedDailyPicks.leagueId, leagueIds), inArray(hostedDailyPicks.playerId, playerIds), eq(hostedDailyPicks.gameDate, date), inArray(hostedDailyPicks.status, ["locked", "scored"])));
    for (const r of rows) {
      const hit = out.get(r.leagueId) ?? { playerIds: [], franchiseIds: [] };
      if (!hit.playerIds.includes(r.playerId)) hit.playerIds.push(r.playerId);
      if (!hit.franchiseIds.includes(r.franchiseId)) hit.franchiseIds.push(r.franchiseId);
      out.set(r.leagueId, hit);
    }
    return out;
  };
}

/** Several resolvers' hits for the same change, merged per league. */
export function mergeResolvers(...resolvers: ResolveLeagues[]): ResolveLeagues {
  return async (playerIds, leagueIds, date) => {
    const out = new Map<string, { playerIds: string[]; franchiseIds: string[] }>();
    for (const hits of await Promise.all(resolvers.map((r) => r(playerIds, leagueIds, date)))) {
      for (const [leagueId, hit] of Array.from(hits.entries())) {
        const cur = out.get(leagueId) ?? { playerIds: [], franchiseIds: [] };
        for (const id of hit.playerIds) if (!cur.playerIds.includes(id)) cur.playerIds.push(id);
        for (const id of hit.franchiseIds) if (!cur.franchiseIds.includes(id)) cur.franchiseIds.push(id);
        out.set(leagueId, cur);
      }
    }
    return out;
  };
}

let singleton: LiveBus | null = null;

/** The process-wide bus, bound to the real db on first use (loaded late so tests never touch it). */
export function liveBus(): LiveBus {
  if (!singleton) {
    singleton = createLiveBus({
      resolveLeagues: async (playerIds, leagueIds, date) => {
        const { db } = await import("../db");
        return mergeResolvers(rosterResolver(db), dailyPickResolver(db))(playerIds, leagueIds, date);
      },
    });
  }
  return singleton;
}

/** Called by the stat sync after it writes ledger rows. Never throws; never blocks the sync. */
export function noteLedgerChange(change: LedgerChange): void {
  // The shared league reads (leagueReadCache.ts) that sum stats go stale-while-revalidate.
  if (change.playerIds.length > 0) bumpLedger();
  if (!singleton || singleton.subscribedLeagues().length === 0 || change.playerIds.length === 0) return;
  singleton.publishLedgerChange(change).catch((err) => console.error("[live-bus] publish failed:", err));
}
