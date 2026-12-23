import { test } from "node:test";
import assert from "node:assert/strict";
import { enforcementSentence } from "./legalityEnforcement";

test("enforcementSentence: one plain sentence per mode, NA and Taxi joined", () => {
  const settings = { legality: { enforcement: { il_healthy: "block_moves", minors_graduated: "block_moves", na_ineligible: "block_moves", taxi_ineligible: "block_moves", roster_over: "notify", rookies_min: "notify", rookies_max: "notify", min_active: "notify", cap_over: "notify", cap_floor: "notify", moves_week: "notify", outside_pool: "notify", mlb_team_over: "notify" } } };
  assert.equal(enforcementSentence(settings), "A healthy player in an IL spot, a graduated player in a Minors spot, or an ineligible player in an NA or Taxi spot blocks moves.");
});

test("enforcementSentence: a league whose actions differ gets its own words; notify-only is null", () => {
  const off = Object.fromEntries(["roster_over", "il_healthy", "minors_graduated", "rookies_min", "rookies_max", "min_active", "cap_over", "cap_floor", "moves_week", "outside_pool", "na_ineligible", "taxi_ineligible", "mlb_team_over"].map((k) => [k, "notify"]));
  assert.equal(enforcementSentence({ legality: { enforcement: off } }), null);
  const mixed = { legality: { penaltyPoints: 5, enforcement: { ...off, il_healthy: "lock_team", roster_over: "points_penalty" } } };
  assert.equal(enforcementSentence(mixed), "A roster over the limit costs 5 points a day. A healthy player in an IL spot locks the team.");
});
