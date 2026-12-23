import { test } from "node:test";
import assert from "node:assert/strict";
import { playerSurname } from "../../shared/hosted/names";

test("playerSurname keeps a suffix with the surname", () => {
  assert.equal(playerSurname("Fernando Tatis Jr."), "Tatis Jr.");
  assert.equal(playerSurname("Vladimir Guerrero Jr."), "Guerrero Jr.");
  assert.equal(playerSurname("Ken Griffey III"), "Griffey III");
  assert.equal(playerSurname("Aaron Judge"), "Judge");
  assert.equal(playerSurname("Ichiro"), "Ichiro");
  assert.equal(playerSurname("  Cal   Raleigh "), "Raleigh");
  assert.equal(playerSurname(""), "");
});
