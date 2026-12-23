import { test } from "node:test";
import assert from "node:assert/strict";
import { createRateLimiter } from "./rateLimit";

test("rate limiter: sliding window per key, keys independent, window slides open again", () => {
  const rl = createRateLimiter(3, 1000);
  const t0 = 1_000_000;

  assert.equal(rl.allow("a", t0), true);
  assert.equal(rl.allow("a", t0 + 10), true);
  assert.equal(rl.allow("a", t0 + 20), true);
  assert.equal(rl.allow("a", t0 + 30), false); // over budget
  assert.equal(rl.allow("b", t0 + 30), true);  // other keys unaffected

  // First hit ages out -> one slot opens.
  assert.equal(rl.allow("a", t0 + 1001), true);
  assert.equal(rl.allow("a", t0 + 1002), false); // hits 2,3 + new one still inside

  // Far future: everything aged out.
  assert.equal(rl.allow("a", t0 + 60_000), true);
});
