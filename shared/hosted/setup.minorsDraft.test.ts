/**
 * The MiLB draft's own style: minorsDraftRequestOf builds a slow or live snake draft or an auction on
 * a budget of its own, and a plan saved before the choice existed (no `minors`) builds exactly the request it did.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultDraftPlan, draftRequestOf, minorsDraftRequestOf, minorsPlanOf, minorsRoundsOf, withMinorsPlan, draftMakesRoom, activeRoundClock, roundClockThroughMax, DRAFT_PLANS, type DraftPlan } from "./setup";
import { MILB_AUCTION_BUDGET, auctionBudgetProblem } from "./auction";
import { hhmmToMinutes } from "./etTime";
import { DEFAULT_SLEEP } from "./funDraftClock";

/**
 * minorsDraftRequestOf as it shipped in #2890, the oracle for a plan without a MiLB draft type. It reads the mode the
 * old way (slow unless the plan is a live snake) and its pause from the plan, not from the startup draft:
 */
function before(plan: DraftPlan, minorsSpots: number): Record<string, unknown> | null {
  const main = draftRequestOf(plan);
  if (!main || !plan.splitMinors || minorsSpots <= 0) return null;
  const { roundClocks: _early, ...options } = (main.options ?? {}) as Record<string, unknown>;
  const mode = plan.key === "live_snake" ? "live" : "slow";
  const out: Record<string, unknown> = {
    mode, type: "reserve", format: "snake", rounds: minorsRoundsOf(plan, minorsSpots),
    pickClockSeconds: mode === "slow" ? plan.clockHours * 3600 : plan.clockMinutes * 60,
    pauseStartMinutes: mode === "slow" && plan.overnight ? (hhmmToMinutes(plan.pauseFrom ?? "") ?? DEFAULT_SLEEP.start) : null,
    pauseEndMinutes: mode === "slow" && plan.overnight ? (hhmmToMinutes(plan.pauseTo ?? "") ?? DEFAULT_SLEEP.end) : null,
    thirdRoundReversal: false,
    randomizeOrder: plan.randomize,
    scheduledAt: null,
  };
  if (plan.timezone) out.timezone = plan.timezone;
  if (Object.keys(options).length) out.options = options;
  return out;
}

const base: DraftPlan = { ...defaultDraftPlan("dynasty", null), splitMinors: true };

test("no MiLB draft type: every plan builds the request it built before", () => {
  const variants: Partial<DraftPlan>[] = [
    {}, { key: "live_snake" }, { key: "auction" }, { key: "manual" }, { splitMinors: false },
    { order: "linear" }, { key: "live_snake", order: "linear" }, { daysOff: [0, 6] }, { key: "live_snake", daysOff: [0] },
    { roundClock: { throughRound: 2, clock: 12 } }, { overnight: false }, { pauseFrom: "22:00", pauseTo: "07:30", timezone: "America/Chicago" },
    { key: "auction", order: "linear", daysOff: [1] }, { minorsRounds: 3 }, { clockHours: 4, clockMinutes: 5 }, { randomize: false },
  ];
  for (const v of variants) for (const spots of [0, 5]) {
    const plan = { ...base, ...v };
    assert.deepEqual(minorsDraftRequestOf(plan, spots), before(plan, spots), JSON.stringify({ v, spots }));
    assert.deepEqual(minorsDraftRequestOf({ ...plan, minors: null }, spots), before(plan, spots));
  }
});

test("unset reads as the startup draft's snake style (slow beside an auction)", () => {
  assert.equal(minorsPlanOf(base).key, "slow_snake");
  assert.equal(minorsPlanOf({ ...base, key: "live_snake" }).key, "live_snake");
  assert.equal(minorsPlanOf({ ...base, key: "auction" }).key, "slow_snake");
  assert.equal(minorsPlanOf(base).budget, MILB_AUCTION_BUDGET);
  assert.equal(MILB_AUCTION_BUDGET, 50);
  // The first change pins the type the form showed.
  assert.deepEqual(withMinorsPlan({ ...base, key: "live_snake" }, { clockMinutes: 3 }), { key: "live_snake", clockMinutes: 3 });
  assert.deepEqual(withMinorsPlan({ ...base, minors: { key: "auction", budget: 80 } }, { minBid: 2 }), { key: "auction", budget: 80, minBid: 2 });
});

test("a MiLB auction: its own $50 budget and $1 minimum, the standard live clocks, nothing from a snake startup draft", () => {
  const plan: DraftPlan = { ...base, key: "live_snake", order: "linear", minors: { key: "auction" } };
  const r = minorsDraftRequestOf(plan, 5)!;
  assert.equal(r.type, "reserve");
  assert.equal(r.format, "auction");
  assert.equal(r.mode, "live");
  assert.equal(r.rounds, 5, "one spot per minors spot");
  assert.deepEqual(r.auction, { budget: 50, minBid: 1, nominationClockSeconds: 45, bidClockSeconds: 30 });
  assert.equal(r.pickClockSeconds, 30);
  assert.equal(r.options, undefined, "no snake order on an auction");
  assert.equal(r.pauseStartMinutes, null);
  // Its budget is separate from the MLB auction's.
  const both = { ...base, key: "auction" as const, budget: 260, minors: { key: "auction" as const, budget: 75, minBid: 2 } };
  assert.equal((draftRequestOf(both)!.auction as any).budget, 260);
  assert.deepEqual(minorsDraftRequestOf(both, 4)!.auction, { budget: 75, minBid: 2, nominationClockSeconds: 45, bidClockSeconds: 30 });
});

test("a MiLB auction keeps the standard live clocks whatever the MLB auction's clocks are (audit W006)", () => {
  const plan: DraftPlan = { ...base, key: "auction", nominationClockSeconds: 60, bidClockSeconds: 60, minors: { key: "auction" } };
  assert.deepEqual(draftRequestOf(plan)!.auction, { budget: 260, minBid: 1, nominationClockSeconds: 60, bidClockSeconds: 60 });
  // A bid top-up off the standard 10 seconds is sent; the standard is left out, as bidding and increment are.
  assert.equal((draftRequestOf({ ...plan, bidTopUpSeconds: 20 })!.auction as { bidTopUpSeconds?: number }).bidTopUpSeconds, 20);
  assert.equal((draftRequestOf({ ...plan, bidTopUpSeconds: 10 })!.auction as { bidTopUpSeconds?: number }).bidTopUpSeconds, undefined);
  const r = minorsDraftRequestOf(plan, 5)!;
  assert.deepEqual(r.auction, { budget: 50, minBid: 1, nominationClockSeconds: 45, bidClockSeconds: 30 });
  assert.equal(r.pickClockSeconds, 30);
});

test("a MiLB snake draft on its own style and clock", () => {
  // Live MiLB draft beside a slow startup draft: minutes per pick, no pause window, no days off.
  const live = minorsDraftRequestOf({ ...base, daysOff: [0], minors: { key: "live_snake", clockMinutes: 3 } }, 5)!;
  assert.equal(live.format, "snake"); assert.equal(live.mode, "live"); assert.equal(live.pickClockSeconds, 180);
  assert.equal(live.pauseStartMinutes, null); assert.equal(live.options, undefined);
  // Slow MiLB draft beside an auction: the plan's hours unless it sets its own, the overnight pause.
  const slow = minorsDraftRequestOf({ ...base, key: "auction", minors: { key: "slow_snake", clockHours: 6 } }, 5)!;
  assert.equal(slow.format, "snake"); assert.equal(slow.mode, "slow"); assert.equal(slow.pickClockSeconds, 6 * 3600);
  assert.equal(slow.pauseStartMinutes, 23 * 60); assert.equal(slow.auction, undefined);
  // Slow beside a live snake draft keeps the linear order.
  const linear = minorsDraftRequestOf({ ...base, key: "live_snake", order: "linear", minors: { key: "slow_snake" } }, 5)!;
  assert.deepEqual(linear.options, { order: "linear" });
});

test("an auction budget must pay the minimum bid for every spot", () => {
  assert.equal(auctionBudgetProblem(50, 1, 5), null);
  assert.equal(auctionBudgetProblem(5, 1, 5), null);
  assert.match(String(auctionBudgetProblem(4, 1, 5)), /at least \$5 for 5 spots/);
  // Money prints with separators, the way every hosted screen prints it.
  assert.equal(auctionBudgetProblem(1000, 50, 21), "The auction budget must cover the minimum bid for every spot: at least $1,050 for 21 spots at $50.");
});

// W118 (Oct 2026): the draft-room helpers the wizard and draftRequestOf share.
test("draftMakesRoom: every plan but manual and later opens a room", () => {
  const rooms = Object.fromEntries(DRAFT_PLANS.map((p) => [p.key, draftMakesRoom(p.key)]));
  assert.deepEqual(rooms, { slow_snake: true, live_snake: true, auction: true, manual: false, later: false });
  assert.equal(draftRequestOf({ ...base, key: "manual" }), null);
});

test("activeRoundClock and roundClockThroughMax: a clock by round covers rounds short of the last, snake only", () => {
  const plan: DraftPlan = { ...base, rounds: 23, roundClock: { throughRound: 2, clock: 12 } };
  assert.deepEqual(activeRoundClock(plan), { throughRound: 2, clock: 12 });
  assert.equal(activeRoundClock({ ...plan, roundClock: { throughRound: 23, clock: 12 } }), null);
  assert.equal(activeRoundClock({ ...plan, key: "auction" }), null);
  assert.equal(roundClockThroughMax(1), 1);
  assert.equal(roundClockThroughMax(23), 22);
});

test("draftRequestOf keeps its pause window: a typed start, and the 11 PM to 8 AM standard when none is typed", () => {
  const slow: DraftPlan = { ...base, splitMinors: false };
  const typed = draftRequestOf({ ...slow, pauseFrom: "22:00" })!;
  assert.equal(typed.pauseStartMinutes, 1320);
  assert.equal(typed.pauseEndMinutes, 480);
  const standard = draftRequestOf(slow)!;
  assert.equal(standard.pauseStartMinutes, 1380);
  assert.equal(standard.pauseEndMinutes, 480);
});
