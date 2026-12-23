/**
 * One Position per Player (Best Ball 40 plan F6, Oct 15 2026): a league rule that gives each player the first
 * position last season's games earn him, fixed all season. This season's games never add or move it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  STANDARD_LEAGUE_ELIGIBILITY,
  isStandardLeagueEligibility,
  leagueEligibilityChanges,
  leaguePositions,
  resolveEligibility,
  profileFromLeagueRules,
  type EligibilityInput,
  type PositionGameRow,
} from "./positionEligibility";
import { resolveEligibilityRules, validateRules } from "../hosted/rules";

const row = (season: number, position: PositionGameRow["position"], games: number, gamesStarted = games, level: PositionGameRow["level"] = "MLB", reliefAppearances?: number): PositionGameRow =>
  ({ season, level, position, games, gamesStarted, reliefAppearances: position === "P" ? reliefAppearances ?? games - gamesStarted : null });
const STD = STANDARD_LEAGUE_ELIGIBILITY;
const ONE = { ...STD, primaryOnly: true };

test("the position stays put when this season's games would move it", () => {
  const openingDay = { season: 2027, games: [row(2026, "SS", 60), row(2026, "2B", 40)] };
  const july = { season: 2027, games: [...openingDay.games, row(2027, "2B", 45)] };
  assert.deepEqual(leaguePositions(openingDay, STD), ["SS", "2B"]);
  assert.deepEqual(leaguePositions(july, STD), ["2B", "SS"], "the two-season order flips");
  assert.deepEqual(leaguePositions(openingDay, ONE), ["SS"]);
  assert.deepEqual(leaguePositions(july, ONE), ["SS"]);
  // A position earned only this season is never added.
  assert.deepEqual(leaguePositions({ season: 2027, games: [row(2026, "1B", 140), row(2027, "3B", 30)] }, ONE), ["1B"]);
});

test("with no games this season it is the first position the league's rules give", () => {
  const fixtures: EligibilityInput[] = [
    { season: 2027, games: [row(2026, "C", 121, 119), row(2026, "DH", 38, 38)] },
    { season: 2027, games: [row(2026, "2B", 60, 50), row(2026, "SS", 35, 30), row(2026, "3B", 22, 18)] },
    { season: 2027, games: [row(2026, "P", 30, 6, "MLB", 24)] },
    { season: 2027, games: [row(2026, "SS", 80, 80, "AA"), row(2026, "2B", 30, 30, "AAA")] },
    { season: 2027, games: [row(2026, "DH", 120), row(2026, "1B", 25)] },
    { season: 2027, games: [], manual: ["OF", "1B"] },
  ];
  for (const input of fixtures) {
    const all = leaguePositions(input, STD);
    assert.deepEqual(leaguePositions(input, ONE), all.slice(0, 1), JSON.stringify(input));
  }
  assert.deepEqual(leaguePositions(fixtures[2], STD), ["RP", "SP"]);
  assert.deepEqual(leaguePositions(fixtures[2], ONE), ["RP"], "a swingman is the role he filled most");
});

test("rookies, overrides, two-way players and split outfield spots", () => {
  // A rookie whose only line is this season's: the feed, then the manual list (this season's games are ignored).
  assert.deepEqual(leaguePositions({ season: 2027, games: [row(2027, "CF", 60)], manual: ["OF"] }, ONE), ["OF"]);
  assert.deepEqual(resolveEligibility({ season: 2027, games: [row(2027, "CF", 60)], mlbPrimaryPosition: "SS" }, profileFromLeagueRules(ONE)).positions, ["SS"]);
  // A multi-position override keeps its first position.
  assert.deepEqual(leaguePositions({ season: 2027, games: [row(2026, "1B", 150)], override: ["3B", "1B"] }, ONE), ["3B"]);
  // Two separate Ohtanis: each record reads its own side's games and keeps one position.
  const ohtani = [row(2026, "DH", 150), row(2026, "P", 14, 14)];
  assert.deepEqual(leaguePositions({ season: 2027, games: ohtani, side: "hitter" }, ONE), ["DH"]);
  assert.deepEqual(leaguePositions({ season: 2027, games: ohtani, side: "pitcher" }, ONE), ["SP"]);
  // LF, CF and RF slots would add a second position, so the outfielder stays OF.
  const of = { season: 2027, games: [row(2026, "LF", 40), row(2026, "RF", 25)] };
  assert.deepEqual(leaguePositions(of, STD, { splitOutfield: true }), ["OF", "LF", "RF"]);
  assert.deepEqual(leaguePositions(of, ONE, { splitOutfield: true }), ["OF"]);
});

test("the rule as a league setting: off in Fantasy Baseball Leagues Standard, saved and checked like the other switches", () => {
  assert.equal(STD.primaryOnly, false);
  assert.equal(isStandardLeagueEligibility(ONE), false, "a league with it runs the engine, not the sitewide lists");
  assert.deepEqual(leagueEligibilityChanges(ONE), ["primaryOnly"]);
  assert.deepEqual(resolveEligibilityRules({ primaryOnly: true }), ONE);
  assert.equal(resolveEligibilityRules({ hitterPrior: 10 }).primaryOnly, false);
  assert.equal(validateRules({ eligibility: { primaryOnly: true } }), null);
  assert.match(validateRules({ eligibility: { primaryOnly: "yes" } }) ?? "", /primaryOnly must be boolean/);
});
