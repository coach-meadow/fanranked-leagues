import { test } from "node:test";
import assert from "node:assert/strict";
import { moneyAssetWord, pickSeasonList, rolloverPickSeasons, lastTradeablePickSeason, tradeablePicks, dealSizeProblem, validateAssetShape, MAX_TRADE_ASSETS, TOO_MANY_ASSETS, commissionerMayWithdraw, flagForCommissionerOffered, tradeDeadlineLine } from "./trades";
import { REASON_COPY, reasonCopyFor } from "./tradeReasonCopy";

test("moneyAssetWord: one sentence-case word per money asset, every trade screen alike (Oct 14 2026)", () => {
  assert.deepEqual(["faab", "cap_space", "cash"].map(moneyAssetWord), ["FAAB", "cap space", "cash"]);
  // A kind that is not money passes through as written, the way the ledger always showed it.
  assert.equal(moneyAssetWord("swap"), "swap");
  assert.equal(moneyAssetWord(""), "");
  assert.equal(moneyAssetWord("toString"), "toString");
});

test("rolloverPickSeasons: rollover puts every season the league now trades on the board (replay F9)", () => {
  const dynasty = { kind: "dynasty", leagueType: "dynasty", settings: { trades: { pickSeasons: 3 } } };
  // Rolling into 2027 with three seasons of picks: trades run through 2030, so 2027-2030 go on the board.
  assert.equal(lastTradeablePickSeason(dynasty, 2027), 2030);
  assert.deepEqual(rolloverPickSeasons(dynasty, 2027), [2027, 2028, 2029, 2030]);
  // Every season on the board is one the league may trade, and the last one is the horizon.
  const board = rolloverPickSeasons(dynasty, 2027).map((season) => ({ season }));
  assert.equal(tradeablePicks(dynasty, 2027, board).length, board.length);
  assert.deepEqual(rolloverPickSeasons({ settings: { trades: { pickSeasons: 1 } } }, 2028), [2028, 2029]);
  // A league that releases every roster trades only its coming draft's picks (X08).
  assert.deepEqual(rolloverPickSeasons({ kind: "dynasty", leagueType: "redraft", settings: {} }, 2028), [2028]);
});

test("pickSeasonList: the later seasons a league trades while it plays the season before, unchanged by F9", () => {
  // Picks > Generate during 2026: 2027 through the horizon (2029), the same seasons the rollover into 2027 then tops up.
  const dynasty = { kind: "dynasty", leagueType: "dynasty", settings: {} };
  assert.deepEqual(pickSeasonList(dynasty, 2027), [2027, 2028, 2029]);
  assert.equal(Math.max(...pickSeasonList(dynasty, 2027)), lastTradeablePickSeason(dynasty, 2026));
  assert.deepEqual(rolloverPickSeasons(dynasty, 2027).slice(0, 3), pickSeasonList(dynasty, 2027));
  // A redraft-type league still gets the coming draft's season.
  assert.deepEqual(pickSeasonList({ kind: "dynasty", leagueType: "redraft", settings: {} }, 2027), [2027]);
});

test("a deal holds at most MAX_TRADE_ASSETS pieces, checked or proposed", () => {
  const faab = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: "faab", from: i % 2 ? "a" : "b", to: i % 2 ? "b" : "a", amount: 1 }));
  assert.equal(dealSizeProblem(faab(MAX_TRADE_ASSETS)), null);
  assert.equal(dealSizeProblem(faab(MAX_TRADE_ASSETS + 1)), TOO_MANY_ASSETS);
  assert.equal(dealSizeProblem([]), null, "an empty deal is the full check's to refuse");
  assert.equal(validateAssetShape(faab(MAX_TRADE_ASSETS + 1), ["a", "b"]), TOO_MANY_ASSETS, "the proposal's check reads the same limit");
  assert.equal(validateAssetShape(faab(2), ["a", "b"]), null);
});

test("an offer the commissioner sent for other teams: any commissioner withdraws it while open; a commissioner outside a deal gets no Flag", () => {
  const forOthers = { status: "offered", payload: { byCommissioner: true } };
  assert.equal(commissionerMayWithdraw(forOthers, { isCommissioner: true }), true);
  assert.equal(commissionerMayWithdraw(forOthers, { isCommissioner: false }), false);
  assert.equal(commissionerMayWithdraw({ status: "offered", payload: {} }, { isCommissioner: true }), false, "a team's own offer stays its own to pull");
  for (const status of ["accepted", "executed", "withdrawn", "expired"]) assert.equal(commissionerMayWithdraw({ ...forOthers, status }, { isCommissioner: true }), false, status);
  assert.equal(flagForCommissionerOffered({ isCommissioner: true, party: false }), false);
  assert.equal(flagForCommissionerOffered({ isCommissioner: true, party: true }), true);
  assert.equal(flagForCommissionerOffered({ isCommissioner: false, party: false }), true);
  // The Withdraw sheet speaks to the commissioner on that offer, and to the team on its own.
  assert.equal(reasonCopyFor("withdraw", { byCommissioner: true }).lead, "The offer closes and nothing moves. Both teams are told.");
  assert.deepEqual(reasonCopyFor("withdraw", { byCommissioner: false }), REASON_COPY.withdraw);
  assert.deepEqual(reasonCopyFor("decline", { byCommissioner: true }), REASON_COPY.decline);
});

test("the Trade Block's deadline names the year and the day as stored, in any time zone", () => {
  assert.equal(tradeDeadlineLine({ open: true, deadline: "2027-08-20" }), "Deadline Fri, Aug 20, 2027");
  assert.equal(tradeDeadlineLine({ open: true, deadline: "2027-08-20T00:00:00.000Z" }), "Deadline Fri, Aug 20, 2027");
  assert.equal(tradeDeadlineLine({ open: true }), "");
  assert.equal(tradeDeadlineLine(null), "");
  assert.equal(tradeDeadlineLine({ open: false, message: "Trades are closed for the offseason." }), "Trades are closed for the offseason.");
});
