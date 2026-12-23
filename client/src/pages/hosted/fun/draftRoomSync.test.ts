/**
 * The draft room's rules for keeping in step with the server:
 * DC1 and DC11 (the queue save), DC5 (the classic confirm keeps its pick), DC6 (a silent stream), DC8 (clock skew) and
 * DC9 (a long chat merges in order, and old replayed lines stay out).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { addChatEvent, chatCutoff, clockSkewMs, mergeChatList, newSaveId, pickAskOf, pickRequestOf, queueSaveBody, queueSignalAction, streamIsSilent, streamReopensOnReturn, STREAM_AWAY_MS, STREAM_SILENCE_MS, STREAM_WATCH_MS } from "./draftRoomSync";

test("DC11: a queue save never carries a watch list", () => {
  for (const change of [{ queue: ["a"] }, { autopickEnabled: false }, { instantPick: true }, { queue: [], autopickEnabled: true, instantPick: false }]) {
    assert.equal("watchlist" in queueSaveBody(change, { franchiseId: "f1", auction: false }), false);
  }
});

test("DC1: a queue save carries only what changed, and the team whose queue the room shows", () => {
  assert.deepEqual(queueSaveBody({ queue: ["a", "b"] }, { franchiseId: "f2", auction: false }), { queue: ["a", "b"], franchiseId: "f2" });
  assert.deepEqual(queueSaveBody({ autopickEnabled: false }, { franchiseId: "f2", auction: false }), { autopickEnabled: false, franchiseId: "f2" });
  assert.deepEqual(queueSaveBody({ instantPick: true }, { franchiseId: null, auction: false }), { instantPick: true });
  assert.deepEqual(queueSaveBody({ instantPick: true, queue: ["a"] }, { franchiseId: "f1", auction: true }), { queue: ["a"], franchiseId: "f1" }, "an auction has no Pick From My Queue");
});

test("DC5: the confirm keeps the pick it opened on and how it was made, after the clock moves", () => {
  const ask = pickAskOf({ currentPickNo: 14, myTurn: false, forTeam: "Velo Gods" })!;
  assert.deepEqual(ask, { pickNo: 14, force: true, forTeam: "Velo Gods" });
  // The clock has moved to pick 15, the caller's own: the tap still names pick 14 as a commissioner's pick.
  assert.deepEqual(pickRequestOf(ask, "p9"), { path: "force-pick", body: { pickNo: 14, playerId: "p9" } });
  assert.deepEqual(pickRequestOf(pickAskOf({ currentPickNo: 15, myTurn: true, forTeam: null })!, "p9"), { path: "pick", body: { pickNo: 15, playerId: "p9" } });
  assert.equal(pickAskOf({ currentPickNo: null, myTurn: true, forTeam: null }), null);
});

test("DC6: a stream with no frame for forty seconds counts as dead; the 25-second ping keeps it alive", () => {
  assert.equal(STREAM_SILENCE_MS, 40_000);
  assert.equal(streamIsSilent(1_000, 1_000 + 25_000), false);
  assert.equal(streamIsSilent(1_000, 1_000 + 39_999), false);
  assert.equal(streamIsSilent(1_000, 1_000 + 40_000), true);
  // DRV3: the worst case for a socket that dies with no error is under a one minute pick clock.
  assert.ok(STREAM_SILENCE_MS + STREAM_WATCH_MS < 60_000);
});

test("DC8: the device clock's skew from the server's Date header; under two seconds is left alone", () => {
  const server = Date.UTC(2026, 10, 22, 18, 0, 0);
  const header = new Date(server).toUTCString();
  // The device runs 10 s slow: it sent at server - 10 s and heard back 200 ms later.
  assert.equal(clockSkewMs(header, server - 10_000, server - 9_800), 10_400);
  // 5 s fast.
  assert.equal(clockSkewMs(header, server + 5_000, server + 5_000), -4_500);
  assert.equal(clockSkewMs(header, server, server + 400), 0, "within a second or so");
  assert.equal(clockSkewMs(null, 0, 0), 0);
  assert.equal(clockSkewMs("not a date", 0, 0), 0);
});

type Msg = { id: string; userId: string; body: string; createdAt?: string; at?: string };
const line = (id: string, minute: number): Msg => ({ id, userId: "u", body: id, createdAt: new Date(Date.UTC(2026, 10, 22, 18, minute)).toISOString() });
const ev = (id: string, minute: number): Msg => ({ id, userId: "u", body: id, at: new Date(Date.UTC(2026, 10, 22, 18, minute)).toISOString() });

test("DC9: a replayed chat line older than the first list stays out; a new one is added once", () => {
  const list = [line("m3", 3), line("m4", 4), line("m5", 5)]; // the newest lines; m1 and m2 were cut off
  const cutoff = chatCutoff(list);
  let chat = mergeChatList<Msg>([], list);
  chat = addChatEvent(chat, ev("m1", 1), cutoff);
  chat = addChatEvent(chat, ev("m2", 2), cutoff);
  chat = addChatEvent(chat, ev("m4", 4), cutoff);
  assert.deepEqual(chat.map((m) => m.id), ["m3", "m4", "m5"], "nothing from before the list, nothing twice");
  chat = addChatEvent(chat, ev("m6", 6), cutoff);
  assert.deepEqual(chat.map((m) => m.id), ["m3", "m4", "m5", "m6"]);
  assert.equal(chatCutoff([]), null);
  assert.deepEqual(addChatEvent<Msg>([], ev("m1", 1), null).map((m) => m.id), ["m1"], "before any list, every line is kept");
});

test("DC9: the list merges with lines the stream brought first, in time order, instead of replacing them", () => {
  // The stream won the race: an old replayed line and a brand new one arrived before the list.
  const early = [ev("m1", 1), ev("m6", 6)];
  const list = [line("m3", 3), line("m4", 4), line("m5", 5)];
  assert.deepEqual(mergeChatList(early, list).map((m) => m.id), ["m3", "m4", "m5", "m6"]);
  assert.deepEqual(mergeChatList([line("m4", 4)], list).map((m) => m.id), ["m3", "m4", "m5"], "a listed line is not doubled");
});

test("DC1: queue_saved for the team the room shows, saved elsewhere, makes the room read its queue again", () => {
  assert.equal(queueSignalAction({ franchiseId: "fA" }, { team: "fA", ownSaves: [] }), "reread", "an app save carries no save id");
  assert.equal(queueSignalAction({ franchiseId: "fA", saveId: "other-tab" }, { team: "fA", ownSaves: ["mine-1"] }), "reread", "another tab's save");
});

test("DC1: the room ignores the echo of its own save, another team's signal, and a room with no team", () => {
  assert.equal(queueSignalAction({ franchiseId: "fA", saveId: "mine-1" }, { team: "fA", ownSaves: ["mine-0", "mine-1"] }), "ignore");
  assert.equal(queueSignalAction({ franchiseId: "fB" }, { team: "fA", ownSaves: [] }), "ignore", "a manager's other team, while the room shows this one");
  assert.equal(queueSignalAction({ franchiseId: "fA" }, { team: null, ownSaves: [] }), "ignore");
  assert.equal(queueSignalAction(null, { team: "fA", ownSaves: [] }), "ignore");
});

test("DC1: each website save carries its own id, so the room can know its echo", () => {
  const id = newSaveId();
  assert.ok(id.length >= 8 && id !== newSaveId());
  assert.deepEqual(queueSaveBody({ queue: ["a"] }, { franchiseId: "fA", auction: false, saveId: id }), { queue: ["a"], franchiseId: "fA", saveId: id });
});

test("DRV3: a room back in view after ten seconds away opens a fresh stream; a glance elsewhere keeps the one it has", () => {
  assert.equal(streamReopensOnReturn(null, 50_000), false, "the page never left view");
  assert.equal(streamReopensOnReturn(50_000, 50_000 + STREAM_AWAY_MS - 1), false);
  assert.equal(streamReopensOnReturn(50_000, 50_000 + STREAM_AWAY_MS), true);
  assert.equal(streamReopensOnReturn(50_000, 50_000 + 30 * 60_000), true, "a phone unlocked half an hour later");
});
