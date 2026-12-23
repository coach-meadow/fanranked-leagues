import { test } from "node:test";
import assert from "node:assert/strict";
import { scrollEdges } from "./use-scroll-edges";

test("content that fits its box has no edges, within the 2px rounding slack", () => {
  assert.deepEqual(scrollEdges({ scrollLeft: 0, scrollWidth: 958, clientWidth: 958 }), { over: false, left: false, right: false });
  assert.deepEqual(scrollEdges({ scrollLeft: 0, scrollWidth: 960, clientWidth: 958 }), { over: false, left: false, right: false });
});

test("wider content at rest has more to its right only", () => {
  assert.deepEqual(scrollEdges({ scrollLeft: 0, scrollWidth: 996, clientWidth: 958 }), { over: true, left: false, right: true });
});

test("part way across, both edges have more to see", () => {
  assert.deepEqual(scrollEdges({ scrollLeft: 20, scrollWidth: 996, clientWidth: 958 }), { over: true, left: true, right: true });
});

test("scrolled to the end, only the left edge has more", () => {
  assert.deepEqual(scrollEdges({ scrollLeft: 38, scrollWidth: 996, clientWidth: 958 }), { over: true, left: true, right: false });
  assert.deepEqual(scrollEdges({ scrollLeft: 37, scrollWidth: 996, clientWidth: 958 }), { over: true, left: true, right: false });
});
