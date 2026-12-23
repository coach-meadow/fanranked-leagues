import { test } from "node:test";
import assert from "node:assert/strict";
import { catchUpChannel, seenWriteDue, SEEN_WRITE_MS } from "./catchUp";

const msg = (id: number) => ({ id: String(id), channel_id: "c" });

/** A channel's history: `page(after, limit)` answers like Discord, the messages after an id, newest first. */
function channel(ids: number[]) {
  const calls: { after: string | undefined; limit: number }[] = [];
  const copied: string[] = [];
  return {
    calls, copied,
    deps: {
      page: async (after: string | undefined, limit: number) => {
        calls.push({ after, limit });
        const later = ids.filter((i) => after === undefined || i > Number(after)).sort((a, b) => a - b);
        return (after === undefined ? later.slice(-limit) : later.slice(0, limit)).reverse().map(msg);
      },
      copy: async (m: { id: string }) => { copied.push(m.id); return Number(m.id) % 2 === 0; },
    },
  };
}

test("a league with no read mark copies nothing: the channel's newest message becomes the mark", async () => {
  const c = channel([1, 2, 3]);
  assert.deepEqual(await catchUpChannel(null, c.deps), { newest: "3", read: 0, copied: 0 });
  assert.deepEqual(c.calls, [{ after: undefined, limit: 1 }]);
  assert.deepEqual(c.copied, []);
  assert.deepEqual(await catchUpChannel(undefined, channel([]).deps), { newest: null, read: 0, copied: 0 });
});

test("messages after the mark are copied oldest first, and the mark moves to the newest read", async () => {
  const c = channel([5, 6, 7, 8, 9]);
  assert.deepEqual(await catchUpChannel("6", c.deps), { newest: "9", read: 3, copied: 1 });
  assert.deepEqual(c.copied, ["7", "8", "9"]);
  assert.deepEqual(await catchUpChannel("9", channel([5, 9]).deps), { newest: "9", read: 0, copied: 0 }, "nothing new: the mark stays");
});

test("a long gap is read a page at a time and stops at the page limit", async () => {
  const ids = Array.from({ length: 250 }, (_, i) => i + 1);
  const c = channel(ids);
  const r = await catchUpChannel("0", c.deps);
  assert.deepEqual([r.newest, r.read], ["250", 250]);
  assert.deepEqual(c.calls.map((x) => x.after), ["0", "100", "200"]);
  assert.equal(c.copied[0], "1");
  const capped = channel(Array.from({ length: 900 }, (_, i) => i + 1));
  const r2 = await catchUpChannel("0", capped.deps, 2);
  assert.deepEqual([r2.newest, r2.read, capped.calls.length], ["200", 200, 2], "the rest waits for the next catch-up");
});

test("the read mark is written for the first message, then at most once per window, and only forward", () => {
  assert.equal(seenWriteDue(undefined, "10", 0), true);
  const last = { id: "10", at: 1000 };
  assert.equal(seenWriteDue(last, "11", 1000 + SEEN_WRITE_MS - 1), false, "too soon");
  assert.equal(seenWriteDue(last, "11", 1000 + SEEN_WRITE_MS), true);
  assert.equal(seenWriteDue(last, "9", 1000 + SEEN_WRITE_MS * 2), false, "never backwards");
  assert.equal(seenWriteDue(last, "10", 1000 + SEEN_WRITE_MS * 2), false);
});
