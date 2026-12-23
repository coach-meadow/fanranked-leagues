import { test } from "node:test";
import assert from "node:assert/strict";
import { rosterHoles, suggestWaivers, type RankedFA, type RosteredPlayer } from "./waiverSuggest";

const SLOTS = { C: 1, SS: 1, OF: 3, P: 2, BN: 3, UTIL: 1 };

const roster: RosteredPlayer[] = [
  { playerId: "r1", positions: ["OF"] },
  { playerId: "r2", positions: ["OF"] },
  { playerId: "r3", positions: ["OF"] },
  { playerId: "r4", positions: ["SS", "2B"] },
  { playerId: "r5", positions: ["SP"] },
  // No catcher, only one pitcher for two P slots.
];

test("rosterHoles finds uncovered slots, respects P-flex and skips bench/util", () => {
  const holes = rosterHoles(roster, SLOTS);
  assert.deepEqual(Array.from(holes.entries()).sort(), [["C", 1], ["P", 1]]);
});

test("suggestWaivers boosts hole-fillers over better-ranked luxury adds", () => {
  const pool: RankedFA[] = [
    { id: "fa-of", name: "Luxury Outfielder", positions: ["OF"], rank: 20 },
    { id: "fa-c", name: "Plain Catcher", positions: ["C"], rank: 55 },
    { id: "fa-rp", name: "Setup Arm", positions: ["RP"], rank: 58 },
    { id: "fa-2b", name: "Bench Bat", positions: ["2B"], rank: 70 },
  ];
  const s = suggestWaivers(pool, roster, SLOTS);
  // Catcher (55-40=15) beats the rank-20 OF; RP fills the P hole via flex.
  assert.equal(s[0].id, "fa-c");
  assert.equal(s[0].fillsHole, true);
  assert.match(s[0].reason, /open C slot/);
  assert.equal(s[1].id, "fa-rp");
  assert.match(s[1].reason, /open P slot/);
  assert.equal(s[2].id, "fa-of");
  assert.equal(s[2].reason, "Best player available");
  assert.equal(s[3].id, "fa-2b");
});

test("suggestWaivers with no holes is pure staff-rank order; limit respected", () => {
  const fullRoster: RosteredPlayer[] = [
    ...roster,
    { playerId: "r6", positions: ["C"] },
    { playerId: "r7", positions: ["RP"] },
  ];
  const pool: RankedFA[] = Array.from({ length: 15 }, (_, i) => ({
    id: `fa-${i}`, name: `FA ${i}`, positions: ["OF"], rank: i + 1,
  }));
  const s = suggestWaivers(pool, fullRoster, SLOTS, 5);
  assert.equal(s.length, 5);
  assert.deepEqual(s.map((x) => x.id), ["fa-0", "fa-1", "fa-2", "fa-3", "fa-4"]);
  assert.ok(s.every((x) => !x.fillsHole));
});
