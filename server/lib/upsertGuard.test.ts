/**
 * guardedSet against a real Postgres (pglite): an unchanged row is not
 * rewritten (its updated_at stays put), a changed row is, NULL to NULL is
 * "unchanged", and the batch size stays under the bind-parameter limit.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { getTableColumns, sql } from "drizzle-orm";
import { pgTable, varchar, integer, real, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { guardedSet, lastPerKey, upsertBatchSize, PG_MAX_BIND_PARAMS } from "./upsertGuard";
import { hitterSeasonStats, pitcherSeasonStats, minorLeagueStats } from "@shared/models/stats";
import { externalProjections } from "@shared/models/externalProjections";

const stats = pgTable("t_stats", {
  playerId: varchar("player_id").notNull(),
  season: integer("season").notNull(),
  hr: integer("hr"),
  avg: real("avg"),
  updatedAt: timestamp("updated_at"),
}, (t) => [uniqueIndex("t_stats_key").on(t.playerId, t.season)]);

async function setup() {
  const client = new PGlite();
  await client.exec(`CREATE TABLE t_stats (player_id varchar NOT NULL, season integer NOT NULL, hr integer, avg real, updated_at timestamp, UNIQUE (player_id, season))`);
  return drizzle(client);
}

const upsert = (db: any, rows: any[]) =>
  db.insert(stats).values(rows).onConflictDoUpdate({
    target: [stats.playerId, stats.season],
    ...guardedSet(stats, { hr: sql`excluded.hr`, avg: sql`excluded.avg`, updatedAt: sql`excluded.updated_at` }),
  });

test("guardedSet: unchanged rows keep their stamp, changed rows are rewritten", async () => {
  const db = await setup();
  const t1 = new Date("2026-10-01T09:00:00Z");
  const t2 = new Date("2026-10-02T09:00:00Z");
  await upsert(db, [
    { playerId: "a", season: 2026, hr: 10, avg: 0.25, updatedAt: t1 },
    { playerId: "b", season: 2026, hr: null, avg: null, updatedAt: t1 },
    { playerId: "c", season: 2026, hr: 5, avg: 0.3, updatedAt: t1 },
  ]);
  // Next night: a unchanged, b still all-null (unchanged), c hit a home run.
  await upsert(db, [
    { playerId: "a", season: 2026, hr: 10, avg: 0.25, updatedAt: t2 },
    { playerId: "b", season: 2026, hr: null, avg: null, updatedAt: t2 },
    { playerId: "c", season: 2026, hr: 6, avg: 0.3, updatedAt: t2 },
  ]);
  const rows = (await db.select().from(stats).orderBy(stats.playerId)) as any[];
  assert.deepEqual(rows.map((r) => [r.playerId, r.hr, r.updatedAt.toISOString()]), [
    ["a", 10, t1.toISOString()],
    ["b", null, t1.toISOString()],
    ["c", 6, t2.toISOString()],
  ]);
});

test("guardedSet: rejects a key that is not a column, and a set with only stamps", () => {
  assert.throws(() => guardedSet(stats, { nope: sql`excluded.nope` }), /not a column/);
  assert.throws(() => guardedSet(stats, { updatedAt: sql`excluded.updated_at` }), /no data columns/);
});

test("upsertBatchSize: 500 rows for every ingested stat table, always under the bind limit", () => {
  for (const table of [hitterSeasonStats, pitcherSeasonStats, minorLeagueStats, externalProjections]) {
    const n = upsertBatchSize(table);
    assert.equal(n, 500);
    assert.ok(n * Object.keys(getTableColumns(table)).length <= PG_MAX_BIND_PARAMS);
  }
  const wide = pgTable("t_wide", Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`c${i}`, integer(`c${i}`)])));
  assert.equal(upsertBatchSize(wide), Math.floor(PG_MAX_BIND_PARAMS / 200));
});

test("lastPerKey keeps one row per key, the last listed, in its later position", () => {
  const rows = [{ k: "a", v: 1 }, { k: "b", v: 2 }, { k: "a", v: 3 }];
  assert.deepEqual(lastPerKey(rows, (r) => r.k), [{ k: "b", v: 2 }, { k: "a", v: 3 }]);
});
