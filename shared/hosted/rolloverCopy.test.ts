import { test } from "node:test";
import assert from "node:assert/strict";
import { rolloverDuesField, rolloverAwardsLine, rolloverButton, rolloverConfirmPrompt, rolloverDoneLines, rolloverEarlyLine, rolloverLeavingLine, rolloverPicksLine, rolloverSummary, type RolloverLinesInput } from "./rolloverCopy";

const P: RolloverLinesInput = {
  season: 2026, nextSeason: 2027, archiveOn: true, autoRollover: false, released: 0, kept: 4, keeperLeague: false, keeperRaisePct: 0,
  rosterRule: "keep_all", pickSeasons: [2027, 2028, 2029], pickRounds: 4, calendarNext: { openingDay: "2027-03-25" },
  awards: { championName: "Big Sticks", playoffChampion: true, runnerUpName: "Barrel Kings", mostPointsName: null },
};

test("the panel's paragraph, as the website printed it", () => {
  assert.equal(rolloverSummary(P), "Big Sticks won the playoffs. Rolling over archives the standings, releases 0 players, puts 2027 to 2029 picks on the board, moves every calendar date a year, and opens 2027.");
  assert.equal(rolloverSummary({ ...P, awards: null, released: 1, pickSeasons: [2027], archiveOn: false, autoRollover: true }),
    "Rolling over archives the standings, releases 1 player, puts 2027 picks on the board, moves every calendar date a year, and opens 2027. Rolling over is not switched on for this league yet; nothing changes until it is. Roll Over Automatically is on: the league rolls over on its Rollover to Next Season date unless you do it first.");
});

test("awards, rosters, picks and the confirm lines", () => {
  assert.equal(rolloverAwardsLine(P.awards), "Champion Big Sticks, runner-up Barrel Kings.");
  assert.equal(rolloverAwardsLine(null), "Champion none.");
  assert.equal(rolloverLeavingLine(P), "Nobody. Every roster carries over.");
  assert.equal(rolloverLeavingLine({ ...P, rosterRule: "release_all", released: 1 }), "Everyone: 1 rostered player becomes a free agent. A redraft league starts each season with empty rosters, so the 2027 draft uses the full player pool.");
  assert.match(rolloverLeavingLine({ ...P, keeperLeague: true, keeperRaisePct: 10 }), /Settings > Offseason > Keepers\)\. 4 flagged now; the 10% raise comes at the keeper cut\.$/);
  assert.equal(rolloverPicksLine(P), "Picks: 2027, 2028, 2029 at 4 rounds. Calendar dates move one year.");
  assert.equal(rolloverPicksLine({ ...P, calendarNext: null }), "Picks: 2027, 2028, 2029 at 4 rounds. Calendar resets to the defaults for the new year.");
  assert.equal(rolloverEarlyLine("The season is not over."), "The season is not over. Undo Rollover can put it back for 48 hours; after that, restore the Before Rollover backup.");
  assert.equal(rolloverConfirmPrompt("Sunday League"), 'Type "Sunday League" to roll over anyway');
  assert.equal(rolloverButton(2027, true), "Roll over to 2027 anyway");
  assert.deepEqual(rolloverDuesField(2027, false), { label: "Dues per Team for 2027", hint: "0 = no dues. You collect and mark teams paid on the Dues box." });
  assert.deepEqual(rolloverDoneLines({ nextSeason: 2027, released: 3, picksCreated: 36, duesOpened: 12, warnings: ["x"] }), { title: "Welcome to 2027", line: "3 released, 36 picks added, dues open for 12 teams. 1 step did not finish." });
});
