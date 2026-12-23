import { test } from "node:test";
import assert from "node:assert/strict";
import { assertClean } from "./profanity";

// The word list and its matching are tested with the shared screen (shared/hosted/profanity.test.ts).
test("assertClean throws a 409-shaped engine error", () => {
  assert.doesNotThrow(() => assertClean("Donngs"));
  assert.throws(() => assertClean("Fuckboys", "That team name"), (e: any) => e.code === "profanity" && /not allowed/.test(e.message));
});
