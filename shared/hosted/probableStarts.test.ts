/** Probable Starts' window and words (shared/hosted/lineupIntel.ts), as the website's rail card and the app print them. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { probableDatesLine, probableStartsLabel, probablesListedLabel, probablesNote, probablesWindow } from "./lineupIntel";

// Wed Jul 1 2026, noon Eastern.
const NOW = Date.parse("2026-07-01T16:00:00Z");

test("probablesWindow: today through a week by default, an asked day kept inside today and two weeks out", () => {
  assert.deepEqual(probablesWindow(NOW, undefined), { from: "2026-07-01", to: "2026-07-07" });
  assert.deepEqual(probablesWindow(NOW, "2026-07-05"), { from: "2026-07-01", to: "2026-07-05" });
  assert.deepEqual(probablesWindow(NOW, "2026-06-20"), { from: "2026-07-01", to: "2026-07-01" });
  assert.deepEqual(probablesWindow(NOW, "2026-08-30"), { from: "2026-07-01", to: "2026-07-14" });
  assert.deepEqual(probablesWindow(NOW, "next week"), { from: "2026-07-01", to: "2026-07-07" });
});

test("the card's words: each start's day and opponent, the chip, the count and the note", () => {
  assert.equal(probableDatesLine([{ date: "2026-07-01", opponent: "NYY", home: true }, { date: "2026-07-06", opponent: null, home: false }]), "Wed vs NYY · Mon at TBD");
  assert.equal(probableStartsLabel(1), "1 Start");
  assert.equal(probableStartsLabel(2), "2 Starts");
  assert.equal(probablesListedLabel(5), "5 Listed");
  assert.equal(probablesNote("2026-07-07"), "Listed probables through Tue. Teams set them a few days out.");
});
