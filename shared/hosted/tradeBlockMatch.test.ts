import { test } from "node:test";
import assert from "node:assert/strict";
import { posGroup, groupRanks, weakestGroup, wantedGroups, offerMatches } from "./tradeBlockMatch";

test("position groups, wants parsing, league ranks and the weakest group", () => {
  assert.equal(posGroup(["SP", "RP"]), "SP");
  assert.equal(posGroup(["1B", "C"]), "C");
  assert.equal(posGroup(["SS", "OF"]), "IF");
  assert.equal(posGroup(["OF"]), "OF");
  assert.equal(posGroup(["DH"]), null);
  assert.deepEqual(wantedGroups("an outfielder, young is fine"), ["OF"]);
  assert.deepEqual(wantedGroups("SP, a 2027 first, young OF"), ["SP", "OF"]);
  assert.deepEqual(wantedGroups("a starting catcher"), ["C"]);
  assert.deepEqual(wantedGroups("prospects or picks"), []);
  const ranks = groupRanks({
    a: [{ playerId: "1", positions: ["SP"], value: 80 }, { playerId: "2", positions: ["OF"], value: 10 }],
    b: [{ playerId: "3", positions: ["SP"], value: 50 }, { playerId: "4", positions: ["OF"], value: 60 }],
    c: [{ playerId: "5", positions: ["SP"], value: 20 }, { playerId: "6", positions: ["OF"], value: 30 }],
  });
  assert.equal(ranks.a.SP, 1);
  assert.equal(ranks.a.OF, 3);
  assert.equal(ranks.c.SP, 3);
  assert.deepEqual(weakestGroup({ SP: 10, RP: 5, C: 1, IF: 7, OF: 2 }, 10), { group: "SP", rank: 10 });
  assert.equal(weakestGroup({ SP: 6, RP: 5, C: 4, IF: 5, OF: 4 }, 10), null);
});

test("offers: closest value first, within the band, weakest group held back, wants tagged", () => {
  const mine = [
    { playerId: "sanchez", positions: ["SP"], value: 75.6 },
    { playerId: "schlittler", positions: ["SP"], value: 74.6 },
    { playerId: "greene", positions: ["OF"], value: 70.9 },
    { playerId: "jenkins", positions: ["OF"], value: 69.2 },
    { playerId: "pages", positions: ["OF"], value: 67.5 },
    { playerId: "cruz", positions: ["OF"], value: 67.3 },
    { playerId: "far", positions: ["C"], value: 40 },
  ];
  const { matches, skipped } = offerMatches({ value: 72.1 }, mine, { band: 5, skip: "SP", wants: "an outfielder" });
  assert.deepEqual(matches.map((m) => m.playerId), ["greene", "jenkins", "pages"]);
  assert.deepEqual(matches.map((m) => m.diff), [-1.2, -2.9, -4.6]);
  assert.ok(matches.every((m) => m.fills));
  assert.deepEqual(skipped.map((m) => m.playerId), ["schlittler", "sanchez"]);
  assert.deepEqual(offerMatches({ value: null }, mine), { matches: [], skipped: [] });
  // Dollars can be negative: a -$2 player still gets matches, and the default band is $4.
  const neg = offerMatches({ value: -2 }, [{ playerId: "a", positions: ["OF"], value: 1.5 }, { playerId: "b", positions: ["OF"], value: 2.5 }]);
  assert.deepEqual(neg.matches.map((m) => m.playerId), ["a"]);
  assert.equal(offerMatches({ value: 72.1 }, mine, { band: 5, exclude: new Set(["greene"]) }).matches[0].playerId, "schlittler");
});
