/**
 * The look's place and percent wording (format.ts): the teens read "th", the twenties and hundreds go back to
 * "st", "nd", "rd", and a missing or zero place prints nothing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { oddsText, placeText, rosterSub } from "./format";

test("placeText: the ordinal of a place, null with none", () => {
  const table: [number | null | undefined, string | null][] = [
    [1, "1st"], [2, "2nd"], [3, "3rd"], [4, "4th"],
    [11, "11th"], [12, "12th"], [13, "13th"],
    [21, "21st"], [22, "22nd"], [23, "23rd"],
    [101, "101st"], [111, "111th"], [112, "112th"],
    [0, null], [null, null], [undefined, null],
  ];
  for (const [n, want] of table) assert.equal(placeText(n), want, String(n));
});

test("oddsText: a whole percent, null with none", () => {
  const table: [number | null | undefined, string | null][] = [
    [62, "62%"], [61.5, "62%"], [61.4, "61%"], [0, "0%"], [100, "100%"], [null, null], [undefined, null],
  ];
  for (const [n, want] of table) assert.equal(oddsText(n), want, String(n));
});

test("rosterSub: a roster row's positions and age to the tenth; the positions alone with no age", () => {
  assert.equal(rosterSub(["OF"], 26), "OF · 26.0");
  assert.equal(rosterSub(["1B", "2B", "3B"], 26.1), "1B, 2B, 3B · 26.1");
  assert.equal(rosterSub(["SP"], null), "SP");
  assert.equal(rosterSub(["SP"], undefined), "SP");
});
