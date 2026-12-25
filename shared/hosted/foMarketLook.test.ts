/** What the Free-Agent Market prints beside the price index, and the cost of the targets being tried. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { priceIndexExample, targetsCost } from "./foMarketLook";
import type { FoFreeAgent } from "./frontOfficeTypes";

test("the price index on a $10 player", () => {
  assert.equal(priceIndexExample(636 / 930.5), "A $10 Player Should Go for $6.84");
  assert.equal(priceIndexExample(1), "A $10 Player Should Go for $10");
});

test("targets cost their projected prices, once each however long the deal", () => {
  const fa = (playerId: string, price: number | null) => ({ playerId, price }) as FoFreeAgent;
  assert.equal(targetsCost([fa("a", 8.5), fa("b", 9), fa("c", null)], [{ playerId: "a", years: 3 }, { playerId: "b", years: 1 }, { playerId: "c", years: 1 }]), 17.5);
  assert.equal(targetsCost([], []), 0);
});
