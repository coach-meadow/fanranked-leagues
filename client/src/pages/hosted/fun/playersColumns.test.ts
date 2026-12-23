import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultColumns, visibleColumns, pickableColumns, pickedColumns, gutterLabel, boardStatColumns } from "./playersColumns";

const HIT = ["R", "H", "2B", "HR", "RBI", "SB", "AVG", "OBP", "SLG"];
const PIT = ["W", "L", "SV", "K_P", "HLD", "ERA", "WHIP", "K9", "QS"];

test("each slot starts with the four numbers a manager checks first, trimmed to the league's categories", () => {
  assert.deepEqual(defaultColumns("H", HIT), ["R", "HR", "RBI", "AVG"]);
  assert.deepEqual(defaultColumns("P", PIT), ["W", "K_P", "ERA", "WHIP"]);
  assert.deepEqual(defaultColumns("H", ["OPS", "SB", "R"]), ["R"]);
  assert.deepEqual(defaultColumns("H", ["OPS", "TB", "CS", "E", "PA"]), ["OPS", "TB", "CS", "E"]);
});

test("a stored pick wins, unknown columns are dropped, an empty pick falls back to the default", () => {
  assert.deepEqual(visibleColumns("H", HIT, ["SB", "OBP", "XYZ", "G", "next"]), ["SB", "OBP", "G", "next"]);
  assert.deepEqual(visibleColumns("H", HIT, ["XYZ"]), ["R", "HR", "RBI", "AVG"]);
  assert.deepEqual(visibleColumns("P", PIT, null), ["W", "K_P", "ERA", "WHIP"]);
});

test("the sheet offers every category plus games and next game, and the gutter reads in words", () => {
  const p = pickableColumns(["K_P", "ERA"]);
  assert.deepEqual(p.map((x) => x.label), ["K", "ERA", "G (Games)", "Next Game"]);
  assert.equal(gutterLabel(true), "Claim");
  assert.equal(gutterLabel(false), "Add");
});

test("pickedColumns: the stored pick among those offered, topped up from the first four, never more than four", () => {
  const offered = ["staff", "dynasty", "redraft", "HR", "AVG", "RBI"];
  assert.deepEqual(pickedColumns(offered, ["staff", "dynasty", "HR", "AVG"], null), ["staff", "dynasty", "HR", "AVG"]);
  assert.deepEqual(pickedColumns(offered, ["staff", "dynasty", "HR", "AVG"], ["redraft", "RBI"]), ["redraft", "RBI", "staff", "dynasty"]);
  assert.deepEqual(pickedColumns(offered, ["staff", "dynasty"], ["gone"]), ["staff", "dynasty"], "a pick this view does not offer drops out");
  assert.deepEqual(pickedColumns(offered, ["staff"], ["HR", "AVG", "RBI", "redraft", "dynasty"]), ["HR", "AVG", "RBI", "redraft"]);
});

// Dave Thomas Memorial League: IP is one of its pitching categories, and every Pitchers click stacked one
// more IP head on the board, because the IP lead and the IP category shared a column key.
const DTML_H = ["R", "HR", "RBI", "SB", "OBP", "SLG", "KPCT", "R_RBI"];
const DTML_P = ["IP", "W", "K_P", "NSVH", "ERA", "WHIP", "BB9", "OAVG"];
const keysOf = (c: ReturnType<typeof boardStatColumns>) => [c.lead.key, ...c.stats];

test("the desktop board's stat columns: the lead, then each category once; the lead's IP never repeats", () => {
  const p = boardStatColumns(DTML_P, "P");
  assert.deepEqual(p.lead, { key: "lead", sortKey: "IP", label: "IP" });
  assert.deepEqual(p.stats, ["W", "K_P", "NSVH", "ERA", "WHIP", "BB9", "OAVG"]);
  const h = boardStatColumns(DTML_H, "H");
  assert.deepEqual(h.lead, { key: "lead", sortKey: "AB", label: "H/AB" });
  assert.deepEqual(h.stats, ["R", "HR", "RBI", "SB", "OBP", "SLG", "KPCT", "R_RBI"]);
  for (const c of [p, h]) assert.equal(new Set(keysOf(c)).size, keysOf(c).length, "no two columns share a key");
});

test("switching Hitters and Pitchers back and forth gives the same columns every time", () => {
  const first = { H: keysOf(boardStatColumns(DTML_H, "H")), P: keysOf(boardStatColumns(DTML_P, "P")) };
  for (let i = 0; i < 6; i++) {
    const slot = i % 2 ? "H" : "P";
    // The board keeps the last page on screen while the next loads: the old side's categories under the new slot.
    const stale = keysOf(boardStatColumns(slot === "P" ? DTML_H : DTML_P, slot));
    assert.equal(new Set(stale).size, stale.length);
    assert.deepEqual(keysOf(boardStatColumns(slot === "P" ? DTML_P : DTML_H, slot)), first[slot]);
  }
  assert.equal(first.P.filter((k) => k === "IP").length, 0, "innings show in the lead only");
});

test("in the Minors pool the lead shows a prospect's level, so a league's IP category keeps its column; points lead the stats", () => {
  const m = boardStatColumns(DTML_P, "P", { minors: true });
  assert.equal(m.lead.label, "Lvl"); assert.equal(m.stats[0], "IP");
  assert.deepEqual(boardStatColumns(["HR", "PTS", "R"], "H", { points: true }).stats, ["PTS", "R", "HR"]);
  assert.deepEqual(boardStatColumns(["HR", "HR", "R"], "H").stats, ["R", "HR"], "a repeated category shows once");
});
