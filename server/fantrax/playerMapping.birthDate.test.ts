import { test } from "node:test";
import assert from "node:assert/strict";
import { matchPlayerFromMap, type PlayerNameMap } from "./playerMapping";

// A provider that knows a player's birth date (a Fantrax profile, Dec 2026) sends it as a hint. A pool row born on
// another day is a different person and is rejected; a row with no birth date on file still matches.
type P = { id: string; name: string; team: string; positions: string[]; birthDate: string | null; rosterSource: string | null; level: string | null };
const p = (id: string, birthDate: string | null, over: Partial<P> = {}): P => ({ id, name: "Luis Reyes", team: "FA", positions: ["3B"], birthDate, rosterSource: "former_list", level: null, ...over });
const mapOf = (rows: P[]): PlayerNameMap => ({
  byExact: new Map([["luis reyes", rows[0]]]), byNormalized: new Map([["luisreyes", rows[0]]]), byLastFirst: new Map(), byFirstLast: new Map(),
  byDbMapping: new Map(), bySurname: new Map(), byNormalizedAll: new Map([["luisreyes", rows]]),
}) as unknown as PlayerNameMap;
const id = (rows: P[], hints: Record<string, string>) => (matchPlayerFromMap(mapOf(rows), "Luis Reyes", hints) as unknown as P | null)?.id ?? null;

test("birth date hint: picks the namesake born that day", () => {
  assert.equal(id([p("older", "1998-03-01"), p("younger", "2003-11-15")], { position: "3B", birthDate: "2003-11-15" }), "younger");
});

test("birth date hint: no pool row born that day is no match", () => {
  assert.equal(id([p("older", "1998-03-01")], { position: "3B", birthDate: "2003-11-15" }), null);
});

test("birth date hint: a row with no birth date on file still matches; no hint changes nothing", () => {
  assert.equal(id([p("nodate", null)], { position: "3B", birthDate: "2003-11-15" }), "nodate");
  assert.equal(id([p("older", "1998-03-01")], { position: "3B" }), "older");
});
