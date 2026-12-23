/** The commissioner bar's words, the lineup picker's teams and the team Set a Team's Lineup opens on (Round 2 Option A). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { lineupBarTitle, lineupOpeningTeam, lineupPickerTeams, toolBarTitle } from "./commishBar";
import { possessive } from "../words";

const words = (t: { before: string; bold: string; after: string }) => `${t.before}[${t.bold}]${t.after}`;

test("the lineup bar names the team as drawn, a name ending in s taking the bare apostrophe", () => {
  assert.equal(words(lineupBarTitle("Bronx Bombers")), "Setting the [Bronx Bombers'] Lineup as Commissioner");
  assert.equal(words(lineupBarTitle("Lake Effect")), "Setting the [Lake Effect's] Lineup as Commissioner");
});

test("a team named The Something takes no second the", () => {
  assert.equal(words(lineupBarTitle("The Soto Show")), "Setting [The Soto Show's] Lineup as Commissioner");
  assert.equal(words(lineupBarTitle("Theo's Nine")), "Setting the [Theo's Nine's] Lineup as Commissioner");
});

test("every other page the list opens says the row's name, opened from Commissioner Tools", () => {
  assert.equal(words(toolBarTitle("Schedule")), "[Schedule], opened from Commissioner Tools");
});

test("possessive is the one rule the bar and the win lines share", () => {
  assert.equal(possessive("Diamond Kings"), "Diamond Kings'");
  assert.equal(possessive("BOSS"), "BOSS'");
  assert.equal(possessive("Coach Carter"), "Coach Carter's");
});

const TEAMS = [{ id: "a", name: "Alpha" }, { id: "b", name: "Bravo" }, { id: "c", name: "Charlie" }, { id: "d", name: "Delta" }];

test("the picker lists the standings order with each record, then teams the standings do not list yet", () => {
  const out = lineupPickerTeams(TEAMS, [{ franchiseId: "c", record: "5-1" }, { franchiseId: "a", record: "3-3" }, { franchiseId: "zz", record: "9-9" }, { franchiseId: "c", record: "5-1" }]);
  assert.deepEqual(out, [
    { id: "c", name: "Charlie", record: "5-1" }, { id: "a", name: "Alpha", record: "3-3" },
    { id: "b", name: "Bravo", record: null }, { id: "d", name: "Delta", record: null },
  ]);
});

test("the lineup opens on the team the link names, else the top of the picker", () => {
  const teams = lineupPickerTeams(TEAMS, [{ franchiseId: "c", record: "5-1" }]);
  assert.equal(lineupOpeningTeam(teams, "b"), "b");
  assert.equal(lineupOpeningTeam(teams, null), "c");
  assert.equal(lineupOpeningTeam(teams, "gone"), "c", "a team no longer in the league opens the top one");
  assert.equal(lineupOpeningTeam([], null), null);
});
