import { test } from "node:test";
import assert from "node:assert/strict";
import { bioFacts, bioFromPerson, BIO_SEP } from "./playerBio";

test("reads MLB's people record into height, weight, bats and throws", () => {
  const bio = bioFromPerson({ id: 1, height: `6' 4"`, weight: 228, batSide: { code: "R" }, pitchHand: { code: "R" } });
  assert.deepEqual(bio, { height: `6' 4"`, weight: 228, bats: "R", throws: "R" });
  assert.equal(bioFacts("25.3", bio).join(BIO_SEP), `Age: 25.3 | Bats/Throws: R/R | 6'4" / 228`);
});

test("a switch hitter bats S", () => {
  assert.deepEqual(bioFacts(null, bioFromPerson({ batSide: { code: "S" }, pitchHand: { code: "R" } })), ["Bats/Throws: S/R"]);
});

test("missing facts are left out, and a record with none is null", () => {
  assert.deepEqual(bioFacts("30.0", bioFromPerson({ weight: 190 })), ["Age: 30.0", "190"]);
  assert.deepEqual(bioFacts(null, bioFromPerson({ batSide: { code: "L" } })), ["Bats/Throws: L/-"]);
  assert.equal(bioFromPerson({ id: 5 }), null);
  assert.equal(bioFromPerson(null), null);
  assert.deepEqual(bioFacts(null, null), []);
  assert.equal(bioFromPerson({ weight: 0, batSide: { code: "X" } }), null);
});
