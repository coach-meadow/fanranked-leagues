import { test } from "node:test";
import assert from "node:assert/strict";
import type { Request, Response } from "express";
import { apiLimits, rateLimit, defaultKey } from "./rateLimit";
import { setCloudflareRangesForTest } from "../lib/verifiedBots";

// Minimal express Request/Response stubs — we don't need the full surface,
// just enough for the limiter to set headers and short-circuit.
function mockReq(ip: string, userId?: string, forwardedFor?: string): Request {
  return {
    ip,
    headers: forwardedFor ? { "x-forwarded-for": forwardedFor } : {},
    socket: { remoteAddress: ip },
    user: userId ? { id: userId } : undefined,
  } as unknown as Request;
}

function mockRes(): { res: Response; status: number | null; body: unknown; headers: Record<string, string> } {
  const captured = { status: null as number | null, body: null as unknown, headers: {} as Record<string, string> };
  const res = {
    set(name: string, value: string) { captured.headers[name] = value; return this; },
    status(code: number) { captured.status = code; return this; },
    json(body: unknown) { captured.body = body; return this; },
  } as unknown as Response;
  return { res, status: captured.status, body: captured.body, headers: captured.headers };
}

test("first request within limit calls next() and sets rate-limit headers", () => {
  const limiter = rateLimit({ name: "t1", windowMs: 60_000, max: 5 });
  const req = mockReq("1.1.1.1");
  const ctx = mockRes();
  let called = false;
  limiter(req, ctx.res, () => { called = true; });
  assert.equal(called, true);
  assert.equal(ctx.headers["X-RateLimit-Limit"], "5");
  assert.equal(ctx.headers["X-RateLimit-Remaining"], "4");
});

test("requests beyond the cap return 429 and set Retry-After", () => {
  const limiter = rateLimit({ name: "t2", windowMs: 60_000, max: 2 });
  const ip = "2.2.2.2";

  // Consume the window
  for (let i = 0; i < 2; i++) {
    const ctx = mockRes();
    let called = false;
    limiter(mockReq(ip), ctx.res, () => { called = true; });
    assert.equal(called, true, `request ${i} should pass`);
  }

  // Third request exceeds — should NOT call next, should return 429
  const ctx = mockRes();
  let called = false;
  limiter(mockReq(ip), ctx.res, () => { called = true; });
  assert.equal(called, false, "over-limit request must not call next()");
  assert.ok(ctx.headers["Retry-After"], "Retry-After header present");
  assert.equal(ctx.headers["X-RateLimit-Remaining"], "0");
});

test("authenticated users are keyed by user id, not IP", () => {
  const limiter = rateLimit({ name: "t4", windowMs: 60_000, max: 1 });
  const userId = "user-xyz";

  // Same user, different IPs — second call should still be rate limited
  const ctx1 = mockRes();
  let first = false;
  limiter(mockReq("5.5.5.5", userId), ctx1.res, () => { first = true; });
  assert.equal(first, true);

  const ctx2 = mockRes();
  let second = false;
  limiter(mockReq("6.6.6.6", userId), ctx2.res, () => { second = true; });
  assert.equal(second, false, "same user should be limited regardless of IP change");
});

test("bucket resets after the window expires", async () => {
  // Short window so the test finishes fast. Real windows are 60s+ in production.
  const limiter = rateLimit({ name: "t5", windowMs: 50, max: 1 });
  const ip = "7.7.7.7";

  const ctx1 = mockRes();
  let first = false;
  limiter(mockReq(ip), ctx1.res, () => { first = true; });
  assert.equal(first, true);

  const ctx2 = mockRes();
  let second = false;
  limiter(mockReq(ip), ctx2.res, () => { second = true; });
  assert.equal(second, false, "second call within the window should be blocked");

  // Wait past the window
  await new Promise((resolve) => setTimeout(resolve, 60));

  const ctx3 = mockRes();
  let third = false;
  limiter(mockReq(ip), ctx3.res, () => { third = true; });
  assert.equal(third, true, "new window should grant a fresh allowance");
});

test("a spoofed X-Forwarded-For header does not give the client a fresh bucket", () => {
  const limiter = rateLimit({ name: "t6", windowMs: 60_000, max: 1 });
  const ip = "8.8.8.8";

  let first = false;
  limiter(mockReq(ip, undefined, "1.2.3.4"), mockRes().res, () => { first = true; });
  assert.equal(first, true);

  // Same client (same req.ip), different forged header: still the same bucket.
  const ctx = mockRes();
  let second = false;
  limiter(mockReq(ip, undefined, "5.6.7.8"), ctx.res, () => { second = true; });
  assert.equal(second, false, "changing X-Forwarded-For must not bypass the limiter");
});

test("default key: CF-Connecting-IP when req.ip is a Cloudflare edge, req.ip otherwise, user id when signed in", () => {
  setCloudflareRangesForTest(["173.245.48.0/20"], ["2400:cb00::/32"]);
  const req = (ip: string, cf?: string, userId?: string) => ({
    ip,
    headers: cf ? { "cf-connecting-ip": cf } : {},
    socket: { remoteAddress: ip },
    user: userId ? { id: userId } : undefined,
  } as unknown as Request);
  // Through Cloudflare: two visitors on the same edge get their own buckets.
  assert.equal(defaultKey(req("173.245.48.10", "203.0.113.5")), "ip:203.0.113.5");
  assert.equal(defaultKey(req("173.245.48.10", "198.51.100.7")), "ip:198.51.100.7");
  assert.equal(defaultKey(req("::ffff:173.245.48.10", "203.0.113.5")), "ip:203.0.113.5");
  assert.equal(defaultKey(req("2400:cb00::1", "2001:db8::9")), "ip:2001:db8::9");
  // Straight at the origin: the header is untrusted, the peer is the client.
  assert.equal(defaultKey(req("198.51.100.20", "203.0.113.5")), "ip:198.51.100.20");
  // A Cloudflare peer with no header falls back to the peer.
  assert.equal(defaultKey(req("173.245.48.10")), "ip:173.245.48.10");
  // Signed in: the user id, whatever the address.
  assert.equal(defaultKey(req("173.245.48.10", "203.0.113.5", "u-1")), "u:u-1");
});

test("limiter buckets visitors behind one Cloudflare edge separately", () => {
  setCloudflareRangesForTest(["173.245.48.0/20"]);
  const limiter = rateLimit({ name: "t-cf", windowMs: 60_000, max: 1, message: "Slow down." });
  const req = (cf: string) => ({ ip: "173.245.48.10", headers: { "cf-connecting-ip": cf }, socket: {} } as unknown as Request);
  let passed = 0;
  limiter(req("203.0.113.5"), mockRes().res, () => { passed++; });
  limiter(req("198.51.100.7"), mockRes().res, () => { passed++; });
  assert.equal(passed, 2, "different visitors on the same edge");
  const blocked = mockRes();
  let body: any = null;
  (blocked.res as any).json = (b: unknown) => { body = b; return blocked.res; };
  limiter(req("203.0.113.5"), blocked.res, () => { passed++; });
  assert.equal(passed, 2);
  assert.equal(body?.error, "Slow down.");
});

test("cost: one request spends as many units as cost says, and at least one", () => {
  const limiter = rateLimit({ name: "t-cost", windowMs: 60_000, max: 10, cost: (req) => Number((req as any).units) });
  const run = (units: number) => {
    const req = mockReq("9.9.9.9") as any;
    req.units = units;
    const ctx = mockRes();
    let called = false;
    limiter(req, ctx.res, () => { called = true; });
    return { called, remaining: ctx.headers["X-RateLimit-Remaining"] };
  };
  assert.deepEqual(run(4), { called: true, remaining: "6" });
  assert.deepEqual(run(0), { called: true, remaining: "5" }, "a zero or bad cost still spends one");
  assert.deepEqual(run(Number.NaN), { called: true, remaining: "4" });
  assert.equal(run(5).called, false, "4 + 1 + 1 + 5 is past the budget of 10");
});

test("people signed in at one address each get the whole API budget", () => {
  const as = (sub?: string) => {
    const req = mockReq("9.9.9.1");
    if (sub) req.headers.authorization = `Bearer x.${Buffer.from(JSON.stringify({ sub })).toString("base64url")}.y`;
    let through = 0;
    for (const limit of apiLimits) limit(req, mockRes().res, () => { through++; });
    return through === apiLimits.length;
  };
  for (let i = 0; i < 600; i++) assert.ok(as("ann"));
  assert.equal(as("ann"), false, "one person stops at 600");
  assert.ok(as("bob"), "someone else on the same wifi does not");
  assert.ok(as(), "nor does a visitor who is not signed in");
  for (let i = 0; i < 1_500; i++) as(`made up ${i}`);
  assert.equal(as("another"), false, "made-up accounts stop at the address's own cap");
});
