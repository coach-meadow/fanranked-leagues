import { test } from "node:test";
import assert from "node:assert/strict";
import { leagueKeyMatcher } from "./leagueKeyMatch";

test("leagueKeyMatcher builds (it threw on every create, Sep 28 2026) and matches only that league's keys", () => {
  const m = leagueKeyMatcher(["1234567", "1f0e2d3c-1111-4222-8333-444455556666"])!;
  assert.ok(m);
  assert.ok(m.test("/api/hosted/leagues/1234567/fun"));
  assert.ok(m.test("/api/hosted/leagues/1234567"));
  assert.ok(m.test("/api/hosted/leagues/1234567?tab=x"));
  assert.ok(m.test("/api/hosted/leagues/1f0e2d3c-1111-4222-8333-444455556666/fun/standings"));
  assert.equal(m.test("/api/hosted/leagues/12345671/fun"), false);
  assert.equal(leagueKeyMatcher([]), null);
});
