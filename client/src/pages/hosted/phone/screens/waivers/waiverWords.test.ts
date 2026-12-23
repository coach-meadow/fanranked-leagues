/** The Waivers screen's words: the next-run tile on the Eastern clock, the claims head's note. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { claimsHeadNote, runTile } from "./waiverWords";

test("runTile: the sample league's next run reads as the spec's Sat 3 AM (Eastern)", () => {
  assert.equal(runTile("2026-07-11T07:00:00.000Z"), "Sat 3 AM");
});

test("runTile: minutes show when the run is not on the hour", () => {
  assert.equal(runTile("2026-07-15T03:30:00.000Z"), "Tue 11:30 PM");
});

test("runTile: no run says None", () => {
  assert.equal(runTile(null), "None");
  assert.equal(runTile(""), "None");
  assert.equal(runTile("not a date"), "None");
});

test("claimsHeadNote: each night for a league that runs most days, else in order", () => {
  assert.equal(claimsHeadNote([1, 2, 3, 4, 5, 6]), "Run in Order Each Night");
  assert.equal(claimsHeadNote([3]), "Run in Order");
  assert.equal(claimsHeadNote(undefined), "Run in Order");
});
