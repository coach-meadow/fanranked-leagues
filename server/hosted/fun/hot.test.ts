import { test } from "node:test";
import assert from "node:assert/strict";
import { HOT_PER_SIDE, hotSplit, type HotRow } from "./hot";

const row = (id: string, slot: "H" | "P"): HotRow => ({ id, slot, name: id, team: "NYY", positions: [], score: 1, ownerId: null, owner: null, rank: null, dollars: null, why: [], stats: [], games: null });

test("the hot list splits into hitters and pitchers, each in its own order with its own cut", () => {
  const list = [...Array.from({ length: 10 }, (_, i) => row(`h${i}`, "H")), row("p0", "P"), row("p1", "P")];
  const s = hotSplit(list);
  assert.deepEqual(s.hitters.map((r) => r.id), list.slice(0, HOT_PER_SIDE).map((r) => r.id));
  assert.deepEqual(s.pitchers.map((r) => r.id), ["p0", "p1"], "a pitcher past the hitters' cut still shows");
});
