import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { fetchWithTimeout } from "./http";

// Local stub: /ok answers at once, /slow never answers until the test ends.
const pending: http.ServerResponse[] = [];
const server = http.createServer((req, res) => {
  if (req.url === "/ok") {
    res.setHeader("content-type", "application/json");
    res.setHeader("x-method", req.method ?? "");
    res.end(JSON.stringify({ ok: true, ua: req.headers["user-agent"] }));
    return;
  }
  pending.push(res);
});
let base = "";

before(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  for (const res of pending) res.destroy();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("returns the normal Response and passes init through", async () => {
  const res = await fetchWithTimeout(`${base}/ok`, { method: "POST", headers: { "User-Agent": "stub-test" }, body: "x" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-method"), "POST");
  assert.deepEqual(await res.json(), { ok: true, ua: "stub-test" });
});

test("rejects with TimeoutError when the server stalls past timeoutMs", async () => {
  const started = Date.now();
  await assert.rejects(fetchWithTimeout(`${base}/slow`, { timeoutMs: 100 }), (err: Error) => err.name === "TimeoutError");
  assert.ok(Date.now() - started < 5_000, "aborted promptly");
});

test("a caller-supplied signal still aborts before the timeout", async () => {
  const ctl = new AbortController();
  const p = fetchWithTimeout(`${base}/slow`, { signal: ctl.signal, timeoutMs: 10_000 });
  setTimeout(() => ctl.abort(), 50);
  await assert.rejects(p, (err: Error) => err.name === "AbortError");
});

test("the timeout still applies when the caller also passes a signal", async () => {
  const ctl = new AbortController();
  await assert.rejects(
    fetchWithTimeout(`${base}/slow`, { signal: ctl.signal, timeoutMs: 100 }),
    (err: Error) => err.name === "TimeoutError",
  );
});
