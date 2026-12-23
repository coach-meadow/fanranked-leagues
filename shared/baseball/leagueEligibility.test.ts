import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PROFILES,
  STANDARD_LEAGUE_ELIGIBILITY,
  diffLeaguePositions,
  isStandardLeagueEligibility,
  leagueEligibilityChanges,
  leaguePositions,
  mlbGamesIn,
  profileFromLeagueRules,
  resolveEligibility,
  type EligibilityInput,
  type PositionGameRow,
} from "./positionEligibility";

const row = (season: number, position: PositionGameRow["position"], games: number, gamesStarted = games, level: PositionGameRow["level"] = "MLB", reliefAppearances?: number): PositionGameRow =>
  ({ season, level, position, games, gamesStarted, reliefAppearances: position === "P" ? reliefAppearances ?? games - gamesStarted : null });

const STD = STANDARD_LEAGUE_ELIGIBILITY;

/** Fixtures that cover every branch of the resolver (games, minors, pitchers, DH, two-way, fallbacks, overrides). */
const FIXTURES: EligibilityInput[] = [
  { season: 2027, games: [row(2026, "2B", 60), row(2026, "SS", 35), row(2026, "3B", 22), row(2026, "1B", 9), row(2027, "1B", 10)] },
  { season: 2027, games: [row(2026, "C", 121, 119), row(2026, "DH", 38)] },
  { season: 2027, games: [row(2026, "DH", 140)] },
  { season: 2027, games: [row(2026, "LF", 9, 5), row(2026, "CF", 8, 3), row(2026, "RF", 7, 4)] },
  { season: 2027, games: [row(2026, "SS", 80, 80, "AA"), row(2026, "2B", 25, 25, "AAA"), row(2026, "2B", 4)] },
  { season: 2027, games: [row(2026, "P", 30, 4, "MLB", 26)] },
  { season: 2027, games: [row(2026, "P", 32, 32)] },
  { season: 2027, games: [row(2025, "P", 30, 30), row(2026, "P", 3, 3)] },
  { season: 2027, games: [row(2026, "DH", 120), row(2026, "P", 14, 14)], side: "hitter" },
  { season: 2027, games: [row(2026, "DH", 120), row(2026, "P", 14, 14)], side: "pitcher" },
  { season: 2027, games: [], mlbPrimaryPosition: "P" },
  { season: 2027, games: [], manual: ["3B", "1B"] },
  { season: 2027, games: [row(2026, "1B", 150)], override: ["1B", "3B"] },
];

test("Fantasy Baseball Leagues Standard as league rules is the standard profile, so a Standard league can read players.positions", () => {
  const p = profileFromLeagueRules(STD);
  for (const k of ["hitterPrior", "hitterCurrent", "sp", "rp", "dhIsPosition", "priorIncludesMinors", "keepPrimary", "minorsGames"] as const) assert.deepEqual(p[k], PROFILES.standard[k], k);
  assert.equal(isStandardLeagueEligibility(STD), true);
  assert.deepEqual(STD, { hitterPrior: 20, hitterCurrent: 10, spPrior: 5, spCurrent: 3, rpPrior: 8, rpCurrent: 5, countMinors: true, dhNeedsGames: false, primaryOnly: false });
  // players.positions = the standard profile's list (applyPositionEligibility), so the short-circuit is identical.
  for (const input of FIXTURES) assert.deepEqual(leaguePositions(input, STD), resolveEligibility(input, "standard").positions, JSON.stringify(input));
});

test("league rules: each number moves the engine, and 0 turns a season off", () => {
  const util = { season: 2027, games: [row(2026, "2B", 60), row(2026, "SS", 12), row(2027, "3B", 6)] };
  assert.deepEqual(leaguePositions(util, STD), ["2B"]);
  assert.deepEqual(leaguePositions(util, { ...STD, hitterPrior: 10 }), ["2B", "SS"]);
  assert.deepEqual(leaguePositions(util, { ...STD, hitterCurrent: 5 }), ["2B", "3B"]);
  // Last season off: the 60 games at 2B no longer earn it, so most games last season is the fallback.
  assert.deepEqual(leaguePositions(util, { ...STD, hitterPrior: 0, hitterCurrent: 0 }), ["2B"]);

  const swing = { season: 2027, games: [row(2026, "P", 30, 6, "MLB", 24)] };
  assert.deepEqual(leaguePositions(swing, STD), ["RP", "SP"]);
  assert.deepEqual(leaguePositions(swing, { ...STD, spPrior: 0 }), ["RP"]);
  assert.deepEqual(leaguePositions(swing, { ...STD, rpPrior: 0 }), ["SP"]);
  assert.deepEqual(leaguePositions(swing, { ...STD, spPrior: 8 }), ["RP"]);
});

test("league rules: minor-league games and DH", () => {
  const prospect = { season: 2027, games: [row(2026, "SS", 80, 80, "AA"), row(2026, "2B", 25, 25, "AAA"), row(2026, "2B", 4)] };
  assert.deepEqual(leaguePositions(prospect, STD), ["SS", "2B"]);
  // Minors off: only the MLB line counts, 4 games at 2B is under 20, so most MLB games last season.
  assert.deepEqual(leaguePositions(prospect, { ...STD, countMinors: false }), ["2B"]);

  const raleigh = { season: 2027, games: [row(2026, "C", 121, 119), row(2026, "DH", 38)] };
  assert.deepEqual(leaguePositions(raleigh, STD), ["C"]);
  assert.deepEqual(leaguePositions(raleigh, { ...STD, dhNeedsGames: true }), ["C", "DH"]);
});

test("leagueEligibilityChanges counts each setting that differs from Standard", () => {
  assert.deepEqual(leagueEligibilityChanges(STD), []);
  assert.deepEqual(leagueEligibilityChanges({ ...STD, hitterPrior: 10, dhNeedsGames: true }), ["hitterPrior", "dhNeedsGames"]);
  assert.equal(isStandardLeagueEligibility({ ...STD, countMinors: false }), false);
});

test("diffLeaguePositions: gains, losses, pitcher flag, most MLB games first", () => {
  const d = diffLeaguePositions([
    { name: "Same Guy", team: "SEA", everywhere: ["SS"], inLeague: ["SS"], mlbGames: 150 },
    { name: "Gainer", team: "NYY", everywhere: ["2B"], inLeague: ["2B", "SS"], mlbGames: 90 },
    { name: "Loser", team: "LAD", everywhere: ["SP", "RP"], inLeague: ["RP"], mlbGames: 30 },
    { name: "Both", team: "BOS", everywhere: ["1B", "3B"], inLeague: ["1B", "OF"], mlbGames: 140 },
    { name: "Order Only", team: "CHC", everywhere: ["2B", "SS"], inLeague: ["SS", "2B"], mlbGames: 160 },
  ]);
  assert.equal(d.total, 5);
  assert.equal(d.changed, 3);
  assert.equal(d.gain, 2);
  assert.equal(d.loss, 2);
  assert.deepEqual(d.rows.map((r) => r.name), ["Both", "Gainer", "Loser"]);
  assert.deepEqual(d.rows[0].gains, ["OF"]); assert.deepEqual(d.rows[0].losses, ["3B"]);
  assert.equal(d.rows[2].pitcher, true); assert.equal(d.rows[1].pitcher, false);
});

test("mlbGamesIn sums one season's MLB lines only", () => {
  const games = [row(2026, "1B", 100), row(2026, "DH", 20), row(2026, "SS", 40, 40, "AAA"), row(2025, "1B", 150)];
  assert.equal(mlbGamesIn(games, 2026), 120);
  assert.equal(mlbGamesIn(games, 2025), 150);
});
