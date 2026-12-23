import test from "node:test";
import assert from "node:assert/strict";
import { roundName, playoffRoundName, placementModeOf, bracketOptions, effectiveSideOptions, withSideOption, sideOptionChanges, sideWon, sideOutcome, scoreText, playoffRoundOneStart, playoffDatesNote, type SideOptions } from "./bracket";

test("round names follow the rounds left for the field", () => {
  assert.equal(roundName(1, 4), "Semifinals");
  assert.equal(roundName(2, 4), "Championship");
  assert.equal(roundName(1, 2), "Championship");
  assert.equal(roundName(1, 6), "Quarterfinals");
  assert.equal(roundName(1, 8), "Quarterfinals");
  assert.equal(roundName(1, 16), "Round 1");
  assert.equal(roundName(4, 16), "Championship");
});

test("the winning side reads from categories or points", () => {
  const cats = { kind: "h2h_categories", wins: 9, losses: 7, ties: 2 };
  assert.equal(sideWon(cats, "a"), true);
  assert.equal(sideWon(cats, "b"), false);
  const pts = { kind: "h2h_points", a: 101.5, b: 120, winner: "b" };
  assert.equal(sideWon(pts, "b"), true);
  assert.equal(sideWon(null, "a"), false);
  assert.equal(sideWon({ kind: "bye" }, "a"), false);
});

test("scores print from each side's point of view", () => {
  const cats = { kind: "h2h_categories", wins: 9, losses: 7, ties: 2 };
  assert.equal(scoreText(cats, "a"), "9-7-2");
  assert.equal(scoreText(cats, "b"), "7-9-2");
  assert.equal(scoreText({ kind: "h2h_points", a: 101.5, b: 120, winner: "b" }, "b"), "120.0");
  assert.equal(scoreText(null, "a"), "");
});

test("each side's outcome reads win, loss or tie", () => {
  const cats = { kind: "h2h_categories", wins: 7, losses: 2, ties: 1 };
  assert.equal(sideOutcome(cats, "a"), "win");
  assert.equal(sideOutcome(cats, "b"), "loss");
  const even = { kind: "h2h_categories", wins: 4, losses: 4, ties: 2 };
  assert.equal(sideOutcome(even, "a"), "tie");
  assert.equal(sideOutcome(even, "b"), "tie");
  assert.equal(sideOutcome({ kind: "h2h_points", a: 101.5, b: 120, winner: "b" }, "a"), "loss");
  assert.equal(sideOutcome({ kind: "h2h_points", a: 100, b: 100, winner: "tie" }, "b"), "tie");
  assert.equal(sideOutcome({ kind: "bye" }, "a"), null);
  assert.equal(sideOutcome(null, "a"), null);
});

test("the season plan names a first round with byes Round 1", () => {
  assert.equal(playoffRoundName(1, 6), "Round 1");
  assert.equal(playoffRoundName(1, 12), "Round 1");
  assert.equal(playoffRoundName(1, 8), "Quarterfinals");
  assert.equal(playoffRoundName(2, 6), "Semifinals");
  assert.equal(playoffRoundName(3, 8), "Championship");
});

test("the stored placement mode: third and all as saved, an old true as third, anything else none", () => {
  assert.equal(placementModeOf({ placement: "third" }), "third");
  assert.equal(placementModeOf({ placement: "all" }), "all");
  assert.equal(placementModeOf({ placement: true }), "third");
  assert.equal(placementModeOf({ placement: "every" }), "none");
  assert.equal(placementModeOf(null), "none");
});

test("bracketOptions: which side options can change anything for a bracket size", () => {
  const two = bracketOptions(2);
  assert.deepEqual([two.reseed, two.consolation, two.placements], [false, false, ["none"]]);
  assert.deepEqual(bracketOptions(3).placements, ["none"]);
  const four = bracketOptions(4);
  assert.deepEqual([four.reseed, four.consolation, four.placements, four.consolationClash], [false, true, ["none", "third"], "third"]);
  const six = bracketOptions(6);
  assert.deepEqual([six.reseed, six.consolation, six.placements, six.consolationClash], [true, true, ["none", "third", "all"], "all"]);
  for (const n of [5, 9, 17]) assert.equal(bracketOptions(n).consolation, false, `${n} teams have one first-round loser`);
  for (const n of [7, 8, 10, 12, 16, 18]) assert.equal(bracketOptions(n).consolation, true, `${n} teams`);
  assert.equal(bracketOptions(6, { teamCount: 12 }).toiletBowl, true);
  assert.equal(bracketOptions(4, { teamCount: 4 }).toiletBowl, false);
  assert.equal(bracketOptions(4, { teamCount: 5 }).toiletBowl, false);
  assert.equal(bracketOptions(4).toiletBowl, true, "no team count, not checked");
  assert.equal(bracketOptions(6, { divisions: 0 }).divisionWinnersFirst, false);
  assert.equal(bracketOptions(6, { divisions: 2 }).divisionWinnersFirst, true);
});

test("effectiveSideOptions: what the bracket plays; an option that cannot apply reads as standard", () => {
  const six = effectiveSideOptions({ teams: 6, consolation: true, placement: "all" });
  assert.deepEqual([six.consolation, six.placement], [false, "all"]);
  const fourCons = effectiveSideOptions({ teams: 4, consolation: true });
  assert.deepEqual([fourCons.consolation, fourCons.placement], [true, "none"]);
  const fourBoth = effectiveSideOptions({ teams: 4, consolation: true, placement: "third" });
  assert.deepEqual([fourBoth.consolation, fourBoth.placement], [false, "third"]);
  assert.equal(effectiveSideOptions({ teams: 4, placement: "all" }).placement, "third");
  const two = effectiveSideOptions({ teams: 2, reseed: false, consolation: true, placement: "third" });
  assert.deepEqual([two.reseed, two.consolation, two.placement], [true, false, "none"]);
  assert.equal(effectiveSideOptions({ teams: 4, toiletBowl: true }, { teamCount: 4 }).toiletBowl, false);
  assert.equal(effectiveSideOptions({ teams: 6, divisionWinnersFirst: true }, { divisions: 0 }).divisionWinnersFirst, false);
  assert.equal(effectiveSideOptions({ teams: 8, reseed: false }).reseed, false);
});

test("withSideOption: the consolation bracket and its clashing placement mode turn each other off", () => {
  const base: SideOptions = { reseed: true, consolation: false, divisionWinnersFirst: false, toiletBowl: false, placement: "all" };
  assert.equal(withSideOption(base, { consolation: true }, 8).placement, "third");
  assert.equal(withSideOption({ ...base, consolation: true, placement: "third" }, { placement: "all" }, 8).consolation, false);
  assert.equal(withSideOption({ ...base, placement: "third" }, { consolation: true }, 4).placement, "none");
  assert.equal(withSideOption({ ...base, consolation: true, placement: "none" }, { placement: "third" }, 4).consolation, false);
  const kept = withSideOption({ ...base, placement: "third" }, { consolation: true }, 8);
  assert.deepEqual([kept.consolation, kept.placement], [true, "third"], "from 5 teams up a third-place game and a consolation bracket both play");
});

test("a side option change under 6 teams leaves the league's hidden reseed alone", () => {
  // W005: reseed reads as standard (on) where a 4-team bracket hides it; a Toilet Bowl click must not save it.
  const sides = effectiveSideOptions({ teams: 4, reseed: false }, { teamCount: 12 });
  assert.equal(sides.reseed, true);
  const next = withSideOption(sides, { toiletBowl: true }, 4);
  assert.deepEqual(sideOptionChanges(sides, next), { toiletBowl: true });
  assert.deepEqual(sideOptionChanges(sides, withSideOption(sides, { placement: "third" }, 4)), { placement: "third" });
  assert.deepEqual(sideOptionChanges(sides, sides), {});
});

test("SP1: round 1 starts on Playoffs Start when it is later than the regular season's last day", () => {
  // A plan-less 2027 league: the weeks end Sun Aug 29, Playoffs Start is Wed Sep 1.
  assert.equal(playoffRoundOneStart("2027-08-29", "2027-09-01", "2027-09-01"), "2027-09-01", "the nightly job on Playoffs Start");
  assert.equal(playoffRoundOneStart("2027-08-29", "2027-09-01", "2027-08-31"), "2027-08-31", "the commissioner's Start the day before opens that day");
  assert.equal(playoffRoundOneStart("2027-08-29", "2027-08-30", "2027-09-02"), "2027-08-30", "a planned league keeps its plan's first playoff day");
  assert.equal(playoffRoundOneStart("2027-09-05", "2027-09-01", "2027-09-06"), "2027-09-06", "a regular season past Playoffs Start finishes first");
  assert.match(playoffDatesNote("2027-08-29", "2027-09-01")!, /Aug 30 to 31 has no matchup/);
  assert.match(playoffDatesNote("2027-08-29", "2027-08-31")!, /so Aug 30 has no matchup/);
  assert.match(playoffDatesNote("2027-09-05", "2027-09-01")!, /Playoff Round 1 starts Sep 6/);
  assert.equal(playoffDatesNote("2027-08-29", "2027-08-30"), null);
});
