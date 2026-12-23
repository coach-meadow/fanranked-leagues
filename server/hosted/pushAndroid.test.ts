import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "crypto";
import { createTestDb } from "./testDb";
import { createVerify } from "crypto";
import { registerPushToken, pushToUser, fcmMessage, createFcmSender, fcmConfigFromEnv, senderFor, PushGoneError, fcmAssertion, fcmAccessToken, fcmTokenRequestBody, fcmTokenGone, resetFcmOffLogForTests, tokensForUser, type PushSender } from "./pushChannel";

test("fcm: message shape, token exchange, send, and gone detection", async () => {
  const msg = fcmMessage("dev-1", { title: "Trade offered", body: "Alpha offered you a trade.", url: "https://league.example.com/leagues/fun/x?tab=league" });
  assert.equal(msg.message.token, "dev-1"); assert.equal(msg.message.notification.title, "Trade offered"); assert.equal(msg.message.data.url, "https://league.example.com/leagues/fun/x?tab=league"); assert.equal(msg.message.android.priority, "HIGH");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const calls: { url: string; body: string; auth: string | undefined }[] = [];
  let sendStatus = 200;
  const fetchFake: any = async (url: string, init: any) => {
    calls.push({ url, body: init.body, auth: init.headers?.authorization });
    if (url.endsWith("/token")) return { ok: true, status: 200, json: async () => ({ access_token: "ya29.test" }) };
    return { ok: sendStatus === 200, status: sendStatus, json: async () => (sendStatus === 200 ? { name: "projects/p/messages/1" } : sendStatus === 404 ? { error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } } : { error: { status: "INTERNAL" } }) };
  };
  const send = createFcmSender({ projectId: "fr-test", clientEmail: "svc@fr-test.iam.gserviceaccount.com", privateKey: pem.replace(/\n/g, "\\n"), host: "https://fake.local" }, fetchFake);
  await send("dev-1", { title: "t", body: "b", url: "https://league.example.com/leagues" });
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /\/token$/); assert.match(calls[0].body, /grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=/);
  assert.equal(calls[1].url, "https://fake.local/v1/projects/fr-test/messages:send"); assert.equal(calls[1].auth, "Bearer ya29.test");
  await send("dev-2", { title: "t", body: "b", url: "u" });
  assert.equal(calls.length, 3, "the access token is cached");
  sendStatus = 404;
  await assert.rejects(send("dev-3", { title: "t", body: "b", url: "u" }), (e: any) => e instanceof PushGoneError && e.gone === true);
  sendStatus = 500;
  await assert.rejects(send("dev-4", { title: "t", body: "b", url: "u" }), /FCM HTTP 500/);
  const quiet = () => {};
  assert.equal(fcmConfigFromEnv({} as any, quiet), null);
  assert.deepEqual(fcmConfigFromEnv({ FCM_PROJECT_ID: "p", FCM_CLIENT_EMAIL: "e", FCM_PRIVATE_KEY: "k" } as any, quiet), { projectId: "p", clientEmail: "e", privateKey: "k" });
});

test("pushToUser routes each token to its platform's sender", async () => {
  const { db } = await createTestDb();
  await registerPushToken(db, "u7", "ios", "apns-1");
  await registerPushToken(db, "u7", "android", "fcm-1");
  await registerPushToken(db, "u7", "web", "web-1");
  const ios: string[] = [], android: string[] = [];
  const senders = { ios: (async (t) => { ios.push(t); }) as PushSender, android: (async (t) => { android.push(t); }) as PushSender };
  const n: any = { id: "1", userId: "u7", leagueId: null, draftId: null, type: "trade_offered", payload: {} };
  const r = await pushToUser(db, senders, n);
  assert.deepEqual(r, { attempted: 3, delivered: 2, pruned: 0 });
  assert.deepEqual(ios, ["apns-1"]); assert.deepEqual(android, ["fcm-1"]);
  assert.equal(senderFor(senders, "web"), null); assert.equal(senderFor(senders.ios, "android"), senders.ios);
  const r2 = await pushToUser(db, { ios: null, android: senders.android }, n);
  assert.deepEqual(r2, { attempted: 3, delivered: 1, pruned: 0 });
});

// ── Nov 12 2026: FCM_SERVICE_ACCOUNT_JSON, the exact message, the token exchange, dead tokens ─────────────────

const KEYS = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = KEYS.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const CFG = { projectId: "fr-test", clientEmail: "svc@fr-test.iam.gserviceaccount.com", privateKey: PEM, host: "https://fake.local" };
const part = (jwt: string, i: number) => JSON.parse(Buffer.from(jwt.split(".")[i], "base64url").toString("utf8"));

test("fcmMessage is exactly the shape the Android app reads", () => {
  const url = "https://league.example.com/leagues/fun/x?tab=league";
  assert.deepEqual(fcmMessage("tok-1", { title: "Trade offer", body: "A manager wants to deal.", url, notificationId: "4821" }), {
    message: {
      token: "tok-1",
      notification: { title: "Trade offer", body: "A manager wants to deal." },
      data: { url, notificationId: "4821" },
      android: { priority: "HIGH", notification: { channel_id: "alerts" } },
    },
  });
  const bare = fcmMessage("tok-1", { title: "t", body: "b", url });
  assert.deepEqual(bare.message.data, { url }, "no inbox id: the key is left out, never sent empty");
  for (const v of Object.values(fcmMessage("t", { title: "t", body: "b", url, notificationId: "9" }).message.data)) assert.equal(typeof v, "string");
});

test("fcmAssertion: an RS256 JWT for the FCM scope, signed by the service account's key", () => {
  // Env often holds the key with its newlines escaped; the signer takes either.
  const jwt = fcmAssertion({ ...CFG, privateKey: PEM.split("\n").join("\\n") }, 1_800_000_000);
  assert.deepEqual(part(jwt, 0), { alg: "RS256", typ: "JWT" });
  assert.deepEqual(part(jwt, 1), { iss: CFG.clientEmail, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: 1_800_000_000, exp: 1_800_003_600 });
  const [h, p, sig] = jwt.split(".");
  assert.ok(createVerify("RSA-SHA256").update(`${h}.${p}`).verify(KEYS.publicKey, Buffer.from(sig, "base64url")), "the signature checks against the public key");
  assert.equal(fcmTokenRequestBody("a.b.c"), "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=a.b.c");
});

test("fcmAccessToken: exchanges once, reuses until 5 minutes before expires_in, shares a call in flight, retries after a failure", async () => {
  let now = 1_800_000_000_000;
  const posts: { url: string; body: string }[] = [];
  let fail = false;
  const fetchFake: any = async (url: string, init: any) => {
    posts.push({ url, body: init.body });
    await new Promise((r) => setImmediate(r));
    if (fail) return { ok: false, status: 400, json: async () => ({ error: "invalid_grant" }) };
    return { ok: true, status: 200, json: async () => ({ access_token: `ya29.${posts.length}`, expires_in: 3599, token_type: "Bearer" }) };
  };
  const get = fcmAccessToken({ ...CFG, host: undefined }, fetchFake, () => now);
  assert.deepEqual(await Promise.all([get(), get(), get()]), ["ya29.1", "ya29.1", "ya29.1"]);
  assert.equal(posts.length, 1, "three callers at once share one exchange");
  assert.equal(posts[0].url, "https://oauth2.googleapis.com/token");
  const assertion = decodeURIComponent(posts[0].body.split("assertion=")[1]);
  assert.equal(part(assertion, 1).iat, 1_800_000_000);
  now += 54 * 60_000;
  assert.equal(await get(), "ya29.1", "54 minutes in: still good");
  now += 2 * 60_000;
  assert.equal(await get(), "ya29.2", "inside the last 5 minutes: a new one");
  now += 3600_000;
  fail = true;
  await assert.rejects(get(), /FCM token HTTP 400/);
  fail = false;
  assert.equal(await get(), "ya29.4", "a failed exchange is not kept");
  get.reset();
  assert.equal(await get(), "ya29.5");
});

test("fcmTokenGone: 404 and UNREGISTERED, and a 400 about the registration token; nothing else", () => {
  assert.equal(fcmTokenGone(404, { error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } }), true);
  assert.equal(fcmTokenGone(404, null), true);
  assert.equal(fcmTokenGone(400, { error: { status: "INVALID_ARGUMENT", message: "The registration token is not a valid FCM registration token" } }), true);
  assert.equal(fcmTokenGone(400, { error: { status: "INVALID_ARGUMENT", message: "Invalid value at 'message.data[0].value'" } }), false, "a payload mistake keeps the token");
  assert.equal(fcmTokenGone(500, { error: { status: "INTERNAL" } }), false);
  assert.equal(fcmTokenGone(429, { error: { status: "RESOURCE_EXHAUSTED", details: [{ errorCode: "QUOTA_EXCEEDED" }] } }), false);
  assert.equal(fcmTokenGone(403, { error: { status: "PERMISSION_DENIED", details: [{ errorCode: "SENDER_ID_MISMATCH" }] } }), false);
});

test("createFcmSender: a 401 drops the cached access token, failures log without the device token", async () => {
  let n = 0, sendStatus = 401;
  const auths: string[] = [];
  const fetchFake: any = async (url: string, init: any) => {
    if (url.endsWith("/token")) return { ok: true, status: 200, json: async () => ({ access_token: `ya29.${++n}`, expires_in: 3600 }) };
    auths.push(init.headers.authorization);
    return { ok: sendStatus === 200, status: sendStatus, json: async () => (sendStatus === 200 ? {} : { error: { status: "UNAUTHENTICATED", message: "Request had invalid authentication credentials." } }) };
  };
  const lines: string[] = [];
  const send = createFcmSender(CFG, fetchFake, (l) => lines.push(l));
  await assert.rejects(send("secret-device-token", { title: "t", body: "b", url: "u" }), /FCM HTTP 401 UNAUTHENTICATED/);
  sendStatus = 200;
  await send("secret-device-token", { title: "t", body: "b", url: "u" });
  assert.deepEqual(auths, ["Bearer ya29.1", "Bearer ya29.2"]);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /Android send failed: FCM HTTP 401/);
  assert.ok(!lines.join("").includes("secret-device-token"));
});

test("fcmConfigFromEnv reads FCM_SERVICE_ACCOUNT_JSON; missing or broken is off, logged once, never echoing the value", () => {
  const sa = { type: "service_account", project_id: "fanranked-app", private_key_id: "abc", private_key: PEM, client_email: "firebase-adminsdk@fanranked-app.iam.gserviceaccount.com" };
  const lines: string[] = [];
  const log = (l: string) => lines.push(l);
  assert.deepEqual(fcmConfigFromEnv({ FCM_SERVICE_ACCOUNT_JSON: JSON.stringify(sa) } as any, log), { projectId: "fanranked-app", clientEmail: sa.client_email, privateKey: PEM });
  assert.equal(fcmConfigFromEnv({ FCM_SERVICE_ACCOUNT_JSON: JSON.stringify(sa), FCM_PROJECT_ID: "other", FCM_CLIENT_EMAIL: "e", FCM_PRIVATE_KEY: "k" } as any, log)?.projectId, "fanranked-app", "the JSON wins");
  assert.equal(lines.length, 0);
  resetFcmOffLogForTests();
  assert.equal(fcmConfigFromEnv({ FCM_SERVICE_ACCOUNT_JSON: "{ not json -----BEGIN PRIVATE KEY----- xyz" } as any, log), null);
  assert.equal(fcmConfigFromEnv({ FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({ project_id: "p" }) } as any, log), null);
  assert.equal(fcmConfigFromEnv({} as any, log), null);
  assert.equal(lines.length, 1, "logged once");
  assert.match(lines[0], /Android push off: FCM_SERVICE_ACCOUNT_JSON is not valid JSON/);
  assert.ok(!lines[0].includes("PRIVATE KEY"));
  resetFcmOffLogForTests();
  fcmConfigFromEnv({} as any, log);
  assert.match(lines[1], /FCM_SERVICE_ACCOUNT_JSON is not set/);
  resetFcmOffLogForTests();
});

test("pushToUser end to end: iOS to APNs, Android to FCM with the inbox id, a dead Android token is deleted, a failure moves on", async () => {
  const { db } = await createTestDb();
  await registerPushToken(db, "u9", "ios", "apns-9");
  await registerPushToken(db, "u9", "android", "fcm-dead");
  await registerPushToken(db, "u9", "android", "fcm-flaky");
  await registerPushToken(db, "u9", "android", "fcm-live");
  const ios: string[] = [];
  const bodies: any[] = [];
  const fetchFake: any = async (url: string, init: any) => {
    if (url.endsWith("/token")) return { ok: true, status: 200, json: async () => ({ access_token: "ya29.t", expires_in: 3600 }) };
    const b = JSON.parse(init.body);
    bodies.push(b);
    const t = b.message.token;
    if (t === "fcm-dead") return { ok: false, status: 404, json: async () => ({ error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } }) };
    if (t === "fcm-flaky") return { ok: false, status: 503, json: async () => ({ error: { status: "UNAVAILABLE" } }) };
    return { ok: true, status: 200, json: async () => ({ name: "projects/fr-test/messages/1" }) };
  };
  const senders = { ios: (async (t) => { ios.push(t); }) as PushSender, android: createFcmSender(CFG, fetchFake, () => {}) };
  const n: any = { id: "777", userId: "u9", leagueId: null, draftId: null, type: "trade_offered", payload: {} };
  assert.deepEqual(await pushToUser(db, senders, n), { attempted: 4, delivered: 2, pruned: 1 });
  assert.deepEqual(ios, ["apns-9"]);
  const live = bodies.find((b) => b.message.token === "fcm-live");
  assert.equal(live.message.data.notificationId, "777");
  assert.ok(live.message.data.url.startsWith("https://league.example.com/"));
  assert.deepEqual(live.message.android, { priority: "HIGH", notification: { channel_id: "alerts" } });
  const left = (await tokensForUser(db, "u9")).map((t: any) => t.token).sort();
  assert.deepEqual(left, ["apns-9", "fcm-flaky", "fcm-live"]);
});

test("Android off (no FCM config): Android tokens are skipped quietly and iOS still sends", async () => {
  const { db } = await createTestDb();
  await registerPushToken(db, "u10", "ios", "apns-10");
  await registerPushToken(db, "u10", "android", "fcm-10");
  const ios: string[] = [];
  const n: any = { id: "5", userId: "u10", leagueId: null, draftId: null, type: "trade_offered", payload: {} };
  assert.deepEqual(await pushToUser(db, { ios: (async (t) => { ios.push(t); }) as PushSender, android: null }, n), { attempted: 2, delivered: 1, pruned: 0 });
  assert.deepEqual(ios, ["apns-10"]);
  assert.equal((await tokensForUser(db, "u10")).length, 2, "the Android token is kept for when it turns on");
});
