import { test } from "node:test";
import assert from "node:assert/strict";
import { isStaleChunkError } from "@shared/staleChunk";

/** Verbatim messages from each engine. The Safari binding one is the report
 *  that started this (iOS, Aug 3 2026) — it was NOT matched before, so those
 *  users got an error card instead of a reload. */
const STALE = [
  // Safari — link failure, the one users reported
  "Importing binding name 's' is not found.",
  "Importing binding name 'default' is not found.",
  // Safari — fetch failure
  "Importing a module script failed.",
  // Chrome / Edge
  "Failed to fetch dynamically imported module: https://league.example.com/assets/LeagueDetail-abc123.js",
  "'text/html' is not a valid JavaScript MIME type.",
  "The requested module '/assets/index-abc.js' does not provide an export named 'default'",
  // Firefox
  "error loading dynamically imported module",
  "The requested module 'x.js' doesn't provide an export named: 's'",
  "The resource was blocked due to MIME type mismatch",
  // Bundler-era
  "ChunkLoadError: Loading chunk 42 failed.",
];

/** Real application bugs. These must reach the error card — auto-reloading
 *  them would hide a genuine crash behind an infinite refresh. */
const NOT_STALE = [
  "Cannot read properties of undefined (reading 'map')",
  "player.name is not a function",
  "Network request failed",
  "Unexpected token '<'",
  "Maximum update depth exceeded",
  "Failed to fetch",
  "",
];

for (const message of STALE) {
  test(`isStaleChunkError matches: ${message.slice(0, 60)}`, () => {
    assert.equal(isStaleChunkError(message), true);
  });
}

for (const message of NOT_STALE) {
  test(`isStaleChunkError ignores: ${message.slice(0, 60) || "(empty)"}`, () => {
    assert.equal(isStaleChunkError(message), false);
  });
}

test("isStaleChunkError is case-insensitive", () => {
  assert.equal(isStaleChunkError("IMPORTING BINDING NAME 'S' IS NOT FOUND."), true);
});

test("isStaleChunkError handles non-string input without throwing", () => {
  assert.equal(isStaleChunkError(null), false);
  assert.equal(isStaleChunkError(undefined), false);
  assert.equal(isStaleChunkError(new Error("Importing binding name 's' is not found.")), true);
});
