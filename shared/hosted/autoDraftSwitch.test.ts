/**
 * Who may switch a team's Auto-Draft (draftMath.ts autoDraftSwitchTarget, Dec 4 2026): the one rule the website's
 * switch and the app's (its write and its draft read's canSetAutoDraft) ask.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { autoDraftSwitchTarget } from "./draftMath";

const TEAMS = ["t1", "t2", "t3"];
const manager = { mineId: "t1", ownedIds: ["t1"], isCommissioner: false, teamIds: TEAMS };
const commish = { mineId: null, ownedIds: [], isCommissioner: true, teamIds: TEAMS };

test("no team named: the caller's acting team, or no_team for a caller without one", () => {
  assert.deepEqual(autoDraftSwitchTarget(manager, undefined), { franchiseId: "t1", forOther: false });
  assert.deepEqual(autoDraftSwitchTarget(manager, ""), { franchiseId: "t1", forOther: false }, "an empty name is no name, as the website reads it");
  assert.deepEqual(autoDraftSwitchTarget(commish, null), { refused: "no_team" });
});

test("a manager names his own teams, never another's", () => {
  const two = { ...manager, ownedIds: ["t1", "t3"] };
  assert.deepEqual(autoDraftSwitchTarget(two, "t3"), { franchiseId: "t3", forOther: false });
  assert.deepEqual(autoDraftSwitchTarget(manager, "t2"), { refused: "commissioner_only" });
  assert.deepEqual(autoDraftSwitchTarget(manager, "elsewhere"), { refused: "commissioner_only" }, "the commissioner check comes before the league check");
});

test("the commissioner (a co-commissioner too) names any team in the league; a team elsewhere is not found", () => {
  assert.deepEqual(autoDraftSwitchTarget(commish, "t2"), { franchiseId: "t2", forOther: true });
  assert.deepEqual(autoDraftSwitchTarget(commish, "elsewhere"), { refused: "team_not_found" });
  const playing = { ...commish, mineId: "t3", ownedIds: ["t3"] };
  assert.deepEqual(autoDraftSwitchTarget(playing, "t3"), { franchiseId: "t3", forOther: false }, "his own team is his own switch");
  assert.deepEqual(autoDraftSwitchTarget(playing, "t1"), { franchiseId: "t1", forOther: true });
});
