import { test } from "node:test";
import assert from "node:assert/strict";
import { hasUnread, latestAt, bottomKeyFor } from "./chatUnread";

const at = (h: number) => new Date(Date.UTC(2026, 8, 4, h)).toISOString();

test("a newer message from another manager is unread; my own and system lines are not", () => {
  const seen = Date.UTC(2026, 8, 4, 10);
  assert.equal(hasUnread([{ userId: "u2", createdAt: at(11) }], seen, "u1"), true);
  assert.equal(hasUnread([{ userId: "u1", createdAt: at(11) }], seen, "u1"), false);
  assert.equal(hasUnread([{ userId: "system", createdAt: at(11) }], seen, "u1"), false);
  assert.equal(hasUnread([{ userId: "u2", createdAt: at(9) }], seen, "u1"), false);
  assert.equal(hasUnread([], seen, "u1"), false);
});

test("latestAt picks the newest time and is 0 for an empty list", () => {
  assert.equal(latestAt([{ userId: "a", createdAt: at(3) }, { userId: "b", createdAt: at(7) }]), Date.UTC(2026, 8, 4, 7));
  assert.equal(latestAt([]), 0);
});

test("chat, rules and settings light the More item; the four main tabs light themselves", () => {
  assert.equal(bottomKeyFor("chat"), "more");
  assert.equal(bottomKeyFor("settings"), "more");
  assert.equal(bottomKeyFor("team"), "team");
  assert.equal(bottomKeyFor("matchups"), "matchups");
});

test("a channel's seen time only moves forward, and an unchanged time is the same object", async () => {
  const { withChannelSeen } = await import("./chatUnread");
  const seen = { a: 10 };
  assert.equal(withChannelSeen(seen, "a", 10), seen);
  assert.equal(withChannelSeen(seen, "a", 5), seen);
  assert.deepEqual(withChannelSeen(seen, "a", 11), { a: 11 });
  assert.deepEqual(withChannelSeen(seen, "b", 3), { a: 10, b: 3 });
});

test("per-channel seen times and the first-look base are kept per league on the device", async () => {
  const { readChannelSeen, writeChannelSeen, channelSeenBase, writeSeenAt } = await import("./chatUnread");
  const store = new Map<string, string>();
  const g = globalThis as any;
  const had = g.localStorage;
  g.localStorage = { getItem: (k: string) => (store.has(k) ? store.get(k)! : null), setItem: (k: string, v: string) => { store.set(k, String(v)); } };
  try {
    assert.deepEqual(readChannelSeen("L1"), {});
    writeChannelSeen("L1", { a: 10, b: 0 });
    assert.deepEqual(readChannelSeen("L1"), { a: 10 }, "a zero time is no time");
    assert.deepEqual(readChannelSeen("L2"), {});
    store.set("fr-chat-seen-ch:L3", "not json");
    assert.deepEqual(readChannelSeen("L3"), {});
    // The base is the league's own seen time at the first look, and stays there after the chat is opened again.
    writeSeenAt("L1", 500);
    assert.equal(channelSeenBase("L1"), 500);
    writeSeenAt("L1", 900);
    assert.equal(channelSeenBase("L1"), 500);
    assert.equal(channelSeenBase("L2"), 0, "a chat never opened here has no base");
    assert.equal(channelSeenBase("L2"), 0);
  } finally { g.localStorage = had; }
});
