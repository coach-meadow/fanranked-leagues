import { test } from "node:test";
import assert from "node:assert/strict";
import { csvCell, toCsv, flattenRecord, tabulate, exportFilename, isExportDataset } from "./csv";

test("csv cells quote only when needed and rows end with CRLF", () => {
  assert.equal(csvCell("plain"), "plain");
  assert.equal(csvCell('say "hi", now'), '"say ""hi"", now"');
  assert.equal(csvCell(null), ""); assert.equal(csvCell(true), "true"); assert.equal(csvCell(3.5), "3.5");
  assert.equal(toCsv(["a", "b"], [[1, "x,y"], [null, "z"]]), 'a,b\r\n1,"x,y"\r\n,z\r\n');
});

test("a cell a spreadsheet would run as a formula reads as text (team names and notes are typed by members)", () => {
  assert.equal(csvCell('=HYPERLINK("https://x.example","Win")'), `"'=HYPERLINK(""https://x.example"",""Win"")"`);
  assert.equal(csvCell("+SUM(A1)"), "'+SUM(A1)");
  assert.equal(csvCell("@cmd"), "'@cmd");
  assert.equal(csvCell("-2+3"), "'-2+3");
  // Numbers, negative ones included, stay numbers.
  assert.equal(csvCell(-4), "-4");
  assert.equal(csvCell("-4.5"), "-4.5");
  assert.equal(csvCell("A-Team"), "A-Team");
});

test("flatten and tabulate keep first-seen column order and dotted nesting", () => {
  const f = flattenRecord({ team: "Alpha", record: { w: 3, l: 1, pct: 0.75 }, cats: ["HR", "SB"], when: new Date("2027-06-01T00:00:00Z"), detail: [{ a: 1 }] });
  assert.equal(f["record.w"], 3); assert.equal(f.cats, "HR/SB"); assert.equal(f.when, "2027-06-01T00:00:00.000Z"); assert.equal(f.detail, '[{"a":1}]');
  const t = tabulate([{ team: "Alpha", w: 3 }, { team: "Beta", w: 1, note: "late" }], ["team"]);
  assert.deepEqual(t.columns, ["team", "w", "note"]);
  assert.deepEqual(t.rows, [["Alpha", 3, undefined], ["Beta", 1, "late"]]);
  assert.equal(exportFilename("The Long Haul!", "standings", 2027), "the-long-haul-2027-standings.csv");
  assert.equal(isExportDataset("rosters"), true); assert.equal(isExportDataset("users"), false);
});
