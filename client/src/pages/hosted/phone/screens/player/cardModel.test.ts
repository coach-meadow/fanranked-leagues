/** The hosted phone player card's wording (spec block `player`), on the profile read's shapes. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ageText, cardHeadLine, cardRanges, cardTabs, nextGameRow } from "./cardModel";

test("cardHeadLine: positions, whole-year age, status, owner with (You)", () => {
  assert.equal(ageText(27.8), "Age 27");
  assert.equal(ageText(null), null);
  assert.equal(cardHeadLine({ positions: ["1B", "C"], age: 27.8, status: "Active", owner: "Northside Nine (you)" }), "1B, C · Age 27 · Active · Northside Nine (You)");
  assert.equal(cardHeadLine({ positions: ["SP"], age: null, status: "On the IL", owner: null }), "SP · On the IL");
});

test("cardRanges: the spans with a value, without the per-game row", () => {
  const r = [{ key: "today", value: null }, { key: "7", value: 36.1 }, { key: "pergame", value: 1 }, { key: "next", value: 24.5 }];
  assert.deepEqual(cardRanges(r).map((x) => x.key), ["7", "next"]);
});

test("nextGameRow: Fri, Jul 10 · @ WSH · vs Palmquist · 3:45 PM", () => {
  const r = nextGameRow({ date: "2026-07-10", home: false, opp: "WSH", start: "2026-07-10T22:45:00.000Z", probable: "Carson Palmquist" }, () => "Fri, Jul 10", () => "3:45 PM");
  assert.deepEqual(r, { day: "Fri, Jul 10", at: "@ WSH", vs: "vs Palmquist", when: "3:45 PM" });
  assert.equal(nextGameRow({ date: "2026-07-10", home: true, opp: "TOR", start: null, status: "Postponed" }, (d) => d, (t) => t).when, "Postponed");
});
