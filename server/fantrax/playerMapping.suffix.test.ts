/**
 * The name matcher's end-of-name suffix (Jr, Sr, II, III, IV): stripped as before, and a name padded with a long run of
 * spaces (a roster sheet's Player cell) is read at once instead of stalling the server.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchPlayerFromMap, type PlayerNameMap } from "./playerMapping";

const player = (id: string, name: string) => ({ id, name, team: "ATL", positions: ["OF"], sport: "baseball", level: "MLB", rosterSource: null });
const acuna = player("acuna", "Ronald Acuna Jr.");
const ritchie = player("ritchie", "JR Ritchie");
const map = {
  byExact: new Map(), byLastFirst: new Map(), byFirstLast: new Map(), byDbMapping: new Map(), bySurname: new Map(), byNormalizedAll: new Map(),
  byNormalized: new Map([["ronaldacuna", acuna], ["jrritchie", ritchie]]),
} as unknown as PlayerNameMap;
const match = (name: string) => matchPlayerFromMap(map, name)?.id ?? null;

test("the suffix at the end of a name is stripped, whatever spaces sit before it; one at the start is a name", () => {
  assert.equal(match("Ronald Acuña Jr."), "acuna");
  assert.equal(match("Ronald Acuna JR"), "acuna");
  assert.equal(match("Ronald Acuna   \t Jr."), "acuna");
  assert.equal(match("JR Ritchie"), "ritchie");
  assert.equal(match("Ronald AcunaJr."), null, "no space before it, no suffix");
});

test("a name with a long run of spaces inside is read at once", () => {
  const started = Date.now();
  assert.equal(match(`a${" ".repeat(300_000)}x`), null);
  assert.equal(match(`Ronald${" ".repeat(300_000)}Acuna Jr.`), "acuna");
  assert.ok(Date.now() - started < 2_000, `took ${Date.now() - started} ms`);
});
