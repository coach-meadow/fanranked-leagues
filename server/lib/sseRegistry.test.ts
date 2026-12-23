import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createSseRegistry } from "./sseRegistry";

function fakeRes() {
  const em = new EventEmitter();
  let ended = 0;
  return {
    res: { end: () => { ended++; em.emit("close"); }, on: (e: "close", fn: () => void) => em.on(e, fn) },
    close: () => em.emit("close"),
    ended: () => ended,
  };
}

test("a tracked stream counts until its response closes", () => {
  const r = createSseRegistry();
  const a = fakeRes();
  const b = fakeRes();
  r.track(a.res);
  r.track(b.res);
  assert.equal(r.count(), 2);
  a.close();
  assert.equal(r.count(), 1, "the client went away; the registry forgot it");
});

test("endAll ends every open stream once and empties the registry", () => {
  const r = createSseRegistry();
  const a = fakeRes();
  const b = fakeRes();
  r.track(a.res);
  r.track(b.res);
  assert.equal(r.endAll(), 2);
  assert.equal(a.ended(), 1);
  assert.equal(b.ended(), 1);
  assert.equal(r.count(), 0);
  assert.equal(r.endAll(), 0, "a second call ends nothing");
});

test("a response that throws on end does not stop the others", () => {
  const r = createSseRegistry();
  const good = fakeRes();
  r.track({ end: () => { throw new Error("socket gone"); } });
  r.track(good.res);
  assert.equal(r.endAll(), 2);
  assert.equal(good.ended(), 1);
});

test("a stub without on() still tracks, and the returned untrack removes it", () => {
  const r = createSseRegistry();
  const untrack = r.track({ end: () => undefined });
  assert.equal(r.count(), 1);
  untrack();
  assert.equal(r.count(), 0);
});
