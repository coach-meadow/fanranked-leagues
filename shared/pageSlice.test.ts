import { test } from "node:test";
import assert from "node:assert/strict";
import { pageSlice } from "./pageSlice";

test("pageSlice: fifty a page, last page short, page clamped (the pager's cases)", () => {
  assert.deepEqual(pageSlice(150, 1, 50), { page: 1, pages: 3, start: 0, end: 50, total: 150 });
  assert.deepEqual(pageSlice(120, 3, 50), { page: 3, pages: 3, start: 100, end: 120, total: 120 });
  assert.deepEqual(pageSlice(120, 9, 50), { page: 3, pages: 3, start: 100, end: 120, total: 120 });
  assert.deepEqual(pageSlice(120, 0, 50), { page: 1, pages: 3, start: 0, end: 50, total: 120 });
  assert.deepEqual(pageSlice(0, 2, 50), { page: 1, pages: 1, start: 0, end: 0, total: 0 });
  assert.deepEqual(pageSlice(50, 1, 50), { page: 1, pages: 1, start: 0, end: 50, total: 50 });
  assert.deepEqual(pageSlice(51, 2, 50), { page: 2, pages: 2, start: 50, end: 51, total: 51 });
});

test("pageSlice: twenty-five a page", () => {
  assert.deepEqual(pageSlice(26, 2, 25), { page: 2, pages: 2, start: 25, end: 26, total: 26 });
});

test("pageSlice matches the moves list's old 0-based clamp", () => {
  const PER = 25;
  // The formula MovesPage (client/src/pages/hosted/fun/MoveCard.tsx) used before it called pageSlice.
  const old = (total: number, page0: number) => {
    const pages = Math.max(1, Math.ceil(total / PER));
    const p = Math.min(page0, pages - 1);
    return { p, pages, start: p * PER, end: Math.min(total, p * PER + PER) };
  };
  for (const total of [0, 1, 24, 25, 26, 51]) {
    for (const page0 of [0, 1, 5]) {
      const s = pageSlice(total, page0 + 1, PER);
      const o = old(total, page0);
      assert.deepEqual({ p: s.page - 1, pages: s.pages, start: s.start, end: s.end }, o, `total ${total}, page ${page0}`);
    }
  }
});
