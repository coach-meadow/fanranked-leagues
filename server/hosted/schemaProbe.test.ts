/**
 * The schema probe and an unreachable database: a Postgres crash made every probe read
 * "missing" and cached that for a minute. A connect timeout now throws and caches nothing.
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { tableExists, tableExistsOrThrow, columnExists, resetSchemaProbe } from "./schemaProbe";

function fakeDb(answer: () => unknown) {
  let calls = 0;
  const db = { execute: async () => { calls++; return answer(); } };
  return { db: db as any, calls: () => calls };
}
const down = () => { throw new Error("timeout exceeded when trying to connect"); };

beforeEach(() => resetSchemaProbe());

test("tableExistsOrThrow throws when the database cannot be reached, and caches nothing", async () => {
  let up = false;
  const { db, calls } = fakeDb(() => (up ? { rows: [{ t: "hosted_drafts" }] } : down()));
  await assert.rejects(tableExistsOrThrow(db, "hosted_drafts"), /timeout exceeded/);
  up = true;
  assert.equal(await tableExistsOrThrow(db, "hosted_drafts"), true);
  assert.equal(calls(), 2);
});

test("tableExists still answers false when the database cannot be reached, without caching the miss", async () => {
  let up = false;
  const { db } = fakeDb(() => (up ? { rows: [{ t: "hosted_drafts" }] } : down()));
  assert.equal(await tableExists(db, "hosted_drafts"), false);
  up = true;
  assert.equal(await tableExists(db, "hosted_drafts"), true);
});

test("a missing table is still cached as missing for a minute", async () => {
  const { db, calls } = fakeDb(() => ({ rows: [{ t: null }] }));
  assert.equal(await tableExistsOrThrow(db, "nope"), false);
  assert.equal(await tableExistsOrThrow(db, "nope"), false);
  assert.equal(calls(), 1);
});

test("a non-connection error still reads as missing", async () => {
  const { db } = fakeDb(() => { throw new Error("permission denied for schema public"); });
  assert.equal(await tableExistsOrThrow(db, "secret"), false);
});

test("columnExists answers false while the database is down and true once it is back", async () => {
  let up = false;
  const { db } = fakeDb(() => (up ? { rows: [{ "?column?": 1 }] } : down()));
  assert.equal(await columnExists(db, "hosted_drafts", "clock_ms"), false);
  up = true;
  assert.equal(await columnExists(db, "hosted_drafts", "clock_ms"), true);
});
