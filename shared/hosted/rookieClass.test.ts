import { test } from "node:test";
import assert from "node:assert/strict";
import { currentRookieClass } from "./rookieClass";

test("currentRookieClass: a class runs from one summer's MLB draft to the next", () => {
  assert.equal(currentRookieClass(new Date("2026-11-20T12:00:00Z")), 2026);
  assert.equal(currentRookieClass(new Date("2027-02-10T12:00:00Z")), 2026, "a February rookie draft drafts last summer's class");
  assert.equal(currentRookieClass(new Date("2027-06-30T23:59:00Z")), 2026);
  assert.equal(currentRookieClass(new Date("2027-07-01T00:00:00Z")), 2027);
  // The sample dynasty league's clock is July 10 2026: its rookie draft keeps the 2026 class it always showed.
  assert.equal(currentRookieClass(new Date("2026-07-10T12:00:00Z")), 2026);
  assert.equal(currentRookieClass(new Date("2027-12-31T23:59:00Z")), 2027);
});
