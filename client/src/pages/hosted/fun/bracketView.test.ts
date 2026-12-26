import { test } from "node:test";
import assert from "node:assert/strict";
import { bracketIntro } from "./bracketView";

const day = (iso: string) => iso;
const base = { rounds: [], config: { teams: 4, weeksPerRound: 1 }, startsOn: "2027-09-06", regularOpen: 0 };

test("the bracket intro says the league's Playoff Tie-Breakers, not always the higher seed", () => {
  assert.match(bracketIntro(base, day)!, /Ties advance the higher seed\./);
  const line = bracketIntro({ ...base, tiebreakers: ["points_for"], format: "h2h_points" }, day)!;
  assert.match(line, /Ties go to points scored, then the higher seed\./);
  assert.doesNotMatch(line, /Ties advance the higher seed/);
});
