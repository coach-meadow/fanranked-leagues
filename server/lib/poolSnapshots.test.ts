import { test } from "node:test";
import assert from "node:assert/strict";
import { PoolSnapshots, jsonCodec, penaltyCodec, type SnapshotStore } from "./poolSnapshots";

/** In-memory stand-in for the pool_snapshots table. */
function memoryStore() {
  const rows = new Map<string, { stamp: string; payload: string }>();
  const calls = { read: 0, write: 0, deleted: [] as string[] };
  let failWith: unknown = null;
  const store: SnapshotStore = {
    async read(key, stamp) {
      calls.read++;
      if (failWith) throw failWith;
      const r = rows.get(key);
      return r && r.stamp === stamp ? r.payload : null;
    },
    async write(key, stamp, payload) {
      calls.write++;
      if (failWith) throw failWith;
      rows.set(key, { stamp, payload });
    },
    async deletePrefix(prefix) {
      calls.deleted.push(prefix);
      for (const k of Array.from(rows.keys())) if (k.startsWith(prefix)) rows.delete(k);
    },
  };
  return { store, rows, calls, fail: (e: unknown) => { failWith = e; } };
}

const pool = [{ id: "p1", name: "A", sourceCount: 3, rankRange: { min: 1, max: 4 } }, { id: "p2", name: "B", sourceCount: 0 }];

test("a saved pool warm-starts once, and only for the same stamp", async () => {
  const m = memoryStore();
  const writer = new PoolSnapshots(m.store);
  await writer.write("players:rankings:dynasty", "s1", pool, jsonCodec, writer.currentGeneration);
  assert.equal(m.calls.write, 1);

  const fresh = new PoolSnapshots(m.store); // a new process after a deploy
  assert.equal(await fresh.read("players:rankings:dynasty", "s2", jsonCodec), null, "stamp moved: rebuild");

  const again = new PoolSnapshots(m.store);
  assert.deepEqual(await again.read("players:rankings:dynasty", "s1", jsonCodec), pool);
  assert.equal(await again.read("players:rankings:dynasty", "s1", jsonCodec), null, "second cold read in one process rebuilds");
});

test("an invalidation blocks warm starts for matching keys and deletes their rows", async () => {
  const m = memoryStore();
  const snaps = new PoolSnapshots(m.store);
  await snaps.write("players:rankings:season_long", "s1", pool, jsonCodec, 0);
  await snaps.write("players:penaltyRankData", "s1", pool, jsonCodec, 0);

  snaps.invalidate("players:rankings:");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(m.calls.deleted, ["players:rankings:"]);
  assert.equal(m.rows.has("players:rankings:season_long"), false);
  assert.equal(m.rows.has("players:penaltyRankData"), true);
  assert.equal(snaps.canWarmStart("players:rankings:season_long"), false);
  assert.equal(snaps.canWarmStart("players:penaltyRankData"), true);
});

test("a build that overlapped an invalidation is not saved", async () => {
  const m = memoryStore();
  const snaps = new PoolSnapshots(m.store);
  const gen = snaps.currentGeneration; // build starts
  snaps.invalidate("players:");         // admin edit lands mid-build
  await snaps.write("players:rankings:dynasty", "s1", pool, jsonCodec, gen);
  assert.equal(m.calls.write, 0);
  await snaps.write("players:rankings:dynasty", "s1", pool, jsonCodec, snaps.currentGeneration);
  assert.equal(m.calls.write, 1, "the next build saves normally");
});

test("missing table and corrupt rows read as no snapshot, and back off", async () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    let t = 0;
    const m = memoryStore();
    m.fail(Object.assign(new Error('relation "pool_snapshots" does not exist'), { code: "42P01" }));
    const snaps = new PoolSnapshots(m.store, () => t);
    assert.equal(await snaps.read("players:rankings:dynasty", "s1", jsonCodec), null);
    await snaps.write("players:rankings:prospects", "s1", pool, jsonCodec, 0);
    assert.equal(m.calls.write, 0, "no writes while backed off");
    t += 11 * 60 * 1000;
    m.fail(null);
    await snaps.write("players:rankings:prospects", "s1", pool, jsonCodec, 0);
    assert.equal(m.calls.write, 1, "retries after the backoff");

    m.rows.set("players:rankings:football_dynasty", { stamp: "s1", payload: "not-gzip" });
    assert.equal(await new PoolSnapshots(m.store).read("players:rankings:football_dynasty", "s1", jsonCodec), null);
  } finally {
    console.warn = warn;
  }
});

test("penalty codec round-trips Maps and Sets", async () => {
  const data = {
    sourceMaxRankByMode: new Map([["src:dynasty", 500], ["src:prospects", 100]]),
    sourcePlayersByMode: new Map([["src:dynasty", new Set(["p1", "p2"])]]),
  };
  const m = memoryStore();
  await new PoolSnapshots(m.store).write("players:penaltyRankData", "s1", data, penaltyCodec, 0);
  const back = await new PoolSnapshots(m.store).read("players:penaltyRankData", "s1", penaltyCodec);
  assert.deepEqual(back, data);
});
