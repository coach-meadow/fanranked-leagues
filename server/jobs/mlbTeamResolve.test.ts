import { test } from "node:test";
import assert from "node:assert/strict";
import { buildOrgAbbrevMap, canonicalAbbrev, resolveTeam } from "./mlbTeamResolve";

const ORGS = buildOrgAbbrevMap([
  { id: 108, name: "Los Angeles Angels", abbreviation: "LAA" },
  { id: 141, name: "Toronto Blue Jays", abbreviation: "TOR" },
  { id: 120, name: "Washington Nationals", abbreviation: "WSH" },
  { id: 133, name: "Oakland Athletics", abbreviation: "OAK" },
  { id: 137, name: "San Francisco Giants", abbreviation: "SF" },
]);

test("a big-league club resolves by name", () => {
  assert.equal(resolveTeam({ id: 141, name: "Toronto Blue Jays" }, ORGS), "TOR");
});

test("an affiliate resolves through its parent org id (the Nimmala case)", () => {
  assert.equal(resolveTeam({ id: 555, name: "Mesa Solar Sox", parentOrgId: 108 }, ORGS), "LAA");
  assert.equal(resolveTeam({ id: 552, name: "Syracuse Mets", parentOrgId: 121 }, ORGS), null, "unknown org");
});

test("parent org name wins over the id when the API sends it", () => {
  assert.equal(resolveTeam({ id: 1, name: "Harrisburg Senators", parentOrgName: "Washington Nationals", parentOrgId: 999 }, ORGS), "WAS");
});

test("org map uses our abbreviations, not the API's", () => {
  assert.equal(ORGS.get(120), "WAS");
  assert.equal(ORGS.get(133), "ATH");
  assert.equal(ORGS.get(137), "SF");
});

test("an MLB club id resolves even without a name", () => {
  assert.equal(resolveTeam({ id: 108 }, ORGS), "LAA");
});

test("nothing resolves to null, never to a guess", () => {
  assert.equal(resolveTeam(undefined, ORGS), null);
  assert.equal(resolveTeam({ id: 4444, name: "Sugar Land Space Cowboys" }, ORGS), null);
  assert.equal(resolveTeam({ id: 4444, name: "Anything" }, new Map()), null);
});

test("canonicalAbbrev folds the known aliases and passes ours through", () => {
  assert.equal(canonicalAbbrev("WSH"), "WAS");
  assert.equal(canonicalAbbrev("KCR"), "KC");
  assert.equal(canonicalAbbrev("LAA"), "LAA");
  assert.equal(canonicalAbbrev(null), null);
});
