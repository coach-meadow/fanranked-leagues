import { test } from "node:test";
import assert from "node:assert/strict";
import { nextLeagueNumber, leagueNumberOf, LEAGUE_NUMBER_RE } from "./leagueNumber";

test("nextLeagueNumber: YY + five-digit counter starting at 00001 per year", () => {
  assert.equal(nextLeagueNumber(2026, null), 2600001);
  assert.equal(nextLeagueNumber(2026, 2600001), 2600002);
  assert.equal(nextLeagueNumber(2026, 2600042), 2600043);
  // A different year's max does not carry over.
  assert.equal(nextLeagueNumber(2027, 2600042), 2700001);
  assert.throws(() => nextLeagueNumber(2026, 2699999), /exhausted/);
});

test("leagueNumberOf reads settings, ignores junk", () => {
  assert.equal(leagueNumberOf({ settings: { leagueNumber: 2600001 } }), 2600001);
  assert.equal(leagueNumberOf({ settings: { leagueNumber: "2600002" } }), 2600002);
  assert.equal(leagueNumberOf({ settings: {} }), null);
  assert.equal(leagueNumberOf(null), null);
  assert.ok(LEAGUE_NUMBER_RE.test("2600001"));
  assert.ok(!LEAGUE_NUMBER_RE.test("39962dc4-59ba-411a-942b-c287f8cb6c5a"));
});
