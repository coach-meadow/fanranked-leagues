/** The season rail's My Team grid and Queue stat line (draft room overhaul, Nov 1 2026). Pure, exact assertions. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { baseballLineup, rosterEligibility } from "@shared/mockDraft/roster";
import type { PoolPlayer } from "@shared/mockDraft/types";
import { queueStatLine, slotCells, slotRows } from "./railTabs";
import { roomStatColumns, type LedgerBook } from "@shared/mockDraft/statsTable";

const pl = (id: string, name: string, positions: string[]): PoolPlayer =>
  ({ id, name, position: positions[0], positions, team: "NYY", bye: null, adp: null, adpStdev: null, consensusRank: null, marketRank: null });
// The boards' league: 23 starting seats and 4 on the bench.
const SLOTS = { C: 1, "1B": 1, "2B": 1, "3B": 1, SS: 1, MI: 1, CI: 1, OF: 5, UTIL: 1, SP: 7, RP: 3, BN: 4 };
const ORDER = Object.entries(SLOTS).map(([slot, total]) => ({ slot, total }));

const cellsFor = (roster: PoolPlayer[]) => slotCells(baseballLineup(rosterEligibility(roster), SLOTS), roster, ORDER);
const text = (cells: ReturnType<typeof cellsFor>) => cells.map((c) => `${c.slot} ${c.kind === "player" ? c.player.name : c.text}`);

test("an empty roster: one cell per slot, Empty or 0 of N", () => {
  assert.deepEqual(text(cellsFor([])), [
    "C Empty", "1B Empty", "2B Empty", "3B Empty", "SS Empty", "MI Empty", "CI Empty",
    "OF 0 of 5", "UTIL Empty", "SP 0 of 7", "RP 0 of 3", "BN 0 of 4",
  ]);
});

test("seated players fill their slot; a slot with several seats lists each, then the seats still open", () => {
  const roster = [pl("a", "Cal Raleigh", ["C"]), pl("b", "Jackson Holliday", ["2B"]), pl("c", "Bobby Witt Jr.", ["SS"]), pl("d", "Juan Soto", ["OF"]), pl("e", "Kyle Tucker", ["OF"])];
  assert.deepEqual(text(cellsFor(roster)), [
    "C Cal Raleigh", "1B Empty", "2B Jackson Holliday", "3B Empty", "SS Bobby Witt Jr.", "MI Empty", "CI Empty",
    "OF Juan Soto", "OF Kyle Tucker", "OF 2 of 5", "UTIL Empty", "SP 0 of 7", "RP 0 of 3", "BN 0 of 4",
  ]);
  // Unique keys, so React keeps each cell.
  const keys = cellsFor(roster).map((c) => c.key);
  assert.equal(new Set(keys).size, keys.length);
});

test("a full slot shows no open cell; the bench takes whoever has no starting seat", () => {
  const cs = [pl("c1", "Catcher One", ["C"]), pl("c2", "Catcher Two", ["C"]), pl("c3", "Catcher Three", ["C"])];
  const cells = cellsFor(cs);
  const at = (slot: string) => cells.filter((c) => c.slot === slot && c.kind === "player").map((c) => (c.kind === "player" ? c.player.id : ""));
  // Two start (C and UTIL, by the matching's choice); the third sits on the bench.
  assert.equal(at("C").length, 1);
  assert.equal(at("UTIL").length, 1);
  assert.equal(at("BN").length, 1);
  assert.deepEqual([...at("C"), ...at("UTIL"), ...at("BN")].sort(), ["c1", "c2", "c3"]);
  const t = text(cells);
  assert.ok(t.includes("BN 1 of 4"), "the bench's open seats");
  assert.ok(!t.includes("C Empty") && !t.includes("UTIL Empty"), "a full slot has no open cell");
});

test("slot order follows the meter's order; a lineup slot it does not name trails; an unseatable slot still shows", () => {
  const lineup = baseballLineup([], { UTIL: 1, C: 1, BN: 1 });
  assert.deepEqual(slotCells(lineup, [], [{ slot: "C", total: 1 }, { slot: "BN", total: 1 }]).map((c) => c.slot), ["C", "BN", "UTIL"]);
  // A key the roster owner has no seat for: the meter still counts its seats, so the grid shows them open.
  const odd = slotCells(baseballLineup([], { C: 1, IF: 2, BN: 1 }), [], [{ slot: "C", total: 1 }, { slot: "IF", total: 2 }, { slot: "BN", total: 1 }]);
  assert.deepEqual(odd.map((c) => `${c.slot} ${c.kind === "open" ? c.text : ""}`), ["C Empty", "IF 0 of 2", "BN Empty"]);
});

test("DH seats fill like UTIL: an extra bat takes the DH first, then UTIL, then the bench; a pitcher never sits at DH", () => {
  const slots = { C: 1, OF: 1, DH: 1, UTIL: 1, SP: 1, BN: 2 };
  const order = Object.entries(slots).map(([slot, total]) => ({ slot, total }));
  const cells = (roster: PoolPlayer[]) => slotCells(baseballLineup(rosterEligibility(roster), slots), roster, order);
  /** Who sits in each slot (names sorted; which of two OF the matching starts where is its own choice). */
  const seated = (roster: PoolPlayer[]) => {
    const out: Record<string, string[]> = {};
    for (const c of cells(roster)) if (c.kind === "player") (out[c.slot] ??= []).push(c.player.name);
    for (const k of Object.keys(out)) out[k].sort();
    return out;
  };
  assert.deepEqual(text(cells([])), ["C Empty", "OF Empty", "DH Empty", "UTIL Empty", "SP Empty", "BN 0 of 2"]);
  const soto = pl("a", "Juan Soto", ["OF"]);
  const ohtani = pl("b", "Shohei Ohtani DH", ["DH"]);
  const tucker = pl("c", "Kyle Tucker", ["OF"]);
  const raleigh = pl("d", "Cal Raleigh", ["C"]);
  const judge = pl("g", "Aaron Judge", ["OF"]);
  // A DH-only record takes the DH; the grid no longer shows it open.
  assert.deepEqual(text(cells([soto, ohtani])), ["C Empty", "OF Juan Soto", "DH Shohei Ohtani DH", "UTIL Empty", "SP Empty", "BN 0 of 2"]);
  // A second outfielder: one starts in the OF, the other at DH (any hitter), UTIL stays open.
  const two = seated([soto, tucker]);
  assert.equal(two.OF.length, 1);
  assert.equal(two.DH.length, 1);
  assert.deepEqual([...two.OF, ...two.DH].sort(), ["Juan Soto", "Kyle Tucker"]);
  assert.equal(two.UTIL, undefined, "the DH fills before UTIL");
  // Five bats: C, OF, DH and UTIL start four of them, the fifth goes to the bench; the DH-only record never plays OF.
  const five = seated([soto, tucker, ohtani, raleigh, judge]);
  assert.deepEqual(five.C, ["Cal Raleigh"]);
  for (const k of ["OF", "DH", "UTIL", "BN"]) assert.equal(five[k]?.length, 1, k);
  assert.ok(!five.OF.includes("Shohei Ohtani DH"));
  assert.ok(text(cells([soto, tucker, ohtani, raleigh, judge])).includes("BN 1 of 2"));
  // A second pitcher sits on the bench, never at DH or UTIL.
  assert.deepEqual(text(cells([pl("e", "Tarik Skubal", ["SP"]), pl("f", "Chris Sale", ["SP"])])),
    ["C Empty", "OF Empty", "DH Empty", "UTIL Empty", "SP Tarik Skubal", "BN Chris Sale", "BN 1 of 2"]);
});

test("queue stat line: HR and the first rate for a hitter, K and the first rate for a pitcher", () => {
  const cols = roomStatColumns(null); // the standard 5x5
  const book: LedgerBook = new Map([
    ["h", { hitter: { AB: 500, H: 137, HR: 25, R: 94, RBI: 81, SB: 9 } }],
    ["p", { pitcher: { OUTS: 540, K_P: 205, ER: 66, H_P: 150, BB_P: 48, W: 12, SV: 0 } }],
  ]);
  assert.equal(queueStatLine(cols, book, pl("h", "Roman Anthony", ["OF"])), "25 HR · .274");
  assert.equal(queueStatLine(cols, book, pl("p", "Tarik Skubal", ["SP"])), "205 K · 3.30");
  assert.equal(queueStatLine(cols, book, pl("x", "Nobody", ["OF"])), null, "no line, no text");
});

test("queue stat line: a league that scores no HR leads with its first count", () => {
  const cols = roomStatColumns({ format: "roto", categories: ["R", "RBI", "OBP", "W", "ERA"] });
  const book: LedgerBook = new Map([["h", { hitter: { AB: 500, H: 140, BB: 60, HBP: 5, SF: 5, R: 90, RBI: 80 } }]]);
  assert.equal(queueStatLine(cols, book, pl("h", "Hitter", ["1B"])), "90 R · .360");
});

test("the phone's lineup: one line per seat, seated players first in pick order, then the open seats", () => {
  const players = [{ id: "a", name: "A" }, { id: "b", name: "B" }] as PoolPlayer[];
  const seats = [{ slot: "OF", player: 1 }, { slot: "OF", player: 0 }, { slot: "OF", player: -1 }, { slot: "C", player: -1 }];
  const rows = slotRows(seats, players, [{ slot: "C", total: 1 }, { slot: "OF", total: 3 }, { slot: "BN", total: 2 }]);
  assert.deepEqual(rows.map((r) => [r.slot, r.player?.id ?? null]), [["C", null], ["OF", "a"], ["OF", "b"], ["OF", null], ["BN", null], ["BN", null]]);
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length, "every line has its own key");
});
