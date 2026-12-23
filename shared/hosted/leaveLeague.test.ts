/** The own-exit rules: leaving a league (leaveLeague.ts) and stepping down as co-commissioner (commissioners.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { COMMISSIONER_CANNOT_LEAVE, leaveRefusal, leftLeagueChatLine, leftLeagueLine } from "./leaveLeague";
import { stepDownRefusal, withoutCoCommissioner } from "./commissioners";

const league = { commissionerUserId: "boss", settings: { commissioners: { co: ["co1", "co2"] }, other: 1 } };

test("the commissioner cannot leave; anyone else may", () => {
  assert.deepEqual(leaveRefusal(league, "boss"), { code: "commissioner_cannot_leave", message: COMMISSIONER_CANNOT_LEAVE });
  assert.equal(leaveRefusal(league, "co1"), null);
  assert.equal(leaveRefusal(league, "manager"), null);
  assert.equal(leaveRefusal({ commissionerUserId: null }, "manager"), null);
});

test("the leave's words", () => {
  assert.equal(leftLeagueLine("Pine Tar Club"), "You left Pine Tar Club");
  assert.equal(leftLeagueChatLine("Rally Boys"), "Rally Boys is open: its manager left the league.");
});

test("only a co-commissioner steps down; the commissioner hands the league over first", () => {
  assert.equal(stepDownRefusal(league, "boss")?.code, "commissioner_hands_over");
  assert.equal(stepDownRefusal(league, "boss")?.message, "The commissioner hands the league to someone else first, from Members");
  assert.deepEqual(stepDownRefusal(league, "manager"), { code: "not_co_commissioner", message: "You are not a co-commissioner" });
  assert.equal(stepDownRefusal({ commissionerUserId: "boss", settings: {} }, "manager")?.code, "not_co_commissioner");
  assert.equal(stepDownRefusal(league, "co2"), null);
});

test("stepping down takes only that name off the list and keeps the rest of the settings", () => {
  assert.deepEqual(withoutCoCommissioner(league.settings, "co1"), { commissioners: { co: ["co2"] }, other: 1 });
  assert.deepEqual(withoutCoCommissioner({ x: 2 }, "co1"), { x: 2, commissioners: { co: [] } });
});

test("the confirm sheet tells a co-commissioner the role goes with the team (audit IJ1)", async () => {
  const { leaveSheetBody, LEAVE_LEAGUE_COPY } = await import("./leaveLeague");
  assert.equal(leaveSheetBody(false), LEAVE_LEAGUE_COPY.body);
  assert.match(leaveSheetBody(true), /You stop being a co-commissioner/);
});
