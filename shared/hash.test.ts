import { test } from "node:test";
import assert from "node:assert/strict";
import { fnv1a } from "./hash";

test("fnv1a matches the published FNV-1a 32-bit values", () => {
  assert.equal(fnv1a(""), 0x811c9dc5);
  assert.equal(fnv1a("a"), 0xe40c292c);
  assert.equal(fnv1a("foobar"), 0xbf9cf968);
});
