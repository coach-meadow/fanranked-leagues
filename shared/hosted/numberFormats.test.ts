import { test } from "node:test";
import assert from "node:assert/strict";
import { fmtStat, roundStat, statDecimals } from "./numberFormats";

test("a read rounds a category to the places fmtStat prints (Dec 9 2026: BAA was cut to a tenth)", () => {
  assert.equal(statDecimals("OAVG"), 3); assert.equal(statDecimals("KPCT"), 3); assert.equal(statDecimals("AVG"), 3);
  assert.equal(statDecimals("BB9"), 2); assert.equal(statDecimals("ERA"), 2);
  assert.equal(statDecimals("NSVH"), 1); assert.equal(statDecimals("R_RBI"), 1); assert.equal(statDecimals("K_BB9", 2), 2);
  assert.equal(roundStat("OAVG", 45 / 225), 0.2); assert.equal(fmtStat("OAVG", roundStat("OAVG", 0.23149)), ".231");
  assert.equal(fmtStat("KPCT", roundStat("KPCT", 132 / 600)), "22.0%");
  assert.equal(roundStat("BB9", 594 / 186), 3.19);
  assert.equal(roundStat("HR", null), null); assert.equal(roundStat("HR", NaN), null);
});
