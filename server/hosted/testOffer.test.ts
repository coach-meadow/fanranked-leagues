import { test } from "node:test";
import assert from "node:assert/strict";
import { pickTestOfferPlayers } from "./testOffer";

test("test offer: the unclaimed team's most valuable player for the admin's closest by dollars", () => {
  const from = [{ playerId: "a", dollars: 12 }, { playerId: "b", dollars: 30.5 }, { playerId: "c", dollars: null }];
  const to = [{ playerId: "x", dollars: 10 }, { playerId: "y", dollars: 28 }, { playerId: "z", dollars: 40 }];
  assert.deepEqual(pickTestOfferPlayers(from, to), { give: "b", get: "y" });
  // No dollars anywhere: still a one-for-one from the first players listed.
  assert.deepEqual(pickTestOfferPlayers([{ playerId: "p", dollars: null }], [{ playerId: "q", dollars: null }]), { give: "p", get: "q" });
  assert.equal(pickTestOfferPlayers([], to), null);
  assert.equal(pickTestOfferPlayers(from, []), null);
});
