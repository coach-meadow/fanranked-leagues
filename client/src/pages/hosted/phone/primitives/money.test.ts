/** The spec's money words (glib usd/val/chg) through the hosted money owner. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chgText, chgTone, usd, val } from "./money";

test("usd: whole dollars, rounded, separators; a dash without a figure", () => {
  assert.equal(usd(26), "$26");
  assert.equal(usd(7.4), "$7");
  assert.equal(usd(47.5), "$48");
  assert.equal(usd("48"), "$48");
  assert.equal(usd(1250), "$1,250");
  assert.equal(usd(-5), "-$5");
  assert.equal(usd(0), "$0");
  assert.equal(usd(null), "-");
  assert.equal(usd(undefined), "-");
  assert.equal(usd(Number.NaN), "-");
});

test("val: one decimal, as the spec's $30.8, $33.2", () => {
  assert.equal(val(30.8), "$30.8");
  assert.equal(val(33.24), "$33.2");
  assert.equal(val(16), "$16.0");
  assert.equal(val(0), "$0.0");
  assert.equal(val(null), "-");
});

test("chg: signed to the tenth, green from zero up, red below", () => {
  assert.equal(chgText(26.2), "+$26.2");
  assert.equal(chgText(-48.4), "-$48.4");
  assert.equal(chgText(0), "+$0.0");
  assert.equal(chgTone(26.2), "up");
  assert.equal(chgTone(0), "up");
  assert.equal(chgTone(-0.1), "dn");
});
