import { test } from "node:test";
import assert from "node:assert/strict";
import { windowHoursOnPick, resolveReviewPolicy, type ReviewMode } from "./transactions";

/** League Settings' Trade Review picks in order, from a league whose settings hold `trades`; the Review Window each shows. */
function picks(trades: Record<string, unknown>, modes: ReviewMode[], typed = false): string[] {
  let hours = String(resolveReviewPolicy({ trades }).windowHours);
  const keep = trades.windowHours != null || typed;
  return modes.map((m) => (hours = windowHoursOnPick(m, hours, keep)));
}

test("a league with no stored hours starts a vote or window on its standard, whatever was picked before (audit W088)", () => {
  // Commissioner Review keeps its own window (reviewHours), so a vote after it starts at 48, not the commissioner's 72.
  assert.deepEqual(picks({ review: "none" }, ["commissioner", "vote"]), ["48", "48"]);
  assert.deepEqual(picks({}, ["commissioner", "vote"]), ["48", "48"]);
  // A window's 24 is not carried into a vote.
  assert.deepEqual(picks({ review: "none" }, ["window", "vote"]), ["24", "48"]);
  assert.deepEqual(picks({ review: "none" }, ["window", "none", "vote"]), ["24", "24", "48"]);
  assert.deepEqual(picks({ review: "commissioner", reviewHours: 72 }, ["vote", "window"]), ["48", "24"]);
});

test("stored or typed Review Window hours stay when another review is picked", () => {
  assert.deepEqual(picks({ review: "window", windowHours: 12 }, ["vote", "commissioner", "window"]), ["12", "12", "12"]);
  assert.deepEqual(picks({ review: "none" }, ["vote", "window"], true), ["48", "48"]);
  assert.equal(windowHoursOnPick("window", "36", true), "36");
});
