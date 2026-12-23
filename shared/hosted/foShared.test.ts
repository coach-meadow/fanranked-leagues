/**
 * What the keeper and dynasty Front Office share, as pure rules: which Front Office a league has, a team's rank and
 * its dot strip, the dates over the page, the Draft Picks view laid out from the picks' owners, and the Keeper Rules
 * list in words.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { frontOfficeKindOf } from "./frontOfficeKind";
import { foDates, foRank, foRankLine, foStrip } from "./foShared";
import { foPicks, FO_PICK_ROUNDS_SHOWN } from "./foPicks";
import { keeperRulesList } from "./foKeeper";
import { resolveKeeperSettings } from "./keeperCost";
import { keeperDeskRules, type OutlookContext } from "./keeperOutlook";
import { keeperAuctionMoney, auctionInflation, valuePool } from "./keeperBoards";
import { resolveCalendar } from "./calendar";
import { buildSeasonBoard } from "./pickBoard";
import { resolveAuctionSettings } from "./auction";

const CONTRACTS = { keepers: { count: 0, costType: "salary", salaryCap: { enabled: true, amount: 260 }, contracts: { enabled: true } } };

test("which Front Office a league has: contracts first, then a keeper count, then every player carried over", () => {
  assert.equal(frontOfficeKindOf({ leagueType: "dynasty", settings: CONTRACTS }), "contract");
  assert.equal(frontOfficeKindOf({ leagueType: "keeper", settings: { keepers: { count: 10, costType: "salary" } } }), "keeper");
  assert.equal(frontOfficeKindOf({ leagueType: "keeper", settings: { keepers: { count: 8, costType: "pick" } } }), "keeper");
  assert.equal(frontOfficeKindOf({ leagueType: "dynasty", settings: { keepers: { count: 25 } } }), "keeper", "a dynasty league that keeps a set number declares keepers");
  assert.equal(frontOfficeKindOf({ leagueType: "dynasty" }), "dynasty");
  assert.equal(frontOfficeKindOf({ leagueType: "dynasty", settings: { keepers: { count: 0, costType: "salary", salaryCap: { enabled: true } } } }), "dynasty", "a salary does not change the kind");
  assert.equal(frontOfficeKindOf({ leagueType: "keeper" }), "dynasty", "no keeper count yet: every roster carries over");
  for (const league of [{ leagueType: "redraft" }, { leagueType: "redraft", settings: { keepers: { count: 3 } } }, { leagueType: "redraft", settings: { guillotine: { enabled: true } } }, { leagueType: "redraft", settings: { bestBallLeague: { enabled: true } } }]) {
    assert.equal(frontOfficeKindOf(league), null, "the leagues that had no Keeper or Dynasty tab have no Front Office");
  }
});

test("a rank: one is the most, ties share the better place, a missing figure has none", () => {
  const v = [10, 30, 30, null, 5];
  assert.deepEqual(v.map((_, i) => foRank(v, i)), [3, 1, 1, null, 4]);
  assert.deepEqual(v.map((_, i) => foRank(v, i, true)), [2, 3, 3, null, 1], "the least first, for an age");
  assert.deepEqual([foRankLine(3, "most"), foRankLine(null, "most")], ["3rd most", ""]);
});

test("a dot strip: every team at its figure, the picked team marked, a ring where it stood, the trade partner in navy", () => {
  const teams = [{ abbr: "AAA", value: 100 }, { abbr: "BBB", value: 250 }, { abbr: "CCC", value: null }, { abbr: "DDD", value: 40 }];
  const s = foStrip({ key: "room", label: "Cap Room", word: "most", fmt: (n) => `$${n}`, teams, me: 0, was: 130, two: 1 })!;
  assert.deepEqual([s.value, s.rank, s.lo, s.hi], ["$100", "2nd most of 3", "$40 DDD", "BBB $250"]);
  assert.deepEqual(s.dots, [{ at: 40, mark: "team" }, { at: 250, mark: "two" }, { at: 130, mark: "was" }, { at: 100, mark: "me" }]);
  assert.deepEqual(foStrip({ key: "room", label: "Cap Room", word: "most", fmt: String, teams, me: 0, was: 100 })!.dots.map((d) => d.mark), ["team", "team", "me"], "no ring where it did not move");
  assert.equal(foStrip({ key: "room", label: "Cap Room", word: "most", fmt: String, teams, me: 2 }), null, "no strip without the picked team's figure");
});

test("the dates over the page: the league's own key dates, the ones it uses, soonest first, renamed where the page says", () => {
  const cal = resolveCalendar({ keeperDeadline: "2027-03-01", draftDate: "2027-03-13", openingDay: "2027-03-25" }, 2027);
  const dates = foDates(cal, "2027-02-20", { draft: true, keepers: true }, ["keeperDeadline", "draftDate", "openingDay"], { draftDate: "Auction Draft" });
  assert.deepEqual(dates.map((d) => [d.label, d.day, d.away]), [["Keeper Deadline", "Mon, Mar 1", "9 days"], ["Auction Draft", "Sat, Mar 13", "21 days"], ["Season Start", "Thu, Mar 25", "33 days"]]);
  assert.deepEqual(foDates(cal, "2027-03-02", { draft: true, keepers: true }, ["keeperDeadline", "draftDate"]).map((d) => d.key), ["draftDate"], "a date that has passed is left out");
  assert.deepEqual(foDates(cal, "2027-02-20", { draft: true, keepers: false }, ["keeperDeadline", "draftDate"]).map((d) => d.key), ["draftDate"], "a league with no keepers lists no keeper deadline");
  assert.equal(foDates(cal, "2027-03-13", { draft: true }, ["draftDate"])[0].away, "today");
});

const TEAMS = [{ franchiseId: "a", name: "Alpha", abbr: "ALP", manager: "Ann" }, { franchiseId: "b", name: "Bravo", abbr: "BRV", manager: null }, { franchiseId: "c", name: "Charlie", abbr: "CHA", manager: null }];
const pickRows = (rounds: number) => TEAMS.flatMap((t) => Array.from({ length: rounds }, (_, r) => ({ id: `${t.franchiseId}${r + 1}`, season: 2027, round: r + 1, originalFranchiseId: t.franchiseId, currentFranchiseId: t.franchiseId === "b" && r === 0 ? "a" : t.franchiseId, usedByDraftId: null, slotNo: null as number | null, value: 10 - r })));

test("the Draft Picks view: each team's own pick or where it went, what it acquired, what it holds and what that is worth", () => {
  const rows = pickRows(3);
  const view = foPicks({ picks: rows.map((p) => ({ ...p, used: false })), boards: [buildSeasonBoard(rows, 2027, ["c", "b", "a"], "standings")], teams: TEAMS, viewerFranchiseId: "a", basis: "worst_first", conditions: [{ pickId: "b1", index: 0, pick: "2027 R1", season: 2027, round: 1, holderFranchiseId: "a", text: "Goes back if Bravo finishes last." }, { pickId: "c1", index: 0, pick: "2027 R1", season: 2027, round: 1, holderFranchiseId: "c", text: "Settled.", resolved: "met" }], draftWord: "Rookie Draft", futurePicks: true, commissioner: true });
  const s = view.seasons[0];
  assert.deepEqual([s.season, s.rounds, s.shown, s.restLine, s.total, s.moved], [2027, 3, 3, null, 9, 1]);
  assert.equal(s.line, "1 of 9 picks in the 2027 rookie draft have changed hands. Order not set yet: worst record picks first.");
  const [a, b] = [s.teams.find((t) => t.franchiseId === "a")!, s.teams.find((t) => t.franchiseId === "b")!];
  assert.deepEqual([a.mine, a.slot, a.slotLine, a.held, a.got, a.away, a.value], [true, 3, "3rd in the order", 4, 1, 0, 37]);
  assert.deepEqual(a.rounds[0], { round: 1, own: "own", to: null, got: [{ abbr: "BRV", name: "Bravo" }], held: 2 });
  assert.deepEqual([b.held, b.away, b.value, b.rounds[0].own, b.rounds[0].to], [2, 1, 17, "away", { abbr: "ALP", name: "Alpha" }]);
  const traded = s.board[0].cells.find((c) => c.traded)!;
  assert.deepEqual([traded.label, traded.ownerAbbr, traded.fromAbbr, traded.mine, traded.ownerManager], ["1.02", "ALP", "BRV", true, "Ann"]);
  assert.deepEqual(s.order.map((t) => t.abbr), ["CHA", "BRV", "ALP"]);
  assert.deepEqual(view.conditions.map((c) => [c.pick, c.holder]), [["2027 R1", "Alpha"]], "a settled condition is not listed");
  assert.deepEqual([view.managers, view.canGenerate, view.empty, view.draftWord], [true, true, null, "Rookie Draft"]);
  assert.doesNotMatch(view.foot, /\$/, "a pick's value is never called dollars");
});

test("the Draft Picks view of a full draft: the first rounds are listed, the rest are counted; a league with no picks says why", () => {
  const rows = pickRows(23);
  const view = foPicks({ picks: rows.map((p) => ({ ...p, used: false })), boards: [buildSeasonBoard(rows, 2027, ["a", "b", "c"], "set")], teams: TEAMS, viewerFranchiseId: null, basis: "worst_first", conditions: [], draftWord: "Draft", futurePicks: false, commissioner: true, noBoard: true });
  const s = view.seasons[0];
  assert.ok(s.shown >= 5 && s.shown <= FO_PICK_ROUNDS_SHOWN);
  assert.equal(s.restLine, `Rounds ${s.shown + 1} to 23 are not listed one by one: their picks are in Picks Held.`);
  assert.deepEqual([s.board, s.teams[0].held, view.canGenerate], [[], 24, false], "no board where the page draws none; a league that trades no later seasons generates none");
  const none = foPicks({ picks: [], boards: [], teams: TEAMS, viewerFranchiseId: null, basis: "worst_first", conditions: [], draftWord: "Draft", futurePicks: true, commissioner: false });
  assert.deepEqual([none.seasons, none.empty], [[], "No future picks yet. The commissioner generates them under Settings."]);
});

const ctxOf = (settings: unknown, kind: OutlookContext["kind"]): OutlookContext => ({ kind, rules: resolveKeeperSettings(settings), baseSeason: 2026, priceSet: false, rounds: 23, teams: 12, roundValues: null, frankFrom: 2027, unit: "$" });
const rulesOf = (settings: any, kind: OutlookContext["kind"], extra: { cap?: boolean; auction?: boolean } = {}) => keeperRulesList({
  rules: resolveKeeperSettings(settings), desk: keeperDeskRules(ctxOf(settings, kind), { capLimits: !!extra.cap, minorsPct: 100 }), draft: extra.auction ? "auction" : "snake",
  auction: extra.auction ? { ...resolveAuctionSettings(undefined, "live", null), budget: 260 } : null, cap: extra.cap ? { amount: 260, overCap: "blocked" } : null,
}).map((r) => `${r.k}: ${r.v}`);

test("the Keeper Rules list says only the rules the league set", () => {
  const salary = rulesOf({ keepers: { count: 10, min: 2, costType: "salary", raisePct: 10, raiseFlat: 1, raiseFlatMode: "at_least", escalator: { tiers: [{ top: 10, add: 25 }, { top: 25, add: 15 }], tierUnit: "percent", maxRaise: 50, maxRaiseUnit: "percent" }, salaryCap: { enabled: true, amount: 260 }, visibility: "hidden", late: "keep_top" } }, "salary", { cap: true, auction: true });
  assert.deepEqual(salary, ["Keepers per Team: Up to 10, at least 2", "Yearly Raise: 10%, at least $1", "Top 10 Finish: Adds 25%", "Top 25 Finish: Adds 15%", "Most a Salary Can Rise: 50% in one season", "Team Salary Cap: $260, over the cap: blocked", "The Draft: Auction, $260 a team", "Declarations: Hidden until the deadline", "A Team That Misses the Deadline: Keep the best players by value"]);
  const pick = rulesOf({ keepers: { count: 8, prospectSpots: 2, minorsFree: true, costType: "pick", cost: { model: "draft_round", escalation: 2, floor: "round_one", undrafted: { kind: "fixed", round: 15 }, collision: "later" }, years: { maxConsecutive: 3 }, caps: { pitchers: 4 } } }, "pick");
  assert.deepEqual(pick, ["Keepers per Team: Up to 8", "Spots for Prospects or Rookies: 2, so 6 veterans at most", "Players in a Minors Spot: Keep free", "A Keeper Costs: The round he was drafted in", "Each Season He Stays: 2 rounds earlier", "Pickups Cost: A round 15 pick", "Past the First Round: Costs a first-round pick", "Two Keepers in One Round: One moves a round later", "Seasons in a Row: Up to 3", "Pitchers Kept: Up to 4", "The Draft: Snake draft", "Declarations: Hidden until the deadline", "A Team That Misses the Deadline: Keep nobody"]);
  const free = rulesOf({ keepers: { count: 5, costType: "none" } }, "values");
  // Keepers Shown is Hidden unless a league saved Public, so a league that set nothing lists it.
  assert.deepEqual(free, ["Keepers per Team: Up to 5", "Cost to Keep: No cost", "The Draft: Snake draft", "Declarations: Hidden until the deadline", "A Team That Misses the Deadline: Keep nobody"]);
  assert.ok(!rulesOf({ keepers: { count: 5, costType: "none", visibility: "public" } }, "values").some((l) => l.startsWith("Declarations")));
  assert.ok(![...pick, ...free].some((line) => /Salary|Raise|Cap/.test(line)), "no money rule where keeping costs no salary");
});

test("the auction the keepers leave is one sum: the Keeper Market's inflation, with the value left beside it", () => {
  const pool = new Map<string, number>([["a", 40], ["b", 30], ["c", 20], ["d", 10], ["e", 5], ["f", -3]]);
  const out = keeperAuctionMoney({ budget: 100, teams: 2, spots: 2, salary: 20, pool, keptIds: new Set(["a"]), kept: 1 });
  // Four roster spots: the pool is the best four ($100); three are open, so the value left is $30 + $20 + $10.
  assert.deepEqual([out.budgetTotal, out.moneyLeft, out.valueLeft], [200, 180, 60]);
  assert.deepEqual(out.inf, auctionInflation({ budgetTotal: 200, moneyLeft: 180, valueTotal: valuePool(pool.values(), 4), valueLeft: 60 }));
  assert.equal(out.inf.label, "+50%");
});
