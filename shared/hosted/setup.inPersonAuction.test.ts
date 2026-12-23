/**
 * An auction held in person from the setup wizard: the plan's In Person choice sends an offline
 * auction with the budget and minimum bid and nothing of an online auction's (no start time, no clocks).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultDraftPlan, draftRequestOf, type DraftPlan } from "./setup";

const plan = (over: Partial<DraftPlan> = {}): DraftPlan => ({ ...defaultDraftPlan("keeper", { C: 2, OF: 5, P: 9, BN: 6 }, 9), key: "auction", budget: 260, minBid: 1, ...over });

test("In Person sends an offline auction: the budget and minimum bid, no start time and no clocks", () => {
  const body: any = draftRequestOf(plan({ inPerson: true, rounds: 29, startsAt: "2027-03-20T17:00:00.000Z" }));
  assert.deepEqual({ mode: body.mode, format: body.format, type: body.type, rounds: body.rounds, scheduledAt: body.scheduledAt, auction: body.auction },
    { mode: "offline", format: "auction", type: "startup", rounds: 29, scheduledAt: null, auction: { budget: 260, minBid: 1 } });
  assert.equal("pickClockSeconds" in body, false, "no clock");
  assert.equal("options" in body, false);
});

test("an online auction is unchanged: live, on its clocks", () => {
  const body: any = draftRequestOf(plan());
  assert.equal(body.mode, "live");
  assert.equal(body.format, "auction");
  assert.ok(body.auction.nominationClockSeconds > 0 && body.auction.bidClockSeconds > 0);
  // In Person on a snake plan means nothing: a snake draft is made as before.
  assert.equal((draftRequestOf(plan({ key: "slow_snake", inPerson: true })) as any).mode, "slow");
});
