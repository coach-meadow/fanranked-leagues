/**
 * The Front Office's sums, the pure half: each season's books with Frank's value and value less salary,
 * the deals ending, the age of the salary, each team's place in the league (ties share the better place), a contract's
 * value and cost over the deal, slots, open spots and the top bid, the market's price index and a free agent's price,
 * dead money and retained salary named, what the roster was paid and earned, and the what-if (cuts and targets) with
 * what each season changed and its refusals. Rules v2: no deal carries an extension price, and a what-if
 * that asks for an extension is refused. Values off shows no Frank number.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  frontOfficePage, frontOfficeWhatIf, validateFoScenario, placeAmong, ageProfile, poolValueOf, priceIndexOf, priceIndexText, projectedPrice, seasonChange,
  foMarketLine, foWhatIfNote, foPaidEarnedNote, foContractsNote, FO_BOOKS_NOTE, FO_NOTES, type FoBooks, type FoPlayerFacts,
} from "./frontOffice";
import type { FoWhatIf, FoTeam } from "./frontOfficeTypes";
import { hostedCapConfig, type ContractTerms } from "./contracts";
import { CONTRACT_VALUE_NOTE } from "./keeperOutlook";

const SEASON = 2027;
const SETTINGS = { keepers: { count: 0, costType: "salary", salaryCap: { enabled: true, amount: 260, dropPct: 50, minorsPct: 50 }, contracts: { enabled: true, maxYears: 3, cutPenaltyPct: 50 } } };
const [A, B, C] = ["team-a", "team-b", "team-c"];
const noDash = (s: string) => assert.ok(!s.includes("—"), s);

const deal = (franchiseId: string, playerId: string, salary: number, years: number, extra: Partial<ContractTerms> = {}): ContractTerms =>
  ({ playerId, franchiseId, salary, years, startSeason: SEASON, contractType: "standard", slot: "bench", ...extra });

const PLAYERS: [string, FoPlayerFacts][] = [
  ["judge", { name: "Aaron Judge", positions: ["RF"], mlbTeam: "NYY", age: 34 }],
  ["witt", { name: "Bobby Witt Jr.", positions: ["SS"], mlbTeam: "KC", age: 26 }],
  ["soto", { name: "Juan Soto", positions: ["LF"], mlbTeam: "NYM", age: 28 }],
  ["x1", { name: "Extra One", positions: ["1B"], mlbTeam: null, age: null }],
  ["x2", { name: "Extra Two", positions: ["2B"], mlbTeam: null, age: null }],
  ["skenes", { name: "Paul Skenes", positions: ["SP"], mlbTeam: "PIT", age: 25 }],
  ["pick", { name: "Pick Up", positions: ["RP"], mlbTeam: "SEA", age: 31 }],
  ["gone", { name: "Gone Guy", positions: ["C"], mlbTeam: null, age: 33 }],
  ["fa1", { name: "Free One", positions: ["CF"], mlbTeam: "BOS", age: 27 }],
  ["fa2", { name: "Free Two", positions: ["3B"], mlbTeam: "SD", age: 30 }],
];

/** Three teams (more when asked, with no contracts): A is loaded, B has a pitcher C still pays part of, C carries dead money. */
function books(over: Partial<FoBooks> = {}, teams = 3): FoBooks {
  const ids = [A, B, C, ...Array.from({ length: Math.max(0, teams - 3) }, (_, i) => `team-${i + 4}`)];
  const contracts: ContractTerms[] = [
    deal(A, "judge", 40, 3), deal(A, "witt", 30, 1), deal(A, "soto", 20, 2), deal(A, "x1", 10, 3), deal(A, "x2", 10, 3),
    deal(B, "skenes", 25, 2, { retained: [{ franchiseId: C, pct: 20, throughSeason: 2028 }] }), deal(B, "pick", 5, 1, { contractType: "pickup" }),
  ];
  return {
    settings: SETTINGS, season: SEASON, cap: hostedCapConfig(SETTINGS, SEASON)!,
    teams: ids.map((id, i) => ({ franchiseId: id, name: `T${i + 1}`, abbr: `T${i + 1}`, manager: i === 0 ? "Alice" : null })),
    contracts,
    ledger: [{ franchiseId: C, season: 2027, entryType: "dead_cap", amount: 10, playerId: "gone" }, { franchiseId: C, season: 2028, entryType: "dead_cap", amount: 10, playerId: "gone" }],
    rosters: contracts.map((c) => ({ franchiseId: c.franchiseId, playerId: c.playerId, slot: "bench" })),
    rosterLimit: 6,
    players: new Map(PLAYERS),
    valuesOn: true,
    values: new Map<string, (number | null)[]>([
      ["judge", [35, 30, 20, 10, 5]], ["witt", [45, 46, 47, 40, 38]], ["soto", [38, 37, 36, 35, 30]], ["skenes", [30, 32, 33, 30, 28]], ["pick", [2, 1, null, null, null]],
      ["fa1", [20, 18, 15, 10, 8]], ["fa2", [10, 9, 8, 7, 6]],
    ]),
    earned: { season: SEASON, dollars: new Map([["judge", 30], ["witt", 50], ["soto", 15], ["skenes", 28]]) },
    paid: { season: SEASON, deals: null },
    freeAgents: ["fa1", "fa2"],
    pool: [200, 150, 100, 80, 50, 20, 10, 4, 3, 2, 1],
    auction: { ahead: true, date: "2027-03-20", minBid: 1, step: 1 },
    ...over,
  };
}

const VIEWER = { franchiseId: A, commissioner: false };
const teamOf = (x: FoBooks, id: string) => frontOfficePage(x, VIEWER).teams.find((t) => t.franchiseId === id)!;
const tried = (x: FoBooks, id: string, sc: Parameters<typeof frontOfficeWhatIf>[2]): FoWhatIf => { const out = frontOfficeWhatIf(x, id, sc); assert.ok(!("problem" in out), JSON.stringify(out)); return out as FoWhatIf; };
const refused = (x: FoBooks, id: string, sc: any): string => { const out = frontOfficeWhatIf(x, id, sc); assert.ok("problem" in out, "expected a refusal"); return (out as { problem: string }).problem; };
const player = (t: FoTeam, id: string) => t.contracts.find((c) => c.playerId === id)!;

test("small sums: a place among teams with ties, the age of the salary, the price index and a free agent's price", () => {
  assert.deepEqual([260, 260, 245, 150].map((v, _, all) => placeAmong(v, all)), [1, 1, 3, 4], "teams tied share the better place");
  assert.equal(placeAmong(null, [1, 2]), null);
  assert.equal(placeAmong(5, [null, 9, 5]), 2, "a team with no number is not counted");
  assert.deepEqual(ageProfile([{ hit: 40, age: 34 }, { hit: 30, age: 26 }, { hit: 20, age: 28 }, { hit: 10, age: null }], 0), { avgAge: 30, over30Pct: 44.4 });
  assert.deepEqual(ageProfile([{ hit: 40, age: 34 }, { hit: 20, age: 28 }], 1), { avgAge: 33, over30Pct: 66.7 }, "a year older each season out");
  assert.deepEqual(ageProfile([{ hit: 20, age: 29 }], 1), { avgAge: 30, over30Pct: 100 }, "30 next season counts as 30 and over");
  assert.deepEqual(ageProfile([{ hit: 0, age: 30 }, { hit: 10, age: null }], 0), { avgAge: null, over30Pct: null }, "no salary to weigh");
  assert.equal(poolValueOf([20, 0.5, 10, -3], 3, 1), 31, "the best three, each at no less than the lowest bid");
  assert.equal(poolValueOf([20, 10], 4, 1), 32, "a spot past the valued players still costs the lowest bid");
  assert.equal(priceIndexOf(630, 620), 1.0161);
  assert.equal(priceIndexOf(-20, 100), 0, "no room, no money");
  assert.equal(priceIndexOf(100, 0), null);
  assert.equal(priceIndexText(1.0161), "102%");
  assert.equal(projectedPrice(20, 1.0161, 1, 1), 20);
  assert.equal(projectedPrice(21.4, 1.5, 1, 5), 30, "to the league's bid step");
  assert.equal(projectedPrice(0.2, 1.5, 1, 1), 1, "never under the lowest bid");
  assert.equal(projectedPrice(null, 1.5, 1, 1), null);
  assert.equal(projectedPrice(20, null, 1, 1), null);
});

test("the books: each season's salaries, dead money, retained salary, room, Frank's value, value less salary, deals ending and the age of the salary", () => {
  const page = frontOfficePage(books(), VIEWER);
  assert.deepEqual(page.seasons, [2027, 2028, 2029, 2030, 2031]);
  assert.deepEqual([page.season, page.cap, page.capUnit, page.maxYears, page.valuesOn, page.valuesHead], [2027, 260, "$", 3, true, "Frank $"]);
  assert.deepEqual(page.teams.map((t) => t.name), ["T3", "T2", "T1"], "the most room this season first");
  const a = page.teams[2], b = page.teams[1], c = page.teams[0];
  assert.deepEqual([a.mine, b.mine, page.myFranchiseId, page.isCommissioner, a.manager, a.abbr], [true, false, A, false, "Alice", "T1"]);
  assert.deepEqual(a.seasons.map((s) => s.salaries), [110, 80, 60, 0, 0]);
  assert.deepEqual(a.seasons.map((s) => s.room), [150, 180, 200, 260, 260]);
  assert.deepEqual(a.seasons.map((s) => s.players), [5, 4, 3, 0, 0]);
  assert.deepEqual(a.seasons.map((s) => s.value), [118, 67, 20, 0, 0]);
  assert.deepEqual(a.seasons.map((s) => s.net), [8, -13, -40, 0, 0]);
  assert.deepEqual(a.seasons.map((s) => [s.ending, s.endingSalary, s.endingValueNext]), [[1, 30, 46], [1, 20, 36], [3, 60, 10], [0, 0, 0], [0, 0, null]], "no season after the last on the books");
  assert.deepEqual(a.seasons.map((s) => [s.avgAge, s.over30Pct]), [[30, 44.4], [33, 66.7], [36, 100], [null, null], [null, null]]);
  // B's pitcher counts his salary less the share C still pays; C carries that share and its dead money.
  assert.deepEqual(b.seasons.slice(0, 3).map((s) => [s.salaries, s.used, s.room]), [[25, 25, 235], [20, 20, 240], [0, 0, 260]]);
  assert.deepEqual(c.seasons.slice(0, 3).map((s) => [s.salaries, s.deadCap, s.retainedOut, s.used, s.room]), [[0, 10, 5, 15, 245], [0, 10, 5, 15, 245], [0, 0, 0, 0, 260]]);
  assert.deepEqual(c.charges, [
    { kind: "dead", label: "Dead Money", name: "Gone Guy", bySeason: [10, 10, 0, 0, 0], total: 20 },
    { kind: "retained", label: "Retained Salary", name: "Paul Skenes", bySeason: [5, 5, 0, 0, 0], total: 10 },
  ]);
  assert.deepEqual([page.deadThisSeason, page.deadTeams], [15, 1]);
  // The league: every team added up, no rank.
  assert.deepEqual(page.league.map((s) => [s.capTotal, s.salaries, s.deadCap, s.retainedOut, s.used, s.room, s.players, s.rank]).slice(0, 2), [[780, 135, 10, 5, 150, 630, 7, null], [780, 100, 10, 5, 115, 665, 5, null]]);
  assert.deepEqual(page.league.map((s) => s.value), [150, 99, 20, 0, 0]);
  assert.equal(page.league[0].net, 15);
  assert.deepEqual([page.league[0].ending, page.league[0].endingSalary], [2, 35]);
  // The league row alone carries the average team's room, and the page the league's open multi-year slots.
  assert.deepEqual([page.league[0].avgRoom, a.seasons[0].avgRoom], [210, undefined]);
  assert.deepEqual([page.slotsOpen, page.slotsTotal], [page.teams.reduce((n, t) => n + t.slotsOpen, 0), page.teams.reduce((n, t) => n + t.slotsTotal, 0)]);
});

test("ranks: 1 is the most among the league's teams, ties share the better place, and a team with no salary has no age rank", () => {
  const page = frontOfficePage(books({}, 12), VIEWER);
  const of = (id: string) => page.teams.find((t) => t.franchiseId === id)!.seasons[0].rank!;
  assert.deepEqual([of(A).room, of(B).room, of(C).room, of("team-4").room, of("team-12").room], [12, 11, 10, 1, 1], "the nine teams with nothing on the books tie for the most room");
  assert.deepEqual([of(A).used, of(B).used, of(C).used, of("team-4").used], [1, 2, 3, 4]);
  assert.deepEqual([of(A).value, of(B).value, of(C).value, of("team-4").value], [1, 2, 3, 3], "no Frank dollars under contract ties at the bottom");
  assert.deepEqual([of(A).net, of(B).net, of(C).net], [1, 2, 3], "$8 and $7 over salary, then the teams at $0");
  assert.deepEqual([of(A).avgAge, of(B).avgAge, of(C).avgAge, of(A).over30, of(B).over30, of(C).over30], [1, 2, null, 1, 2, null], "the oldest salary first");
  assert.equal(page.league[0].rank, null);
});

test("every contract: his hit and Frank's value each season, value and cost over the deal, the cut's dead money, type and note", () => {
  const page = frontOfficePage(books(), VIEWER);
  const a = page.teams.find((t) => t.franchiseId === A)!, b = page.teams.find((t) => t.franchiseId === B)!;
  assert.deepEqual(a.contracts.map((c) => c.playerId), ["judge", "witt", "soto", "x1", "x2"], "the highest hit this season first");
  const judge = player(a, "judge");
  assert.deepEqual([judge.name, judge.teamName, judge.positions, judge.mlbTeam, judge.age], ["Aaron Judge", "T1", ["RF"], "NYY", 34]);
  assert.deepEqual([judge.salary, judge.years, judge.startSeason, judge.finalSeason, judge.yearsLeft, judge.yearsText, judge.term], [40, 3, 2027, 2029, 3, "3 Years Left", "3 Years, 2027 to 2029"]);
  assert.deepEqual([judge.contractType, judge.typeLabel, judge.note], ["standard", "", null]);
  assert.deepEqual(judge.seasons, [{ season: 2027, hit: 40, value: 35 }, { season: 2028, hit: 40, value: 30 }, { season: 2029, hit: 40, value: 20 }, { season: 2030, hit: null, value: 10 }, { season: 2031, hit: null, value: 5 }]);
  assert.deepEqual([judge.netNow, judge.valueOverDeal, judge.costOverDeal, judge.netOverDeal, judge.earnedLast], [-5, 85, 120, -35, 30]);
  assert.deepEqual([judge.cutCost, judge.cutBySeason], [60, [20, 20, 20, 0, 0]], "half his salary for each season left");
  assert.equal(judge.extension, null);
  // A player Frank has no row for: the cost is known, the value is not.
  const x1 = player(a, "x1");
  assert.deepEqual([x1.netNow, x1.valueOverDeal, x1.costOverDeal, x1.netOverDeal, x1.earnedLast, x1.age], [null, null, 30, null, null, null]);
  // An in-season pickup cuts free; a player another team still pays part of says so.
  const pick = player(b, "pick"), skenes = player(b, "skenes");
  assert.deepEqual([pick.typeLabel, pick.note, pick.cutCost, pick.yearsText], ["In-Season Pickup", FO_NOTES.pickup, 0, "Final Year"]);
  assert.deepEqual([skenes.salary, skenes.seasons[0].hit, skenes.note, skenes.costOverDeal], [25, 20, "T3 keeps paying $5", 40]);
  assert.deepEqual([a.longestDeal, b.longestDeal, page.teams[0].longestDeal], [2029, 2028, null]);
});

test("a rookie deal in a Minors spot counts $0 and says so", () => {
  const settings = { keepers: { ...SETTINGS.keepers, contracts: { ...SETTINGS.keepers.contracts, rookieDeals: true } } };
  const kid = deal(C, "kid", 5, 1, { contractType: "rookie", slot: "minors" });
  const x = books({ settings, cap: hostedCapConfig(settings, SEASON)!, contracts: [...books().contracts, kid], players: new Map([...PLAYERS, ["kid", { name: "Kid Prospect", positions: ["SS"], mlbTeam: null, age: 20 }]]) });
  const row = player(teamOf(x, C), "kid");
  assert.deepEqual([row.typeLabel, row.note, row.seasons[0].hit, row.cutCost, row.extension], ["Rookie", "Counts $0 while in the Minors", 0, 0, null]);
});

test("slots by season, open roster spots and the top bid", () => {
  const page = frontOfficePage(books({}, 12), VIEWER);
  const a = page.teams.find((t) => t.franchiseId === A)!, b = page.teams.find((t) => t.franchiseId === B)!;
  assert.deepEqual(a.slots[0], [
    { years: 3, label: "3-Year Deals", count: 3, used: 3, left: 0 }, { years: 2, label: "2-Year Deals", count: 4, used: 1, left: 3 }, { years: 1, label: "1-Year Deals", count: null, used: 1, left: null },
  ]);
  assert.deepEqual(a.slots.map((s) => s[0].left), [0, 0, 0, 3, 3], "a slot comes back when its deal ends");
  assert.deepEqual(a.slots.map((s) => s[1].left), [3, 3, 4, 4, 4]);
  assert.deepEqual([a.slotsOpen, a.slotsTotal, b.slotsOpen, b.slotsTotal], [3, 7, 6, 7]);
  assert.deepEqual([a.openSpots, a.topBid, b.openSpots, b.topBid], [1, 150, 4, 232], "room less the lowest bid for each other open spot");
  const full = teamOf(books({ rosterLimit: 5 }), A);
  assert.deepEqual([full.openSpots, full.topBid], [0, 0], "a full roster cannot bid");
  const reserve = teamOf(books({ rosters: books().rosters.map((r) => (r.playerId === "x1" ? { ...r, slot: "minors" } : r)) }), A);
  assert.equal(reserve.openSpots, 2, "a player in a reserve spot takes no roster spot");
});

test("the market: cap room over Frank's dollars in the pool, one free agent a spot, and each free agent's price", () => {
  const page = frontOfficePage(books(), VIEWER);
  const m = page.market;
  assert.deepEqual([m.title, m.dateText, m.room, m.openSpots, m.poolValue, m.index, m.indexText], ["Free-Agent Auction", "Sat, Mar 20, 2027", 630, 11, 620, 1.0161, "102%"]);
  assert.equal(m.line, "The Free-Agent Auction is Sat, Mar 20, 2027. The league has $630 of cap room and 11 open roster spots. Frank values the best free agents for those spots at $620.0, so a free agent's projected price is 102% of his Frank $.");
  assert.deepEqual(m.freeAgents.map((f) => [f.playerId, f.name, f.positions, f.mlbTeam, f.age, f.values, f.price]), [
    ["fa1", "Free One", ["CF"], "BOS", 27, [20, 18, 15, 10, 8], 20], ["fa2", "Free Two", ["3B"], "SD", 30, [10, 9, 8, 7, 6], 10],
  ]);
  // No auction ahead: the free agents, and no prices.
  assert.equal(m.whenText, m.dateText, "a live auction: its day");
  const season = frontOfficePage(books({ auction: { ahead: false, date: null, minBid: 1, step: 1 } }), VIEWER).market;
  assert.deepEqual([season.title, season.dateText, season.index, season.indexText, season.poolValue, season.freeAgents[0].price], ["Free Agents", null, null, null, 620, null]);
  assert.equal(season.line, "No Free-Agent Auction is coming up, so no prices are projected. The league has $630 of cap room and 11 open roster spots.");
  // A blind daily auction that is open: the prices stay, and the line says through which day.
  const open = frontOfficePage(books({ auction: { ahead: true, date: "2027-02-22", through: "2027-03-24", minBid: 1, step: 1 } }), VIEWER).market;
  assert.deepEqual([open.title, open.dateText, open.index, open.freeAgents[0].price], ["Free-Agent Auction", "Mon, Feb 22, 2027", m.index, 20]);
  assert.match(open.line, /^The Free-Agent Auction is open through Wed, Mar 24, 2027\. The league has /);
  // Frank has nothing for the pool yet.
  assert.equal(open.whenText, "Open through Wed, Mar 24, 2027", "a blind daily one: its last day");
  assert.equal(season.whenText, null);
  const none = frontOfficePage(books({ pool: null }), VIEWER).market;
  assert.deepEqual([none.poolValue, none.index, none.freeAgents[0].price], [null, null, null]);
  for (const line of [m.line, season.line, none.line, foMarketLine({ ahead: true, dateText: null, room: 1, openSpots: 1, poolValue: null, index: null, valuesOn: false })]) noDash(line);
});

test("paid and earned: this season's books while it is played, the deals held at its end once it is over, and nothing when the league has neither", () => {
  const page = frontOfficePage(books(), VIEWER);
  const a = page.teams.find((t) => t.franchiseId === A)!, b = page.teams.find((t) => t.franchiseId === B)!, c = page.teams.find((t) => t.franchiseId === C)!;
  assert.deepEqual(a.last, { season: 2027, paid: 110, earned: 95, perDollar: 0.86 });
  assert.deepEqual(b.last, { season: 2027, paid: 25, earned: 28, perDollar: 1.12 });
  assert.deepEqual(c.last, { season: 2027, paid: 0, earned: 0, perDollar: null }, "nothing paid, so no rate");
  assert.deepEqual(page.leagueLast, { season: 2027, paid: 135, earned: 123, perDollar: 0.91 });
  assert.equal(page.copy.paidEarned, foPaidEarnedNote(2027, true));
  // A finished season: what each team held when it ended.
  const done = frontOfficePage(books({ earned: { season: 2026, dollars: new Map([["judge", 44], ["old", 6]]) }, paid: { season: 2026, deals: [{ franchiseId: A, playerId: "judge", paid: 40 }, { franchiseId: A, playerId: "old", paid: 10 }, { franchiseId: B, playerId: "skenes", paid: 25 }] } }), VIEWER);
  assert.deepEqual(done.teams.find((t) => t.franchiseId === A)!.last, { season: 2026, paid: 50, earned: 50, perDollar: 1 });
  assert.deepEqual(done.teams.find((t) => t.franchiseId === B)!.last, { season: 2026, paid: 25, earned: 0, perDollar: 0 });
  assert.deepEqual(done.leagueLast, { season: 2026, paid: 75, earned: 50, perDollar: 0.67 });
  assert.equal(done.copy.paidEarned, foPaidEarnedNote(2026, false));
  assert.equal(done.teams.find((t) => t.franchiseId === A)!.contracts[0].earnedLast, 44);
  // Paid is on file but Player Values are for another season: earned is unknown.
  const unknown = frontOfficePage(books({ earned: { season: 2026, dollars: new Map([["judge", 44]]) } }), VIEWER);
  assert.deepEqual(unknown.teams.find((t) => t.franchiseId === A)!.last, { season: 2027, paid: 110, earned: null, perDollar: null });
  // Nothing honest on file.
  const off = frontOfficePage(books({ earned: null, paid: null }), VIEWER);
  assert.deepEqual([off.leagueLast, off.copy.paidEarned, off.teams.map((t) => t.last), off.teams[2].contracts[0].earnedLast], [null, null, [null, null, null], null]);
});

test("no deal can be extended: a final-year deal and a deal held for the Decision Window carry no extension price", () => {
  const a = teamOf(books(), A);
  assert.equal(player(a, "witt").extension, null, "a final-year deal");
  assert.ok(frontOfficePage(books(), VIEWER).teams.every((t) => t.contracts.every((c) => c.extension === null)));
  // A deal held for the Decision Window: it counts nothing, holds its roster spot, and says Tag or Let Go.
  const held = books({ contracts: [...books().contracts, deal(A, "old", 12, 1, { startSeason: 2026 })], rosters: [...books().rosters, { franchiseId: A, playerId: "old", slot: "bench" }],
    players: new Map([...PLAYERS, ["old", { name: "Old Deal", positions: ["DH"], mlbTeam: "TEX", age: 35 }]]) });
  const old = player(teamOf(held, A), "old");
  assert.deepEqual([old.yearsLeft, old.yearsText, old.note, old.seasons.map((s) => s.hit), old.costOverDeal, old.finalSeason, old.extension], [0, "Expired", FO_NOTES.held, [null, null, null, null, null], 0, 2026, null]);
  assert.equal(FO_NOTES.held, "His deal ran out. Tag him or let him go in the Decision Window.");
  // The note says only what his team can still do: a tag that ran out cannot be tagged again, and a league with the
  // Franchise Tag off has no tag to offer.
  const tagged = books({ contracts: held.contracts.map((c) => (c.playerId === "old" ? { ...c, contractType: "franchise" } : c)), rosters: held.rosters, players: held.players });
  assert.equal(player(teamOf(tagged, A), "old").note, FO_NOTES.heldAfterTag);
  assert.equal(FO_NOTES.heldAfterTag, "His tag ran out. He cannot be tagged two years running, so he goes into the Free-Agent Auction when the Decision Window closes.");
  const noTags = books({ contracts: held.contracts, rosters: held.rosters, players: held.players, settings: { keepers: { ...SETTINGS.keepers, contracts: { ...SETTINGS.keepers.contracts, tags: false } } } });
  assert.equal(player(teamOf(noTags, A), "old").note, FO_NOTES.heldNoTags);
  assert.equal(FO_NOTES.heldNoTags, "His deal ran out. He goes into the Free-Agent Auction when the Decision Window closes.");
  assert.deepEqual(teamOf(held, A).seasons[0].salaries, 110, "a deal that ran out counts nothing");
  assert.equal(teamOf(held, A).openSpots, 0, "but he still holds his roster spot");
  // Without a roster row he is gone, not held.
  assert.equal(teamOf(books({ contracts: [...books().contracts, deal(A, "old", 12, 1, { startSeason: 2026 })] }), A).contracts.some((c) => c.playerId === "old"), false);
});

test("a what-if: a cut's dead money, a target at his price, and what each season changed", () => {
  const x = books();
  const before = teamOf(x, A);
  const w = tried(x, A, { cuts: ["judge"], targets: [{ playerId: "fa1", years: 2 }] });
  assert.equal(w.changes, 2);
  assert.deepEqual(w.notes, ["Cut Aaron Judge: $60 of dead money.", "Sign Free One for 2 years, starting at $20."]);
  assert.deepEqual(w.before.map((s) => [s.salaries, s.room]), before.seasons.map((s) => [s.salaries, s.room]), "where the team stood");
  assert.deepEqual(w.team.seasons.map((s) => [s.salaries, s.deadCap, s.used, s.room]), [[90, 20, 110, 150], [60, 20, 80, 180], [20, 20, 40, 220], [0, 0, 0, 260], [0, 0, 0, 260]]);
  assert.deepEqual(w.team.seasons.map((s) => s.change), [
    // Judge's $40 goes, $20 of it stays as dead money, and the target's $20 comes on: the room is where it was.
    { salaries: -20, deadCap: 20, value: -15, net: 5, avgAge: -3.1, over30Pct: -44.4 },
    { salaries: -20, deadCap: 20, value: -12, net: 8, avgAge: -4.5, over30Pct: -66.7, ending: 1, endingSalary: 20 },
    { salaries: -40, deadCap: 20, used: -20, room: 20, players: -1, value: -20, net: 20, ending: -1, endingSalary: -40 },
    {}, {},
  ]);
  // The tried contracts: the cut keeps its dead money season by season, and the target is marked.
  const judge = player(w.team, "judge"), witt = player(w.team, "witt"), fa1 = player(w.team, "fa1");
  assert.deepEqual([judge.tried, judge.seasons.map((s) => [s.hit, s.mark]), judge.costOverDeal, judge.netNow], ["cut", [[20, "dead"], [20, "dead"], [20, "dead"], [null, undefined], [null, undefined]], 60, null]);
  // Cut, he is worth nothing to the team and costs his dead money.
  assert.deepEqual([judge.valueOverDeal, judge.netOverDeal], [0, -60]);
  assert.deepEqual([witt.tried, witt.seasons.map((s) => [s.hit, s.mark]), witt.finalSeason, witt.yearsLeft, witt.extension], [undefined, [[30, undefined], [null, undefined], [null, undefined], [null, undefined], [null, undefined]], 2027, 1, null], "a final-year deal is left as it is");
  assert.deepEqual([fa1.tried, fa1.salary, fa1.years, fa1.seasons.map((s) => s.hit), fa1.teamName, fa1.extension], ["target", 20, 2, [20, 20, null, null, null], "T1", null]);
  assert.deepEqual(w.team.contracts.filter((c) => !c.tried).map((c) => c.playerId), ["witt", "soto", "x1", "x2"]);
  // The roster: one cut, one signing; the room is unchanged this season, so the one open spot bids the same.
  assert.deepEqual([w.team.openSpots, w.team.topBid, w.team.last], [1, 150, before.last]);
  assert.deepEqual(w.team.charges, [], "the tried cut's dead money is on his row, not among the team's real charges");
  // Ranks are against the other teams' real books.
  assert.deepEqual([w.before[1].rank!.room, w.team.seasons[1].rank!.room, w.team.seasons[1].rank!.used], [3, 3, 1]);
  // Nothing in the books changed.
  assert.deepEqual(teamOf(x, A).seasons, before.seasons);
});

test("a what-if is refused in plain words: a bad shape, an extension, a player who is not his, no slot, not a free agent, no price", () => {
  assert.equal(validateFoScenario(null, 3), "Send a what-if with cuts or targets.");
  assert.equal(validateFoScenario({}, 3), "Add a cut or a target to see what it does.");
  assert.equal(validateFoScenario({ cuts: "judge" }, 3), "Cuts must be a list of players.");
  assert.equal(validateFoScenario({ targets: [{ playerId: "fa1", years: 0 }] }, 3), "Each target needs a free agent and 1 to 3 years.");
  assert.equal(validateFoScenario({ targets: [{ playerId: "fa1" }] }, 1), "Each target needs a free agent and 1 year.");
  assert.equal(validateFoScenario({ cuts: ["witt"], targets: [{ playerId: "witt", years: 1 }] }, 3), "Each player can be in a what-if once.");
  assert.equal(validateFoScenario({ cuts: ["judge"], targets: [{ playerId: "fa1", years: 3 }] }, 3), null);
  // Rules v2: the scenario's shape still has `extensions`, and filling it is refused, whatever else it holds.
  const NO_EXTENSIONS = "A contract that ran out can no longer be extended, so a what-if cannot try an extension.";
  assert.equal(validateFoScenario({ extensions: [{ playerId: "witt", years: 2 }] }, 3), NO_EXTENSIONS);
  assert.equal(validateFoScenario({ cuts: ["judge"], extensions: [{ playerId: "witt", years: 2 }] }, 3), NO_EXTENSIONS);
  assert.equal(validateFoScenario({ extensions: "witt" }, 3), NO_EXTENSIONS);
  assert.equal(validateFoScenario({ cuts: ["judge"], extensions: [] }, 3), null, "an empty list, as an older page sends it, is nothing asked");
  const x = books();
  assert.equal(refused(x, A, {}), "Add a cut or a target to see what it does.");
  assert.equal(refused(x, A, { extensions: [{ playerId: "witt", years: 1 }] }), NO_EXTENSIONS);
  assert.equal(refused(x, "nobody", { cuts: ["judge"] }), "That team is not in this league.");
  assert.equal(refused(x, A, { cuts: ["skenes"] }), "Paul Skenes is not under contract with this team.");
  assert.equal(refused(x, A, { targets: [{ playerId: "skenes", years: 1 }] }), "Paul Skenes is on a team in this league, so he is not a free agent.");
  assert.equal(refused(books({ auction: { ahead: false, date: null, minBid: 1, step: 1 } }), A, { targets: [{ playerId: "fa1", years: 1 }] }),
    "Free One has no projected price, so a signing cannot be tried. Prices are projected before a Free-Agent Auction, where the league shows Frank's values.");
  // Twelve teams: three 3-year slots, all in use this season.
  const twelve = books({}, 12);
  assert.equal(refused(twelve, A, { targets: [{ playerId: "fa1", years: 3 }] }), "Your 3-Year Deals are all in use (3 of 3). Pick a shorter deal.");
  // A cut gives the slot back, so the same signing then fits.
  const freed = tried(twelve, A, { cuts: ["x1"], targets: [{ playerId: "fa1", years: 3 }] });
  assert.deepEqual(player(freed.team, "fa1").seasons.map((s) => s.hit != null), [true, true, true, false, false]);
});

test("values off: no Frank number anywhere, and no price", () => {
  const x = books({ valuesOn: false, values: new Map(), pool: null });
  const page = frontOfficePage(x, { franchiseId: null, commissioner: true });
  assert.deepEqual([page.valuesOn, page.copy.values, page.myFranchiseId, page.isCommissioner], [false, null, null, true]);
  assert.equal(page.copy.contracts, foContractsNote(false));
  for (const t of page.teams) {
    assert.ok(t.seasons.every((s) => s.value == null && s.net == null && s.endingValueNext == null && s.rank!.value == null && s.rank!.net == null));
    assert.ok(t.contracts.every((c) => c.netNow == null && c.valueOverDeal == null && c.netOverDeal == null && c.seasons.every((s) => s.value == null)));
    assert.equal(t.mine, false);
  }
  assert.ok(page.league.every((s) => s.value == null && s.net == null));
  assert.deepEqual([page.market.poolValue, page.market.index, page.market.indexText], [null, null, null]);
  assert.deepEqual(page.market.freeAgents.map((f) => [f.playerId, f.values, f.price]), [["fa1", [null, null, null, null, null], null], ["fa2", [null, null, null, null, null], null]]);
  assert.equal(page.market.line, "The Free-Agent Auction is Sat, Mar 20, 2027. The league has $630 of cap room and 11 open roster spots. Frank's values are off in this league, so no prices are projected.");
  // The salary side still works: ages, slots, cuts and a what-if without Frank.
  assert.equal(page.teams.find((t) => t.franchiseId === A)!.seasons[0].avgAge, 30);
  const w = tried(x, A, { cuts: ["judge"] });
  assert.deepEqual(w.team.seasons[0].change, { salaries: -40, deadCap: 20, used: -20, room: 20, players: -1, avgAge: -3.2, over30Pct: -44.4 });
});

test("Frank has no row for a season: its value is unknown, never $0", () => {
  // Frank's set starts next season (a league still playing the season before his first).
  const values = new Map(Array.from(books().values, ([id, v]) => [id, [null, ...v.slice(1)]] as [string, (number | null)[]]));
  const a = teamOf(books({ values }), A);
  assert.deepEqual(a.seasons.map((s) => s.value), [null, 67, 20, 0, 0]);
  assert.deepEqual([a.seasons[0].net, a.seasons[0].rank!.value, a.seasons[0].endingValueNext], [null, null, 46]);
  assert.deepEqual([player(a, "judge").netNow, player(a, "judge").valueOverDeal], [null, null], "a deal's value needs every season it covers");
});

test("the words: plain, no em-dashes", () => {
  const page = frontOfficePage(books(), VIEWER);
  assert.deepEqual([page.copy.books, page.copy.values], [FO_BOOKS_NOTE, CONTRACT_VALUE_NOTE]);
  assert.equal(page.copy.whatIf, "A cut books 50% of his salary as dead money for each season left on his deal, and an in-season pickup cuts free. A target signs a free agent at his projected price. Nothing here is saved.");
  assert.match(foWhatIfNote(25), /^A cut books 25% of his salary/);
  assert.match(page.copy.books, /A salary can rise at each rollover, so a later season shows today's salary carried forward, not a forecast\./);
  for (const s of [page.copy.books, page.copy.contracts, page.copy.whatIf, page.copy.paidEarned!, page.copy.values!, foPaidEarnedNote(2026, false), FO_NOTES.held]) noDash(s);
  assert.deepEqual(seasonChange({ ...page.teams[0].seasons[0] }, { ...page.teams[0].seasons[0], room: 200, value: null }), { room: -45 }, "a key only where both are known and differ");
});
