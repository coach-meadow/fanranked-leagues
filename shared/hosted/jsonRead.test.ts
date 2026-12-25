import { test } from "node:test";
import assert from "node:assert/strict";
import { fieldAt, isObj, spreadOf } from "./jsonRead";

// Every shape untyped jsonb can hold where an object was expected.
const ODD: unknown[] = [undefined, null, 0, 1, "", "ab", true, false, [], [{ a: { b: 1 } }], {}, { a: null }, { a: 0 }, { a: "x" }, { a: { b: 0 } }, { a: { b: { c: [1] } } }, { a: ["p", "q"] }];

test("fieldAt reads exactly what optional chaining reads, whatever the value", () => {
  for (const v of ODD) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the untyped read this helper replaces
    const u = v as any;
    assert.deepEqual(fieldAt(v), v);
    assert.deepEqual(fieldAt(v, "a"), u?.a, `a of ${JSON.stringify(v)}`);
    assert.deepEqual(fieldAt(v, "a", "b"), u?.a?.b, `a.b of ${JSON.stringify(v)}`);
    assert.deepEqual(fieldAt(v, "a", "b", "c"), u?.a?.b?.c, `a.b.c of ${JSON.stringify(v)}`);
    assert.deepEqual(fieldAt(v, "length"), u?.length, `length of ${JSON.stringify(v)}`);
  }
});

test("spreadOf spreads what `v ?? {}` spreads", () => {
  for (const v of ODD) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the untyped spread this helper replaces
    assert.deepEqual({ ...spreadOf(v) }, { ...((v as any) ?? {}) }, JSON.stringify(v));
  }
});

test("isObj: an object that is not null and not a list", () => {
  assert.equal(isObj(new Date(0)), true);
  assert.equal(isObj({}), true);
  assert.equal(isObj([]), false);
  assert.equal(isObj(null), false);
});
