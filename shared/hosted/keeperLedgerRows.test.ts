import { test } from "node:test";
import assert from "node:assert/strict";
import { activeRowFor, holdersOf, ledgerOfRows, normalizeLedgerEntry, orphanedRows, pastKeptTotal, type LedgerRow } from "./keeperLedgerRows";
import { keeperFixProblem, keeperRecordFields, keeperRecordLine, overrideEntry, priceFieldOf } from "./keeperRecords";
import type { LedgerEntry } from "./keeperCost";

const E = (kept: number, keptTotal: number, at: string, extra: Partial<LedgerEntry> = {}): LedgerEntry => ({ via: "draft", round: 5, season: 2026, kept, keptTotal, lockedRound: null, at, source: "draft", ...extra });
const row = (id: string, franchiseId: string | null, playerId: string, entry: LedgerEntry, active = true): LedgerRow => ({ id, franchiseId, playerId, entry, active, leftAt: active ? null : entry.at });

test("activeRowFor: the team's own row, the one row that followed a trade, never another team's held copy", () => {
  const rows = [row("1", "A", "p", E(1, 1, "2026-04-01T00:00:00Z")), row("2", "B", "q", E(0, 0, "2026-04-01T00:00:00Z")), row("3", "C", "q", E(2, 2, "2026-04-01T00:00:00Z"))];
  assert.equal(activeRowFor(rows, "p", "A")?.id, "1");
  assert.equal(activeRowFor(rows, "p", "Z")?.id, "1", "traded from A to Z: the entry follows him");
  const holders = holdersOf([{ playerId: "q", franchiseId: "B" }, { playerId: "q", franchiseId: "D" }]);
  assert.equal(activeRowFor(rows, "q", "D", holders)?.id, "3", "C traded its copy to D; B still holds its own");
  assert.equal(activeRowFor(rows, "q", "D", holdersOf([{ playerId: "q", franchiseId: "B" }, { playerId: "q", franchiseId: "C" }, { playerId: "q", franchiseId: "D" }])), null);
  assert.equal(activeRowFor(rows, "nobody", "A"), null);
});

test("pastKeptTotal: the newest row carries the seasons in all; a Copies league counts this team's rows", () => {
  const rows = [row("1", "A", "p", E(2, 2, "2025-03-01T00:00:00Z"), false), row("2", "B", "p", E(1, 3, "2026-03-01T00:00:00Z"), false), row("3", "C", "p", E(0, 1, "2026-05-01T00:00:00Z"))];
  assert.equal(pastKeptTotal(rows, "p", "D", false), 1, "the newest row, whatever team");
  assert.equal(pastKeptTotal(rows, "p", "A", true), 2, "per copy: team A's own history");
  assert.equal(pastKeptTotal(rows, "x", "A", false), 0);
});

test("orphanedRows and ledgerOfRows", () => {
  const rows = [row("1", "A", "p", E(1, 1, "2026-04-01T00:00:00Z")), row("2", "A", "gone", E(0, 0, "2026-04-01T00:00:00Z")), row("3", "B", "old", E(0, 0, "2026-04-01T00:00:00Z"), false)];
  assert.deepEqual(orphanedRows(rows, holdersOf([{ playerId: "p", franchiseId: "B" }])), ["2"], "p was traded to B and reads row 1; nobody holds gone");
  assert.deepEqual(Object.keys(ledgerOfRows(rows)).sort(), ["gone", "p"]);
});

test("normalizeLedgerEntry fills what an older entry lacks", () => {
  const e = normalizeLedgerEntry({ seasons: 2 }, 2027, "2027-01-01T00:00:00.000Z");
  assert.deepEqual(e, { via: "import", round: null, season: 2027, kept: 0, keptTotal: 0, lockedRound: null, at: "2027-01-01T00:00:00.000Z", source: "import", price: null, lockedPrice: null });
  assert.deepEqual(normalizeLedgerEntry(E(1, 0, "2026-04-01T00:00:00Z", { price: 12 }), 2027, "x").keptTotal, 1, "in all is never fewer than in a row");
});

test("Fix Keeper Records rules: fields, checks, the entry written, the line", () => {
  assert.deepEqual(keeperRecordFields({ keepers: { count: 2, costType: "salary" } }), { round: false, price: true, priceNote: null });
  assert.deepEqual(keeperRecordFields({ keepers: { count: 2, costType: "salary", salaryCap: { enabled: true, amount: 260 } } }), { round: false, price: false, priceNote: "This league's salaries are set on the Cap Sheet." });
  assert.deepEqual(keeperRecordFields({ keepers: { count: 2, cost: { model: "draft_round" } } }), { round: true, price: false, priceNote: null });
  const sal = keeperRecordFields({ keepers: { count: 2, costType: "salary" } });
  assert.equal(keeperFixProblem({ round: null, kept: 1, price: 12.5 }, sal), null);
  assert.match(keeperFixProblem({ round: 0, kept: 1 }, sal)!, /round must be 1 to 60/);
  assert.match(keeperFixProblem({ round: null, kept: 2, keptTotal: 1 }, sal)!, /cannot be fewer/);
  assert.match(keeperFixProblem({ round: null, kept: 0, price: 5 }, keeperRecordFields({ keepers: { count: 2 } }))!, /do not cost a price/);
  const prev = E(1, 3, "2026-04-01T00:00:00Z", { price: 20, lockedRound: 4 });
  assert.deepEqual(overrideEntry(prev, { round: 6, kept: 2 }, 2027, "now"), { via: "draft", round: 6, season: 2026, kept: 2, keptTotal: 3, lockedRound: null, at: "now", source: "commissioner", price: 20 });
  assert.equal(overrideEntry(prev, { round: 6, kept: 2, price: null }, 2027, "now").price, undefined, "null clears the price");
  const locked = E(1, 1, "2026-04-01T00:00:00Z", { price: 20, lockedPrice: 22 });
  assert.equal(priceFieldOf(locked), "locked");
  assert.deepEqual([overrideEntry(locked, { round: null, kept: 1, price: 25 }, 2027, "now").price, overrideEntry(locked, { round: null, kept: 1, price: 25 }, 2027, "now").lockedPrice], [20, 25]);
  assert.equal(keeperRecordLine({ round: 5, kept: 1, keptTotal: 2, price: 12.5, priceField: "paid" }, { round: true, price: true, priceNote: null }), "Round 5 · Kept 1 Season in a Row, 2 in All · Price Paid $12.50");
});
