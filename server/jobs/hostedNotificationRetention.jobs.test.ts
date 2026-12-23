import { test } from "node:test";
import assert from "node:assert/strict";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { pruneHostedNotifications, TERMINAL_NOTIFICATION_STATUSES } from "./hostedNotificationRetention.jobs";

const dialect = new PgDialect();

function fakeExec(results: number[]) {
  const seen: { sql: string; params: unknown[] }[] = [];
  return {
    seen,
    exec: { count: async (q: SQL) => { seen.push(dialect.sqlToQuery(q)); return results.shift() ?? 0; } },
  };
}

test("dry run (the default posture) only counts, never deletes", async () => {
  const { seen, exec } = fakeExec([1234]);
  const r = await pruneHostedNotifications(exec, { apply: false });
  assert.equal(r.dryRun, true);
  assert.equal(r.wouldDelete, 1234);
  assert.equal(r.deleted, 0);
  assert.equal(seen.length, 1);
  assert.match(seen[0].sql, /^select count\(\*\)/);
  assert.ok(!/delete/i.test(seen[0].sql));
});

test("only finished states older than 400 days are candidates; pending and sending never", async () => {
  const { seen, exec } = fakeExec([0]);
  await pruneHostedNotifications(exec, { apply: false });
  assert.deepEqual([...TERMINAL_NOTIFICATION_STATUSES], ["sent", "failed", "superseded"]);
  assert.ok(seen[0].params.includes(400));
  for (const s of ["sent", "failed", "superseded"]) assert.ok(seen[0].params.includes(s));
  for (const s of ["pending", "sending"]) assert.ok(!seen[0].params.includes(s));
});

test("apply deletes in bounded batches until a short batch, and stops at the budget", async () => {
  const done = fakeExec([10, 10, 3]);
  const r = await pruneHostedNotifications(done.exec, { apply: true, batchRows: 10, maxBatches: 5 });
  assert.equal(r.deleted, 23);
  assert.equal(r.batches, 3);
  assert.equal(r.finished, true);
  assert.match(done.seen[0].sql, /^delete from hosted_notifications where id in \(\s*select id from hosted_notifications where .* limit \$\d+\)$/s);

  const capped = fakeExec([10, 10, 10]);
  const r2 = await pruneHostedNotifications(capped.exec, { apply: true, batchRows: 10, maxBatches: 2 });
  assert.equal(r2.deleted, 20);
  assert.equal(r2.finished, false);
});
