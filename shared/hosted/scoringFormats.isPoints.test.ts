import { test } from "node:test";
import assert from "node:assert/strict";
import { isPointsFormat } from "./scoringFormats";

// W120: the one "is this a points format" check every caller uses.
test("head-to-head points and season points are points formats", () => {
  assert.equal(isPointsFormat("points"), true);
  assert.equal(isPointsFormat("h2h_points"), true);
});

test("category formats, blanks, other casings and non-strings are not", () => {
  for (const f of ["h2h_categories", "roto_5x5", "", undefined, null, "Points", {}]) {
    assert.equal(isPointsFormat(f), false, `isPointsFormat(${JSON.stringify(f)})`);
  }
});
