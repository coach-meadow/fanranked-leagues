/**
 * The notice sender's watchdog: late notices are reported once per incident whatever holds the
 * drain up; the stale-worker check it runs waits out a starting process; and one slow side channel no longer holds up
 * the notices queued behind it.
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./testDb";
import { hostedLeagues, hostedNotifications } from "../../shared/models/hostedLeagues";
import { NOTICE_LATE_AFTER_MS, WATCH_STALE_FLOOR_MS, checkLateNotices, lateNotices, lateNoticesLine, resetLateNoticeAlert } from "./notifyWatch";
import { checkStaleWorkers, isStale, recordTick, registerWorker, resetWorkerStatuses, workerStatus } from "./workerStatus";
import { SIDE_CHANNEL_TIMEOUT_MS, processPendingNotifications, sendSideChannels, type OutboxNotification } from "./notifySender";
import { WEB_PUSH_TIMEOUT_MS } from "./webPush";

const NOW = Date.UTC(2027, 2, 13, 22, 0, 0); // an hour before a 6 PM Eastern draft
const MIN = 60_000;

beforeEach(() => { resetLateNoticeAlert(); resetWorkerStatuses(); });

const seed = (db: any, over: Record<string, unknown>) => db.insert(hostedNotifications).values({ userId: "u1", type: "draft_reminder", payload: {}, ...over });

test("late notices: rows still waiting five minutes past due count; sent, future and retry-deferred rows do not", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  assert.deepEqual(await lateNotices(db, NOW), { count: 0, oldestDueAt: null });
  await seed(d, { scheduledAt: new Date(NOW - 2 * MIN) }); // due, but the drain is only two minutes behind
  await seed(d, { scheduledAt: new Date(NOW - 58 * MIN), status: "sent", sentAt: new Date(NOW - 57 * MIN) });
  await seed(d, { scheduledAt: new Date(NOW + 5 * MIN), error: "email retry 1/3: fetch failed" }); // waits for its next attempt
  assert.deepEqual(await lateNotices(db, NOW), { count: 0, oldestDueAt: null });
  // The Dec 4 shape: three rows written over an hour, none sent, one of them claimed by a drain that never finished.
  await seed(d, { type: "helper_finished", scheduledAt: new Date(NOW - 58 * MIN) });
  await seed(d, { type: "helper_finished", scheduledAt: new Date(NOW - 47 * MIN), status: "sending" });
  await seed(d, { type: "draft_reminder", scheduledAt: new Date(NOW - NOTICE_LATE_AFTER_MS) });
  const late = await lateNotices(db, NOW);
  assert.deepEqual(late, { count: 3, oldestDueAt: new Date(NOW - 58 * MIN).toISOString() });
  assert.equal(lateNoticesLine(late, NOW), `League notices are running late: 3 waiting, the oldest due ${new Date(NOW - 58 * MIN).toISOString()} (58 minutes ago)`);
});

test("checkLateNotices: one email per incident to the admins; cleared when the outbox drains; mails again next time", async () => {
  const { db } = await createTestDb();
  const d: any = db;
  const sent: { to: string[]; subject: string; text: string }[] = [];
  const deps = { adminEmails: ["jd@example.com"], send: async (m: { to: string[]; subject: string; text: string }) => { sent.push(m); } };
  assert.deepEqual(await checkLateNotices(db, NOW, deps), { late: 0, alerted: false });
  await seed(d, { scheduledAt: new Date(NOW - 20 * MIN) });
  assert.deepEqual(await checkLateNotices(db, NOW, deps), { late: 1, alerted: true });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ["jd@example.com"]);
  assert.equal(sent[0].subject, "League notices running late: 1 waiting");
  assert.match(sent[0].text, /the oldest due 2027-03-13T21:40:00\.000Z \(20 minutes ago\)/);
  // Still late a minute on: the incident is already reported.
  assert.deepEqual(await checkLateNotices(db, NOW + MIN, deps), { late: 1, alerted: false });
  assert.equal(sent.length, 1);
  // The drain catches up, then falls behind again: a new incident, a new email. A send that throws still stamps.
  await processPendingNotifications(db, async () => {}, NOW + 2 * MIN);
  assert.deepEqual(await checkLateNotices(db, NOW + 2 * MIN, deps), { late: 0, alerted: false });
  await seed(d, { scheduledAt: new Date(NOW + 3 * MIN) });
  const failing = { adminEmails: ["jd@example.com"], send: async () => { throw new Error("resend down"); } };
  assert.deepEqual(await checkLateNotices(db, NOW + 9 * MIN, failing), { late: 1, alerted: true });
  assert.deepEqual(await checkLateNotices(db, NOW + 10 * MIN, deps), { late: 1, alerted: false });
  assert.equal(sent.length, 1);
});

test("the watchdog's stale check waits out a starting process, then reports a sender that never ticks", async () => {
  // A process that has just started: its workers are registered but the one it replaces still holds their locks.
  registerWorker("notifySender", 20_000, NOW);
  registerWorker("notifySender:clock", 2_000, NOW);
  const sent: string[] = [];
  const deps = { minStaleMs: WATCH_STALE_FLOOR_MS, adminEmails: ["jd@example.com"], send: async (m: { subject: string }) => { sent.push(m.subject); } };
  // Two minutes in both are stale by the three-interval rule, which is not yet an incident for the watchdog.
  assert.ok(isStale(workerStatus("notifySender")!, NOW + 2 * MIN));
  assert.deepEqual(await checkStaleWorkers(NOW + 2 * MIN, deps), { alerted: [], recovered: [] });
  assert.equal(workerStatus("notifySender")!.staleAlertedAt, null, "not stamped, so the report still comes");
  // The clock lane gets going; the main sender still has not ticked five minutes on: reported, once.
  recordTick("notifySender:clock", true, undefined, NOW + 5 * MIN);
  assert.deepEqual(await checkStaleWorkers(NOW + 5 * MIN + 1, deps), { alerted: ["notifySender"], recovered: [] });
  assert.deepEqual(sent, ["Worker stale: notifySender"]);
  assert.deepEqual(await checkStaleWorkers(NOW + 6 * MIN, deps), { alerted: [], recovered: [] });
  // A worker the sender's own tick already reported keeps its stamp when the watchdog looks inside the floor.
  registerWorker("funWorker", 20_000, NOW + 10 * MIN);
  recordTick("notifySender:clock", true, undefined, NOW + 12 * MIN);
  assert.deepEqual((await checkStaleWorkers(NOW + 12 * MIN, { adminEmails: [], send: async () => {} })).alerted, ["funWorker"]);
  assert.deepEqual(await checkStaleWorkers(NOW + 12 * MIN + 1, deps), { alerted: [], recovered: [] });
  assert.equal(workerStatus("funWorker")!.staleAlertedAt, NOW + 12 * MIN);
  // It recovers when it ticks.
  recordTick("notifySender", true, undefined, NOW + 13 * MIN);
  assert.deepEqual((await checkStaleWorkers(NOW + 13 * MIN, deps)).recovered, ["notifySender"]);
});

test("side channels: one that never answers is left behind after the timeout; the next channel and the row still go", async () => {
  const n: OutboxNotification = { id: "n1", userId: "u1", leagueId: null, draftId: null, type: "draft_reminder", payload: {} };
  const got: string[] = [];
  const hung = () => new Promise<void>(() => {}); // a push service that accepts the connection and never answers
  const failing = async () => { throw new Error("APNs HTTP 500"); };
  const fine = async (x: OutboxNotification) => { got.push(x.id); };
  const started = Date.now();
  await sendSideChannels([hung, failing, fine], n, 40);
  assert.deepEqual(got, ["n1"]);
  assert.ok(Date.now() - started < 2_000, "did not wait on the hung channel");
  // The bounds a real send gets: ten seconds a channel, and the browser push's own request timeout.
  assert.equal(SIDE_CHANNEL_TIMEOUT_MS, 10_000);
  assert.equal(WEB_PUSH_TIMEOUT_MS, 10_000);
});
