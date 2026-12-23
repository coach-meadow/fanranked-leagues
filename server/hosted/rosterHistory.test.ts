import { test } from "node:test";
import assert from "node:assert/strict";
import { stintCovers, heldOn, shiftIso, effectiveAddDate, effectiveDropDate } from "./rosterHistory";

test("stintCovers: from inclusive, to exclusive, open-ended when to is null", () => {
  const s = { playerId: "a", from: "2026-10-02", to: "2026-10-05" };
  assert.equal(stintCovers(s, "2026-10-01"), false);
  assert.equal(stintCovers(s, "2026-10-02"), true);
  assert.equal(stintCovers(s, "2026-10-04"), true);
  assert.equal(stintCovers(s, "2026-10-05"), false);
  assert.equal(stintCovers({ playerId: "a", from: "2026-10-02", to: null }, "2027-01-01"), true);
});

test("heldOn returns the players a franchise had on that date", () => {
  const stints = [
    { playerId: "judge", from: "2026-10-01", to: null },
    { playerId: "soto", from: "2026-10-01", to: "2026-10-03" },   // dropped Oct 3: Oct 3 game does not count
    { playerId: "harper", from: "2026-10-04", to: null },         // added Oct 3, effective Oct 4
  ];
  assert.deepEqual([...heldOn(stints, "2026-10-02")].sort(), ["judge", "soto"]);
  assert.deepEqual([...heldOn(stints, "2026-10-03")].sort(), ["judge"]);
  assert.deepEqual([...heldOn(stints, "2026-10-04")].sort(), ["harper", "judge"]);
});

test("effective dates: add is tomorrow, drop is today, in Eastern time", () => {
  const noonEt = Date.parse("2026-10-03T16:00:00Z"); // noon ET
  assert.equal(effectiveDropDate(noonEt), "2026-10-03");
  assert.equal(effectiveAddDate(noonEt), "2026-10-04");
  const lateEt = Date.parse("2026-10-04T03:30:00Z"); // 11:30 pm ET Oct 3
  assert.equal(effectiveDropDate(lateEt), "2026-10-03");
  assert.equal(effectiveAddDate(lateEt), "2026-10-04");
  assert.equal(shiftIso("2026-12-31", 1), "2027-01-01");
});
