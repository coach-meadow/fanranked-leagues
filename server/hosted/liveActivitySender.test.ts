import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http2 from "node:http2";
import type { AddressInfo } from "node:net";
import { apnsProviderToken, type ApnsConfig } from "./pushChannel";
import { createLiveActivitySender, http2Transport, liveActivitySender, resetLiveActivitySenderLog, type ApnsRequest, type ApnsResponse } from "./liveActivitySender";

const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const CFG: ApnsConfig = { teamId: "TEAM123456", keyId: "KEY1234567", privateKey: PEM, bundleId: "com.fanranked.app" };
const TOKEN = "ab".repeat(40);
const PUSH = { priority: 10 as const, expiration: 1_800_000_000, body: { aps: { timestamp: 1, event: "update" } } };

function recorder(answer: ApnsResponse | (() => Promise<ApnsResponse>)) {
  const calls: ApnsRequest[] = [];
  const transport = async (req: ApnsRequest) => { calls.push(req); return typeof answer === "function" ? answer() : answer; };
  return { calls, transport };
}

test("a push goes to the device path with Apple's Live Activity headers", async () => {
  const { calls, transport } = recorder({ status: 200, reason: null });
  assert.deepEqual(await createLiveActivitySender(CFG, transport)(TOKEN, PUSH), { outcome: "sent", reason: null });
  assert.equal(calls.length, 1);
  const [{ path, headers, body }] = calls;
  assert.equal(path, `/3/device/${TOKEN}`);
  assert.equal(headers["apns-push-type"], "liveactivity");
  assert.equal(headers["apns-topic"], "com.fanranked.app.push-type.liveactivity");
  assert.equal(headers["apns-priority"], "10");
  assert.equal(headers["apns-expiration"], "1800000000");
  assert.match(headers.authorization, /^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  assert.deepEqual(JSON.parse(body), PUSH.body);
});

test("priority 5 goes out as 5", async () => {
  const { calls, transport } = recorder({ status: 200, reason: null });
  await createLiveActivitySender(CFG, transport)(TOKEN, { ...PUSH, priority: 5 });
  assert.equal(calls[0].headers["apns-priority"], "5");
});

test("the provider token is ES256, verifies against the key, and names the key and the team", () => {
  const [head, claims, signature] = apnsProviderToken(CFG)().split(".");
  assert.deepEqual(JSON.parse(Buffer.from(head, "base64url").toString()), { alg: "ES256", kid: CFG.keyId });
  const decoded = JSON.parse(Buffer.from(claims, "base64url").toString());
  assert.equal(decoded.iss, CFG.teamId);
  assert.equal(typeof decoded.iat, "number");
  assert.ok(crypto.verify("sha256", Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")));
});

test("a key with its newlines escaped, as Railway stores it, still signs", () => {
  assert.equal(apnsProviderToken({ ...CFG, privateKey: PEM.replace(/\n/g, "\\n") })().split(".").length, 3);
});

test("the provider token is reused inside the hour, and made again before it", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2027-03-01T20:00:00Z") });
  const { calls, transport } = recorder({ status: 200, reason: null });
  const send = createLiveActivitySender(CFG, transport);
  await send(TOKEN, PUSH);
  await send(TOKEN, PUSH);
  t.mock.timers.tick(39 * 60_000);
  await send(TOKEN, PUSH);
  assert.equal(new Set(calls.map((c) => c.headers.authorization)).size, 1);
  t.mock.timers.tick(2 * 60_000);
  await send(TOKEN, PUSH);
  assert.equal(new Set(calls.map((c) => c.headers.authorization)).size, 2);
});

test("Apple's 410 and BadDeviceToken both mean the token is dead", async () => {
  assert.deepEqual(await createLiveActivitySender(CFG, recorder({ status: 410, reason: "Unregistered" }).transport)(TOKEN, PUSH), { outcome: "gone", reason: "Unregistered" });
  assert.deepEqual(await createLiveActivitySender(CFG, recorder({ status: 400, reason: "BadDeviceToken" }).transport)(TOKEN, PUSH), { outcome: "gone", reason: "BadDeviceToken" });
});

test("anything else fails without touching the token", async () => {
  assert.deepEqual(await createLiveActivitySender(CFG, recorder({ status: 429, reason: "TooManyRequests" }).transport)(TOKEN, PUSH), { outcome: "failed", reason: "TooManyRequests" });
  assert.deepEqual(await createLiveActivitySender(CFG, recorder({ status: 403, reason: "InvalidProviderToken" }).transport)(TOKEN, PUSH), { outcome: "failed", reason: "InvalidProviderToken" });
  assert.deepEqual(await createLiveActivitySender(CFG, recorder({ status: 500, reason: null }).transport)(TOKEN, PUSH), { outcome: "failed", reason: "HTTP 500" });
});

test("a broken connection and a slow Apple each fail quietly, and say nothing of the token", async () => {
  const lines: string[] = [];
  const warn = console.warn, error = console.error, log = console.log;
  console.warn = console.error = console.log = (...a: unknown[]) => { lines.push(a.join(" ")); };
  try {
    const down = recorder(async () => { throw new Error(`connect failed for /3/device/${TOKEN}`); });
    assert.deepEqual(await createLiveActivitySender(CFG, down.transport)(TOKEN, PUSH), { outcome: "failed", reason: "transport" });
    const slow = recorder(() => new Promise(() => {}));
    assert.deepEqual(await createLiveActivitySender(CFG, slow.transport, 5)(TOKEN, PUSH), { outcome: "failed", reason: "timeout" });
  } finally { console.warn = warn; console.error = error; console.log = log; }
  assert.ok(!lines.join("\n").includes(TOKEN));
});

/** A plain HTTP/2 server on this machine, in Apple's place: the real transport runs and nothing leaves the PC. */
async function localApple(answer: (path: string) => { status: number; body?: string }) {
  const seen: { path: string; headers: http2.IncomingHttpHeaders; body: string }[] = [];
  const sessions = new Set<http2.ServerHttp2Session>();
  const server = http2.createServer();
  server.on("session", (s) => sessions.add(s));
  server.on("stream", (stream, headers) => {
    let body = "";
    stream.setEncoding("utf8");
    stream.on("data", (c) => { body += c; });
    stream.on("end", () => {
      const path = String(headers[":path"]);
      seen.push({ path, headers, body });
      const a = answer(path);
      stream.respond({ ":status": a.status });
      stream.end(a.body ?? "");
    });
  });
  await new Promise<void>((r) => { server.listen(0, "127.0.0.1", r); });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const close = async () => { for (const s of Array.from(sessions)) s.destroy(); await new Promise((r) => { server.close(r); }); };
  return { seen, sessions, origin, close };
}

test("the HTTP/2 transport: two pushes share one connection, and Apple's reason comes back", async () => {
  const apple = await localApple((path) => (path.endsWith(TOKEN) ? { status: 200 } : { status: 400, body: JSON.stringify({ reason: "BadDeviceToken" }) }));
  try {
    const send = createLiveActivitySender(CFG, http2Transport(apple.origin));
    assert.deepEqual(await send(TOKEN, PUSH), { outcome: "sent", reason: null });
    assert.deepEqual(await send("cd".repeat(40), PUSH), { outcome: "gone", reason: "BadDeviceToken" });
    assert.equal(apple.sessions.size, 1, "Apple asks that a connection stays open between pushes");
    assert.equal(apple.seen.length, 2);
    const [first] = apple.seen;
    assert.equal(first.headers[":method"], "POST");
    assert.equal(first.path, `/3/device/${TOKEN}`);
    assert.equal(first.headers["apns-push-type"], "liveactivity");
    assert.equal(first.headers["apns-topic"], "com.fanranked.app.push-type.liveactivity");
    assert.deepEqual(JSON.parse(first.body), PUSH.body);
  } finally { await apple.close(); }
});

test("the HTTP/2 transport opens a new connection after the old one drops", async () => {
  const apple = await localApple(() => ({ status: 200 }));
  try {
    const send = createLiveActivitySender(CFG, http2Transport(apple.origin));
    assert.equal((await send(TOKEN, PUSH)).outcome, "sent");
    for (const s of Array.from(apple.sessions)) s.destroy();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal((await send(TOKEN, PUSH)).outcome, "sent");
    assert.equal(apple.sessions.size, 2);
  } finally { await apple.close(); }
});

test("the HTTP/2 transport with nobody home fails quietly", async () => {
  const apple = await localApple(() => ({ status: 200 }));
  await apple.close();
  assert.equal((await createLiveActivitySender(CFG, http2Transport(apple.origin))(TOKEN, PUSH)).outcome, "failed");
});

const ENV = { APP_FEATURE_LIVE_ACTIVITY: true, APNS_KEY_ID: CFG.keyId, APNS_TEAM_ID: CFG.teamId, APNS_PRIVATE_KEY: PEM, APNS_BUNDLE_ID: CFG.bundleId };

test("off by default: with the switch or any key missing there is no sender, and one log line however often it is asked", () => {
  resetLiveActivitySenderLog();
  const lines: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => { lines.push(a.join(" ")); };
  try {
    assert.equal(liveActivitySender({}), null);
    assert.equal(liveActivitySender({ ...ENV, APP_FEATURE_LIVE_ACTIVITY: false }), null);
    for (const key of ["APNS_KEY_ID", "APNS_TEAM_ID", "APNS_PRIVATE_KEY", "APNS_BUNDLE_ID"]) assert.equal(liveActivitySender({ ...ENV, [key]: undefined }), null, key);
  } finally { console.log = log; }
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes(PEM), "the key never reaches a log");
  resetLiveActivitySenderLog();
});

test("with everything set there is a sender, and it uses the transport it was given", async () => {
  const { calls, transport } = recorder({ status: 200, reason: null });
  const send = liveActivitySender(ENV, transport);
  assert.ok(send);
  await send!(TOKEN, PUSH);
  assert.equal(calls.length, 1);
});
