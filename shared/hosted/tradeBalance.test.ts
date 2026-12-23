import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreTrade, type AssetValue } from "./tradeValue";
import { balanceLineWithoutValues, squaresLine, suggestBalance, type Sweetener } from "./tradeBalance";

const names = (id: string) => ({ A: "Alpha", B: "Beta" }[id] ?? id);

test("balance names the team ahead and the smallest sweeteners that square the deal", () => {
  const assets: AssetValue[] = [
    { kind: "player", id: "p1", label: "Star", from: "A", to: "B", value: 30, rank: 8, frv: 30 },
    { kind: "player", id: "p2", label: "Piece", from: "B", to: "A", value: 12, rank: 60, frv: 12 },
  ];
  const { sides } = scoreTrade(assets, names);
  const sweeteners: Sweetener[] = [
    { kind: "pick", id: "k1", label: "2028 R1 pick", value: 14 },
    { kind: "pick", id: "k2", label: "2028 R3 pick", value: 3 },
    { kind: "player", id: "b9", label: "Bench Bat", value: 9 },
    { kind: "player", id: "b40", label: "Their Ace", value: 40 },
    { kind: "faab", id: "faab:20", label: "$20 FAAB", value: 0.4, amount: 20 },
  ];
  const s = suggestBalance(sides, sweeteners, names);
  assert.equal(s.from, "B");
  assert.equal(s.to, "A");
  assert.ok(s.target > 10 && s.target < 18, `target ${s.target}`);
  assert.ok(s.candidates.length > 0);
  assert.equal(s.candidates[0].label, "2028 R1 pick", "the first-round pick sits closest to the gap");
  assert.ok(!s.candidates.some((c) => c.id === "b40"), "a sweetener bigger than the gap would flip the deal");
  assert.match(s.line, /Beta is ahead/);
  // An even deal needs nothing.
  const even = scoreTrade([{ ...assets[0], value: 12.5 }, assets[1]], names);
  assert.deepEqual(suggestBalance(even.sides, sweeteners, names).candidates, []);
});

test("the line without values: the first sweetener's sentence, no single piece, or even; the website's line keeps its value", () => {
  const assets: AssetValue[] = [
    { kind: "player", id: "p1", label: "Star", from: "A", to: "B", value: 30, rank: 8, frv: 30 },
    { kind: "player", id: "p2", label: "Piece", from: "B", to: "A", value: 12, rank: 60, frv: 12 },
  ];
  const { sides } = scoreTrade(assets, names);
  const s = suggestBalance(sides, [{ kind: "pick", id: "k1", label: "2028 R1 pick", value: 14 }], names);
  assert.equal(s.line, `Beta is ahead by 18. ${squaresLine("2028 R1 pick", "Beta", "Alpha")}`);
  assert.equal(balanceLineWithoutValues(s, names), "Adding 2028 R1 pick from Beta to Alpha squares it.");
  const none = suggestBalance(sides, [], names);
  assert.equal(none.line, "Beta is ahead by 18 and has no single piece that squares it.");
  assert.equal(balanceLineWithoutValues(none, names), "Beta has no single piece that squares it.");
  const even = suggestBalance(scoreTrade([{ ...assets[0], value: 12.5 }, assets[1]], names).sides, [], names);
  assert.equal(balanceLineWithoutValues(even, names), "The deal already reads as even.");
  assert.equal(balanceLineWithoutValues(suggestBalance([], [], names), names), "Add two teams to balance a deal.");
  for (const line of [balanceLineWithoutValues(s, names), balanceLineWithoutValues(none, names)]) assert.doesNotMatch(line, /ahead|18/, "no value in it");
});
