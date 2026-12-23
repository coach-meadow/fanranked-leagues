import { test } from "node:test";
import assert from "node:assert/strict";
import { AD_FREE_CLASS, adFreeHolds } from "./use-ad-free-while";

/** A body whose class list tells a watcher on every change, as a MutationObserver would. */
function page(initial: string[] = []) {
  const cls = new Set(initial);
  const watchers = new Set<() => void>();
  const changed = () => watchers.forEach((fn) => fn());
  const body = { classList: {
    add: (c: string) => { if (!cls.has(c)) { cls.add(c); changed(); } },
    remove: (c: string) => { if (cls.has(c)) { cls.delete(c); changed(); } },
    contains: (c: string) => cls.has(c),
  } };
  return { cls, body, watch: (fn: () => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; }, watchers };
}

test("a hold turns the ads off, and the route hook cannot take the class away while it is up", () => {
  const p = page(["fr-sport-baseball"]);
  const h = adFreeHolds(p);
  const release = h.hold();
  assert.ok(p.cls.has(AD_FREE_CLASS));
  p.body.classList.remove(AD_FREE_CLASS); // the route hook rewriting the page classes
  assert.ok(p.cls.has(AD_FREE_CLASS));
  release();
  assert.ok(!p.cls.has(AD_FREE_CLASS), "a route with ads gets them back");
  assert.equal(p.watchers.size, 0, "the watcher stops");
});

test("holds are counted; an ad-free route keeps its class after the last release", () => {
  const p = page();
  const h = adFreeHolds(p);
  const a = h.hold(), b = h.hold();
  a(); a();
  assert.ok(p.cls.has(AD_FREE_CLASS), "one hold still up (a second release of the same hold does nothing)");
  b();
  assert.ok(!p.cls.has(AD_FREE_CLASS));
  const q = page([AD_FREE_CLASS]); // /leagues/sample: the route itself is ad-free
  const r = adFreeHolds(q).hold();
  r();
  assert.ok(q.cls.has(AD_FREE_CLASS));
});
