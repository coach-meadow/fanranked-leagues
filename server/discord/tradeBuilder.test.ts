import { test } from "node:test";
import assert from "node:assert/strict";
import { assetsFromBuilder, counterExtras } from "./actions";
import { eventFor } from "../../shared/hosted/discord";

test("the /trade builder turns both sides into player assets the engine takes", () => {
  const assets = assetsFromBuilder({ mine: "me", partner: "you", send: ["p1", "p2"], get: ["p9"] });
  assert.deepEqual(assets, [
    { kind: "player", from: "me", to: "you", playerId: "p1" },
    { kind: "player", from: "me", to: "you", playerId: "p2" },
    { kind: "player", from: "you", to: "me", playerId: "p9" },
  ]);
  assert.deepEqual(assetsFromBuilder({ mine: "me", partner: "you", send: [], get: [] }), []);
});

test("a Discord counter keeps the offer's picks, FAAB, cap space, cash and swap rights; drops and a third team's pieces stay out", () => {
  const offer = [
    { kind: "player", from: "you", to: "me", playerId: "p9" },
    { kind: "pick", from: "you", to: "me", pickId: "k1" },
    { kind: "faab", from: "me", to: "you", amount: 10 },
    { kind: "cap_space", from: "you", to: "me", amount: 5, season: 2028 },
    { kind: "cash", from: "me", to: "you", amount: 20 },
    { kind: "swap", from: "you", to: "me", pickId: "k2", otherPickId: "k3" },
    { kind: "drop", from: "you", to: "you", playerId: "p8" },
    { kind: "pick", from: "third", to: "me", pickId: "k4" },
  ] as any[];
  const extras = counterExtras(offer, "me", "you");
  assert.deepEqual(extras.map((a) => a.kind), ["pick", "faab", "cap_space", "cash", "swap"]);
  // The counter sends the players picked in the builder plus every carried piece.
  assert.deepEqual(assetsFromBuilder({ mine: "me", partner: "you", send: ["p1"], get: [], extras }).map((a) => a.kind), ["player", "pick", "faab", "cap_space", "cash", "swap"]);
});

test("draft and injury cards answer to their own switches; the trade kinds share one", () => {
  assert.equal(eventFor("draft"), "draft");
  assert.equal(eventFor("injury"), "injuries");
  assert.equal(eventFor("tradeblock"), "trades");
  assert.equal(eventFor("commissioner"), "trades");
  assert.equal(eventFor("rules"), "system");
});
