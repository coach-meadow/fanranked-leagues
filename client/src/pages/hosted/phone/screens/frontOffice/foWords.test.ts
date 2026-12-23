/** The hosted phone Front Office's wording (spec blocks fo-dynasty, fo-keeper, fo-books, auction, arbitration), on the
 *  shapes today's reads send. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { arbitrationTerm, auctionTiles, booksSortWord, closesWords, dateLine, dealText, dynastyLine, lotBidLine, seasonsLine } from "./foWords";

test("dateLine: the Front Office's first date as one line, the label in sentence case", () => {
  assert.equal(dateLine({ label: "Trade Deadline", day: "Sat, Aug 15", away: "36 days" }), "Trade deadline Sat, Aug 15 · 36 days");
  assert.equal(dateLine({ label: "Keeper Deadline", day: "Sun, Mar 1", away: null }), "Keeper deadline Sun, Mar 1");
  assert.equal(dateLine(null), null);
});

test("dynastyLine: the best player and the youngest roster from the page's tiles", () => {
  const tiles = [
    { key: "now", value: "$2,775", sub: "427 players on 10 teams" },
    { key: "age", value: "26.1", sub: "Youngest: Cutter Club, 25.1" },
    { key: "best", value: "$179", sub: "Pete Crow-Armstrong, Rally Boys" },
  ];
  assert.equal(dynastyLine(tiles, 7), "Most valuable: Pete Crow-Armstrong, Rally Boys, $179 over seven years. Youngest roster: Cutter Club, 25.1.");
  assert.equal(dynastyLine(tiles.slice(0, 1), 7), null);
  assert.equal(dynastyLine([tiles[2]], 5), "Most valuable: Pete Crow-Armstrong, Rally Boys, $179 over five years.");
});

test("seasonsLine: three seasons under a team's name", () => {
  assert.equal(seasonsLine([2027, 2028, 2029, 2030], [384.2, 236, 220.4, 199], (n) => `$${Math.round(n ?? 0)}`), "'27 $384 · '28 $236 · '29 $220");
});

test("dealText: Final Year in the season shown when it is the deal's last", () => {
  assert.equal(dealText({ term: "2 Years, 2025 to 2026", finalSeason: 2026 }, 2026), "Final Year, 2026");
  assert.equal(dealText({ term: "3 Years, 2025 to 2027", finalSeason: 2027 }, 2026), "3 Years, 2025 to 2027");
  assert.equal(dealText({ term: "3 Years, 2025 to 2027", finalSeason: 2027 }, 2027), "Final Year, 2027");
});

test("arbitrationTerm: Final Year when the term ends in the season being raised", () => {
  assert.equal(arbitrationTerm("1 Year, 2027", 2027), "Final Year, 2027");
  assert.equal(arbitrationTerm("3 Years, 2025 to 2027", 2027), "Final Year, 2027");
  assert.equal(arbitrationTerm("3 Years, 2026 to 2028", 2027), "3 Years, 2026 to 2028");
  assert.equal(arbitrationTerm("3 Years, 2025 to 2027", null), "3 Years, 2025 to 2027");
  assert.equal(arbitrationTerm(null, 2027), null);
});

test("booksSortWord: what the League Books are sorted by", () => {
  assert.equal(booksSortWord("room", "Frank $"), "cap room");
  assert.equal(booksSortWord("pay", "Frank $"), "payroll");
  assert.equal(booksSortWord("val", "Frank $"), "Frank $");
  assert.equal(booksSortWord("net", "Frank $"), "Frank $ less salary");
});

test("lotBidLine and closesWords: a lot's detail line", () => {
  assert.equal(lotBidLine({ salary: 8, years: 1 }), "1 Year at $8");
  assert.equal(lotBidLine({ salary: 12, years: 3 }), "3 Years at $12");
  assert.equal(closesWords("2 hr 28 min left"), "Closes in 2h 28m");
  assert.equal(closesWords("5 hours left"), "Closes in 5 hours");
  assert.equal(closesWords("40 min left"), "Closes in 40m");
  assert.equal(closesWords("Bidding closed"), "Bidding closed");
  assert.equal(closesWords(null), null);
});

test("auctionTiles: the day counted from the auction's opening (blindAuctionDay), the last nomination, the lots", () => {
  assert.deepEqual(auctionTiles({ from: "2026-12-01", to: "2027-03-24" }, "2026-12-06", 10), [
    { value: "Day 6", label: "Opened Dec 1" },
    { value: "Mar 24", label: "Last Nomination" },
    { value: "10", label: "Up for Bid" },
  ]);
  assert.deepEqual(auctionTiles(null, "2026-12-06", 3), [{ value: "3", label: "Up for Bid" }]);
});
