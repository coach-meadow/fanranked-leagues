import { test } from "node:test";
import assert from "node:assert/strict";
import { stopCode } from "./stopCode";

test("a restore stops the server with a code every host starts it again after; a plain stop is a 0", () => {
  assert.equal(stopCode("restore", false), 1);
  assert.equal(stopCode("SIGTERM", false), 0);
  assert.equal(stopCode("SIGINT", true), 1);
});
