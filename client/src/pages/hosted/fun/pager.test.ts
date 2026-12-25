import { test } from "node:test";
import assert from "node:assert/strict";
import { pageSlice, pageLinks } from "./pager";

test("pageSlice: fifty a page", () => {
  assert.deepEqual(pageSlice(51, 2), { page: 2, pages: 2, start: 50, end: 51, total: 51 });
});

test("pageLinks: every page when short, gaps round the ends when long", () => {
  assert.deepEqual(pageLinks(2, 3), [1, 2, 3]);
  assert.deepEqual(pageLinks(1, 7), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(pageLinks(1, 12), [1, 2, 3, null, 12]);
  assert.deepEqual(pageLinks(6, 12), [1, null, 4, 5, 6, 7, 8, null, 12]);
  assert.deepEqual(pageLinks(12, 12), [1, null, 10, 11, 12]);
});
