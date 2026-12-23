import test from "node:test";
import assert from "node:assert/strict";
import { CHAT_LANGUAGE_REFUSED } from "@shared/hosted/profanity";
import { ChatSafetyError, assertChatClean, blockersAmong, chatSafetyResponse, hiddenUsersFor, reportEmail } from "./chatSafety";
import { resetSchemaProbe } from "./schemaProbe";

/** A database whose probe answers `tables` and whose every select throws if `broken`. */
function fakeDb(tables: boolean, broken: boolean) {
  const reads = { selects: 0 };
  const rows = [{ blockedUserId: "u2", blockerUserId: "u3" }];
  const db: any = {
    execute: async () => ({ rows: [{ t: tables ? "hosted_user_blocks" : null }] }),
    select: () => {
      reads.selects++;
      if (broken) throw new Error("db down");
      return { from: () => ({ where: async () => rows }) };
    },
  };
  return { db, reads };
}

test("with no tables yet, nobody is hidden and the blocks table is never read", async () => {
  resetSchemaProbe();
  const { db, reads } = fakeDb(false, false);
  assert.equal((await hiddenUsersFor(db, "u1")).size, 0);
  assert.deepEqual(await blockersAmong(db, "u1", ["u2"]), []);
  assert.equal(reads.selects, 0);
});

test("a failed blocks read hides nobody: chat never depends on it", async () => {
  resetSchemaProbe();
  const warn = console.warn;
  const warned: string[] = [];
  console.warn = (...a: any[]) => { warned.push(a.join(" ")); };
  try {
    const { db } = fakeDb(true, true);
    assert.equal((await hiddenUsersFor(db, "u1")).size, 0);
    assert.deepEqual(await blockersAmong(db, "u1", ["u2"]), []);
    assert.equal(warned.length, 2);
  } finally { console.warn = warn; }
});

test("with the tables, the reader's blocks come back", async () => {
  resetSchemaProbe();
  const { db } = fakeDb(true, false);
  assert.deepEqual(Array.from(await hiddenUsersFor(db, "u1")), ["u2"]);
  assert.deepEqual(await blockersAmong(db, "u1", ["u3"]), ["u3"]);
  assert.deepEqual(await blockersAmong(db, "u1", []), [], "no one to check, no read");
  resetSchemaProbe();
});

test("the filter refuses with a 422 and the friendly line; clean text passes", () => {
  assert.doesNotThrow(() => assertChatClean("you drafted like a clown, shit team"));
  try {
    assertChatClean("what a rapist");
    assert.fail("should refuse");
  } catch (e) {
    assert.ok(e instanceof ChatSafetyError);
    assert.deepEqual(chatSafetyResponse(e), { status: 422, body: { error: CHAT_LANGUAGE_REFUSED, code: "chat_refused" } });
  }
  assert.equal(chatSafetyResponse(new Error("other")), null);
});

test("no note, no Note line", () => {
  const out = reportEmail({ report: { id: "r1", kind: "draft_chat", reason: "spam", note: null, text: "t" }, league: { id: "l", name: "L" }, reporter: { userId: "u", name: "N", email: "n@x.co" }, reported: { userId: "v", name: "V" } });
  assert.ok(!out.text.includes("Note:"));
  assert.ok(out.text.includes("Reported By: N (n@x.co)"));
});
