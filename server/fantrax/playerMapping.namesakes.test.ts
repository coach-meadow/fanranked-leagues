import { test } from "node:test";
import assert from "node:assert/strict";
import { preferNamesake, type PlayerNameMap } from "./playerMapping";

// Nov 20 2026: college, high school and overseas players joined the table (syncAmateurPlayers, syncOverseasPlayers).
// A league's roster names a player with a name and sometimes a club; the affiliated player must keep the name.
type P = { id: string; name: string; team: string; positions: string[]; rosterSource: string | null; level: string | null };
const p = (id: string, over: Partial<P> = {}): P => ({ id, name: "Will Smith", team: "LAD", positions: ["C"], rosterSource: null, level: "MLB", ...over });
const mapOf = (rows: P[]): PlayerNameMap => ({ byExact: new Map(), byNormalized: new Map(), byLastFirst: new Map(), byFirstLast: new Map(), byDbMapping: new Map(), bySurname: new Map(), byNormalizedAll: new Map([["willsmith", rows]]) }) as unknown as PlayerNameMap;
const pick = (rows: P[], match: P, hints?: { team?: string; position?: string }) => (preferNamesake(mapOf(rows), match as any, hints as any) as unknown as P).id;

const dodger = p("dodger");
const college = p("college", { team: "FA", rosterSource: "amateur_list", level: "NCAA" });
const rookieBall = p("rok", { team: "DET", rosterSource: "milb_roster", level: "ROK" });
const rookieBall2 = p("rok2", { team: "SEA", rosterSource: "milb_roster", level: "ROK" });

test("preferNamesake: the pool's own player beats a college namesake, whichever one the name map held", () => {
  assert.equal(pick([dodger, college], college), "dodger");
  assert.equal(pick([college, dodger], dodger), "dodger");
});

test("preferNamesake: a synced minor leaguer beats a college namesake", () => {
  assert.equal(pick([college, rookieBall], college), "rok");
});

test("preferNamesake: the provider's club still decides first", () => {
  assert.equal(pick([dodger, rookieBall, college], dodger, { team: "DET" }), "rok");
});

test("preferNamesake: as before, the pool's own over a synced minor leaguer, and two synced minor leaguers keep the first match", () => {
  assert.equal(pick([rookieBall, dodger], rookieBall), "dodger");
  assert.equal(pick([rookieBall, rookieBall2], rookieBall2), "rok2");
  assert.equal(pick([rookieBall, rookieBall2, college], rookieBall), "rok");
});

test("preferNamesake: two amateurs with one name keep the first match", () => {
  const prep = p("prep", { team: "FA", rosterSource: "amateur_list", level: "HS" });
  assert.equal(pick([college, prep], prep), "prep");
});

// The nickname step ("Mike" for "Michael") reads every player with the surname. A college player's team is "FA", which
// passes any club, so without a rule he would tie with the pro (no match) or stand in for him.
import { matchPlayerFromMap } from "./playerMapping";
const surnameMap = (rows: P[]): PlayerNameMap => ({ byExact: new Map(), byNormalized: new Map(), byLastFirst: new Map(), byFirstLast: new Map(), byDbMapping: new Map(), bySurname: new Map([["soroka", rows]]), byNormalizedAll: new Map() }) as unknown as PlayerNameMap;
const soroka = p("pro", { name: "Michael Soroka", team: "WSH", positions: ["SP"] });
const sorokaKid = p("kid", { name: "Michael Soroka", team: "FA", positions: ["SP"], rosterSource: "amateur_list", level: "NCAA" });

test("nickname step: the affiliated player, not a college namesake", () => {
  assert.equal((matchPlayerFromMap(surnameMap([sorokaKid, soroka]), "Mike Soroka") as any)?.id, "pro");
  assert.equal((matchPlayerFromMap(surnameMap([sorokaKid, soroka]), "Mike Soroka", { team: "WSH" } as any) as any)?.id, "pro");
});

test("nickname step: a provider's MLB club never lands on a college player; with no club he can be found", () => {
  // The pro's stored team has drifted from the provider's, so only the college row passes the club test.
  assert.equal(matchPlayerFromMap(surnameMap([sorokaKid, { ...soroka, team: "ATL" }]), "Mike Soroka", { team: "WSH" } as any), null);
  assert.equal((matchPlayerFromMap(surnameMap([sorokaKid]), "Mike Soroka") as any)?.id, "kid");
});
