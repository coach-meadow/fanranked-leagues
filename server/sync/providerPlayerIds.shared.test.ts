/**
 * loadProviderIdMemo over a fake db: every league on a provider shares one download of the saved ids until the rows
 * change, each memo still works on its own copy, and a failed read still syncs without the memo.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";

type Row = { providerPlayerId: string; playerId: string };
const table: Record<string, { stamp: { n: string; newest: string | null }; rows: Row[] }> = {
  fantrax: { stamp: { n: "2", newest: "2026-11-23 08:14:00.1+00" }, rows: [{ providerPlayerId: "05h2u", playerId: "pl-judge" }, { providerPlayerId: "04abc", playerId: "pl-skenes" }] },
  espn: { stamp: { n: "1", newest: "2026-10-24 08:56:57.4+00" }, rows: [{ providerPlayerId: "33712", playerId: "pl-judge" }] },
};
const reads = { stamp: 0, rows: 0 };
const saved: Row[][] = [];
/** Rows sent with "on conflict do nothing" (a fill-only memo's save). */
const filled: Row[][] = [];
let failReads = false;
/** The provider is the first value bound into the scope filter (`provider = $1 and sport = $2`). */
const providerOf = (where: { queryChunks: unknown[] }): string =>
  where.queryChunks.find((c): c is string => typeof c === "string" && c in table) ?? "fantrax";
const db = {
  select: (fields: Record<string, unknown>) => ({
    from: () => ({
      where: async (where: { queryChunks: unknown[] }) => {
        if (failReads) throw new Error("connection reset");
        const t = table[providerOf(where)];
        if ("n" in fields) { reads.stamp++; return [t.stamp]; }
        reads.rows++;
        return t.rows;
      },
    }),
  }),
  insert: () => ({ values: (rows: Row[]) => ({ onConflictDoUpdate: async () => { saved.push(rows); }, onConflictDoNothing: async () => { filled.push(rows); } }) }),
};
mock.module("../db.ts", { namedExports: { db } });
const { loadProviderIdMemo } = await import("./providerPlayerIds");

test("leagues on one provider share one download; another provider reads its own", async () => {
  const first = await loadProviderIdMemo("fantrax", "baseball");
  const second = await loadProviderIdMemo("fantrax", "baseball");
  assert.equal(first.size, 2);
  assert.equal(second.rescue("05h2u")?.id, "pl-judge");
  assert.deepEqual(reads, { stamp: 2, rows: 1 });
  const espn = await loadProviderIdMemo("espn", "baseball");
  assert.equal(espn.rescue("33712")?.id, "pl-judge");
  assert.equal(espn.rescue("05h2u"), null);
  assert.deepEqual(reads, { stamp: 3, rows: 2 });
});

test("a memo learns into its own copy: the shared rows stay as loaded", async () => {
  const learner = await loadProviderIdMemo("fantrax", "baseball");
  learner.learn("09new", "pl-griffin");
  assert.deepEqual(await learner.flush(), { learned: 1, persisted: true });
  assert.equal(learner.size, 3);
  assert.equal(saved.length, 1);
  // The fake save leaves the stamp alone, so the next league gets the shared rows: still the two that were loaded.
  const next = await loadProviderIdMemo("fantrax", "baseball");
  assert.equal(next.size, 2);
  assert.equal(next.rescue("09new"), null);
});

test("saved rows move the stamp: the next league reads them", async () => {
  const before = reads.rows;
  table.fantrax = { stamp: { n: "3", newest: "2026-11-24 08:02:11.9+00" }, rows: [...table.fantrax.rows, { providerPlayerId: "09new", playerId: "pl-griffin" }] };
  const memo = await loadProviderIdMemo("fantrax", "baseball");
  assert.equal(reads.rows, before + 1);
  assert.equal(memo.rescue("09new")?.id, "pl-griffin");
});

test("a failed read: the sync goes on with an empty memo", async (t) => {
  t.mock.method(console, "warn", () => {});
  failReads = true;
  const memo = await loadProviderIdMemo("fantrax", "baseball");
  failReads = false;
  assert.equal(memo.size, 0);
  assert.equal(memo.rescue("05h2u"), null);
});

test("a fill-only memo saves with on conflict do nothing, so a saved id is never re-pointed", async () => {
  const memo = await loadProviderIdMemo("fantrax", "baseball", { fillOnly: true });
  const before = saved.length;
  memo.learn("05h2u", "pl-forged");
  memo.learn("10new", "pl-new");
  assert.deepEqual(await memo.flush(), { learned: 1, persisted: true });
  assert.deepEqual(filled, [[{ provider: "fantrax", sport: "baseball", providerPlayerId: "10new", playerId: "pl-new" }]]);
  assert.equal(saved.length, before, "nothing went through the upsert");
});
