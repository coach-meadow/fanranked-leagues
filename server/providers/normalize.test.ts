import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeMlbTeam } from "./normalize";

test("normalizeMlbTeam maps aliases (incl. WSN) and passes unknown codes through", () => {
  assert.equal(normalizeMlbTeam("wsh"), "WAS");
  assert.equal(normalizeMlbTeam("WSN"), "WAS");
  assert.equal(normalizeMlbTeam("OAK"), "ATH");
  assert.equal(normalizeMlbTeam("SFG"), "SF");
  assert.equal(normalizeMlbTeam(" tbr "), "TB");
  assert.equal(normalizeMlbTeam("XYZ"), "XYZ");
  assert.equal(normalizeMlbTeam(undefined), "FA");
  assert.equal(normalizeMlbTeam(""), "FA");
});
