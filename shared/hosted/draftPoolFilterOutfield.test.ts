import { test } from "node:test";
import assert from "node:assert/strict";
import { DRAFT_POOL_POSITIONS, isPoolPosition, matchesPos, poolPositionChips } from "./draftPoolFilter";

// The apps' draft filter in a league with LF, CF and RF spots.
test("chips: LF, CF and RF follow OF only where the pool carries them", () => {
  assert.deepEqual(poolPositionChips([{ positions: ["OF"] }, { positions: ["SS"] }]), [...DRAFT_POOL_POSITIONS], "a plain league is unchanged");
  assert.deepEqual(poolPositionChips([{ positions: ["OF", "LF"] }, { positions: ["OF", "CF", "RF"] }]).slice(5, 10), ["SS", "OF", "LF", "CF", "RF"]);
  assert.deepEqual(poolPositionChips([{ positions: ["OF", "RF"] }]).filter((p) => p.endsWith("F")), ["OF", "RF"]);
});

test("the filter takes LF, CF and RF; OF still keeps every outfielder", () => {
  assert.ok(isPoolPosition("LF") && isPoolPosition("CF") && isPoolPosition("RF") && isPoolPosition("OF"));
  assert.ok(!isPoolPosition("XF"));
  assert.ok(matchesPos(["OF", "LF"], "LF"));
  assert.ok(!matchesPos(["OF"], "LF"));
  assert.ok(matchesPos(["OF", "CF"], "OF"));
});
