import test from "node:test";
import assert from "node:assert/strict";
import { planDaySync } from "./statSync";
import type { StatEvent } from "./ledger";

const ev = (gamePk: number, playerId: string, stat: string, value: number): StatEvent => ({ sourceEventKey: `${gamePk}:${playerId}:${stat}`, gameDate: "2026-07-20", gamePk, playerId, stat, value });

test("planDaySync: an empty ledger day takes every fetched row (the Jul 20 backfill)", () => {
  const events = [ev(1, "tolle", "OUTS", 17), ev(1, "tolle", "ER", 4), ev(1, "tolle", "K_P", 9), ev(2, "cease", "OUTS", 18), ev(2, "cease", "K_P", 7)];
  const plan = planDaySync(events, new Map());
  assert.equal(plan.fresh.length, 5);
  assert.deepEqual(plan.corrections, []);
  assert.deepEqual(plan.zeroes, []);
});

test("planDaySync: a second run writes nothing", () => {
  const events = [ev(1, "tolle", "OUTS", 17), ev(1, "tolle", "K_P", 9)];
  const effective = new Map(events.map((e) => [e.sourceEventKey, e.value]));
  assert.deepEqual(planDaySync(events, effective), { fresh: [], corrections: [], zeroes: [] });
});

test("planDaySync: drifted values correct; a vanished stat zeroes only when the player is still in that game's fetch", () => {
  const events = [ev(1, "a", "H", 2), ev(1, "a", "AB", 4)];
  const effective = new Map<string, number>([["1:a:H", 1], ["1:a:AB", 4], ["1:a:SB", 1], ["2:b:HR", 1]]);
  const plan = planDaySync(events, effective);
  assert.deepEqual(plan.fresh, []);
  assert.deepEqual(plan.corrections, [{ key: "1:a:H", value: 2 }]);
  // 1:a:SB vanished while player a is in game 1's fetch; game 2 did not load, so b's homer stays.
  assert.deepEqual(plan.zeroes, ["1:a:SB"]);
});

test("planDaySync: a stat the fetch did not read (a backfilled 2026 extended stat) is never zeroed, unless the game was voided", () => {
  const ev = (stat: string, value: number, pk = 1) => ({ sourceEventKey: `${pk}:p:${stat}`, gameDate: "2026-05-01", gamePk: pk, playerId: "p", stat, value });
  const ledger = new Map([["1:p:H", 2], ["1:p:STR", 60], ["1:p:SB", 1], ["2:p:STR", 50]]);
  const plan = planDaySync([ev("H", 2)], ledger, { unreadStats: ["STR"], presentPlayers: ["1:p", "2:p"], voidedGames: [2] });
  assert.deepEqual(plan.zeroes.sort(), ["1:p:SB", "2:p:STR"]);
  // Without the note the sync zeroes it, as before.
  assert.ok(planDaySync([ev("H", 2)], ledger).zeroes.includes("1:p:STR"));
});
