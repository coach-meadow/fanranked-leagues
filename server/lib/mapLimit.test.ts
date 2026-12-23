import { test } from "node:test";
import assert from "node:assert/strict";
import { mapLimit } from "./mapLimit";

test("mapLimit: results in item order, never more than the limit in flight", async () => {
  let running = 0;
  let peak = 0;
  const out = await mapLimit([30, 10, 20, 5, 15], 2, async (ms, i) => {
    running++;
    peak = Math.max(peak, running);
    await new Promise((r) => setTimeout(r, ms));
    running--;
    return `${i}:${ms}`;
  });
  assert.deepEqual(out, ["0:30", "1:10", "2:20", "3:5", "4:15"]);
  assert.equal(peak, 2);
});

test("mapLimit: an empty list and a limit past the list", async () => {
  assert.deepEqual(await mapLimit([], 3, async () => 1), []);
  assert.deepEqual(await mapLimit([1, 2], 10, async (n) => n * 2), [2, 4]);
});

test("mapLimit: a rejection rejects the call", async () => {
  await assert.rejects(mapLimit([1, 2, 3], 2, async (n) => { if (n === 2) throw new Error("boom"); return n; }), /boom/);
});
