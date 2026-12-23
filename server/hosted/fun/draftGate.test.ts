import { test } from "node:test";
import assert from "node:assert/strict";

process.env.ADMIN_EMAILS = "boss@example.com";
const { draftRoomOpensAt, draftRoomClosed, canBypassDraftGate, draftGateBlock, draftTabFields, ROOM_OPENS_BEFORE_MS } = await import("./draftGate");
const { withViewAs } = await import("../viewAs");

const START = Date.parse("2026-09-29T02:00:00Z"); // Mon Sep 28, 7:00 PM PT
const MIN = 60_000;
const league = { id: "L1", kind: "playoff_draft", commissionerUserId: "host", settings: { commissioners: { co: ["co"] } } };
const scheduled = { status: "scheduled", scheduledAt: new Date(START) };

test("the room opens one hour before the start", () => {
  assert.equal(ROOM_OPENS_BEFORE_MS, 60 * MIN);
  assert.equal(draftRoomOpensAt(scheduled)!.toISOString(), "2026-09-29T01:00:00.000Z");
  assert.equal(draftRoomOpensAt({ status: "scheduled", scheduledAt: "2026-09-29T02:00:00Z" })!.getTime(), START - 60 * MIN);
  assert.equal(draftRoomClosed(scheduled, START - 61 * MIN), true);
  assert.equal(draftRoomClosed(scheduled, START - 60 * MIN), false);
  assert.equal(draftRoomClosed(scheduled, START - 59 * MIN), false);
  assert.equal(draftRoomClosed(scheduled, START + MIN), false);
});

test("never gated once started, finished, or with no start time", () => {
  for (const status of ["active", "paused", "complete"]) {
    assert.equal(draftRoomOpensAt({ status, scheduledAt: new Date(START) }), null, status);
    assert.equal(draftRoomClosed({ status, scheduledAt: new Date(START) }, START - 5 * 60 * MIN), false, status);
  }
  assert.equal(draftRoomOpensAt({ status: "scheduled", scheduledAt: null }), null);
  assert.equal(draftRoomOpensAt({ status: "scheduled", scheduledAt: "not a date" }), null);
  assert.equal(draftRoomOpensAt(null), null);
});

test("bypass: commissioner, co-commissioner, admin email, admin viewing as commissioner", () => {
  assert.equal(canBypassDraftGate({ league, userId: "host" }), true);
  assert.equal(canBypassDraftGate({ league, userId: "co" }), true);
  assert.equal(canBypassDraftGate({ league, userId: "someone", email: "Boss@Example.com" }), true);
  assert.equal(canBypassDraftGate({ league, userId: "member", email: "member@example.com" }), false);
  const ctx = { mode: "commissioner" as const, franchiseId: null, leagueId: "L1", adminUserId: "adminUser", teamName: null };
  assert.equal(withViewAs(ctx, () => canBypassDraftGate({ league, userId: "adminUser" })), true);
  // View-as for another league, or a manager view, does not open this room.
  assert.equal(withViewAs({ ...ctx, leagueId: "L2" }, () => canBypassDraftGate({ league, userId: "adminUser" })), false);
  assert.equal(withViewAs({ ...ctx, mode: "manager" as const }, () => canBypassDraftGate({ league, userId: "adminUser" })), false);
});

test("draftTabFields: the open time, line pieces and order for the Draft tab", () => {
  const f: any = draftTabFields({ status: "scheduled", scheduledAt: new Date(START), mode: "live", format: "snake", rounds: 12, pickClockSeconds: 60, timezone: "America/Los_Angeles", draftOrder: ["a", "b"], poolFilter: { kind: "custom" } });
  assert.equal(f.roomOpensAt, "2026-09-29T01:00:00.000Z");
  assert.equal(f.order, "snake");
  assert.deepEqual(f.draftOrder, ["a", "b"]);
  assert.equal(f.rounds, 12);
  const linear: any = draftTabFields({ status: "active", scheduledAt: new Date(START), poolFilter: { options: { order: "linear" } } });
  assert.equal(linear.roomOpensAt, null);
  assert.equal(linear.order, "linear");
  assert.deepEqual(draftTabFields(null), {});
});
