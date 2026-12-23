import test from "node:test";
import assert from "node:assert/strict";
import { isLeagueKey, leagueKeyPrefixes, registerLeagueAlias } from "./leagueKeys";

const UUID = "b7c09a1b-9e38-4647-9da9-ecf7ec11dd73";

test("a league key matches under its internal id and every alias", () => {
  registerLeagueAlias(UUID, 2600007);
  registerLeagueAlias(UUID, "2600007");
  assert.deepEqual(leagueKeyPrefixes(UUID), [`/api/hosted/leagues/${UUID}`, "/api/hosted/leagues/2600007"]);
  assert.equal(isLeagueKey(`/api/hosted/leagues/${UUID}/fun/team-day?date=2026-09-04`, UUID), true);
  assert.equal(isLeagueKey("/api/hosted/leagues/2600007/fun", UUID), true);
  assert.equal(isLeagueKey("/api/hosted/leagues/2600007", UUID), true);
  assert.equal(isLeagueKey("/api/hosted/leagues/26000071/fun", UUID), false);
  assert.equal(isLeagueKey("/api/hosted/leagues", UUID), false);
  assert.equal(isLeagueKey(`/api/hosted/leagues/${UUID}/settings`, "other"), false);
});

test("a sub-path narrows the match to that part of the league", () => {
  registerLeagueAlias(UUID, 2600007);
  assert.equal(isLeagueKey("/api/hosted/leagues/2600007/fun/available?slot=H", UUID, "/fun"), true);
  assert.equal(isLeagueKey(`/api/hosted/leagues/${UUID}/fun`, UUID, "/fun"), true);
  assert.equal(isLeagueKey(`/api/hosted/leagues/${UUID}/settings`, UUID, "/fun"), false);
  assert.equal(isLeagueKey(`/api/hosted/leagues/${UUID}/funny`, UUID, "/fun"), false);
});

test("aliases equal to the id or empty are ignored", () => {
  registerLeagueAlias("x", "x");
  registerLeagueAlias("x", "");
  registerLeagueAlias("x", null);
  assert.deepEqual(leagueKeyPrefixes("x"), ["/api/hosted/leagues/x"]);
});
