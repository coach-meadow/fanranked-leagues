// test-isolation: own-process (the last test sweeps every cache in the process at a clock two hours ahead)
import { test } from "node:test";
import assert from "node:assert/strict";
import { cachedRangeLines, clearValueLinesCache, rangeLinesCacheSize, RANGE_LINES_IDLE_MS, RANGE_LINES_MAX_KEYS } from "./actualLines";
import { sweepAllCaches } from "../cache";

const lines = (tag: string) => ({ hitters: [{ name: tag }] as any[], pitchers: [] as any[] });
const HOUR = 60 * 60 * 1000;

test("date-range lines stay bounded however many distinct ranges are read", async () => {
  clearValueLinesCache();
  for (let i = 0; i < RANGE_LINES_MAX_KEYS * 3; i++) {
    await cachedRangeLines(`2026|range|2026-04-01|day-${i}`, HOUR, async () => lines(String(i)));
  }
  assert.equal(rangeLinesCacheSize(), RANGE_LINES_MAX_KEYS);
  clearValueLinesCache();
  assert.equal(rangeLinesCacheSize(), 0);
});

test("a cached range is served without a reload; the least recently read range goes first", async () => {
  clearValueLinesCache();
  let loads = 0;
  const load = (tag: string) => async () => { loads++; return lines(tag); };
  await cachedRangeLines("hot", HOUR, load("hot"));
  for (let i = 0; i < RANGE_LINES_MAX_KEYS - 1; i++) await cachedRangeLines(`cold-${i}`, HOUR, load(String(i)));
  assert.equal(loads, RANGE_LINES_MAX_KEYS);
  assert.deepEqual(await cachedRangeLines("hot", HOUR, load("again")), lines("hot"), "a hit, same lines");
  assert.equal(loads, RANGE_LINES_MAX_KEYS, "no reload on a hit");
  await cachedRangeLines("one-more", HOUR, load("x")); // past the cap: cold-0 (least recently read) goes, not hot
  assert.deepEqual(await cachedRangeLines("hot", HOUR, load("again")), lines("hot"));
  const before = loads;
  await cachedRangeLines("cold-0", HOUR, load("cold-0 reloaded"));
  assert.equal(loads, before + 1, "cold-0 was evicted and loads again");
  clearValueLinesCache();
});

test("a stale range is still served at once and refreshed behind the read (stale-while-revalidate unchanged)", async () => {
  clearValueLinesCache();
  await cachedRangeLines("swr", HOUR, async () => lines("old"));
  // ttlMs -1: the entry is already stale on the next read.
  const served = await cachedRangeLines("swr", -1, async () => lines("new"));
  assert.deepEqual(served, lines("old"));
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(await cachedRangeLines("swr", HOUR, async () => lines("unused")), lines("new"));
  clearValueLinesCache();
});

test("a range nobody reads for the idle window is dropped by the shared cache sweep", async () => {
  clearValueLinesCache();
  await cachedRangeLines("idle", HOUR, async () => lines("idle"));
  assert.equal(rangeLinesCacheSize(), 1);
  sweepAllCaches(Date.now() + RANGE_LINES_IDLE_MS + 1_000);
  assert.equal(rangeLinesCacheSize(), 0);
});
