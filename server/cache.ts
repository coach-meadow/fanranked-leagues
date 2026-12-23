/**
 * In-memory TTL cache to reduce Supabase egress (and, for the bounded flavour,
 * to keep rendered PNG buffers from growing the heap without limit).
 *
 * Two entry points share one implementation:
 *
 *  - The module-level `cacheGet` / `cacheSet` / `cacheInvalidate` /
 *    `cacheInvalidatePrefix` / `cacheGetOrCompute` functions operate on a
 *    single process-wide store (the original API, unchanged). It is capped at
 *    DEFAULT_STORE_MAX_ENTRIES with LRU eviction, and a sweep every few
 *    minutes drops expired entries nobody reads again.
 *  - `createBoundedCache()` returns an isolated LRU store with a max entry
 *    count and an optional max total byte size, for large values such as
 *    image buffers. Least-recently-used entries are evicted first.
 *
 * Every store, the default one and each bounded one, is swept by the same
 * timer.
 * An expired entry is never served, so the sweep changes no value a caller
 * reads, only how long the dead ones stay in memory.
 *
 * Both flavours dedupe concurrent misses: N callers of `getOrCompute` for the
 * same key while a compute is in flight share one promise and one compute.
 *
 * The biggest egress offender is getPlayersWithRankings() which runs 4
 * full-table SELECTs on every call. That data only changes when scrapers run
 * or votes are submitted, so caching with a short TTL + explicit invalidation
 * is safe.
 */

import { poolSnapshots } from "./lib/poolSnapshots";

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
  bytes: number;
}

export interface BoundedCacheOptions<T> {
  /** Label used in log lines. */
  name: string;
  /** Maximum number of live entries. Oldest-used entries are evicted past this. */
  maxEntries: number;
  /** Optional cap on the sum of `sizeOf(value)` across live entries. */
  maxBytes?: number;
  /** Size of one value in bytes; defaults to `Buffer.byteLength` for Buffers/strings, else 0. */
  sizeOf?: (value: T) => number;
}

function defaultSizeOf(value: unknown): number {
  if (Buffer.isBuffer(value)) return value.length;
  if (typeof value === "string") return Buffer.byteLength(value);
  return 0;
}

const DEFAULT_TTL_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Every store made in this process, for the sweep and the vitals cache report.
 * Weak, so a cache that goes out of scope (a test's, say) is still collected.
 */
const liveCaches = new Set<WeakRef<TtlLruCache<unknown>>>();

function forEachLiveCache(fn: (cache: TtlLruCache<unknown>) => void): void {
  for (const ref of Array.from(liveCaches)) {
    const cache = ref.deref();
    if (!cache) { liveCaches.delete(ref); continue; }
    fn(cache);
  }
}

/**
 * TTL + LRU cache. `Map` preserves insertion order, so moving a key to the end
 * on every read gives least-recently-used ordering for free: eviction walks
 * from the front.
 */
export class TtlLruCache<T = unknown> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private readonly inflight = new Map<string, Promise<T>>();
  private totalBytes = 0;
  readonly name: string;
  readonly maxEntries: number;
  readonly maxBytes: number;
  private readonly sizeOf: (value: T) => number;

  constructor(opts: BoundedCacheOptions<T>) {
    this.name = opts.name;
    this.maxEntries = opts.maxEntries;
    this.maxBytes = opts.maxBytes ?? Number.POSITIVE_INFINITY;
    this.sizeOf = opts.sizeOf ?? (defaultSizeOf as (value: T) => number);
    liveCaches.add(new WeakRef(this as unknown as TtlLruCache<unknown>));
  }

  get size(): number {
    return this.store.size;
  }

  get bytes(): number {
    return this.totalBytes;
  }

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.delete(key);
      return undefined;
    }
    // Refresh recency: re-insert at the end of the Map's iteration order.
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.data;
  }

  /** True if a live (unexpired) entry exists, without touching recency. */
  has(key: string): boolean {
    const entry = this.store.get(key);
    return !!entry && Date.now() <= entry.expiresAt;
  }

  /** Store `data` for `ttlMs`. A non-positive TTL stores nothing (and drops any live entry). */
  set(key: string, data: T, ttlMs: number = DEFAULT_TTL_MS): void {
    if (!(ttlMs > 0)) {
      this.delete(key);
      return;
    }
    const bytes = this.sizeOf(data);
    const prev = this.store.get(key);
    if (prev) {
      this.totalBytes -= prev.bytes;
      this.store.delete(key);
    }
    this.store.set(key, { data, expiresAt: Date.now() + ttlMs, bytes });
    this.totalBytes += bytes;
    this.evict();
  }

  /**
   * Drop `key`. Also forgets any in-flight compute for it, so the next
   * `getOrCompute` starts fresh and the superseded compute's result is not
   * stored (an invalidation during a compute must not resurrect stale data).
   */
  delete(key: string): void {
    this.inflight.delete(key);
    const entry = this.store.get(key);
    if (!entry) return;
    this.totalBytes -= entry.bytes;
    this.store.delete(key);
  }

  deletePrefix(prefix: string): void {
    for (const key of Array.from(this.store.keys())) {
      if (key.startsWith(prefix)) this.delete(key);
    }
    for (const key of Array.from(this.inflight.keys())) {
      if (key.startsWith(prefix)) this.inflight.delete(key);
    }
  }

  clear(): void {
    this.store.clear();
    this.inflight.clear();
    this.totalBytes = 0;
  }

  /** Live (unexpired) values in recency order, without touching recency. */
  *values(): IterableIterator<T> {
    const now = Date.now();
    for (const entry of this.store.values()) {
      if (now <= entry.expiresAt) yield entry.data;
    }
  }

  /** The in-flight compute for `key`, if one is running. */
  getInflight(key: string): Promise<T> | undefined {
    return this.inflight.get(key);
  }

  /**
   * Return the cached value or run `compute` once and cache its result for
   * `ttlMs`. Concurrent callers for the same key while the compute is running
   * share the same promise, so N simultaneous misses cost one compute.
   * A rejected compute is not cached; the next caller retries. `ttlMs` may be
   * a function of the computed value (a short hold for an empty answer, say);
   * a non-positive TTL stores nothing, as `set` does.
   */
  getOrCompute(key: string, ttlMs: number | ((value: T) => number), compute: () => Promise<T>): Promise<T> {
    const hit = this.get(key);
    if (hit !== undefined) return Promise.resolve(hit);
    const running = this.inflight.get(key);
    if (running) return running;

    // Promise chain (not an async IIFE) so a synchronous throw from `compute`
    // becomes a rejection and every callback below runs after `p` is assigned.
    const p: Promise<T> = Promise.resolve()
      .then(compute)
      .then((value) => {
        // Store only if this compute is still the current one for `key`: a
        // delete/clear during the compute means the result is already stale.
        if (this.inflight.get(key) === p) this.set(key, value, typeof ttlMs === "function" ? ttlMs(value) : ttlMs);
        return value;
      })
      .finally(() => {
        if (this.inflight.get(key) === p) this.inflight.delete(key);
      });
    this.inflight.set(key, p);
    return p;
  }

  /** Drop every expired entry now. Returns how many went. */
  sweepExpired(now: number = Date.now()): number {
    let n = 0;
    for (const [key, entry] of Array.from(this.store)) {
      if (now > entry.expiresAt) {
        this.delete(key);
        n++;
      }
    }
    return n;
  }

  private evict(): void {
    if (this.store.size <= this.maxEntries && this.totalBytes <= this.maxBytes) return;
    const now = Date.now();
    // Expired entries go first, regardless of recency.
    for (const [key, entry] of this.store) {
      if (now > entry.expiresAt) this.delete(key);
    }
    // Then least-recently-used from the front of the Map.
    while (this.store.size > 0 && (this.store.size > this.maxEntries || this.totalBytes > this.maxBytes)) {
      const oldest = this.store.keys().next().value as string;
      this.delete(oldest);
    }
  }
}

/** Create an isolated bounded cache (e.g. rendered PNG buffers). */
export function createBoundedCache<T>(opts: BoundedCacheOptions<T>): TtlLruCache<T> {
  return new TtlLruCache<T>(opts);
}

// --- Process-wide default store (original API) ---

/**
 * Generous on purpose. The store holds a handful of large ranking pools
 * (24 h TTL, read constantly, so always near the recent end of the LRU order)
 * and many small per-key entries. Eviction drops expired entries first and
 * only then the least recently used, so the cap only bites on a flood of
 * one-off keys, never on the hot pools.
 */
export const DEFAULT_STORE_MAX_ENTRIES = 5_000;
/** How often every store (the default one and each bounded one) drops expired entries nobody read again. */
export const DEFAULT_STORE_SWEEP_MS = 5 * 60 * 1000;

const store = new TtlLruCache<unknown>({ name: "default", maxEntries: DEFAULT_STORE_MAX_ENTRIES });

/** Drop the expired entries of every store in the process now. Returns how many went. */
export function sweepAllCaches(now: number = Date.now()): number {
  let n = 0;
  forEachLiveCache((cache) => {
    try { n += cache.sweepExpired(now); } catch { /* one cache never stops the sweep of the rest */ }
  });
  return n;
}

/** One store's size, for the vitals cache report. `bytes` is 0 where the cache does not size its values. */
export interface CacheStat { name: string; entries: number; bytes: number }

/** Every store's name, entry count and tracked bytes (expired entries not yet swept included). */
export function allCacheStats(): CacheStat[] {
  const out: CacheStat[] = [];
  forEachLiveCache((cache) => { out.push({ name: cache.name, entries: cache.size, bytes: cache.bytes }); });
  return out;
}

// Plumbing, not a job: an in-memory sweep with no I/O. unref'd so it never
// keeps the process (or a test run) alive.
setInterval(() => { sweepAllCaches(); }, DEFAULT_STORE_SWEEP_MS).unref();

export function cacheGet<T>(key: string): T | undefined {
  return store.get(key) as T | undefined;
}

export function cacheSet<T>(key: string, data: T, ttlMs: number = DEFAULT_TTL_MS): void {
  store.set(key, data, ttlMs);
}

export function cacheInvalidate(key: string): void {
  store.delete(key);
}

/** Invalidate all keys matching a prefix (e.g. "players:" clears all mode variants). */
export function cacheInvalidatePrefix(prefix: string): void {
  store.deletePrefix(prefix);
}

/**
 * Cached read-through with in-flight dedup on the default store: N concurrent
 * misses for `key` run `compute` once. `ttlMs` may be a function of the value.
 */
export function cacheGetOrCompute<T>(key: string, ttlMs: number | ((value: T) => number), compute: () => Promise<T>): Promise<T> {
  return store.getOrCompute(key, ttlMs as number | ((value: unknown) => number), compute as () => Promise<unknown>) as Promise<T>;
}

// --- Day-keyed caches ---

/**
 * Calendar day (`YYYY-MM-DD`) in `timeZone`. Caches whose contents only move
 * overnight (season splits, probable-pitcher lines) key entries as
 * `dayKey(zone) + ":" + id` and store them with `DAY_KEYED_TTL_MS`: the key
 * flips at local midnight so yesterday's entries stop being hit, and the TTL
 * plus the entry bound reap them.
 */
export function dayKey(timeZone: string, now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone });
}

/** TTL for day-keyed entries: outlives any one local day, reaps the previous one. */
export const DAY_KEYED_TTL_MS = 36 * 60 * 60 * 1000;

// --- Well-known cache key prefixes ---
export const CACHE_KEYS = {
  playersWithRankings: (mode: string) => `players:rankings:${mode}`,
  /** One input table of the consensus pools (players.storage.ts), downloaded once and shared by every board. */
  poolInput: (name: string) => `players:inputs:${name}`,
  playerRatings: (mode: string) => `players:ratings:${mode}`,
  slugMap: "players:slugMap",
} as const;

/**
 * Pro custom-consensus pools (one per mode + source combo, each MB-sized).
 * Kept out of the default store so a burst of distinct combos can't crowd it;
 * 20 pools, two keys each (data + ":fresh" stamp marker). Keys keep the
 * `players:rankings:<mode>:custom:` shape so the invalidators below match them.
 */
export const customConsensusPoolCache = createBoundedCache<unknown>({ name: "custom-consensus-pools", maxEntries: 40 });

/**
 * Serialized JSON of the public per-player reads (player page payload,
 * comparison, histories, stats, sources). Values are strings, so the byte cap
 * is real; entries are short-lived (60 s to 1 h) and also dropped by every
 * ranking invalidation below, so a scrape or staff publish shows up at once.
 */
export const playerReadCache = createBoundedCache<string>({
  name: "player-reads",
  maxEntries: 4_000,
  maxBytes: 64 * 1024 * 1024,
});

/** Bumped by every ranking invalidation, so a pool input download that was
 *  already running when one landed is never saved as current. */
let rankingInvalidations = 0;
export const rankingInvalidationCount = (): number => rankingInvalidations;

/** Invalidate all ranking-related caches (admin edits, player merges — broad
 *  changes whose blast radius is unclear). */
export function invalidateRankingCaches(): void {
  rankingInvalidations++;
  cacheInvalidatePrefix("players:");
  poolSnapshots.invalidate("players:");
  customConsensusPoolCache.clear();
  playerReadCache.clear();
}

/**
 * Invalidate only the ranking pools a scrape in `mode` can affect, leaving the
 * ratings caches and slug map alone (a scrape changes neither). Every pool
 * embeds the season_long/dynasty/prospects consensus buckets, so a scrape in
 * one of those modes touches all pools; any other mode only feeds its own.
 * (The football_dynasty prefix also matches football_dynasty_sf — harmless
 * over-invalidation, and the sf pool genuinely shares the 1QB FRV ratings.)
 */
export function invalidateRankingCachesForMode(mode: string): void {
  rankingInvalidations++;
  // The pool inputs a scrape writes: its mode's entries and its source row. Players
  // go too, since a few player writers (the minor league roster sync) skip
  // updated_at and a scrape has always been what refreshed them.
  cacheInvalidate(CACHE_KEYS.poolInput(`entries:${mode}`));
  cacheInvalidate(CACHE_KEYS.poolInput("sources"));
  cacheInvalidatePrefix(CACHE_KEYS.poolInput("players:"));
  cacheInvalidate("players:penaltyRankData");
  cacheInvalidate("players:penaltyRankData:fresh");
  poolSnapshots.invalidate("players:penaltyRankData");
  const prefix = mode === "season_long" || mode === "dynasty" || mode === "prospects"
    ? "players:rankings:"
    : `players:rankings:${mode}`;
  cacheInvalidatePrefix(prefix);
  poolSnapshots.invalidate(prefix);
  customConsensusPoolCache.deletePrefix(prefix);
  // Per-player reads embed comparison/source data from every mode; a scrape
  // lands every ~15 minutes at most, so dropping them all is cheap.
  playerReadCache.clear();
}
