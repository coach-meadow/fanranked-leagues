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
