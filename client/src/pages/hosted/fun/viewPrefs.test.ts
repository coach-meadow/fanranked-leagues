import { test } from "node:test";
import assert from "node:assert/strict";
import { shortName } from "./viewPrefs";

test("compact rows shorten the first name to an initial", () => {
  assert.equal(shortName("Nolan Arenado"), "N. Arenado");
  assert.equal(shortName("Jung Hoo Lee"), "J. Hoo Lee");
  assert.equal(shortName("DL Hall"), "DL Hall");
  assert.equal(shortName("J.D. Martinez"), "J.D. Martinez");
  assert.equal(shortName("Ichiro"), "Ichiro");
});
