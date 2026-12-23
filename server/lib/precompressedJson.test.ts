import { test } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import zlib from "zlib";
import type { AddressInfo } from "net";
import express from "express";
import compression from "compression";
import { answerNotModified, encodeJson, etagFor, matchesEtag, memoEncodeJson, sendEncodedJson, sendVersionedJson, versionEtag, type EncodedJson } from "./precompressedJson";
import { createBoundedCache } from "../cache";

const PAYLOAD = Array.from({ length: 3000 }, (_, i) => ({
  id: `p${i}`,
  name: `Player ${i} "Quote" é`,
  rank: i % 7 === 0 ? undefined : i,
  frv: i / 3,
}));

/** The app the route runs in: the global compression middleware in front, as in server/index.ts. */
async function withServer(fn: (base: string) => Promise<void>) {
  const app = express();
  app.use(compression());
  const encoded = encodeJson(PAYLOAD);
  app.get("/list", (req, res) => {
    res.set("Cache-Control", "public, max-age=60");
    void sendEncodedJson(req, res, encoded);
  });
  app.get("/legacy", (_req, res) => {
    res.json(PAYLOAD);
  });
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

/** Raw GET (no automatic decompression) so the test sees the wire bytes. */
function get(url: string, headers: Record<string, string>): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    http.get(url, { headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on("error", reject);
  });
}

test("encoded body is byte-identical to JSON.stringify and the variants decompress to it", async () => {
  const e = encodeJson(PAYLOAD);
  assert.equal(e.body.toString("utf8"), JSON.stringify(PAYLOAD));
  const { br, gzip } = await e.compressed;
  assert.deepEqual(zlib.brotliDecompressSync(br), e.body);
  assert.deepEqual(zlib.gunzipSync(gzip), e.body);
  assert.ok(br.length < e.body.length / 3);
});

test("memoEncodeJson encodes once per source object", () => {
  let calls = 0;
  const get = memoEncodeJson((rows: object[]) => {
    calls++;
    return rows;
  });
  const a = [{ x: 1 }];
  assert.equal(get(a), get(a));
  assert.equal(calls, 1);
  get([{ x: 1 }]);
  assert.equal(calls, 2);
});

test("If-None-Match matches any encoding's tag, weak or strong", () => {
  const base = encodeJson({ a: 1 }).etag;
  assert.ok(matchesEtag(base, base));
  assert.ok(matchesEtag(`W/${etagFor(base, "br")}`, base));
  assert.ok(matchesEtag(`"other", ${etagFor(base, "gzip")}`, base));
  assert.ok(!matchesEtag(`"other"`, base));
  assert.ok(!matchesEtag(undefined, base));
});

test("over HTTP: brotli, gzip and identity bodies match res.json byte for byte, with no double compression", async () => {
  await withServer(async (base) => {
    const legacy = await get(`${base}/legacy`, { "Accept-Encoding": "identity" });

    const br = await get(`${base}/list`, { "Accept-Encoding": "gzip, deflate, br" });
    assert.equal(br.status, 200);
    assert.equal(br.headers["content-encoding"], "br");
    assert.match(String(br.headers.vary), /Accept-Encoding/);
    assert.equal(br.headers["content-type"], legacy.headers["content-type"]);
    assert.equal(br.headers["cache-control"], "public, max-age=60");
    assert.deepEqual(zlib.brotliDecompressSync(br.body), legacy.body);

    const gz = await get(`${base}/list`, { "Accept-Encoding": "gzip" });
    assert.equal(gz.headers["content-encoding"], "gzip");
    assert.deepEqual(zlib.gunzipSync(gz.body), legacy.body);
    assert.notEqual(gz.headers.etag, br.headers.etag);

    const plain = await get(`${base}/list`, { "Accept-Encoding": "identity" });
    assert.equal(plain.headers["content-encoding"], undefined);
    assert.deepEqual(plain.body, legacy.body);
  });
});

test("over HTTP: a matching ETag gets 304 with no body", async () => {
  await withServer(async (base) => {
    const first = await get(`${base}/list`, { "Accept-Encoding": "br" });
    const again = await get(`${base}/list`, { "Accept-Encoding": "br", "If-None-Match": String(first.headers.etag) });
    assert.equal(again.status, 304);
    assert.equal(again.body.length, 0);
    // Cloudflare may weaken the tag; still a hit.
    const weak = await get(`${base}/list`, { "Accept-Encoding": "gzip", "If-None-Match": `W/${first.headers.etag}` });
    assert.equal(weak.status, 304);
    const miss = await get(`${base}/list`, { "Accept-Encoding": "br", "If-None-Match": `"stale"` });
    assert.equal(miss.status, 200);
  });
});

test("encodeJson with an ETag sends that ETag instead of the body's hash", () => {
  const e = encodeJson({ a: 1 }, `"vabc"`);
  assert.equal(e.etag, `"vabc"`);
  assert.equal(e.body.toString("utf8"), JSON.stringify({ a: 1 }));
  assert.notEqual(encodeJson({ a: 1 }).etag, `"vabc"`);
});

test("versionEtag is quoted, deterministic and moves with any part", () => {
  const a = versionEtag([1, "sha", "league", "summary", 2025, "", "ver", false, null]);
  assert.match(a, /^"v[A-Za-z0-9_-]+"$/);
  assert.equal(a, versionEtag([1, "sha", "league", "summary", 2025, "", "ver", false, null]));
  assert.notEqual(a, versionEtag([1, "sha", "league", "summary", 2025, "", "ver2", false, null]));
  assert.notEqual(versionEtag(["ab", "c"]), versionEtag(["a", "bc"]), "parts are separated, not run together");
});

/** A version-keyed route: a counted build behind sendVersionedJson, as the history parts use it. */
async function withVersionedServer(fn: (base: string, builds: () => number) => Promise<void>) {
  const app = express();
  app.use(compression());
  let n = 0;
  const cache = createBoundedCache<EncodedJson>({ name: "test-versioned", maxEntries: 10 });
  const etag = versionEtag(["test", 1]);
  app.get("/part", (req, res) => {
    void sendVersionedJson(req, res, { etag, cacheControl: "private, no-cache", cache, ttlMs: 60_000, build: async () => { n++; await new Promise((r) => setTimeout(r, 20)); return PAYLOAD; } });
  });
  app.get("/probe", (req, res) => {
    if (!answerNotModified(req, res, etag)) res.status(200).json({ fresh: true });
  });
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, () => n);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

test("answerNotModified matches the br and gz variants and the weak form, and sets Vary and the ETag", async () => {
  await withVersionedServer(async (base) => {
    const etag = versionEtag(["test", 1]);
    const fresh = await get(`${base}/probe`, { "Accept-Encoding": "br" });
    assert.equal(fresh.status, 200);
    assert.equal(fresh.headers.etag, etagFor(etag, "br"));
    assert.match(String(fresh.headers.vary), /Accept-Encoding/);
    for (const inm of [etagFor(etag, "br"), etagFor(etag, "gzip"), `W/${etagFor(etag, "gzip")}`, etag]) {
      const r = await get(`${base}/probe`, { "Accept-Encoding": "gzip", "If-None-Match": inm });
      assert.equal(r.status, 304, inm);
      assert.equal(r.headers.etag, etagFor(etag, "gzip"));
      assert.match(String(r.headers.vary), /Accept-Encoding/);
      assert.equal(r.body.length, 0);
    }
    assert.equal((await get(`${base}/probe`, { "If-None-Match": `"stale"` })).status, 200);
  });
});

test("sendVersionedJson: one build for five concurrent misses, none on a 304, Cache-Control set", async () => {
  await withVersionedServer(async (base, builds) => {
    const first = await Promise.all(Array.from({ length: 5 }, () => get(`${base}/part`, { "Accept-Encoding": "br" })));
    assert.equal(builds(), 1, "concurrent misses share one build");
    for (const r of first) {
      assert.equal(r.status, 200);
      assert.equal(r.headers["cache-control"], "private, no-cache");
      assert.equal(r.headers["content-encoding"], "br");
      assert.equal(r.headers.etag, etagFor(versionEtag(["test", 1]), "br"));
      assert.equal(zlib.brotliDecompressSync(r.body).toString("utf8"), JSON.stringify(PAYLOAD));
    }
    const again = await get(`${base}/part`, { "Accept-Encoding": "br", "If-None-Match": String(first[0].headers.etag) });
    assert.equal(again.status, 304);
    assert.equal(again.headers["cache-control"], "private, no-cache");
    assert.equal(again.body.length, 0);
    assert.equal(builds(), 1, "a 304 never builds");
    const plain = await get(`${base}/part`, { "Accept-Encoding": "identity" });
    assert.equal(plain.body.toString("utf8"), JSON.stringify(PAYLOAD));
    assert.equal(builds(), 1, "the body cache serves the next miss of the same ETag");
  });
});

test("sendVersionedJson does not keep a failed build", async () => {
  const cache = createBoundedCache<EncodedJson>({ name: "test-versioned-fail", maxEntries: 10 });
  let calls = 0;
  const fake = () => {
    const headers: Record<string, string> = {};
    const res: any = { set: (k: string, v: string) => { headers[k] = v; return res; }, vary: () => res, status: () => res, end: () => res };
    const req: any = { acceptsEncodings: () => false, get: () => undefined };
    return { req, res };
  };
  const build = async () => { calls++; if (calls === 1) throw new Error("boom"); return { ok: true }; };
  const a = fake();
  await assert.rejects(sendVersionedJson(a.req, a.res, { etag: `"vx"`, cacheControl: "private, no-cache", cache, ttlMs: 60_000, build }), /boom/);
  const b = fake();
  assert.equal(await sendVersionedJson(b.req, b.res, { etag: `"vx"`, cacheControl: "private, no-cache", cache, ttlMs: 60_000, build }), "sent");
  assert.equal(calls, 2);
});
