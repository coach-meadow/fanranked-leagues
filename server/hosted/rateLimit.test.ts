import { test } from "node:test";
import assert from "node:assert/strict";
import { createRateLimiter, hostedWriteLimiter } from "./rateLimit";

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

test("write limiter: one write passing the same limiter twice (the fun router's use and a route's own) counts once", () => {
  const limit = hostedWriteLimiter(2, 60_000);
  const statuses: number[] = [];
  const write = () => {
    const req = { method: "PUT", user: { id: "u1" } };
    let passed = 0;
    const res = { status: (s: number) => { statuses.push(s); return { json: () => undefined }; } };
    limit(req, res, () => { passed++; });
    limit(req, res, () => { passed++; });
    return passed;
  };
  assert.equal(write(), 2, "the first write goes through both");
  assert.equal(write(), 2, "the second write is the second of two, not the third and fourth");
  assert.deepEqual(statuses, []);
  assert.equal(write(), 0, "the third write is over the budget");
});

test("write limiter: draft-room queue saves have their own budget, so queue edits never refuse a pick or a bid", () => {
  const limit = hostedWriteLimiter(3, 60_000);
  const send = (method: string, url: string) => {
    let status = 200;
    const res = { status: (s: number) => { status = s; return { json: () => undefined }; } };
    limit({ method, originalUrl: url, user: { id: "u1" } }, res, () => undefined);
    return status;
  };
  for (let i = 0; i < 5; i++) send("PUT", "/api/hosted/drafts/d1/queue");
  send("POST", "/api/app/v1/drafts/d1/queue/board");
  assert.equal(send("POST", "/api/hosted/drafts/d1/bid"), 200, "a bid after heavy queue editing");
  assert.equal(send("POST", "/api/app/v1/drafts/d1/pick"), 200);
  assert.equal(send("PUT", "/api/hosted/drafts/d1/queue?x=1"), 429, "the queue's own budget is spent");
});
