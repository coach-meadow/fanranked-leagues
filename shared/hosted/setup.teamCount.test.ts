/**
 * Team counts (W058): one range per league kind, capped for a guillotine league by its season, in one home
 * (teamCountRange), read by the create route, setTeamCount, the draft check, League Settings and the setup wizard.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { teamCountRange, DYNASTY_TEAM_COUNT_MIN, TEAM_COUNT_MIN, TEAM_COUNT_MAX } from "./setup";

test("a season-long league takes 4 to 64 teams; any other kind 2 to 64", () => {
  assert.deepEqual(teamCountRange("dynasty"), { min: 4, max: 64 });
  assert.deepEqual(teamCountRange("playoff_draft"), { min: 2, max: 64 });
  assert.deepEqual([DYNASTY_TEAM_COUNT_MIN, TEAM_COUNT_MIN, TEAM_COUNT_MAX], [4, 2, 64]);
});

test("a guillotine cap lowers the most teams, and never raises it past 64", () => {
  assert.deepEqual(teamCountRange("dynasty", 27), { min: 4, max: 27 });
  assert.deepEqual(teamCountRange("dynasty", 80), { min: 4, max: 64 });
  assert.deepEqual(teamCountRange("dynasty", null), { min: 4, max: 64 });
});
