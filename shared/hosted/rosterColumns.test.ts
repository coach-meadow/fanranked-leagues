import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validateRosterColumns, normalizeRosterColumns, visibleColumns, canEditColumn, coerceColumnValue, withColumnValue, valuesForPlayer,
  pruneColumnValues, columnValuesOf, columnExportKeys, formatColumnValue, nextColumnId, type RosterColumn,
} from "./rosterColumns";

const NOTES: RosterColumn = { id: "c1", label: "Notes", kind: "text", visibility: "league", managerEdit: true };
const BID: RosterColumn = { id: "c2", label: "Max Bid", kind: "number", visibility: "commissioner", managerEdit: false };
const SIGNED: RosterColumn = { id: "c3", label: "Signed", kind: "date", visibility: "league", managerEdit: false };

test("roster column validation: ids, labels, kinds, visibility, the manager flag", () => {
  assert.equal(validateRosterColumns([NOTES, BID, SIGNED]), null);
  assert.equal(validateRosterColumns(undefined), null);
  assert.match(validateRosterColumns({}) ?? "", /list/);
  assert.match(validateRosterColumns([{ ...NOTES, id: "x" }]) ?? "", /c1 to c99/);
  assert.match(validateRosterColumns([NOTES, NOTES]) ?? "", /twice/);
  assert.match(validateRosterColumns([{ ...NOTES, label: "" }]) ?? "", /label/);
  assert.match(validateRosterColumns([{ ...NOTES, label: "x".repeat(25) }]) ?? "", /24 characters/);
  assert.match(validateRosterColumns([{ ...NOTES, kind: "money" }]) ?? "", /text, number or date/);
  assert.match(validateRosterColumns([{ ...NOTES, visibility: "owners" }]) ?? "", /whole league/);
  assert.match(validateRosterColumns([{ ...NOTES, managerEdit: "yes" }]) ?? "", /on or off/);
  assert.match(validateRosterColumns(Array.from({ length: 9 }, (_, i) => ({ ...NOTES, id: `c${i + 1}` }))) ?? "", /up to 8/);
  assert.deepEqual(normalizeRosterColumns([{ id: "c4", label: " Tier ", kind: "text" }, { id: "bad", label: "x", kind: "text" }]), [{ id: "c4", label: "Tier", kind: "text", visibility: "league", managerEdit: false }]);
  assert.equal(nextColumnId([NOTES, SIGNED]), "c2");
});

test("who sees and edits: commissioner columns stay with the commissioner; managers edit flagged columns on their own players", () => {
  assert.deepEqual(visibleColumns([NOTES, BID, SIGNED], false).map((c) => c.id), ["c1", "c3"]);
  assert.deepEqual(visibleColumns([NOTES, BID, SIGNED], true).map((c) => c.id), ["c1", "c2", "c3"]);
  assert.equal(canEditColumn(NOTES, { isCommissioner: false, ownsPlayer: true }), true);
  assert.equal(canEditColumn(NOTES, { isCommissioner: false, ownsPlayer: false }), false);
  assert.equal(canEditColumn(SIGNED, { isCommissioner: false, ownsPlayer: true }), false);
  assert.equal(canEditColumn(BID, { isCommissioner: false, ownsPlayer: true }), false);
  assert.equal(canEditColumn(BID, { isCommissioner: true, ownsPlayer: false }), true);
});

test("values: numbers, real dates, capped text; empty clears", () => {
  assert.deepEqual(coerceColumnValue(BID, "1,250"), { value: 1250 });
  assert.match((coerceColumnValue(BID, "lots") as any).error, /takes a number/);
  assert.deepEqual(coerceColumnValue(SIGNED, "2027-03-01"), { value: "2027-03-01" });
  assert.match((coerceColumnValue(SIGNED, "2027-02-30") as any).error, /not a real date/);
  assert.match((coerceColumnValue(SIGNED, "3/1/27") as any).error, /YYYY-MM-DD/);
  assert.deepEqual(coerceColumnValue(NOTES, "  rebuild piece "), { value: "rebuild piece" });
  assert.match((coerceColumnValue(NOTES, "x".repeat(61)) as any).error, /60 characters/);
  assert.deepEqual(coerceColumnValue(NOTES, ""), { value: null });
  assert.equal(formatColumnValue(SIGNED, "2027-03-01"), "Mar 1, 2027");
  assert.equal(formatColumnValue(BID, 12), "12");
});

test("values are keyed by player, so they follow him; setting, clearing and pruning", () => {
  let v = withColumnValue({}, "soto", "c1", "keep");
  v = withColumnValue(v, "soto", "c2", 40);
  v = withColumnValue(v, "witt", "c1", "cornerstone");
  assert.deepEqual(valuesForPlayer(v, "soto", [NOTES]), { c1: "keep" }, "only the columns asked for");
  assert.deepEqual(valuesForPlayer(v, "soto", [NOTES, BID]), { c1: "keep", c2: 40 });
  v = withColumnValue(v, "witt", "c1", null);
  assert.equal(v.witt, undefined, "a player with no values drops out");
  assert.deepEqual(pruneColumnValues(v, [NOTES]), { soto: { c1: "keep" } });
  assert.deepEqual(columnValuesOf({ rosterColumnValues: v }), v);
  assert.deepEqual(columnValuesOf({ rosterColumnValues: [] }), {});
  assert.deepEqual(columnExportKeys([NOTES, { ...BID, label: "Team" }, { ...SIGNED, label: "Notes!" }], ["team"]), ["notes", "team_2", "notes_2"]);
});
