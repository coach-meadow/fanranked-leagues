/**
 * A roster's spots by kind (rosterSpotTotals), in words (rosterSpotsLine), and which reserve spots it has
 * (reserveSpotsOn), each reserve family read through its every key (W068, W050).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { rosterSpotTotals, rosterSpotsLine, reserveSpotsOn, reserveAlertHead, reserveMoveLine } from "./reserveSpots";

test("reserveSpotsOn reads each reserve family by every key it goes by", () => {
  assert.deepEqual(reserveSpotsOn({ IR: 1 }), { il: true, minors: false, na: false, taxi: false });
  assert.deepEqual(reserveSpotsOn({ IL: 2 }), { il: true, minors: false, na: false, taxi: false });
  assert.deepEqual(reserveSpotsOn({ IL60: 1 }), { il: true, minors: false, na: false, taxi: false }, "the 60-day IL is an IL spot");
  assert.equal(reserveSpotsOn({ minors: 2 }).minors, true, "a fun league's lowercase minors key");
  assert.equal(reserveSpotsOn({ MiLB: 2 }).minors, true);
  assert.equal(reserveSpotsOn({ taxi: 1 }).taxi, true, "a fun league's lowercase taxi key");
  assert.equal(reserveSpotsOn({ TAXI: 1 }).taxi, true);
  assert.equal(reserveSpotsOn({ NA: 1 }).na, true);
  assert.deepEqual(reserveSpotsOn({ C: 1, BN: 3, IL: 0 }), { il: false, minors: false, na: false, taxi: false }, "a count of 0 is none");
});

test("reserveSpotsOn: no roster shape means every kind is on, an empty one means none", () => {
  assert.deepEqual(reserveSpotsOn(null), { il: true, minors: true, na: true, taxi: true });
  assert.deepEqual(reserveSpotsOn(undefined), { il: true, minors: true, na: true, taxi: true });
  assert.deepEqual(reserveSpotsOn({}), { il: false, minors: false, na: false, taxi: false });
});

test("rosterSpotTotals counts NA, taxi and custom starting slots, and all is every spot", () => {
  const t = rosterSpotTotals({ roster: { slots: { C: 1, BN: 2, NA: 2, TAXI: 1 }, customSlots: [{ key: "X1", label: "Corner OF", eligible: ["LF", "RF"], count: 2 }] } });
  assert.equal(t.na, 2);
  assert.equal(t.taxi, 1);
  assert.equal(t.starters, 3, "one catcher and two custom starting spots");
  assert.equal(t.all, 8);
  assert.equal(rosterSpotTotals({ roster: { slots: { BN: 1, minors: 3, taxi: 1 } } }).minors, 3, "MiLB is read as a family");
  assert.equal(rosterSpotTotals({ roster: { slots: { BN: 1, minors: 3, taxi: 1 } } }).taxi, 1);
});

test("rosterSpotsLine names each kind the roster has, in order", () => {
  assert.equal(rosterSpotsLine(rosterSpotTotals({ roster: { slots: { C: 1, "1B": 1, "2B": 1, "3B": 1, SS: 1, OF: 3, UTIL: 1, SP: 4, RP: 2, P: 1, BN: 5, IL: 2, MiLB: 5 } } })), "16 starters, 5 bench, 2 IL and 5 minors spots");
  assert.equal(rosterSpotsLine(rosterSpotTotals({ roster: { slots: { C: 1, OF: 15, BN: 14 } } })), "16 starters and 14 bench spots");
  assert.equal(rosterSpotsLine(rosterSpotTotals({ roster: { slots: { C: 1, BN: 1, IL: 1, IL60: 1, NA: 1, TAXI: 2, MiLB: 1 } } })), "1 starter, 1 bench, 1 IL, 1 60-day IL, 1 NA, 2 taxi and 1 minors spots");
  assert.equal(rosterSpotsLine(rosterSpotTotals({ roster: { slots: { C: 2, IL: 1 } } })), "2 starters and 1 IL spot");
  assert.equal(rosterSpotsLine(rosterSpotTotals({ roster: { slots: { C: 1, SS: 1 } } })), "2 starters", "no spots word with only starters");
  assert.equal(rosterSpotsLine(rosterSpotTotals({ roster: { slots: {} } })), "");
});

test("reserveAlertHead: the phone's one-line head and its info's title, in reserveMoveLine's words", () => {
  const l = { name: "Kristian Campbell", kind: "minors_graduated" as const, why: "he has graduated" };
  assert.equal(reserveMoveLine(l), "Move Kristian Campbell out of the minors spot: he has graduated.");
  assert.deepEqual(reserveAlertHead(l), { head: "Move Kristian Campbell out of the minors spot.", title: "Kristian Campbell: He has graduated" });
  assert.equal(reserveAlertHead({ name: null as any, kind: "il_healthy", why: null as any }).head, "Move your player out of the IL spot.");
});
