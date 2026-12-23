import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { resetSchemaProbe } from "./schemaProbe";
import { pushWanted, inQuietHours, prefsOf, DEFAULT_PUSH } from "./fun/notifyPrefs";
import { saveSubscription, subscriptionsForUser, removeSubscription, pushWebToUser, isPushServiceEndpoint, createWebSender } from "./webPush";

test("push preferences: event groups and quiet hours on the league's clock", () => {
  const p = prefsOf({ notifyPrefs: { u1: { push: { trades: false, quietFrom: "22:00", quietTo: "07:00" } } } }, "u1");
  const noon = Date.UTC(2027, 5, 1, 16, 0, 0);   // 12:00 Eastern in June
  const night = Date.UTC(2027, 5, 2, 3, 30, 0);  // 23:30 Eastern
  assert.equal(pushWanted(p, "trade_offered", noon), false);
  assert.equal(pushWanted(p, "waiver_won", noon), true);
  assert.equal(pushWanted(p, "waiver_won", night), false);
  assert.equal(inQuietHours(DEFAULT_PUSH, night), false);
  assert.equal(prefsOf({ notifyPrefs: { u1: { push: { quietFrom: "9pm" } } } }, "u1").push.quietFrom, "9pm", "prefsOf merges as saved; setPrefs cleans");
});

test("subscriptions save once per endpoint and a dead endpoint is pruned on send", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  await saveSubscription(db, "u1", { endpoint: "https://fcm.googleapis.com/fcm/send/a", keys: { p256dh: "k", auth: "a" } }, "test");
  await saveSubscription(db, "u1", { endpoint: "https://fcm.googleapis.com/fcm/send/a", keys: { p256dh: "k2", auth: "a" } }, "test");
  assert.equal((await subscriptionsForUser(db, "u1")).length, 1);
  const sent: string[] = [];
  const sender = async (sub: { endpoint: string }) => { sent.push(sub.endpoint); const e: any = new Error("gone"); e.gone = true; throw e; };
  const r = await pushWebToUser(db, sender, { id: "n1", userId: "u1", leagueId: null, draftId: null, type: "trade_offered", payload: {} }, Date.UTC(2027, 5, 1, 16, 0, 0));
  assert.deepEqual([r.attempted, r.delivered, r.pruned], [1, 0, 1]);
  assert.deepEqual(sent, ["https://fcm.googleapis.com/fcm/send/a"]);
  assert.equal((await subscriptionsForUser(db, "u1")).length, 0);
  await removeSubscription(db, "u1", "nothing");
});

test("a saved endpoint moves only for its owner or the same browser keys; only the owner removes it", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  const sub = { endpoint: "https://updates.push.services.mozilla.com/wpush/v2/shared", keys: { p256dh: "k", auth: "a" } };
  await saveSubscription(db, "u1", sub, "test");
  // Someone who only knows the endpoint cannot re-point it to their account.
  await saveSubscription(db, "u2", { endpoint: sub.endpoint, keys: { p256dh: "x", auth: "y" } }, "test");
  assert.equal((await subscriptionsForUser(db, "u1")).length, 1);
  assert.equal((await subscriptionsForUser(db, "u2")).length, 0);
  // Nor remove it.
  await removeSubscription(db, "u2", sub.endpoint);
  assert.equal((await subscriptionsForUser(db, "u1")).length, 1);
  // The same browser signed in as a new member hands over the same keys: it moves.
  await saveSubscription(db, "u2", sub, "test");
  assert.equal((await subscriptionsForUser(db, "u1")).length, 0);
  assert.equal((await subscriptionsForUser(db, "u2")).length, 1);
  // The owner may refresh its keys and remove it.
  await saveSubscription(db, "u2", { endpoint: sub.endpoint, keys: { p256dh: "k2", auth: "a2" } }, "test");
  assert.equal((await subscriptionsForUser(db, "u2"))[0].p256dh, "k2");
  await removeSubscription(db, "u2", sub.endpoint);
  assert.equal((await subscriptionsForUser(db, "u2")).length, 0);
});

test("a push endpoint must be https on a browser push service's host", () => {
  for (const ok of [
    "https://fcm.googleapis.com/fcm/send/abc:def",
    "https://fcm.googleapis.com/wp/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/gAAAA",
    "https://web.push.apple.com/QH4b",
    "https://api.push.apple.com/3/device/x",
    "https://wns2-bn3p.notify.windows.com/w/?token=AwYAAAB",
    "https://FCM.googleapis.com/fcm/send/upper",
  ]) assert.equal(isPushServiceEndpoint(ok), true, ok);
  for (const bad of [
    "http://fcm.googleapis.com/fcm/send/a",
    "https://fcm.googleapis.com:8443/fcm/send/a",
    "https://user:pw@fcm.googleapis.com/fcm/send/a",
    "https://push.example/a",
    "https://fcm.googleapis.com.evil.example/a",
    "https://evilpush.apple.com/a",
    "https://push.apple.com.evil.example/a",
    "https://notify.windows.com.evil.example/a",
    "https://127.0.0.1/a",
    "https://localhost/a",
    "not a url",
    "",
    null,
  ]) assert.equal(isPushServiceEndpoint(bad), false, String(bad));
});

test("an endpoint off the push services is refused on save, and never sent to", async () => {
  const { db } = await createTestDb();
  resetSchemaProbe();
  await assert.rejects(saveSubscription(db, "u1", { endpoint: "https://attacker.example:9000/x", keys: { p256dh: "k", auth: "a" } }, "test"), /bad subscription/);
  assert.equal((await subscriptionsForUser(db, "u1")).length, 0);
  // The real sender checks the endpoint itself, before it loads web-push or opens a connection.
  const send = createWebSender({ publicKey: "unused", privateKey: "unused", subject: "mailto:test@example.com" });
  await assert.rejects(send({ endpoint: "http://10.0.0.1/x", keys: { p256dh: "k", auth: "a" } }, "{}"), /not a push service endpoint/);
});
