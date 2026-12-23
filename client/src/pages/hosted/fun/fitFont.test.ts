import { test } from "node:test";
import assert from "node:assert/strict";
import { fitFontSize } from "./fitFont";

test("a name shrinks until it fits, never past the floor, and stays full size when there is room", () => {
  const perChar = (chars: number) => (px: number) => chars * px * 0.45; // a narrow display face
  assert.equal(fitFontSize(300, perChar(10), 22, 16), 22); // short name, full size
  assert.equal(fitFontSize(250, perChar(26), 22, 16), 21); // "SCV College Dynasty League" at 250px
  assert.equal(fitFontSize(120, perChar(40), 22, 16), 16); // far too long: the floor, then truncation
  assert.equal(fitFontSize(0, perChar(40), 22, 16), 22); // unmeasured yet: the full size
});
