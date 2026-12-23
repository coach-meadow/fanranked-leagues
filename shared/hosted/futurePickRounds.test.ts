/**
 * Rounds of a league's future picks. A keep-3 league that
 * drafts 28 rounds every year got 5 rounds of future picks, worded as a rookie draft, and its Draft Picks card drew
 * empty columns for the seasons that have no picks yet.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { FUTURE_PICK_ROUNDS_DEFAULT, futurePickRounds, futurePickRoundsField, yearlyDraftIsFullDraft } from "./trades";
import { boardsWithPicks } from "./pickBoard";

const keeper = { kind: "dynasty", leagueType: "keeper", settings: { keepers: { count: 3 }, draft: { rounds: 28 }, trades: { pickSeasons: 3 } } };
const dynasty = { kind: "dynasty", leagueType: "dynasty", settings: { draft: { rounds: 30 } } };
const redraft = { kind: "dynasty", leagueType: "redraft", settings: { draft: { rounds: 23 } } };

test("a keeper or redraft league's future picks run its full draft's rounds; a dynasty league's stay a rookie draft's", () => {
  assert.equal(yearlyDraftIsFullDraft(keeper), true);
  assert.equal(futurePickRounds(keeper), 28);
  assert.equal(futurePickRounds(redraft), 23);
  assert.equal(yearlyDraftIsFullDraft(dynasty), false);
  assert.equal(futurePickRounds(dynasty), FUTURE_PICK_ROUNDS_DEFAULT);
  // A keeper league with no Draft Rounds stored falls back as before.
  assert.equal(futurePickRounds({ ...keeper, settings: { keepers: { count: 3 } } }), FUTURE_PICK_ROUNDS_DEFAULT);
});

test("a league's own rookie rounds still win: the setting first, then its last rookie draft", () => {
  assert.equal(futurePickRounds({ ...keeper, settings: { ...keeper.settings, draft: { rounds: 28, rookieRounds: 6 } } }), 6);
  assert.equal(futurePickRounds(keeper, 4), 4);
  assert.equal(futurePickRounds(dynasty, 7), 7);
  assert.equal(futurePickRounds(dynasty, null), FUTURE_PICK_ROUNDS_DEFAULT);
});

test("the Future Draft Picks tool names the draft the league holds", () => {
  assert.deepEqual(futurePickRoundsField(keeper), { label: "Draft Rounds", hint: "Rounds in each added season's draft." });
  assert.deepEqual(futurePickRoundsField(dynasty), { label: "Rookie Draft Rounds", hint: "Rounds in each added season's rookie draft." });
});

test("a season with no picks on the board is left off the picks card and the board's season list", () => {
  const boards = [{ season: 2027, cells: [{ round: 1 }] }, { season: 2028, cells: [] }, { season: 2029, cells: [] }];
  assert.deepEqual(boardsWithPicks(boards).map((b) => b.season), [2027]);
  assert.deepEqual(boardsWithPicks([]), []);
});
