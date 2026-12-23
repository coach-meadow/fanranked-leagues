import { test } from "node:test";
import assert from "node:assert/strict";
import { decimalAge, fmtAge } from "./playerAge";

const NOW = Date.UTC(2026, 10, 4);

test("decimalAge: years from the birth date to the tenth, never floored to a whole year", () => {
  assert.equal(decimalAge("1996-02-25", 30, NOW), 30.7);
  assert.equal(decimalAge("2000-11-04", 25, NOW), 26);
  assert.equal(decimalAge(new Date(Date.UTC(1990, 4, 19)), null, NOW), 36.5);
});

test("decimalAge: the stored age is only the fallback", () => {
  assert.equal(decimalAge(null, 28, NOW), 28);
  assert.equal(decimalAge("", "31", NOW), 31);
  assert.equal(decimalAge("not a date", 27, NOW), 27);
  assert.equal(decimalAge(null, null, NOW), null);
  assert.equal(decimalAge(undefined, "", NOW), null);
});

test("fmtAge: always one decimal", () => {
  assert.equal(fmtAge(28.7), "28.7");
  assert.equal(fmtAge(29), "29.0");
  assert.equal(fmtAge("30.2"), "30.2");
  assert.equal(fmtAge(null), "-");
  assert.equal(fmtAge(undefined), "-");
  assert.equal(fmtAge("x"), "-");
});
