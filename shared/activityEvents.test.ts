import { test } from "node:test";
import assert from "node:assert/strict";
import { beaconPath } from "./activityEvents";

test("only the league look adds its tab and view to the reported path", () => {
  assert.equal(beaconPath("/leagues/12", "look=league&tab=players&view=sp&x=1"), "/leagues/12?look=league&tab=players&view=sp");
  assert.equal(beaconPath("/leagues/12", "look=league"), "/leagues/12?look=league");
  assert.equal(beaconPath("/leagues/12", "tab=team"), "/leagues/12");
  assert.equal(beaconPath("/rankings", "pos=SP"), "/rankings");
  assert.equal(beaconPath("/", ""), "/");
});
