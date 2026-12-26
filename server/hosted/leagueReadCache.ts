/**
 * Shared, in-process cache for league-wide reads (speed pass, Sep 26 2026):
 * the scoreboard, playoff odds, the standings' Moves and Waiver columns and the
 * legality sweep. Every viewer of a league gets the same rows, so each is
 * computed once and served to all of them until something that feeds it moves.
 *
 * What moves it:
 *  - the league's own version, bumped by any successful write under
 *    /api/hosted/leagues/:id (lineups, moves, settings, finalize, rescore; see
 *    leagueWriteBump), and by the engines' scoreWeek / rescoreWeek;
 *  - the ledger version, bumped by every stat sync write (liveBus.ts
 *    noteLedgerChange), for reads that depend on stats;
 *  - the key parts (the ET date, the week), so a new day never reads yesterday.
 *
 * A league write drops the entry at once (the viewer who just moved a player
 * must see it), except a read marked `survivesWrites`, which shows nothing a write changes. A ledger change or an expired TTL instead serves the last value
 * for a few seconds while one recompute runs (stale-while-revalidate). A sample
 * league runs on a frozen clock and never changes, so it keeps a value for hours.
 *
 * One Express instance on Railway, so in-process is the whole cache. A second
 * instance would forward bumps the way liveBus.ts describes.
 */
import { noteCache } from "../lib/serverTiming";

const leagueVersions = new Map<string, number>();
let ledgerVersion = 0;
/** Bumped by a write that touches a league without naming it in the URL (a trade accept, a draft). */
let epoch = 0;
const bumpListeners = new Set<(leagueId: string | null) => void>();

export function leagueVersion(leagueId: string): number { return epoch * 1_000_000_000 + (leagueVersions.get(leagueId) ?? 0); }

/** Something league-specific changed (a write, a finalize, a settings save): its cached reads are dropped. */
export function bumpLeague(leagueId: string): void {
  if (!leagueId) return;
  leagueVersions.set(leagueId, (leagueVersions.get(leagueId) ?? 0) + 1);
  for (const [key, e] of Array.from(entries.entries())) if (e.leagueId === leagueId && !e.survivesWrites) entries.delete(key);
  for (const l of Array.from(bumpListeners)) { try { l(leagueId); } catch (err) { console.error("[league-cache] listener failed:", err); } }
}

/** A write whose league is not in its URL: every league's cached reads are dropped. */
export function bumpAllLeagues(): void {
  epoch++;
  for (const [key, e] of Array.from(entries.entries())) if (!e.survivesWrites) entries.delete(key);
  for (const l of Array.from(bumpListeners)) { try { l(null); } catch (err) { console.error("[league-cache] listener failed:", err); } }
}

/** The stat ledger moved (any league may roster the players): stat reads go stale-while-revalidate. */
export function bumpLedger(): void { ledgerVersion++; }

/** Other module-level caches (playoff odds) that should drop a league when it is bumped. */
export function onLeagueBump(fn: (leagueId: string | null) => void): () => void {
  bumpListeners.add(fn);
  return () => { bumpListeners.delete(fn); };
}

interface Entry {
  leagueId: string;
  value: unknown;
  at: number;
  leagueV: number;
  ledgerV: number;
  ttlMs: number;
  survivesWrites: boolean;
}

const MAX_ENTRIES = 2_000;
const entries = new Map<string, Entry>();
/**
 * keepLastMs values, by read name and then league (the key parts never count). Never cleared by a bump. Each name keeps
 * its own MAX_KEPT_PER_NAME, the least recently stored going first, so a read stored for many leagues (Season Points'
 * top scorers) never pushes out another's (League History's trades). MAX_KEPT_TOTAL caps them all together: past it,
 * the name holding the most gives up its oldest.
 */
export const MAX_KEPT_PER_NAME = 100;
export const MAX_KEPT_TOTAL = 400;
export const KEPT_REFRESH_MS = 60_000;
export const KEPT_RETRY_MS = 5 * 60_000;
interface Kept { value: unknown; at: number; pending: boolean; failedAt: number | null }
const kept = new Map<string, Map<string, Kept>>();
const keptFor = (name: string, leagueId: string): Kept | undefined => kept.get(name)?.get(leagueId);

/** Store the newest value for (name, league): values of this name older than keepLastMs go, then the caps apply. */
function keepValue(name: string, leagueId: string, value: unknown, at: number, keepLastMs: number): void {
  let mine = kept.get(name);
  if (!mine) { mine = new Map(); kept.set(name, mine); }
  mine.delete(leagueId);
  mine.set(leagueId, { value, at, pending: false, failedAt: null });
  for (const [id, v] of Array.from(mine.entries())) if (at - v.at >= keepLastMs) mine.delete(id);
  while (mine.size > MAX_KEPT_PER_NAME) mine.delete(mine.keys().next().value as string);
  let total = 0;
  for (const m of Array.from(kept.values())) total += m.size;
  for (; total > MAX_KEPT_TOTAL; total--) {
    let biggest = mine;
    for (const m of Array.from(kept.values())) if (m.size > biggest.size) biggest = m;
    biggest.delete(biggest.keys().next().value as string);
  }
}

const inflight = new Map<string, Promise<unknown>>();

/**
 * A write the read must show at once (a commissioner's pick answer): drop every cached entry and the kept value
 * for (name, league), and detach every compute already running for them. The next read starts a new compute
 * instead of joining or reusing one that began before the write. A detached compute still resolves for whoever
 * awaits it but stores nothing.
 */
export function forgetLeagueRead(name: string, leagueId: string): void {
  const prefix = `${name}|${leagueId}|`;
  for (const key of Array.from(entries.keys())) if (key.startsWith(prefix)) entries.delete(key);
  kept.get(name)?.delete(leagueId);
  for (const key of Array.from(inflight.keys())) if (key.startsWith(prefix)) inflight.delete(key);
}

/** When the kept value for (name, league) was stored, or null. Read-only: null means the next read would be cold. */
export function keptReadAt(name: string, leagueId: string): number | null {
  return keptFor(name, leagueId)?.at ?? null;
}

export const SWR_MS = 15_000;
export const SAMPLE_TTL_MS = 6 * 3_600_000;

export interface CachedReadOptions {
  /** Fresh for this long. */
  ttlMs: number;
  /** Depends on the stat ledger (a sync write makes it stale). */
  ledger?: boolean;
  /** A sample league: frozen clock, never changes under a viewer. Uses SAMPLE_TTL_MS and ignores the ledger. */
  sample?: boolean;
  /** Skip the cached value and recompute now (the result is still stored and shared). */
  force?: boolean;
  now?: () => number;
  /** Keep at most this many entries under this name (the oldest go first), for large values such as a Players board. */
  maxForName?: number;
  /**
   * For a slow read whose last value is still worth showing (League History, Oct 13 2026): keep the newest value
   * per name and league, whatever the key parts, through league bumps, site-wide bumps and an expired TTL. A miss
   * then answers with that value when it is younger than `keepLastMs`, and starts one background recompute unless
   * the value is under KEPT_REFRESH_MS old or the last recompute failed under KEPT_RETRY_MS ago. So a stream of
   * bumps costs at most one recompute a minute per league, and a failing one is not retried on every read.
   */
  keepLastMs?: number;
  /**
   * For a read that depends on nothing a league write changes, once the key parts carry the league settings it reads
   * (the Players board): a write keeps the entry, and only its key, the ledger and the TTL make it old. Never for a read
   * that shows rosters, lineups, waivers or standings.
   */
  survivesWrites?: boolean;
  /** Told when the answer is a kept value while a recompute is running, so the caller can say it is refreshing. */
  onStale?: () => void;
  /**
   * Told synchronously when this read will wait for a compute: a miss, a join of a running compute, or `force`.
   * Never on a hit, a stale-while-revalidate answer or a kept value.
   */
  onMiss?: () => void;
}

/** Test hook. */
export function resetLeagueReadCache(): void {
  entries.clear(); inflight.clear(); kept.clear(); leagueVersions.clear(); ledgerVersion = 0; epoch = 0;
}

/**
 * The cached value of `compute()` for (name, league, parts). Concurrent misses share one compute; an
 * error is never cached.
 */
export async function cachedLeagueRead<T>(name: string, leagueId: string, parts: (string | number | null | undefined)[], opts: CachedReadOptions, compute: () => Promise<T>): Promise<T> {
  const now = opts.now ?? Date.now;
  const key = `${name}|${leagueId}|${parts.map((p) => (p == null ? "" : String(p))).join("|")}`;
  const survivesWrites = opts.survivesWrites === true;
  const versionNow = () => (survivesWrites ? 0 : leagueVersion(leagueId));
  const leagueV = versionNow();
  const ledgerV = opts.ledger && !opts.sample ? ledgerVersion : 0;
  const ttlMs = opts.sample ? SAMPLE_TTL_MS : opts.ttlMs;

  const run = (): Promise<T> => {
    const running = inflight.get(key) as Promise<T> | undefined;
    if (running) return running;
    // Versions as they stood when the compute began: a bump during it leaves the result already stale.
    const startLeagueV = versionNow(), startLedgerV = ledgerV;
    const p: Promise<T> = compute().then((value) => {
      if (inflight.get(key) !== p) return value; // detached by forgetLeagueRead: answer, store nothing
      // A kept value is stored even when a bump landed mid-compute: it is only ever served as stale.
      if (opts.keepLastMs != null) keepValue(name, leagueId, value, now(), opts.keepLastMs);
      if (versionNow() === startLeagueV) {
        entries.delete(key);
        entries.set(key, { leagueId, value, at: now(), leagueV: startLeagueV, ledgerV: startLedgerV, ttlMs, survivesWrites });
        while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value as string);
        if (opts.maxForName != null) {
          const prefix = `${name}|`;
          const mine = Array.from(entries.keys()).filter((k) => k.startsWith(prefix));
          for (let i = 0; i < mine.length - opts.maxForName; i++) entries.delete(mine[i]);
        }
      }
      return value;
    });
    inflight.set(key, p);
    const clear = () => { if (inflight.get(key) === p) inflight.delete(key); };
    p.then(clear, clear);
    return p;
  };

  const e = opts.force ? undefined : entries.get(key);
  if (e && e.leagueV === leagueV) {
    const age = now() - e.at;
    if (e.ledgerV === ledgerV && age < e.ttlMs) { noteCache(`hit ${name}`); return e.value as T; }
    if (age < e.ttlMs + SWR_MS) {
      noteCache(`stale ${name}`);
      run().catch((err) => console.error(`[league-cache] ${name} refresh failed:`, err));
      return e.value as T;
    }
  }
  const last = opts.force || opts.keepLastMs == null ? undefined : keptFor(name, leagueId);
  if (last && now() - last.at < opts.keepLastMs!) {
    const t = now();
    const backoff = last.failedAt != null && t - last.failedAt < KEPT_RETRY_MS;
    if (!last.pending && !backoff && t - last.at >= KEPT_REFRESH_MS) {
      last.pending = true;
      run().catch((err) => {
        console.error(`[league-cache] ${name} refresh failed:`, err);
        const cur = keptFor(name, leagueId);
        if (cur) { cur.pending = false; cur.failedAt = now(); }
      });
    }
    noteCache(`kept ${name}`);
    if (last.pending) opts.onStale?.();
    return last.value as T;
  }
  noteCache(`${inflight.has(key) ? "join" : "miss"} ${name}`);
  opts.onMiss?.();
  return run();
}

/**
 * Hosted writes that never change league reads. Routes that compute and write nothing are in READ_ONLY_POSTS. Chat safety
 *: a report only adds to the moderation queue, and a block or an unblock filters that reader's chat at read
 * time, so none of them touches a shared league read; an unblock is not under /leagues/:id and would bump every league.
 */
const NO_BUMP = [
  /\/fun\/watchlist$/, /^\/api\/hosted\/push\//, /\/stream\/ticket$/, /\/chat$/, /^\/api\/hosted\/dues\/webhook$/, /^\/api\/(?:hosted|app\/v1)\/drafts\/[^/]+\/queue$/, /\/live\/ticket$/,
  /\/reports$/, /\/blocks$/, /^\/api\/(?:hosted|app\/v1)\/blocks\/[^/]+$/,
];

/** POST routes that compute an answer and write nothing: they bump no league. leagueReadCache.test.ts names each one. */
export const READ_ONLY_POSTS: readonly { route: string; re: RegExp }[] = [
  { route: "/api/hosted/eligibility/preview", re: /^\/api\/hosted\/eligibility\/preview$/ },
  { route: "/api/hosted/leagues/:id/eligibility/preview", re: /^\/api\/hosted\/leagues\/[^/]+\/eligibility\/preview$/ },
  { route: "/api/hosted/leagues/:id/trades/preview", re: /^\/api\/hosted\/leagues\/[^/]+\/trades\/preview$/ },
  { route: "/api/hosted/leagues/:id/trades/balance", re: /^\/api\/hosted\/leagues\/[^/]+\/trades\/balance$/ },
  { route: "/api/hosted/leagues/:id/trades/value", re: /^\/api\/hosted\/leagues\/[^/]+\/trades\/value$/ },
  { route: "/api/hosted/leagues/:id/assistant/settings/preview", re: /^\/api\/hosted\/leagues\/[^/]+\/assistant\/settings\/preview$/ },
  { route: "/api/hosted/leagues/:id/roster-import/preview", re: /^\/api\/hosted\/leagues\/[^/]+\/roster-import\/preview$/ },
  // The app's trade preview (appApiTradeWrites.routes.ts) runs the website's, and a phone building an offer checks it often.
  { route: "/api/app/v1/leagues/:id/trades/preview", re: /^\/api\/app\/v1\/leagues\/[^/]+\/trades\/preview$/ },
];

/**
 * Express middleware for /api/hosted: once a write succeeds (status below 400), drop the league's cached
 * reads. A league-scoped URL bumps that league (the id may be a league number, hence `resolve`); a draft-scoped
 * URL bumps the draft's league (`resolveDraft`, football playoff spec SC1: a draft week of picks must not empty
 * every league's cache); any other hosted write (trades, joins, imports), or a draft that cannot be resolved,
 * bumps every league.
 */
export function leagueWriteBump(resolve: (idOrNumber: string) => Promise<string>, resolveDraft?: (draftId: string) => Promise<string>) {
  return (req: any, res: any, next: any) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
    const path = String(req.originalUrl ?? req.url ?? "").split("?")[0];
    if (NO_BUMP.some((re) => re.test(path))) return next();
    if (req.method === "POST" && READ_ONLY_POSTS.some((r) => r.re.test(path))) return next();
    const m = /^\/api\/(?:hosted|app\/v1)\/leagues\/([^/]+)(\/|$)/.exec(path);
    const dm = resolveDraft ? /^\/api\/(?:hosted|app\/v1)\/drafts\/([^/]+)(\/|$)/.exec(path) : null;
    res.on("finish", () => {
      if (res.statusCode >= 400) return;
      if (m) { resolve(decodeURIComponent(m[1])).then((id) => bumpLeague(id), () => bumpAllLeagues()); return; }
      if (dm && resolveDraft) { resolveDraft(decodeURIComponent(dm[1])).then((id) => bumpLeague(id), () => bumpAllLeagues()); return; }
      bumpAllLeagues();
    });
    next();
  };
}
