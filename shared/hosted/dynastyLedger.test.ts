/**
 * The Dynasty ledger's pure half: the stage, the year boxes and floating deals, the groups
 * by years left, the money strip and Seasons table, the views, the League board and its sort, the stage's own columns,
 * the arbitration stepper and the picks.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  arbitrationExtra, arbitrationStepOf, arbitrationTeamSum, auctionExtras, bidStep, countSub, deadMoneyLine, earnedText, endingDeals, pickedYearsText,
  salaryTotal, topContracts, unsetDealCount, yearChoiceLabel, yearsSetOpened, boardSortOf, contractBoard, dealDetail, dealGroups, decisionsLeftExtra,
  floatingDeal, ledgerHasLeague, ledgerInRoom, ledgerStageOf, ledgerStrip, ledgerViews, nextBoardSort, seasonsTable, sortBoard,
  yearBoxLegend, yearBoxesOf, yearsSetCell, type BoardTeam, type LedgerStageInput,
} from "./dynastyLedger";

const stageIn = (o: Partial<LedgerStageInput> = {}): LedgerStageInput => ({ drafts: [{ type: "startup", status: "complete" }], playedASeason: true, offseason: false, phase: null, yearsOpen: 0, blindAuction: true, ...o });

test("ledgerStageOf: a live draft wins, then years to set, then the startup, then the calendar", () => {
  assert.equal(ledgerStageOf(stageIn()), "in");
  assert.equal(ledgerStageOf(stageIn({ offseason: true })), "off");
  assert.equal(ledgerStageOf(stageIn({ drafts: [{ type: "startup", status: "active" }], playedASeason: false })), "draft");
  assert.equal(ledgerStageOf(stageIn({ drafts: [{ type: "startup", status: "complete" }, { type: "rookie", status: "paused" }], phase: "rookieDraft" })), "rookie");
  assert.equal(ledgerStageOf(stageIn({ yearsOpen: 3, playedASeason: false })), "years");
  assert.equal(ledgerStageOf(stageIn({ drafts: [{ type: "startup", status: "scheduled" }], playedASeason: false })), "pre");
  assert.equal(ledgerStageOf(stageIn({ drafts: [], playedASeason: false })), "pre");
  assert.equal(ledgerStageOf(stageIn({ offseason: true, phase: "decision" })), "dec");
  assert.equal(ledgerStageOf(stageIn({ offseason: true, phase: "arbitration" })), "arb");
  assert.equal(ledgerStageOf(stageIn({ offseason: true, phase: "faAuction" })), "fa");
  assert.equal(ledgerStageOf(stageIn({ offseason: true, phase: "faAuction", blindAuction: false })), "off", "a live auction is the Draft Room's");
  assert.equal(ledgerStageOf(stageIn({ offseason: true, phase: "trading" })), "off");
});

test("My Team | League shows in season, every offseason stage and Set Years; not before the draft or in the Draft Room", () => {
  for (const s of ["in", "off", "dec", "arb", "fa", "years"] as const) assert.equal(ledgerHasLeague(s), true, s);
  for (const s of ["pre", "draft", "rookie"] as const) assert.equal(ledgerHasLeague(s), false, s);
  assert.equal(ledgerInRoom("draft"), true);
  assert.equal(ledgerInRoom("rookie"), true);
  assert.equal(ledgerInRoom("in"), false);
});

test("yearBoxesOf: navy for years played or under way, gray to come; the label reads Year 2 of 3", () => {
  assert.deepEqual(yearBoxesOf({ years: 3, startSeason: 2025, contractType: "standard" }, 2026, false), { floating: false, n: 3, filled: 2, label: "Year 2 of 3" });
  assert.deepEqual(yearBoxesOf({ years: 3, startSeason: 2027, contractType: "standard" }, 2026, false), { floating: false, n: 3, filled: 1, label: "Year 1 of 3" }, "a deal not started yet still shows its first year");
  assert.deepEqual(yearBoxesOf({ years: 2, startSeason: 2024, contractType: "standard" }, 2027, false), { floating: false, n: 2, filled: 2, label: "Year 2 of 2" }, "a deal that ran out is all navy");
  assert.equal(yearBoxesOf({ years: 1, startSeason: 2026, contractType: "unset" }, 2026, false), null, "years not set: no boxes");
  assert.equal(yearBoxesOf({ years: 0, startSeason: 2026, contractType: "standard" }, 2026, false), null);
});

test("floating: only under the every-player-kept rules, a 1-year deal that is not a tag gets one green box", () => {
  assert.equal(floatingDeal({ years: 1, contractType: "standard" }, true), true);
  assert.equal(floatingDeal({ years: 1, contractType: "pickup" }, true), true);
  assert.equal(floatingDeal({ years: 1, contractType: "franchise" }, true), false, "a tag never floats");
  assert.equal(floatingDeal({ years: 2, contractType: "standard" }, true), false);
  assert.equal(floatingDeal({ years: 1, contractType: "standard" }, false), false, "classic rules have no floating deals");
  assert.deepEqual(yearBoxesOf({ years: 1, startSeason: 2026, contractType: "standard" }, 2026, true), { floating: true, label: "Floating" });
  assert.deepEqual(yearBoxesOf({ years: 1, startSeason: 2026, contractType: "pickup" }, 2026, false), { floating: false, n: 1, filled: 1, label: "Year 1 of 1" }, "classic: a 1-year pickup is one navy box");
  assert.deepEqual(yearBoxesOf({ years: 1, startSeason: 2026, contractType: "franchise" }, 2026, true), { floating: false, n: 1, filled: 1, label: "Year 1 of 1" }, "kept: a tag is one navy box");
});

test("yearBoxLegend: the floating key only where players float", () => {
  assert.equal(yearBoxLegend(false).keys.length, 2);
  const kept = yearBoxLegend(true);
  assert.equal(kept.keys.length, 3);
  assert.equal(kept.keys[2].boxes.floating, true);
  assert.equal(kept.title, "Contract Years");
});

test("dealGroups: Final Year, then 2 and 3 Years Left, then Rookie Deals and In-Season Pickups, biggest salary first", () => {
  const c = (yearsLeft: number, salary: number, contractType = "standard") => ({ yearsLeft, salary, contractType });
  const groups = dealGroups([c(2, 10), c(1, 5), c(1, 30), c(3, 12), c(3, 4, "rookie"), c(1, 1, "pickup"), c(0, 50)]);
  assert.deepEqual(groups.map((g) => g.title), ["Final Year", "2 Years Left", "3 Years Left", "Rookie Deals", "In-Season Pickups"]);
  assert.deepEqual(groups[0].rows.map((r) => r.salary), [30, 5]);
  assert.equal(groups[0].sub, "2 Deals · $35");
  assert.equal(groups[1].sub, "1 Deal · $10");
  assert.equal(groups.flatMap((g) => g.rows).length, 6, "a deal with no years left is the caller's");
});

test("dealDetail: the type for a non-standard deal, Earned when the season is known, the note", () => {
  assert.equal(dealDetail({ contractType: "standard", typeLabel: "Standard", earnedLast: 31.24 }, 2026), "Earned $31.2 in 2026");
  assert.equal(dealDetail({ contractType: "rookie", typeLabel: "Rookie", earnedLast: 4 }, null), "Rookie");
  assert.equal(dealDetail({ contractType: "standard", note: "Cut costs $4" }, 2026), "Cut costs $4");
  assert.equal(dealDetail({ contractType: "standard" }, 2026), "");
});

const seasons = [
  { season: 2026, room: 3, used: 257, players: 23, value: 280.4 },
  { season: 2027, room: 80, used: 180, players: 15, value: 190 },
  { season: 2028, room: 160, used: 100, players: 8, value: null },
  { season: 2029, room: 220, used: 40, players: 3 },
  { season: 2030, room: 260, used: 0, players: 0 },
];

test("ledgerStrip: four seasons of room with the deal count; a tight room reads red; startup seasons follow the longest deal", () => {
  const s = ledgerStrip(seasons, "in", 3, true);
  assert.equal(s.length, 4);
  assert.deepEqual(s[0], { season: 2026, value: "$3", label: "23 Deals", on: true, tight: true });
  assert.equal(s[1].tight, false);
  const pre = ledgerStrip(seasons, "pre", 3, false);
  assert.deepEqual(pre.map((c) => c.label), ["Budget", "Cap", "Cap"]);
  assert.equal(pre[0].tight, false, "nothing on the books is never tight");
  assert.deepEqual(ledgerStrip(seasons, "years", 3, true).map((c) => c.label), ["Room", "Room", "Room"]);
});

test("seasonsTable: Season, Used, Room, Deals, and Frank $ only where values show", () => {
  assert.deepEqual(seasonsTable(seasons.slice(0, 2), { values: false }).head, ["Season", "Used", "Room", "Deals"]);
  const t = seasonsTable(seasons.slice(0, 1), { values: true });
  assert.deepEqual(t.head, ["Season", "Used", "Room", "Deals", "Frank $"]);
  assert.deepEqual(t.rows[0], ["2026", "$257", "$3", "23", "$280.4"]);
});

test("ledgerViews: Contracts and Seasons, then the stage's pool and Picks; another team's ledger has Players and Seasons", () => {
  assert.deepEqual(ledgerViews({ other: false, stage: "fa", pool: true, picks: true }).map((v) => v.label), ["Contracts", "Seasons", "Up for Bid", "Picks"]);
  assert.deepEqual(ledgerViews({ other: false, stage: "pre", pool: true, picks: false }).map((v) => v.label), ["Contracts", "Seasons", "Pool"]);
  assert.deepEqual(ledgerViews({ other: true, stage: "fa", pool: true, picks: true }).map((v) => v.label), ["Players", "Seasons"]);
});

const team = (id: string, name: string, room: number[], o: Partial<BoardTeam> = {}): BoardTeam => ({
  franchiseId: id, name, mine: false, seasons: room.map((r, i) => ({ season: 2026 + i, room: r, used: 260 - r, players: 20 - i, salaries: 100 - i * 10 })),
  contracts: [{ contractType: "standard" }], slotsOpen: 3, slotsTotal: 10, openSpots: 2, ...o,
});
const teams = [team("a", "Alpha", [3, 50, 90, 120], { mine: true }), team("b", "Bravo", [40, 4, 60, 100]), team("c", "Charlie", [40, 70, 80, 90])];

test("contractBoard: four seasons of room then Deals and Slots, the stage's column first; tight room reads red", () => {
  const b = contractBoard({ teams, seasons: [2026, 2027, 2028, 2029, 2030], stage: "in", maxYears: 3 });
  assert.deepEqual(b.cols.map((c) => c.label), ["2026", "2027", "2028", "2029", "Deals", "Slots"]);
  assert.equal(b.what, "Cap Room by Season");
  const a = b.rows.find((r) => r.id === "a")!;
  assert.equal(a.me, true);
  assert.deepEqual(a.cells.s0, { text: "$3", sort: 3, tone: "dn" });
  assert.deepEqual(a.cells.slots, { text: "3 of 10", sort: 3 });
  const dec = contractBoard({ teams, seasons: [2027, 2028, 2029, 2030], stage: "dec", maxYears: 3, extras: [decisionsLeftExtra([{ teamId: "b", count: 4 }])] });
  assert.equal(dec.cols[0].label, "Left");
  assert.equal(dec.rows.find((r) => r.id === "b")!.cells.left.text, "4");
  assert.equal(dec.rows.find((r) => r.id === "c")!.cells.left.text, "0");
});

test("contractBoard while years are set: Years Set first, the salaries committed for as many seasons as the longest deal", () => {
  const ts = [team("a", "Alpha", [10, 20, 30], { contracts: [{ contractType: "standard" }, { contractType: "unset" }] }), team("b", "Bravo", [10, 20, 30])];
  const b = contractBoard({ teams: ts, seasons: [2026, 2027, 2028, 2029], stage: "years", maxYears: 3 });
  assert.deepEqual(b.cols.map((c) => c.label), ["Years Set", "2026", "2027", "2028"]);
  assert.deepEqual(b.rows[0].cells.set, { text: "1 of 2", sort: 1, word: true });
  assert.deepEqual(b.rows[1].cells.set, { text: "Done", sort: 2, tone: "up", word: true });
  assert.equal(b.rows[0].cells.s1.text, "$90");
  assert.deepEqual(yearsSetCell([]), { text: "0 of 0", sort: 0, word: true });
});

test("sortBoard: biggest first, a second tap flips it, a missing figure sorts last, ties by name", () => {
  const b = contractBoard({ teams, seasons: [2026, 2027, 2028, 2029], stage: "in", maxYears: 3 });
  const first = boardSortOf(b, null);
  assert.deepEqual(first, { key: "s0", dir: "d" });
  assert.deepEqual(sortBoard(b.rows, first).map((r) => r.name), ["Bravo", "Charlie", "Alpha"], "40, 40 by name, then 3");
  const flip = nextBoardSort(first, "s0");
  assert.deepEqual(flip, { key: "s0", dir: "a" });
  assert.deepEqual(sortBoard(b.rows, flip).map((r) => r.name), ["Alpha", "Bravo", "Charlie"]);
  assert.deepEqual(nextBoardSort(flip, "s1"), { key: "s1", dir: "d" });
  assert.deepEqual(boardSortOf(b, { key: "gone", dir: "a" }), { key: "s0", dir: "d" }, "a column no longer on the board falls back");
  const rows = [{ id: "x", name: "X", me: false, cells: { k: { text: "-", sort: null } } }, { id: "y", name: "Y", me: false, cells: { k: { text: "1", sort: 1 } } }];
  assert.deepEqual(sortBoard(rows, { key: "k", dir: "d" }).map((r) => r.id), ["y", "x"]);
});

test("arbitrationExtra: your dollars on each other team, red while you still owe it; your own team a dash", () => {
  const x = arbitrationExtra([{ teamId: "b", owed: 0, players: [{ mine: 1 }, { mine: 1 }] }, { teamId: "c", owed: 1, players: [{ mine: 0 }] }]);
  assert.equal(x.col.label, "From You");
  assert.deepEqual(x.cell(teams[1]), { text: "$2", sort: 2, tone: null });
  assert.deepEqual(x.cell(teams[2]), { text: "$0", sort: 0, tone: "dn" });
  assert.deepEqual(x.cell(teams[0]), { text: "-", sort: null });
});

test("auctionExtras: lots won, then open spots", () => {
  const [won, spots] = auctionExtras([{ winner: { franchiseId: "b" } }, { winner: { franchiseId: "b" } }, { winner: null }]);
  assert.deepEqual([won.col.label, spots.col.label], ["Won", "Spots"]);
  assert.equal(won.cell(teams[1]).text, "2");
  assert.equal(won.cell(teams[2]).text, "0");
  assert.equal(spots.cell(teams[2]).text, "2");
});

test("arbitrationStepOf: the read's allocations through the arbitration owner's check", () => {
  const settings = { keepers: { contracts: { enabled: true, arbitration: { mode: "allocation", budgetPerTeam: 25, minPerTeam: 1, maxPerTeam: 3 } } } };
  const teams = [{ teamId: "b", players: [{ playerId: "b1", salary: 10, mine: 2 }, { playerId: "b2", salary: 5, mine: 1 }] }, { teamId: "c", players: [{ playerId: "c1", salary: 8, mine: 0 }] }];
  assert.deepEqual(arbitrationStepOf(settings, teams, "a", "b1"), { less: true, more: false, down: 1, up: 3 }, "team b is at its $3");
  assert.deepEqual(arbitrationStepOf(settings, teams, "a", "c1"), { less: false, more: true, down: 0, up: 1 });
  const open = { keepers: { contracts: { enabled: true, arbitration: { mode: "allocation", budgetPerTeam: 25, minPerTeam: 1, maxPerTeam: 0 } } } };
  assert.equal(arbitrationStepOf(open, teams, "a", "b1").more, true, "0 is no per-team limit");
  assert.equal(arbitrationTeamSum([{ mine: 1 }, { mine: null }, { mine: 2 }]), 3);
});

test("bidStep: a dollar at a time between the least bid and your top bid", () => {
  assert.deepEqual(bidStep(8, 1, 25), { salary: 8, less: true, more: true, down: 7, up: 9 });
  assert.deepEqual(bidStep(1, 1, 25), { salary: 1, less: false, more: true, down: 1, up: 2 });
  assert.deepEqual(bidStep(40, 1, 25), { salary: 25, less: true, more: false, down: 25, up: 25 });
  assert.deepEqual(bidStep(0, 3, 25), { salary: 3, less: false, more: true, down: 3, up: 3 });
});

test("row helpers: earned, counts, totals, top and ending deals, dead money, years words", () => {
  assert.equal(earnedText(26.24, 2026), "Earned $26.2 in 2026");
  assert.equal(earnedText(null, 2026), "");
  assert.equal(earnedText(4, null), "");
  assert.equal(countSub(23, "Player", 258), "23 Players · $258");
  assert.equal(countSub(1, "Deal"), "1 Deal");
  assert.equal(salaryTotal([{ salary: 5 }, { salary: null }, { salary: 2.5 }]), 7.5);
  assert.equal(unsetDealCount([{ contracts: [{ contractType: "unset" }, { contractType: "standard" }] }, { contracts: [{ contractType: "unset" }] }]), 2);
  const deals = [
    { salary: 5, yearsLeft: 1, contractType: "standard" }, { salary: 40, yearsLeft: 2, contractType: "standard" }, { salary: 9, yearsLeft: 0, contractType: "standard" },
    { salary: 7, yearsLeft: 1, contractType: "pickup" }, { salary: 3, yearsLeft: 1, contractType: "unset" },
  ];
  assert.deepEqual(topContracts(deals, 2).map((c) => c.salary), [40, 7]);
  assert.deepEqual(topContracts([...deals, { salary: 99, yearsLeft: 0, contractType: "unset" }], 1, true).map((c) => c.salary), [99]);
  assert.deepEqual(endingDeals(deals).map((c) => c.salary), [5, 3], "pickups and deals with no years left are not ending");
  assert.equal(deadMoneyLine([{ label: "Cut", name: "Nolan Arenado", bySeason: [4, 0] }, { label: "Retained", name: null, bySeason: [3] }, { label: "Cut", name: "X", bySeason: [0, 2] }]), "Cut: Nolan Arenado $4 · Retained: $3");
  assert.equal(yearChoiceLabel(1, false), "1 Year");
  assert.equal(yearChoiceLabel(1, true), "Float");
  assert.equal(yearChoiceLabel(3, true), "3 Years");
  assert.equal(pickedYearsText(null), "Years Not Set");
  assert.equal(pickedYearsText(1), "Floating");
  assert.equal(pickedYearsText(2), "2 Years");
});

test("yearsSetOpened: your whole list, or another team's top by salary with how far it has got", () => {
  const list = [{ salary: 10, contractType: "standard" }, { salary: 30, contractType: "unset" }, { salary: 20, contractType: "standard" }];
  assert.deepEqual(yearsSetOpened(list, true, 2), { what: "Your 3 Players · 2 Set", rows: [list[1], list[2], list[0]] });
  assert.equal(yearsSetOpened(list, false, 2).what, "Top 2 by Salary · 2 of 3 Set");
  assert.equal(yearsSetOpened([{ salary: 1, contractType: "standard" }], false, 8).what, "Top 1 by Salary · Done");
});
