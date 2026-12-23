/**TR1 voting closes, TR8 no playoffs phase without a bracket, TR9 one
 * player or pick moves once, TR11 drops in the cap math and the expiry clamp, TR13 flags after execution and the
 * Rules page's Offer Expiry and Reversal Window rows at their defaults.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { tradeWindowOpen, validateAssetShape, mayVoteOnTrade } from "./trades";
import { tradeVoteClosed, tradeFlagOpen, clampOfferExpiresAtMs } from "./transactions";
import { sheetsAfterTrade } from "./capEnforcement";
import { hostedCapConfig, type ContractTerms } from "./contracts";
import { ruleBook, type RuleBookSection } from "./rulesBook";

const H = 3_600_000;
const DAY = 86_400_000;

test("TR1: a vote is closed once its window ended or the trade waits for its day, and nobody may vote then", () => {
  const review = { windowEndsAt: "2027-05-11T16:00:00.000Z" };
  const before = Date.parse("2027-05-11T15:00:00Z"), after = Date.parse("2027-05-11T16:30:00Z");
  assert.equal(tradeVoteClosed(review, {}, before), false);
  assert.equal(tradeVoteClosed(review, {}, after), true);
  assert.equal(tradeVoteClosed(review, { effectiveOn: "2027-05-12" }, before), true, "approved early and held");
  const o = { mine: "C", teams: ["A", "B"], underReview: true, reviewMode: "vote" };
  assert.equal(mayVoteOnTrade(o), true);
  assert.equal(mayVoteOnTrade({ ...o, voteClosed: true }), false);
});

test("TR8: a roto league with no plan keeps trading past the hidden September 1 Playoffs Start until its own deadline", () => {
  const cal = { tradeDeadline: "2027-09-15" };
  const roto = { scoring: { format: "roto_5x5" } };
  const w = tradeWindowOpen(cal, 2027, "season", "2027-09-05", roto);
  assert.deepEqual([w.open, w.phase], [true, "in_season"]);
  const late = tradeWindowOpen(cal, 2027, "season", "2027-09-16", roto);
  assert.deepEqual([late.open, late.phase], [false, "trade_frozen"], "the deadline closes trades, and says so");
  // A league that plays a bracket still closes for the playoffs.
  const h2h = { scoring: { format: "h2h_categories" }, playoffs: { teams: 4 } };
  assert.deepEqual([tradeWindowOpen(cal, 2027, "season", "2027-09-05", h2h).open, tradeWindowOpen(cal, 2027, "season", "2027-09-05", h2h).phase], [false, "playoffs"]);
  // Without settings the old reading stands (a caller that has none).
  assert.equal(tradeWindowOpen(cal, 2027, "season", "2027-09-05").phase, "playoffs");
});

test("TR9: a team's player or a pick cannot move twice in one deal; two teams' copies of a player still can", () => {
  const teams = ["A", "B", "C"];
  assert.equal(validateAssetShape([{ kind: "player", playerId: "x", from: "A", to: "B" }, { kind: "player", playerId: "x", from: "A", to: "C" }], teams), "a player or pick can move only once in a deal");
  assert.equal(validateAssetShape([{ kind: "pick", pickId: "k", from: "A", to: "B" }, { kind: "pick", pickId: "k", from: "A", to: "C" }], teams), "a player or pick can move only once in a deal");
  assert.equal(validateAssetShape([{ kind: "player", playerId: "x", from: "A", to: "B" }, { kind: "player", playerId: "x", from: "C", to: "A" }], teams), null);
});

test("TR11: a drop in a trade comes off the dropping team's cap with its dead money; an expiry is kept in range", () => {
  const cap = hostedCapConfig({ cap: { enabled: true, capAmount: 100, capFloor: 0, annualRaise: { type: "none", value: 0 }, contracts: { enabled: true, evergreen: false, minYears: 1, maxYears: 4 }, enforcement: { mode: "hard" } } })!;
  const contracts: ContractTerms[] = [
    { playerId: "big", franchiseId: "A", salary: 60, years: 2, startSeason: 2027 },
    { playerId: "mid", franchiseId: "A", salary: 35, years: 2, startSeason: 2027 },
    { playerId: "role", franchiseId: "B", salary: 20, years: 2, startSeason: 2027 },
  ];
  const deal = [{ from: "B", to: "A", kind: "player", playerId: "role" }, { from: "A", to: "B", kind: "cash", amount: 1 }];
  assert.equal(sheetsAfterTrade(contracts, [], cap, 2027, deal).get("A")!.used, 115);
  const withDrop = [...deal, { from: "A", to: "A", kind: "drop", playerId: "mid" }];
  assert.equal(sheetsAfterTrade(contracts, [], cap, 2027, withDrop, undefined, { mid: { "2027": 5 } }).get("A")!.used, 85, "60 + 20 + 5 dead money");
  const now = Date.UTC(2027, 4, 10);
  assert.equal(clampOfferExpiresAtMs(now + 5000 * H, now), now + 240 * H);
  assert.equal(clampOfferExpiresAtMs(now - H, now), now + 12 * H);
  assert.equal(clampOfferExpiresAtMs(now + 48 * H, now), now + 48 * H);
});

test("TR13: a trade can be flagged while open, and after it goes through only inside the Reversal Window", () => {
  const at = Date.UTC(2027, 4, 10);
  assert.equal(tradeFlagOpen({ status: "accepted" }, {}, at), true);
  assert.equal(tradeFlagOpen({ status: "executed", executedAt: new Date(at) }, {}, at + 14 * DAY), true, "14 days by default");
  assert.equal(tradeFlagOpen({ status: "executed", executedAt: new Date(at) }, {}, at + 15 * DAY), false);
  assert.equal(tradeFlagOpen({ status: "executed", executedAt: new Date(at) }, { trades: { reversalDays: 0 } }, at + 1000), false, "at 0, flags come before it goes through");
  assert.equal(tradeFlagOpen({ status: "vetoed" }, {}, at), false);
});

const book = (settings: Record<string, unknown>) => ruleBook({
  league: { kind: "dynasty", leagueType: "dynasty", state: "in_season", hasPlayedASeason: true, seasonYear: 2026, visibility: "private", calendar: { tradeDeadline: "2026-08-15", playoffsStart: "2026-09-01", seasonEnd: "2026-09-27" }, settings },
  franchises: [{ id: "f1", name: "Northside Nine" }, { id: "f2", name: "Rally Boys" }], isCommissioner: false, today: "2026-07-10",
});
const rowOf = (s: RuleBookSection | null, label: string) => { const r = s?.rows.find((x) => x.label === label); assert.ok(r, label); return r!; };

test("TR13: the Rules page shows Offer Expiry and the Reversal Window at their defaults, worded as the engine runs them", () => {
  const def = book({ scoring: { format: "h2h_categories" } });
  assert.equal(rowOf(def.transactions, "Offer Expiry (Hours)").short, "72 hours");
  const rev = rowOf(def.transactions, "Reversal Window (Days)");
  assert.equal(rev.short, "14 days");
  assert.equal(rev.full, "For 14 days after a trade goes through, the commissioner can reverse it and any manager can flag it. After that, the commissioner can reverse a trade only if a manager flagged it in time.");
  assert.ok(!/undo a move/.test(JSON.stringify(def)));
  const zero = rowOf(book({ scoring: { format: "h2h_categories" }, trades: { reversalDays: 0 } }).transactions, "Reversal Window (Days)");
  assert.deepEqual([zero.short, zero.full], ["Flagged trades only", "The commissioner can reverse a trade only if a manager flagged it before it went through."]);
});
