/**
 * The season league room's "2027 $" column on the website (statsTable.ts roomDollarBook, Dec 12 2026): the league's own
 * dollars (the league card's value) where GET /api/hosted/drafts/:id/league-dollars answers a season, else the values
 * call's dollars and season, as before.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { dollarColumnLabel, fmtDollars, roomDollarBook } from "./statsTable";

const PROJ = { season: 2027, dollars: new Map([["simpson", 17.6], ["miller", 23.6], ["nofrank", 2.1]]) };

test("the league's dollars replace the values call's, a player the league lacks prints '-'", () => {
  const book = roomDollarBook(PROJ, { season: 2027, dollars: { simpson: 4.7, miller: 16.1 } }, false);
  assert.equal(dollarColumnLabel(book.season), "2027 $");
  assert.deepEqual(["simpson", "miller", "nofrank"].map((id) => fmtDollars(book.byId.get(id))), ["$4.7", "$16.1", "-"]);
});

test("no league read (unavailable pricing, a mock, a failed read) keeps the values call's dollars and label", () => {
  for (const league of [null, undefined, { season: null, dollars: {} }]) {
    const book = roomDollarBook(PROJ, league, false);
    assert.equal(book.season, 2027);
    assert.equal(book.byId, PROJ.dollars);
  }
});

test("while the league read is out the column waits, empty, rather than flash the standard figures", () => {
  const book = roomDollarBook(PROJ, undefined, true);
  assert.equal(book.byId.size, 0);
  assert.equal(book.season, 2027);
});
