/** The League tab's Trade Block sort (tradeBlockSort.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { nextBlockSort, sortBlockRows } from "./tradeBlockSort";

const row = (id: string, fid: string, dollars: number | null, wants = "") => ({ id, fid, wants, note: "", p: { name: id, dollars } });
const rows = [row("b", "t2", 30, "SP"), row("a", "t1", 12), row("d", "t1", 8, "OF"), row("c", "t2", null)];
const name = (id: string) => ({ t1: "Zed", t2: "Ace" })[id] ?? id;
const ids = (key: string, dir: "asc" | "desc") => sortBlockRows(rows, { key, dir }, name).map((r) => r.id).join("");

test("sorts by team name, player, wants and dollars, a blank last either way", () => {
  assert.equal(ids("team", "asc"), "bcad", "each team's players stay best first");
  assert.equal(ids("team", "desc"), "adbc");
  assert.equal(ids("player", "asc"), "abcd");
  assert.equal(ids("dollars", "asc"), "dabc");
  assert.equal(ids("dollars", "desc"), "badc");
  assert.equal(ids("wants", "desc"), "bdac");
});

test("a second tap turns the column around; a new column starts the way it reads", () => {
  assert.deepEqual(nextBlockSort({ key: "dollars", dir: "desc" }, "team"), { key: "team", dir: "asc" });
  assert.deepEqual(nextBlockSort({ key: "team", dir: "asc" }, "team"), { key: "team", dir: "desc" });
  assert.deepEqual(nextBlockSort({ key: "team", dir: "asc" }, "dollars"), { key: "dollars", dir: "desc" });
});
