import { test } from "node:test";
import assert from "node:assert/strict";
import { pageSlice, pageLinks } from "./pager";

test("pageSlice: fifty a page, last page short, page clamped", () => {
  assert.deepEqual(pageSlice(150, 1), { page: 1, pages: 3, start: 0, end: 50, total: 150 });
  assert.deepEqual(pageSlice(120, 3), { page: 3, pages: 3, start: 100, end: 120, total: 120 });
  assert.deepEqual(pageSlice(120, 9), { page: 3, pages: 3, start: 100, end: 120, total: 120 });
  assert.deepEqual(pageSlice(120, 0), { page: 1, pages: 3, start: 0, end: 50, total: 120 });
  assert.deepEqual(pageSlice(0, 2), { page: 1, pages: 1, start: 0, end: 0, total: 0 });
  assert.deepEqual(pageSlice(50, 1), { page: 1, pages: 1, start: 0, end: 50, total: 50 });
  assert.deepEqual(pageSlice(51, 2), { page: 2, pages: 2, start: 50, end: 51, total: 51 });
});

test("pageLinks: every page when short, gaps round the ends when long", () => {
  assert.deepEqual(pageLinks(2, 3), [1, 2, 3]);
  assert.deepEqual(pageLinks(1, 7), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(pageLinks(1, 12), [1, 2, 3, null, 12]);
  assert.deepEqual(pageLinks(6, 12), [1, null, 4, 5, 6, 7, 8, null, 12]);
  assert.deepEqual(pageLinks(12, 12), [1, null, 10, 11, 12]);
});
