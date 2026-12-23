import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createBoundedCache,
  cacheGet,
  cacheSet,
  cacheInvalidate,
  cacheInvalidatePrefix,
  cacheGetOrCompute,
  dayKey,
  DAY_KEYED_TTL_MS,
  DEFAULT_STORE_MAX_ENTRIES,
  sweepAllCaches,
  allCacheStats,
} from "./cache";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("bounded cache: evicts least-recently-used past maxEntries", () => {
  const c = createBoundedCache<string>({ name: "t", maxEntries: 3 });
  c.set("a", "1", 60_000);
  c.set("b", "2", 60_000);
  c.set("c", "3", 60_000);
  // Touch "a" so "b" becomes the least recently used.
  assert.equal(c.get("a"), "1");
  c.set("d", "4", 60_000);
  assert.equal(c.size, 3);
  assert.equal(c.get("b"), undefined);
  assert.equal(c.get("a"), "1");
  assert.equal(c.get("c"), "3");
  assert.equal(c.get("d"), "4");
});

test("bounded cache: evicts by total bytes for Buffer values", () => {
  const c = createBoundedCache<Buffer>({ name: "t", maxEntries: 100, maxBytes: 100 });
  c.set("a", Buffer.alloc(40), 60_000);
  c.set("b", Buffer.alloc(40), 60_000);
  assert.equal(c.bytes, 80);
  c.set("c", Buffer.alloc(40), 60_000); // 120 > 100 -> evict "a"
  assert.equal(c.size, 2);
  assert.equal(c.bytes, 80);
  assert.equal(c.get("a"), undefined);
  assert.ok(c.get("b"));
  assert.ok(c.get("c"));
  // Overwriting a key replaces its byte count instead of double-counting.
  c.set("c", Buffer.alloc(10), 60_000);
  assert.equal(c.bytes, 50);
  c.delete("b");
  assert.equal(c.bytes, 10);
  c.clear();
  assert.equal(c.bytes, 0);
  assert.equal(c.size, 0);
});

test("bounded cache: TTL expiry and prefix delete", async () => {
  const c = createBoundedCache<string>({ name: "t", maxEntries: 10 });
  c.set("x", "1", 10);
  assert.equal(c.get("x"), "1");
  await sleep(25);
  assert.equal(c.get("x"), undefined);
  assert.equal(c.size, 0);

  c.set("blog:one:headline", "h", 60_000);
  c.set("blog:one:movers", "m", 60_000);
  c.set("blog:two:headline", "h2", 60_000);
  c.deletePrefix("blog:one:");
  assert.equal(c.get("blog:one:headline"), undefined);
  assert.equal(c.get("blog:one:movers"), undefined);
  assert.equal(c.get("blog:two:headline"), "h2");
});

test("bounded cache: getOrCompute dedupes concurrent misses into one compute", async () => {
  const c = createBoundedCache<Buffer>({ name: "t", maxEntries: 10 });
  let calls = 0;
  const compute = async () => {
    calls += 1;
    await sleep(20);
    return Buffer.from("png");
  };
  assert.equal(c.getInflight("k"), undefined);
  const p1 = c.getOrCompute("k", 60_000, compute);
  assert.ok(c.getInflight("k"), "compute is in flight");
  const results = await Promise.all([p1, c.getOrCompute("k", 60_000, compute), c.getOrCompute("k", 60_000, compute)]);
  assert.equal(calls, 1);
  assert.ok(results.every((r) => r.equals(Buffer.from("png"))));
  assert.equal(c.getInflight("k"), undefined);
  // Cached now: no further compute.
  await c.getOrCompute("k", 60_000, compute);
  assert.equal(calls, 1);
});

test("bounded cache: a rejected compute is not cached and clears in-flight", async () => {
  const c = createBoundedCache<string>({ name: "t", maxEntries: 10 });
  let calls = 0;
  const failing = async () => {
    calls += 1;
    throw new Error("boom");
  };
  await assert.rejects(c.getOrCompute("k", 60_000, failing), /boom/);
  assert.equal(c.getInflight("k"), undefined);
  assert.equal(c.get("k"), undefined);
  const ok = await c.getOrCompute("k", 60_000, async () => "fine");
  assert.equal(ok, "fine");
  assert.equal(calls, 1);
});

test("default store: original API still works and cacheGetOrCompute dedupes", async () => {
  cacheSet("cache-test:a", { v: 1 }, 60_000);
  cacheSet("cache-test:b", { v: 2 }, 60_000);
  assert.deepEqual(cacheGet("cache-test:a"), { v: 1 });
  cacheInvalidate("cache-test:a");
  assert.equal(cacheGet("cache-test:a"), undefined);
  cacheInvalidatePrefix("cache-test:");
  assert.equal(cacheGet("cache-test:b"), undefined);

  let calls = 0;
  const compute = async () => {
    calls += 1;
    await sleep(10);
    return calls;
  };
  const [x, y] = await Promise.all([
    cacheGetOrCompute("cache-test:c", 60_000, compute),
    cacheGetOrCompute("cache-test:c", 60_000, compute),
  ]);
  assert.equal(x, 1);
  assert.equal(y, 1);
  assert.equal(calls, 1);
  cacheInvalidate("cache-test:c");
});

test("bounded cache: invalidating during a compute drops that result and the next call recomputes", async () => {
  const c = createBoundedCache<number>({ name: "t", maxEntries: 10 });
  let calls = 0;
  const slow = async () => {
    const n = ++calls;
    await sleep(20);
    return n;
  };
  const p1 = c.getOrCompute("k", 60_000, slow);
  c.delete("k"); // e.g. clearLeagueProjectionCache() while a build is running
  assert.equal(c.getInflight("k"), undefined, "invalidation forgets the in-flight compute");
  const p2 = c.getOrCompute("k", 60_000, slow); // starts a fresh compute, does not join p1
  assert.equal(await p1, 1, "the superseded caller still gets its own result");
  assert.equal(await p2, 2);
  assert.equal(c.get("k"), 2, "only the post-invalidation result is stored");
  assert.equal(calls, 2);

  // clear() and deletePrefix() behave the same way.
  const p3 = c.getOrCompute("z:1", 60_000, slow);
  c.clear();
  await p3;
  assert.equal(c.get("z:1"), undefined);
  const p4 = c.getOrCompute("z:2", 60_000, slow);
  c.deletePrefix("z:");
  await p4;
  assert.equal(c.get("z:2"), undefined);
});

test("bounded cache: a synchronous throw from compute is a rejection, not a crash", async () => {
  const c = createBoundedCache<string>({ name: "t", maxEntries: 10 });
  const sync = () => {
    throw new Error("sync-boom");
  };
  await assert.rejects(c.getOrCompute("k", 60_000, sync as unknown as () => Promise<string>), /sync-boom/);
  assert.equal(c.getInflight("k"), undefined);
});

test("bounded cache: values() yields live entries only", async () => {
  const c = createBoundedCache<string>({ name: "t", maxEntries: 10 });
  c.set("a", "1", 60_000);
  c.set("b", "2", 5);
  c.set("c", "3", 60_000);
  await sleep(15);
  assert.deepEqual(Array.from(c.values()), ["1", "3"]);
});

test("dayKey: calendar day in the given zone, flips at that zone's midnight", () => {
  // 03:30Z on Aug 15 is still Aug 14 in New York (EDT, UTC-4) and Los Angeles.
  const t = new Date("2026-08-15T03:30:00Z");
  assert.equal(dayKey("America/New_York", t), "2026-08-14");
  assert.equal(dayKey("America/Los_Angeles", t), "2026-08-14");
  assert.equal(dayKey("UTC", t), "2026-08-15");
  // 04:00Z is midnight EDT: New York rolls over, LA does not.
  const t2 = new Date("2026-08-15T04:00:00Z");
  assert.equal(dayKey("America/New_York", t2), "2026-08-15");
  assert.equal(dayKey("America/Los_Angeles", t2), "2026-08-14");
  assert.ok(DAY_KEYED_TTL_MS > 24 * 60 * 60 * 1000);
});

test("bounded cache: a non-positive TTL is an immediate miss (token refresh margin > expires_in)", () => {
  const c = createBoundedCache<string>({ name: "t", maxEntries: 4 });
  c.set("tok", "abc", -1);
  assert.equal(c.get("tok"), undefined);
  c.set("tok", "abc", 0);
  assert.equal(c.get("tok"), undefined);
});

test("day-keyed entries: yesterday's key is a miss today, and null is a cacheable value", () => {
  const c = createBoundedCache<string | null>({ name: "t", maxEntries: 8 });
  const y = new Date("2026-08-14T20:00:00Z"), t = new Date("2026-08-15T20:00:00Z");
  c.set(`${dayKey("America/New_York", y)}:123`, null, DAY_KEYED_TTL_MS);
  assert.equal(c.has(`${dayKey("America/New_York", y)}:123`), true, "a cached null miss counts as present");
  assert.equal(c.get(`${dayKey("America/New_York", y)}:123`), null);
  assert.equal(c.has(`${dayKey("America/New_York", t)}:123`), false, "the next day's key does not hit");
});

test("sweepExpired drops expired entries nobody reads again and keeps live ones", async () => {
  const c = createBoundedCache<string>({ name: "t-sweep", maxEntries: 100 });
  c.set("short-1", "a", 10);
  c.set("short-2", "b", 10);
  c.set("long", "c", 60_000);
  await sleep(25);
  assert.equal(c.size, 3, "expired entries linger until read or swept");
  assert.equal(c.sweepExpired(), 2);
  assert.equal(c.size, 1);
  assert.equal(c.get("long"), "c");
});

test("eviction drops expired entries before any live one, then least recently used", async () => {
  const c = createBoundedCache<string>({ name: "t-evict-order", maxEntries: 3 });
  c.set("pool", "big", 60_000);   // oldest insert, but read constantly
  c.set("stale", "x", 10);
  c.set("other", "y", 60_000);
  await sleep(25);
  c.get("pool");
  c.set("new", "z", 60_000);      // over the cap: the expired entry goes, nothing live
  assert.equal(c.get("pool"), "big");
  assert.equal(c.get("other"), "y");
  assert.equal(c.get("new"), "z");
  c.get("pool");
  c.set("newer", "w", 60_000);    // over again: least recently used live entry ("other") goes
  assert.equal(c.get("other"), undefined);
  assert.equal(c.get("pool"), "big");
});

test("default store is bounded (generous cap, not Infinity)", () => {
  assert.ok(Number.isFinite(DEFAULT_STORE_MAX_ENTRIES));
  assert.ok(DEFAULT_STORE_MAX_ENTRIES >= 5_000);
});

test("ranking invalidators also drop the custom-consensus pools and the per-player reads", async () => {
  const { customConsensusPoolCache, playerReadCache, invalidateRankingCaches, invalidateRankingCachesForMode } = await import("./cache");
  customConsensusPoolCache.set("players:rankings:dynasty:custom:abc", { pool: 1 }, 60_000);
  customConsensusPoolCache.set("players:rankings:football_dynasty:custom:def", { pool: 2 }, 60_000);
  playerReadCache.set("comparison:259", "{}", 60_000);

  // A football scrape leaves baseball custom pools alone but clears per-player reads.
  invalidateRankingCachesForMode("football_dynasty");
  assert.ok(customConsensusPoolCache.has("players:rankings:dynasty:custom:abc"));
  assert.ok(!customConsensusPoolCache.has("players:rankings:football_dynasty:custom:def"));
  assert.ok(!playerReadCache.has("comparison:259"));

  playerReadCache.set("comparison:259", "{}", 60_000);
  invalidateRankingCaches();
  assert.equal(customConsensusPoolCache.size, 0);
  assert.equal(playerReadCache.size, 0);
});

test("getOrCompute: the TTL may depend on the value (a short hold for an empty answer); 0 stores nothing", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const c = createBoundedCache<string[]>({ name: "t", maxEntries: 10 });
  const ttl = (v: string[]) => (v.length ? 60_000 : 1_000);
  let calls = 0;
  const empty = async () => { calls += 1; return [] as string[]; };
  await c.getOrCompute("e", ttl, empty);
  await c.getOrCompute("e", ttl, empty);
  assert.equal(calls, 1, "held for its short TTL");
  t.mock.timers.tick(1_001);
  await c.getOrCompute("e", ttl, empty);
  assert.equal(calls, 2, "read again once it expires");
  await c.getOrCompute("full", ttl, async () => ["x"]);
  t.mock.timers.tick(59_000);
  assert.deepEqual(c.get("full"), ["x"], "a full answer keeps its long TTL");
  await c.getOrCompute("none", () => 0, async () => ["y"]);
  assert.equal(c.has("none"), false);
  assert.deepEqual(await cacheGetOrCompute<string[]>("cache-test:fn-ttl", ttl, async () => ["z"]), ["z"]);
  assert.deepEqual(cacheGet("cache-test:fn-ttl"), ["z"]);
});

test("the shared sweep reaches every bounded cache: expired entries go without any read, live ones stay", async () => {
  const c = createBoundedCache<string>({ name: "t-shared-sweep", maxEntries: 100 });
  c.set("a", "1", 10);
  c.set("b", "2", 10);
  c.set("live", "3", 60 * 60 * 1000);
  await sleep(25);
  // No read of "a" or "b", and far under maxEntries: before Dec 12 2026 nothing would ever have dropped them.
  assert.equal(c.size, 3);
  const swept = sweepAllCaches();
  assert.ok(swept >= 2);
  assert.equal(c.size, 1);
  assert.equal(c.get("live"), "3");
});

test("allCacheStats lists every store with its entries and tracked bytes", () => {
  const c = createBoundedCache<string>({ name: "t-stats", maxEntries: 10 });
  c.set("k", "hello", 60_000);
  const mine = allCacheStats().find((s) => s.name === "t-stats");
  assert.deepEqual(mine, { name: "t-stats", entries: 1, bytes: 5 });
  assert.ok(allCacheStats().some((s) => s.name === "default"), "the default store is listed too");
});
