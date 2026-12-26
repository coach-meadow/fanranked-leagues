import test from "node:test";
import assert from "node:assert/strict";
import { invalidateLeagueMeta, isLeagueKey, isLeagueMetaKey, leagueKeyPrefixes, registerLeagueAlias, updateLeagueMeta } from "./leagueKeys";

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

test("the league page's read is found under the number the page fetched it by, not just the internal id", async () => {
  const { QueryClient } = await import("@tanstack/react-query");
  const id = "c1d2e3f4-0000-4000-8000-000000000001";
  registerLeagueAlias(id, 2600123);
  const qc = new QueryClient();
  qc.setQueryData(["/api/hosted/leagues/2600123/fun"], { teamRail: null });
  qc.setQueryData([`/api/hosted/leagues/${id}/fun/roster`], { rows: [] });
  assert.equal(isLeagueMetaKey("/api/hosted/leagues/2600123/fun", id), true);
  assert.equal(isLeagueMetaKey(`/api/hosted/leagues/${id}/fun/roster`, id), false);
  updateLeagueMeta<{ teamRail: unknown }>(qc, id, (old) => (old ? { ...old, teamRail: { hidden: ["news"] } } : old));
  assert.deepEqual(qc.getQueryData(["/api/hosted/leagues/2600123/fun"]), { teamRail: { hidden: ["news"] } });
  await invalidateLeagueMeta(qc, id);
  assert.equal(qc.getQueryState(["/api/hosted/leagues/2600123/fun"])?.isInvalidated, true);
  assert.equal(qc.getQueryState([`/api/hosted/leagues/${id}/fun/roster`])?.isInvalidated, false);
});
