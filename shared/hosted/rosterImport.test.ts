import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRosterImport, detectImportColumns, detectSeparator, parseDelimited, importSlotOf, importEscalatorOf, importContractTypeOf, importNameForms } from "./rosterImport";

test("roster import: Fantrax-style CSV with quoted commas and every column in its own order", () => {
  const text = [
    "Player,Pos,Team,MLB Team,Status,Salary,Years,Start,Contract Type,Raise,FAAB,Keeper Round",
    '"Witt Jr., Bobby",SS,Big Sticks,KC,Active,"$45,000",3,2027,standard,10%,85,1',
    '"Ohtani, Shohei","DH,SP",The Long Haul,LAD,IL,60,2,,rookie,+2,,',
    "Jackson Jobe,SP,BS,DET,MiLB,3,3,2027,rk,none,,4",
  ].join("\r\n");
  const p = parseRosterImport(text);
  assert.deepEqual(p.problems, []);
  assert.equal(p.columns.player, 0);
  assert.equal(p.columns.positions, 1);
  assert.equal(p.columns.team, 2, "a bare Team is the fantasy team");
  assert.equal(p.columns.mlbTeam, 3);
  assert.equal(p.columns.slot, 4);
  assert.equal(p.columns.salary, 5);
  assert.equal(p.columns.years, 6);
  assert.equal(p.columns.startSeason, 7);
  assert.equal(p.columns.contractType, 8);
  assert.equal(p.columns.escalator, 9);
  assert.equal(p.columns.faab, 10);
  assert.equal(p.columns.round, 11);
  assert.equal(p.rows.length, 3);
  const [witt, ohtani, jobe] = p.rows;
  assert.equal(witt.line, 2);
  assert.equal(witt.player, "Witt Jr., Bobby");
  assert.equal(witt.team, "Big Sticks");
  assert.deepEqual(witt.positions, ["SS"]);
  assert.equal(witt.mlbTeam, "KC");
  assert.equal(witt.slot, "bench");
  assert.equal(witt.salary, 45000);
  assert.equal(witt.years, 3);
  assert.equal(witt.startSeason, 2027);
  assert.equal(witt.contractType, "standard");
  assert.deepEqual(witt.escalator, { type: "percent", value: 10 });
  assert.equal(witt.faab, 85);
  assert.equal(witt.acquisitionRound, 1);
  assert.deepEqual(witt.problems, []);
  assert.deepEqual(ohtani.positions, ["DH", "SP"]);
  assert.equal(ohtani.slot, "il");
  assert.equal(ohtani.startSeason, null);
  assert.deepEqual(ohtani.escalator, { type: "fixed", value: 2 });
  assert.equal(ohtani.faab, null);
  assert.equal(ohtani.acquisitionRound, null);
  assert.equal(jobe.slot, "minors");
  assert.equal(jobe.contractType, "rookie");
  assert.deepEqual(jobe.escalator, { type: "none" });
  assert.equal(jobe.team, "BS");
});

test("roster import: TSV with a different header vocabulary lands on the same keys", () => {
  const text = "Franchise\tName\tElig\tTm\tSlot\tCost\tYrs\tSeason\n" +
    "Big Sticks\tBobby Witt Jr.\tSS/2B\tKC\tBN\t45\t3\t2027\n" +
    "The Long Haul\tJackson Jobe\tSP\tDET\tTaxi\t3\t3\t2027\n";
  assert.equal(detectSeparator(text), "\t");
  const p = parseRosterImport(text);
  assert.deepEqual(p.problems, []);
  assert.equal(p.columns.team, 0);
  assert.equal(p.columns.player, 1);
  assert.equal(p.columns.positions, 2);
  assert.equal(p.columns.mlbTeam, 3);
  assert.equal(p.columns.slot, 4);
  assert.equal(p.columns.salary, 5);
  assert.equal(p.columns.years, 6);
  assert.equal(p.columns.startSeason, 7);
  assert.equal(p.columns.contractType, null);
  assert.deepEqual(p.rows[0].positions, ["SS", "2B"]);
  assert.equal(p.rows[0].slot, "bench");
  assert.equal(p.rows[1].slot, "minors");
});

test("roster import: column overrides from the mapping UI win over detection, and one header serves one key", () => {
  const text = "Team,Player,Contract\nBig Sticks,Bobby Witt Jr.,45\n";
  const auto = parseRosterImport(text);
  assert.equal(auto.columns.salary, null, "Contract is too vague to read as a salary on its own");
  const p = parseRosterImport(text, { salary: 2 });
  assert.equal(p.columns.salary, 2);
  assert.equal(p.rows[0].salary, 45);
  const clash = parseRosterImport(text, { salary: 1 });
  assert.equal(clash.columns.player, 1);
  assert.equal(clash.columns.salary, null, "the player column keeps its header");
});

test("roster import: per-row problems and sheet-level problems", () => {
  const p = parseRosterImport("Team,Player,Salary,Years,Slot\nBig Sticks,,10,2,Active\n,Bobby Witt Jr.,abc,20,Space\n");
  assert.deepEqual(p.problems, []);
  assert.deepEqual(p.rows[0].problems, ["no player"]);
  assert.match(p.rows[1].problems.join("|"), /no team/);
  assert.match(p.rows[1].problems.join("|"), /salary "abc" is not a number/);
  assert.match(p.rows[1].problems.join("|"), /years must be 0 to 15/);
  assert.match(p.rows[1].problems.join("|"), /slot "Space"/);
  const none = parseRosterImport("Salary,Years\n10,2\n");
  assert.match(none.problems.join("|"), /No player column/);
  assert.match(none.problems.join("|"), /No team column/);
  assert.equal(parseRosterImport("").rows.length, 0);
  assert.equal(parseRosterImport("Team,Player\n").problems.some((x) => /no players/.test(x)), true);
});

test("roster import: cell readers", () => {
  assert.deepEqual(detectImportColumns(["Team", "Player", "MLB Team"]), { mlbTeam: 2, team: 0, player: 1, positions: null, slot: null, startSeason: null, contractType: null, years: null, escalator: null, faab: null, round: null, kept: null, salary: null });
  assert.equal(importSlotOf("Active"), "bench");
  assert.equal(importSlotOf("UTIL"), "bench");
  assert.equal(importSlotOf("1B"), "bench");
  assert.equal(importSlotOf("IR"), "il");
  assert.equal(importSlotOf("IL-60"), "il");
  assert.equal(importSlotOf("Injured"), "il");
  assert.equal(importSlotOf("MiLB"), "minors");
  assert.equal(importSlotOf("Minor Leagues"), "minors");
  assert.equal(importSlotOf("NA"), "minors");
  assert.equal(importSlotOf("Taxi Squad"), "minors");
  assert.equal(importSlotOf("Mars"), null);
  assert.equal(importSlotOf(""), null);
  assert.deepEqual(importEscalatorOf("league"), { type: "league" });
  assert.deepEqual(importEscalatorOf("5.5%"), { type: "percent", value: 5.5 });
  assert.deepEqual(importEscalatorOf("$3"), { type: "fixed", value: 3 });
  assert.deepEqual(importEscalatorOf("20/22/25"), { type: "table", salaries: [20, 22, 25] });
  assert.equal(importEscalatorOf("lots"), null);
  assert.equal(importContractTypeOf("Franchise Tag"), "franchise");
  assert.equal(importContractTypeOf("Vet"), "standard");
  assert.equal(importContractTypeOf("weird"), null);
  assert.deepEqual(importNameForms("Witt Jr., Bobby"), ["witt bobby", "bobby witt"]);
  assert.deepEqual(importNameForms("José Ramírez"), ["jose ramirez"]);
  assert.deepEqual(parseDelimited('a,"b,c"\n"d ""e""",f', ","), [["a", "b,c"], ['d "e"', "f"]]);
  assert.deepEqual(parseDelimited("﻿a;b\n1;2"), [["a", "b"], ["1", "2"]]);
});
