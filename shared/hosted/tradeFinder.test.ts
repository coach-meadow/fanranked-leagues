import { test } from "node:test";
import assert from "node:assert/strict";
import { findTrades, teamNeeds, dealAssets, finderNeedsLine, type FinderTeam } from "./tradeFinder";

const slots = { C: 1, "1B": 1, "2B": 1, "3B": 1, SS: 1, OF: 3, UTIL: 1, SP: 4, RP: 2, BN: 3 };
const P = (playerId: string, positions: string[], value: number, salary = 0, onBlock = false) => ({ playerId, name: playerId, positions, value, rank: null, salary, onBlock });

test("needs come from the slot shape; deals are near even, fill a need, and fit the cap", () => {
  const me: FinderTeam = { franchiseId: "me", name: "Mine", room: 10, players: [P("c1", ["C"], 8), P("of1", ["OF"], 20, 20), P("of2", ["OF"], 14, 10), P("of3", ["OF"], 12, 5), P("of4", ["OF"], 11, 4), P("of5", ["OF"], 10, 3), P("sp1", ["SP"], 9)] };
  const them: FinderTeam = { franchiseId: "b", name: "Beta", room: 0, players: [P("ss1", ["SS"], 13, 9, true), P("1b1", ["1B"], 19, 25), P("of9", ["OF"], 6, 1), P("sp9", ["SP"], 15, 12)] };
  const mine = teamNeeds(me.players, slots);
  assert.deepEqual(mine.needs, ["1B", "2B", "3B", "SS", "SP", "RP"], "no infielders and a thin staff");
  assert.deepEqual(mine.extras, ["OF"]);
  const deals = findTrades(me, [them], slots, { band: 0.15 });
  assert.ok(deals.length > 0);
  const top = deals[0];
  assert.equal(top.partner, "b");
  // The best deal sends an outfielder for the shortstop on their block: fills SS, dead even-ish, cap fits both ways.
  assert.ok(top.get.some((p) => p.playerId === "ss1"), JSON.stringify(top));
  assert.ok(top.fills.includes("SS"));
  assert.equal(top.capOk, true);
  // Every deal fits both caps: room plus salary out minus salary in stays at or above zero on each side.
  for (const d of deals) {
    const out = d.give.reduce((n, p) => n + p.salary, 0), inn = d.get.reduce((n, p) => n + p.salary, 0);
    assert.ok(me.room! + out - inn >= 0, "my cap"); assert.ok(them.room! + inn - out >= 0, "their cap");
  }
  // A tight cap on my side drops the deals that would push me over.
  const tight = findTrades({ ...me, room: 2 }, [them], slots, { band: 0.15 });
  assert.ok(!tight.some((d) => d.give.some((p) => p.playerId === "of3") && d.get.some((p) => p.playerId === "ss1")), "of3 for ss1 adds 4 in salary against 2 of room");
  // Nothing wildly uneven makes the list.
  for (const d of deals) assert.ok(Math.abs(d.giveValue - d.getValue) / Math.max(d.giveValue, d.getValue) <= 0.15);
  // One deal per player sent to a partner.
  const keys = deals.map((d) => `${d.partner}:${d.give.map((p) => p.playerId).sort().join("+")}`);
  assert.equal(new Set(keys).size, keys.length);
});

test("picks sweeten a gap, a pick can be the piece, a target narrows the search, and a three-team loop closes (plan 4.3)", () => {
  const me: FinderTeam = { franchiseId: "me", name: "Mine", room: null, players: [P("of1", ["OF"], 20), P("of2", ["OF"], 14), P("of3", ["OF"], 13), P("of4", ["OF"], 12), P("c1", ["C"], 8), P("sp1", ["SP"], 9), P("sp2", ["SP"], 8), P("sp3", ["SP"], 8), P("sp4", ["SP"], 7), P("rp1", ["RP"], 5), P("rp2", ["RP"], 5), P("1b1", ["1B"], 9), P("2b1", ["2B"], 9), P("3b1", ["3B"], 9)], picks: [{ pickId: "k1", label: "2028 R1", value: 14 }, { pickId: "k2", label: "2028 R2", value: 6 }], faab: 60 };
  const b: FinderTeam = { franchiseId: "b", name: "Beta", room: null, players: [P("ss1", ["SS"], 26), P("1b9", ["1B"], 9), P("c9", ["C"], 9), P("sp9", ["SP"], 9), P("sp8", ["SP"], 9), P("sp7", ["SP"], 9), P("sp6", ["SP"], 9), P("rp9", ["RP"], 5), P("rp8", ["RP"], 5), P("2b9", ["2B"], 9), P("3b9", ["3B"], 9)], picks: [{ pickId: "kb", label: "2028 R1", value: 20 }], faab: 100 };
  // of1 (20) for ss1 (26) is outside the band alone; my 2028 R2 (6) squares it.
  const sweet = findTrades(me, [b], slots, { band: 0.12, withPicks: true, maxDeals: 400 });
  const ss = sweet.find((d) => d.get.length === 1 && d.get[0].playerId === "ss1" && d.give.length === 1 && d.give[0].playerId === "of1");
  assert.ok(ss, JSON.stringify(sweet.map((d) => d.why)));
  assert.deepEqual((ss!.givePicks ?? []).map((p) => p.pickId), ["k2"]);
  assert.match(ss!.why, /sweetens it/);
  // A player for a pick: of1 (20) for Beta's first (20).
  assert.ok(sweet.some((d) => d.get.length === 0 && (d.getPicks ?? []).some((p) => p.pickId === "kb")));
  // No picks: the of1 for ss1 deal is gone.
  assert.ok(!findTrades(me, [b], slots, { band: 0.12, withPicks: false, maxDeals: 80 }).some((d) => d.get.length === 1 && d.get[0].playerId === "ss1" && d.give.length === 1 && d.give[0].playerId === "of1"));
  // A target: only deals that land ss1.
  const target = findTrades(me, [b], slots, { band: 0.12, target: "ss1", maxDeals: 80 });
  assert.ok(target.length > 0 && target.every((d) => d.get.some((p) => p.playerId === "ss1")));
  const assets = dealAssets("me", ss!);
  assert.ok(assets.some((a) => a.kind === "pick" && a.pickId === "k2" && a.from === "me" && a.to === "b"));
  // Three-team loop: I need a C, Beta needs an OF, Gamma needs a SP; my sp1 goes to Gamma, Gamma's OF goes to Beta, Beta's C comes to me.
  const me2: FinderTeam = { franchiseId: "me", name: "Mine", room: null, players: [P("of1", ["OF"], 10), P("of2", ["OF"], 10), P("of3", ["OF"], 10), P("sp1", ["SP"], 9), P("sp2", ["SP"], 9), P("sp3", ["SP"], 9), P("sp4", ["SP"], 9), P("sp5", ["SP"], 9), P("sp6", ["SP"], 9), P("1b1", ["1B"], 9), P("2b1", ["2B"], 9), P("3b1", ["3B"], 9), P("ss1", ["SS"], 9), P("rp1", ["RP"], 5), P("rp2", ["RP"], 5)] };
  const beta: FinderTeam = { franchiseId: "b", name: "Beta", room: null, players: [P("cb", ["C"], 9), P("cb2", ["C"], 9), P("ofb", ["OF"], 9), P("1bb", ["1B"], 9), P("2bb", ["2B"], 9), P("3bb", ["3B"], 9), P("ssb", ["SS"], 9), P("spb1", ["SP"], 9), P("spb2", ["SP"], 9), P("spb3", ["SP"], 9), P("spb4", ["SP"], 9), P("rpb1", ["RP"], 5), P("rpb2", ["RP"], 5)] };
  const gamma: FinderTeam = { franchiseId: "g", name: "Gamma", room: null, players: [P("ofg1", ["OF"], 9), P("ofg2", ["OF"], 9), P("ofg3", ["OF"], 9), P("ofg4", ["OF"], 9), P("cg", ["C"], 9), P("1bg", ["1B"], 9), P("2bg", ["2B"], 9), P("3bg", ["3B"], 9), P("ssg", ["SS"], 9), P("spg1", ["SP"], 9), P("spg2", ["SP"], 9), P("rpg1", ["RP"], 5), P("rpg2", ["RP"], 5)] };
  const loops = findTrades(me2, [beta, gamma], slots, { band: 0.12, threeWay: true, twoForOne: false, withPicks: false }).filter((d) => d.third);
  assert.ok(loops.length > 0, "a loop exists");
  const loop = loops[0];
  // Either direction around the triangle is a valid loop; the catcher always comes to me.
  assert.deepEqual([loop.partner, loop.third!.partner].sort(), ["b", "g"]);
  assert.ok(loop.get.some((p) => p.positions.includes("C")));
  const la = dealAssets("me", loop);
  assert.equal(la.length, 3);
  const c = loop.third!.partner, b2 = loop.partner;
  assert.ok(la.some((a) => a.from === "me" && a.to === c) && la.some((a) => a.from === c && a.to === b2) && la.some((a) => a.from === b2 && a.to === "me"));
});

test("dealAssets reads the screen's copy of a deal (no values) exactly as the deal itself; the needs line reads as the sheet printed it", () => {
  const viewer = { partner: "b", give: [{ playerId: "of1" }], get: [{ playerId: "ss1" }], givePicks: [{ pickId: "k2" }], getPicks: [], giveFaab: 0, getFaab: 10 };
  assert.deepEqual(dealAssets("me", viewer), [
    { kind: "player", from: "me", to: "b", playerId: "of1" },
    { kind: "player", from: "b", to: "me", playerId: "ss1" },
    { kind: "pick", from: "me", to: "b", pickId: "k2" },
    { kind: "faab", from: "b", to: "me", amount: 10 },
  ]);
  assert.equal(finderNeedsLine(["C", "SS"], ["OF"]), "You are short at C, SS. Extra depth at OF.");
  assert.equal(finderNeedsLine([], []), "Your starters are covered.");
});
