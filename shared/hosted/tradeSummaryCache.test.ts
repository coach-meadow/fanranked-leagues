import { test } from "node:test";
import assert from "node:assert/strict";
import { buildingMessage, changedInputs, readMeta, readPayload, TRADE_SUMMARY_INPUT_KEYS, TRADE_SUMMARY_VERSION, type BuildStage, type TradeSummaryInputs, type TradeSummaryMeta } from "./tradeSummaryCache";

test("buildingMessage: about a minute only while seasons are being priced", () => {
  const loading = "Loading the league's trades.";
  assert.equal(buildingMessage(null), loading);
  for (const stage of ["waiting", "reading", "walking"] as BuildStage[]) assert.equal(buildingMessage({ stage, toPrice: 0 }), loading, stage);
  assert.equal(buildingMessage({ stage: "walking", toPrice: 3 }), loading, "walking is never pricing");
  assert.equal(buildingMessage({ stage: "pricing", toPrice: 0 }), loading);
  assert.equal(buildingMessage({ stage: "pricing", toPrice: 1 }), "Pricing a season of the league's history. This takes about a minute.");
  assert.equal(buildingMessage({ stage: "pricing", toPrice: 3 }), "Pricing 3 seasons of the league's history. This takes about a minute.");
  for (const p of [null, { stage: "pricing" as const, toPrice: 1 }, { stage: "pricing" as const, toPrice: 3 }]) {
    const m = buildingMessage(p);
    assert.ok(!/first time/i.test(m) && !m.includes("—"), m);
  }
});

// ── The stored summary's rules ───────────────────────────────────────────────────────────────────────────

const INPUTS: TradeSummaryInputs = { code: "1.5.1.1.1", history: "abc", pickFix: "", season: 2026, pricing: "h1", prices: "3:2026-10-14 12:00:00+00" };
const META: TradeSummaryMeta = { v: TRADE_SUMMARY_VERSION, inputs: INPUTS, startedAt: "2026-10-14 12:00:00.1+00", repriceAt: null, trades: 2 };

test("changedInputs: every key that differs, in key order", () => {
  assert.deepEqual(changedInputs(INPUTS, { ...INPUTS }), []);
  for (const k of TRADE_SUMMARY_INPUT_KEYS) {
    const now = { ...INPUTS, [k]: k === "season" ? 2027 : "other" } as TradeSummaryInputs;
    assert.deepEqual(changedInputs(INPUTS, now), [k], k);
  }
  assert.deepEqual(changedInputs(INPUTS, { ...INPUTS, prices: "x", code: "y", season: 1 }), ["code", "season", "prices"]);
  assert.deepEqual([...TRADE_SUMMARY_INPUT_KEYS], ["code", "history", "pickFix", "season", "pricing", "prices"]);
});

test("readMeta and readPayload: only this version's well-formed rows from the same build", () => {
  assert.deepEqual(readMeta(META), META);
  assert.deepEqual(readMeta({ ...META, repriceAt: "2026-10-15T08:00:00.000Z" })?.repriceAt, "2026-10-15T08:00:00.000Z");
  assert.equal(readMeta(null), null);
  assert.equal(readMeta({ ...META, v: TRADE_SUMMARY_VERSION + 1 }), null, "wrong v");
  const { prices: _gone, ...missing } = INPUTS;
  assert.equal(readMeta({ ...META, inputs: missing }), null, "missing key");
  assert.equal(readMeta({ ...META, inputs: { ...INPUTS, history: 5 } }), null, "non-string input");
  assert.equal(readMeta({ ...META, inputs: { ...INPUTS, season: "2026" } }), null, "season must be a number");
  assert.equal(readMeta({ ...META, startedAt: 5 }), null);
  assert.equal(readMeta({ ...META, repriceAt: 5 }), null);
  assert.equal(readMeta({ ...META, trades: "2" }), null);
  const summary = { trades: [{ id: "t" }], teams: [] };
  assert.deepEqual(readPayload(META, { v: TRADE_SUMMARY_VERSION, startedAt: META.startedAt, summary }), summary);
  assert.equal(readPayload(META, { v: 0, startedAt: META.startedAt, summary }), null, "wrong v");
  assert.equal(readPayload(META, { v: TRADE_SUMMARY_VERSION, startedAt: "2026-10-13 00:00:00+00", summary }), null, "another build's payload");
  assert.equal(readPayload(META, { v: TRADE_SUMMARY_VERSION, startedAt: META.startedAt, summary: { trades: {} } }), null, "trades not an array");
  assert.equal(readPayload(META, null), null);
});
