import { test } from "node:test";
import assert from "node:assert/strict";
import { createProviderIdMemo, emptyProviderIdMemo, isLearnableProviderId, type LearnedProviderId } from "./providerPlayerIds";
import type { ProviderPlayerMatcher } from "../fantrax/playerMapping";

const byName = (known: Record<string, string>): ProviderPlayerMatcher =>
  (name) => (known[name] ? ({ id: known[name] } as any) : null);

test("isLearnableProviderId: real ids only, never a scrape fallback", () => {
  assert.equal(isLearnableProviderId("33712"), true);
  assert.equal(isLearnableProviderId("05h2u"), true);
  assert.equal(isLearnableProviderId(""), false);
  assert.equal(isLearnableProviderId(null), false);
  assert.equal(isLearnableProviderId(undefined), false);
  assert.equal(isLearnableProviderId("Aaron Judge|NYY"), false);
  assert.equal(isLearnableProviderId("x".repeat(101)), false);
});

test("wrap: the name match wins and is learned; the memo only rescues a miss", async () => {
  const persisted: LearnedProviderId[][] = [];
  const memo = createProviderIdMemo("cbs", "baseball", new Map([["9001", "pl-soroka"]]), async (rows) => { persisted.push(rows); });
  const match = memo.wrap(byName({ "Michael Soroka": "pl-soroka", "Aaron Judge": "pl-judge" }));

  // name match, id learned
  assert.equal(match("Aaron Judge", { position: "OF" }, "1001")?.id, "pl-judge");
  // name miss, known id: rescued
  assert.equal(match("Mike Soroka", { position: "SP" }, "9001")?.id, "pl-soroka");
  // name miss, unknown id: still a miss
  assert.equal(match("Nate Lowe", { position: "1B" }, "1002"), null);
  // name miss, no id at all
  assert.equal(match("Nate Lowe", { position: "1B" }), null);
  assert.equal(memo.rescued, 1);
  assert.equal(memo.size, 1);

  const r = await memo.flush();
  assert.deepEqual(r, { learned: 1, persisted: true });
  assert.deepEqual(persisted, [[{ providerPlayerId: "1001", playerId: "pl-judge" }]]);
  // learned ids rescue from now on, and are not persisted twice
  assert.equal(match("A. Judge", undefined, "1001")?.id, "pl-judge");
  assert.deepEqual(await memo.flush(), { learned: 0, persisted: true });
});

test("learn: an id already known with the same player is not rewritten; a different player is", async () => {
  const persisted: LearnedProviderId[][] = [];
  const memo = createProviderIdMemo("espn", "baseball", new Map([["5", "pl-a"]]), async (rows) => { persisted.push(rows); });
  memo.learn("5", "pl-a");
  memo.learn("", "pl-x");
  memo.learn("Name|TEAM", "pl-x");
  memo.learn("6", null);
  assert.deepEqual(await memo.flush(), { learned: 0, persisted: true });
  memo.learn("5", "pl-b");
  assert.deepEqual(await memo.flush(), { learned: 1, persisted: true });
  assert.deepEqual(persisted, [[{ providerPlayerId: "5", playerId: "pl-b" }]]);
  assert.equal(memo.rescue("5")?.id, "pl-b");
});

test("fillOnly (a member-relayed read): fills an id nobody has saved, never re-points a saved one", async () => {
  const persisted: LearnedProviderId[][] = [];
  const memo = createProviderIdMemo("nfc", "baseball", new Map([["5", "pl-a"]]), async (rows) => { persisted.push(rows); }, { fillOnly: true });
  const byName = (name: string) => ({ "Real Name": { id: "pl-a" }, "Other Name": { id: "pl-forged" }, "New Guy": { id: "pl-new" } } as Record<string, { id: string }>)[name] ?? null;
  const match = memo.wrap(byName as never);
  assert.equal(match("Other Name", {}, "5")?.id, "pl-forged", "the read's own name match still answers for that read");
  assert.equal(memo.rescue("5")?.id, "pl-a", "the saved id is not re-pointed");
  memo.learn("6", "pl-new");
  memo.learn("6", "pl-forged");
  assert.equal(memo.rescue("6")?.id, "pl-new", "the first match of an unsaved id stands");
  assert.deepEqual(await memo.flush(), { learned: 1, persisted: true });
  assert.deepEqual(persisted, [[{ providerPlayerId: "6", playerId: "pl-new" }]]);
  memo.learn("6", "pl-forged");
  assert.deepEqual(await memo.flush(), { learned: 0, persisted: true }, "once saved, a later read cannot move it");
});

test("flush: a persist failure is reported, never thrown, and the rows are kept for the next flush", async () => {
  let calls = 0;
  const memo = createProviderIdMemo("fantrax", "baseball", new Map(), async () => {
    calls++;
    if (calls === 1) throw new Error("relation does not exist");
  });
  memo.learn("05h2u", "150");
  assert.deepEqual(await memo.flush(), { learned: 1, persisted: false });
  assert.deepEqual(await memo.flush(), { learned: 1, persisted: true });
  assert.equal(calls, 2);
});

test("emptyProviderIdMemo: rescues nothing, persists nothing", async () => {
  const memo = emptyProviderIdMemo("yahoo", "baseball");
  assert.equal(memo.rescue("12345"), null);
  memo.learn("12345", "pl-x");
  assert.deepEqual(await memo.flush(), { learned: 1, persisted: true });
  assert.equal(memo.rescue("12345")?.id, "pl-x");
});
