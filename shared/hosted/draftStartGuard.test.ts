/**
 * The keeper confirm's words. Starting a keeper league's draft
 * before its cut has run releases every player not marked as a keeper; the confirm has to say so with the numbers.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { declaredLine, keeperCutRefusal, keeperCutTeams, keeperCutWarning, releasedAtCut, type KeeperCutAtStart } from "./draftStartGuard";

/** 12 teams hold 359 players, nobody has declared, the late rule keeps nobody. */
const MP: KeeperCutAtStart = { season: 2027, teams: 12, declared: 0, rostered: 359, marked: 0, lateFill: false, deadline: "2027-03-01", deadlinePassed: false };

test("Start Now before anyone declares: the numbers, the cut, and that it cannot be undone", () => {
  const w = keeperCutWarning(MP, "start");
  assert.equal(w.title, "Lock Keepers and Start?");
  assert.equal(w.body, "Starting the draft locks keepers for 2027. 0 of 12 teams have declared keepers. 359 players who are not marked as keepers are released to the draft board, and the 12 teams that have not declared keep nobody.");
  assert.equal(w.note, "Once the draft starts, the keeper cut cannot be undone from the Keepers page. The keeper deadline is Mon, Mar 1, 2027.");
  assert.equal(w.go, "Lock Keepers and Start");
  assert.equal(w.keep, "Not Yet");
});

test("some teams declared: the released count is the unmarked players, and one open team reads in the singular", () => {
  const w = keeperCutWarning({ ...MP, declared: 11, marked: 33, deadlinePassed: true }, "run");
  assert.match(w.body, /^Running the draft locks keepers for 2027\. 11 of 12 teams have declared keepers\. 326 players who are not marked as keepers are released to the draft board, and the 1 team that has not declared keeps nobody\.$/);
  assert.equal(w.note, "Once the draft starts, the keeper cut cannot be undone from the Keepers page.", "a deadline already past is not named");
  assert.equal(w.go, "Lock Keepers and Run");
  assert.equal(keeperCutWarning({ ...MP, declared: 12, marked: 36 }, "offline").body, "The first result you enter starts the draft and locks keepers for 2027. 12 of 12 teams have declared keepers. 323 players who are not marked as keepers are released to the draft board.");
  assert.equal(keeperCutWarning(MP, "offline").go, "Lock Keepers and Enter");
});

test("a league whose late rule fills keepers does not promise a released count it cannot know", () => {
  const w = keeperCutWarning({ ...MP, declared: 2, lateFill: true }, "start");
  assert.match(w.body, /The league's late rule picks keepers for the 10 teams that have not declared, and every player not kept is released to the draft board\.$/);
  assert.doesNotMatch(w.body, /359|keep nobody/);
});

test("a start time on or before the keeper deadline asks its own question", () => {
  const w = keeperCutWarning(MP, "schedule");
  assert.equal(w.title, "Start Before the Keeper Deadline?");
  assert.match(w.body, /^This start time is on or before the keeper deadline \(Mon, Mar 1, 2027\)\. Keepers lock when the draft starts/);
  assert.equal(w.go, "Schedule Anyway");
  assert.equal(w.keep, "Change the Time");
});

test("the app's confirm (Dec 5 2026): the released count the words use, and each team as the cut would find it", () => {
  assert.equal(releasedAtCut({ ...MP, marked: 33 }), 326);
  assert.equal(releasedAtCut({ ...MP, lateFill: true }), null, "the late rule fills keepers, so the count is not known ahead");
  const rows = [
    { franchiseId: "a", name: "Zeta", rostered: 30, keepers: 3, declared: true },
    { franchiseId: "b", name: "Alpha", rostered: 29, keepers: 0, declared: false },
    { franchiseId: "c", name: "Empty", rostered: 0, keepers: 0, declared: false },
    { franchiseId: "d", name: "Beta", rostered: 28, keepers: 3, declared: true },
  ];
  assert.deepEqual(keeperCutTeams(rows, false).map((t) => [t.name, t.released]), [["Alpha", 29], ["Beta", 25], ["Zeta", 27]], "undeclared first, then by name; a team with no players is left out");
  assert.deepEqual(keeperCutTeams(rows, true).map((t) => [t.name, t.released]), [["Alpha", null], ["Beta", 25], ["Zeta", 27]], "the late rule picks the undeclared team's keepers");
});
