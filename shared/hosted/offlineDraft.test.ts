import { test } from "node:test";
import assert from "node:assert/strict";
import { parseOfflineRows, nameKey, OFFLINE_LINES_MAX, OFFLINE_TOO_MANY_LINES } from "./offlineDraft";

test("offline rows: player, optional team, bid and years; pick numbers and blank lines ignored", () => {
  const { rows, problems } = parseOfflineRows([
    "# startup draft",
    "Bobby Witt Jr.",
    "2. Shohei Ohtani, Big Sticks",
    "Aaron Judge\tThe Long Haul\t$41\t3",
    "12) Julio Rodriguez, Seattle Slew, 30",
    "",
    ", Team Only",
    "Elly De La Cruz, Team A, 5, 2, 9",
  ].join("\n"));
  assert.equal(rows.length, 5);
  assert.deepEqual(rows[0], { line: 2, player: "Bobby Witt Jr.", team: null, bid: null, years: null });
  assert.deepEqual(rows[1], { line: 3, player: "Shohei Ohtani", team: "Big Sticks", bid: null, years: null });
  assert.deepEqual(rows[2], { line: 4, player: "Aaron Judge", team: "The Long Haul", bid: 41, years: 3 });
  assert.deepEqual(rows[3], { line: 5, player: "Julio Rodriguez", team: "Seattle Slew", bid: 30, years: null });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /line 7: no player/);
  assert.match(problems[1], /line 8: too many numbers/);
  assert.equal(nameKey("Bobby Witt Jr."), "bobby witt");
  assert.equal(nameKey("José Ramírez"), "jose ramirez");
  assert.equal(nameKey("  Ronald Acuña Jr "), "ronald acuna");
});

test("offlineRowsFromPicks: the app's picks by id as rows; a snake pick's round and pick become its overall pick", async () => {
  const { offlineRowsFromPicks, offlineCheckLine } = await import("./offlineDraft");
  const snake = offlineRowsFromPicks([{ round: 1, pick: 2, franchiseId: "f2", playerId: "p1" }, { round: 2, pick: 1, playerId: "p2" }], { teams: 3, auction: false });
  assert.deepEqual(snake.problems, []);
  assert.deepEqual(snake.rows, [
    { line: 1, player: "p1", team: "f2", bid: null, years: null, pickNo: 2 },
    { line: 2, player: "p2", team: null, bid: null, years: null, pickNo: 4 },
  ]);
  assert.deepEqual(offlineRowsFromPicks([{ playerId: "p1" }], { teams: 3, auction: false }).rows, [{ line: 1, player: "p1", team: null, bid: null, years: null }]);
  assert.deepEqual(offlineRowsFromPicks([{ round: 1, pick: 1, playerId: "p1" }, { playerId: "p2" }], { teams: 3, auction: false }).problems, ["Send the round and pick on every pick, or on none."]);
  assert.deepEqual(offlineRowsFromPicks([{ round: 1, pick: 4, playerId: "p1" }], { teams: 3, auction: false }).problems, ["line 1: round 1 has 3 picks, not 4"]);
  // An auction's lots have no slot.
  assert.deepEqual(offlineRowsFromPicks([{ round: 1, pick: 1, franchiseId: "f1", playerId: "p1", price: 23, years: 2 }], { teams: 3, auction: true }).rows, [{ line: 1, player: "p1", team: "f1", bid: 23, years: 2 }]);
  assert.equal(offlineCheckLine({ dryRun: true, rows: 3, applied: 0 }), "3 picks ready.");
  assert.equal(offlineCheckLine({ dryRun: false, rows: 3, applied: 2 }), "2 picks entered.");
});

test("a paste is read for at most one line per pick of the largest draft", () => {
  assert.equal(OFFLINE_LINES_MAX, 64 * 40);
  const full = Array.from({ length: OFFLINE_LINES_MAX }, (_, i) => `Player ${i}`).join("\n");
  const ok = parseOfflineRows(`# header\n\n${full}`);
  assert.equal(ok.rows.length, OFFLINE_LINES_MAX, "comments and blank lines do not count");
  assert.deepEqual(ok.problems, []);
  const over = parseOfflineRows(`${full}\nOne Too Many\nAnd Another`);
  assert.equal(over.rows.length, OFFLINE_LINES_MAX);
  assert.deepEqual(over.problems, [OFFLINE_TOO_MANY_LINES], "said once, and nothing past the limit is read");
});
