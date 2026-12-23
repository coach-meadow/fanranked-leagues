/** Custom starting slots count toward the roster limit (fix for #2229). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rosterLimitOf } from "./legality";
import { rosterLimit } from "./fun/freeAgency";
import { gameFor } from "./fun/dynastyShell";

const X1 = [{ key: "X1", label: "CI/MI", eligible: ["1B", "SS"], count: 2 }];
const NOW = Date.UTC(2027, 5, 1, 16);

test("custom slots add their seats to the dynasty roster limit", () => {
  const league = { kind: "dynasty", seasonYear: 2027, settings: { roster: { slots: { C: 1, OF: 3, BN: 2, IL: 2 }, customSlots: X1 } } };
  const plain = { ...league, settings: { roster: { slots: league.settings.roster.slots } } };
  assert.equal(rosterLimitOf(plain, NOW), 6);
  assert.equal(rosterLimitOf(league, NOW), 8);
  assert.equal(rosterLimit(gameFor(league as any)), 8);
  assert.equal(rosterLimit(gameFor(plain as any)), 6, "no custom slots: unchanged");
});
