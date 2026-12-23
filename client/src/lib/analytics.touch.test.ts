import { test } from "node:test";
import assert from "node:assert/strict";
import { eventSport, surfaceFromPath } from "./analytics";

test("touch surfaces name the page area, never an id or slug", () => {
  assert.equal(surfaceFromPath("/"), "home");
  assert.equal(surfaceFromPath("/dynasty-rankings"), "dynasty_rankings");
  assert.equal(surfaceFromPath("/rankings/prospects?tab=all"), "rankings_prospects");
  assert.equal(surfaceFromPath("/leagues/fun/2600010"), "leagues_fun");
  assert.equal(surfaceFromPath("/player/nolan-gorman"), "player_page");
  assert.equal(surfaceFromPath("/football/players/bijan-robinson"), "football_player_page");
  assert.equal(surfaceFromPath("/blog/top-10-dynasty-baseball-players"), "blog");
  assert.equal(surfaceFromPath("/football/waiver-radar"), "football_waiver_radar");
});

test("an event's sport is the caller's, else the page's", () => {
  assert.equal(eventSport("/football/start-sit"), "football");
  assert.equal(eventSport("/dynasty-rankings"), "baseball");
  assert.equal(eventSport("/leagues/join/abc", "football"), "football");
  assert.equal(eventSport("/football/players/bijan-robinson", "baseball"), "baseball");
});
