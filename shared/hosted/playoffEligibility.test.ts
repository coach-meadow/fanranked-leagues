import { test } from "node:test";
import assert from "node:assert/strict";
import { bracketPlayed, finalStandingsLine, playoffsAllowed, playoffsProblem, PLAYOFFS_NOT_AVAILABLE } from "./playoffEligibility";

test("playoffsAllowed: head-to-head formats only; a missing format is read as head-to-head", () => {
  assert.equal(playoffsAllowed("h2h_categories"), true);
  assert.equal(playoffsAllowed("h2h_points"), true);
  assert.equal(playoffsAllowed("roto_5x5"), false);
  assert.equal(playoffsAllowed("points"), false);
  assert.equal(playoffsAllowed(undefined), true);
  assert.equal(playoffsAllowed(null), true);
  assert.equal(playoffsAllowed(""), true);
});

test("playoffsProblem: roto or points with playoff teams is the one refusal; 0 teams and head-to-head pass", () => {
  assert.equal(playoffsProblem({ scoring: { format: "roto_5x5" }, playoffs: { teams: 6 } }), PLAYOFFS_NOT_AVAILABLE);
  assert.equal(playoffsProblem({ scoring: { format: "points" }, playoffs: { teams: 2 } }), PLAYOFFS_NOT_AVAILABLE);
  assert.equal(playoffsProblem({ scoring: { format: "roto_5x5" }, playoffs: { teams: 0 } }), null);
  assert.equal(playoffsProblem({ scoring: { format: "roto_5x5" } }), null);
  assert.equal(playoffsProblem({ scoring: { format: "h2h_categories" }, playoffs: { teams: 6 } }), null);
  assert.equal(playoffsProblem({ scoring: { format: "h2h_points" }, playoffs: { teams: 32 } }), null);
  assert.equal(playoffsProblem({ playoffs: { teams: 4 } }), null);
  assert.equal(playoffsProblem(null), null);
});

test("bracketPlayed: a format that can play a bracket and 2 or more playoff teams", () => {
  assert.equal(bracketPlayed("h2h_categories", 6), true);
  assert.equal(bracketPlayed("h2h_points", 2), true);
  assert.equal(bracketPlayed(undefined, 4), true);
  assert.equal(bracketPlayed("h2h_categories", 0), false);
  assert.equal(bracketPlayed("h2h_categories", undefined), false);
  assert.equal(bracketPlayed("h2h_categories", Number.NaN), false);
  assert.equal(bracketPlayed("roto_5x5", 6), false);
  assert.equal(bracketPlayed("points", 6), false);
});

test("finalStandingsLine names the league's own format, and a guillotine league its last team standing (W070)", () => {
  assert.equal(finalStandingsLine("points"), "Season points leagues finish on the final standings.");
  assert.equal(finalStandingsLine("roto_5x5"), "Rotisserie leagues finish on the final standings.");
  assert.equal(finalStandingsLine(undefined), "Rotisserie and season points leagues finish on the final standings.");
  assert.equal(finalStandingsLine("points", true), "Guillotine leagues end when one team is left standing.");
  assert.equal(finalStandingsLine("roto_5x5", true), "Guillotine leagues end when one team is left standing.");
});
