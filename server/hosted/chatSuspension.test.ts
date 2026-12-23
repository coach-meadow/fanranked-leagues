import test from "node:test";
import assert from "node:assert/strict";
import { SUSPENDED_MESSAGE } from "@shared/hosted/chatSafety";
import { ChatSafetyError, chatSafetyResponse } from "./chatSafetyError";
import { assertMayPost, assertMayPostNote, isSuspended } from "./chatSuspension";
import { resetSchemaProbe } from "./schemaProbe";

/** A database whose probe answers `store`, whose suspension read answers `suspended`, and whose reads throw if `broken`. */
function fakeDb(store: boolean, suspended: boolean, broken = false) {
  const reads = { suspension: 0 };
  const db: any = {
    execute: async (q: any) => {
      const text = JSON.stringify(q?.queryChunks ?? q);
      if (text.includes("to_regclass")) return { rows: [{ t: store ? "projection_config" : null }] };
      reads.suspension++;
      if (broken) throw new Error("db down");
      return { rows: suspended ? [{ s: true }] : [{ s: false }] };
    },
  };
  return { db, reads };
}

test("with no store, nobody is suspended and the store is never read", async () => {
  resetSchemaProbe();
  const { db, reads } = fakeDb(false, true);
  assert.equal(await isSuspended(db, "bob"), false);
  await assertMayPost(db, "bob");
  assert.equal(reads.suspension, 0);
});

test("a failed read suspends nobody: posting never depends on it", async () => {
  resetSchemaProbe();
  const warn = console.warn;
  const warned: string[] = [];
  console.warn = (...a: any[]) => { warned.push(a.join(" ")); };
  try {
    const { db } = fakeDb(true, true, true);
    assert.equal(await isSuspended(db, "bob"), false);
    await assertMayPost(db, "bob");
    assert.equal(warned.length, 2);
  } finally { console.warn = warn; resetSchemaProbe(); }
});

test("a suspended member is refused with 403 suspended and the line; a note with no words is not refused", async () => {
  resetSchemaProbe();
  const { db, reads } = fakeDb(true, true);
  assert.equal(await isSuspended(db, "bob"), true);
  assert.equal(await isSuspended(db, null), false, "no user, no read");
  await assert.rejects(assertMayPost(db, "bob"), (e: unknown) => {
    assert.ok(e instanceof ChatSafetyError);
    assert.deepEqual(chatSafetyResponse(e), { status: 403, body: { error: SUSPENDED_MESSAGE, code: "suspended" } });
    return true;
  });
  await assert.rejects(assertMayPostNote(db, "bob", "a note"), ChatSafetyError);
  const before = reads.suspension;
  for (const empty of [null, undefined, "", "   "]) await assertMayPostNote(db, "bob", empty);
  assert.equal(reads.suspension, before, "an empty note costs no read");
  resetSchemaProbe();
});

test("someone not suspended passes", async () => {
  resetSchemaProbe();
  const { db } = fakeDb(true, false);
  await assertMayPost(db, "sam");
  await assertMayPostNote(db, "sam", "a note");
  resetSchemaProbe();
});
