import { test } from "node:test";
import assert from "node:assert/strict";
import { toCsv } from "./csv";

test("a text cell that would run as a spreadsheet formula gets a leading apostrophe", () => {
  const csv = toCsv(["Name"], [['=HYPERLINK("http://x","y")'], ["@SUM(A1)"], ["-cmd|' /C calc'!A0"], ["+A1"]]);
  assert.equal(
    csv,
    ["Name", `"'=HYPERLINK(""http://x"",""y"")"`, "'@SUM(A1)", "'-cmd|' /C calc'!A0", "'+A1"].join("\r\n"),
  );
});

test("numbers and plain numeric text are left alone", () => {
  assert.equal(toCsv(["A", "B", "C", "D"], [[-3.5, "-3.5", "+12%", "Mike"]]), "A,B,C,D\r\n-3.5,-3.5,+12%,Mike");
});
