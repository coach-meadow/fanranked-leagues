import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { TestPg } from "../../server/hosted/testDb";
import { drizzle } from "drizzle-orm/pglite";
import { buildNewDatabase } from "../../server/setup/newDatabase";

process.env.SUPABASE_URL ??= "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test";

const pg = new TestPg();
await buildNewDatabase({ exec: (sql) => pg.exec(sql), rows: async (sql) => (await pg.query<Record<string, unknown>>(sql)).rows });
mock.module("../../server/db.ts", { namedExports: { db: drizzle(pg), pool: {} } });
const { backupDue, memoryLimitOf, siteHealth } = await import("../../league-site/server/health/health");
// GitHub is asked for the newest version.
mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ tag_name: "v900.0.0" })));
after(() => pg.close());

test("a new site's health: up, no backup yet, and only a job that has not worked since is listed", async () => {
  await pg.exec(`INSERT INTO admin_job_runs (job, trigger, started_at, finished_at, duration_ms, ok, error, attempts) VALUES
    ('mended', 'schedule', now() - interval '2 hours', now(), 0, false, 'was down', 1), ('mended', 'schedule', now(), now(), 0, true, NULL, 1),
    ('broken', 'schedule', now(), now(), 0, false, 'no answer', 1), ('long ago', 'schedule', now() - interval '9 days', now(), 0, false, 'x', 1);`);
  const h = await siteHealth();
  assert.ok(h.database.up && h.database.size.used > 1_000_000 && h.memory.used > 0);
  assert.deepEqual(h.players, { loadedAt: null, count: 0 });
  assert.deepEqual([h.wakeUp.on, typeof h.wakeUp.reason, h.wakeUp.calls], [false, "string", null]);
  assert.deepEqual(h.backup, { lastAt: null, due: true });
  assert.equal(h.version.newer?.number, "900.0.0");
  assert.deepEqual(h.failedJobs.map((j) => [j.job, j.error]), [["broken", "no answer"]]);
});

test("a backup is due after a week", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  assert.equal(backupDue(undefined, now), true);
  assert.equal(backupDue("2026-12-15T12:00:00Z", now), false);
  assert.equal(backupDue("2026-12-15T11:59:59Z", now), true);
});

test("a container's memory limit, and the two ways it says there is none", () => {
  assert.equal(memoryLimitOf("536870912\n"), 536870912);
  assert.equal(memoryLimitOf("max\n"), null);
  assert.equal(memoryLimitOf("9223372036854771712"), null);
  assert.equal(memoryLimitOf(null), null);
});
