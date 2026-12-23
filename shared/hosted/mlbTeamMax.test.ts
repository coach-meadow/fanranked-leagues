import { test } from "node:test";
import assert from "node:assert/strict";
import { clubCounts, clubOverages, clubOverageLine, mlbTeamCountProblem, mlbTeamRuleOn } from "./mlbTeamMax";
import { DEFAULT_RULES, MLB_TEAM_LIMIT, resolveRules, validateRules } from "./rules";
import { ENFORCEMENT_MODES, enforcementFor, markDay, modesFor, normalizeEnforcementPatch, resolveLegalityEnforcement } from "./legalityEnforcement";
import { rosterRuleSentences } from "./rulesSummary";

const at = (mlbTeamMax: number) => ({ roster: { mlbTeamMax } });

test("off by default: an old league resolves to 0, and 0 stops nothing", () => {
  assert.equal(DEFAULT_RULES.roster.mlbTeamMax, 0);
  assert.equal(resolveRules({}).roster.mlbTeamMax, 0);
  assert.equal(resolveRules(null).roster.mlbTeamMax, 0);
  assert.equal(mlbTeamRuleOn(resolveRules({})), false);
  const dodgers = Array(30).fill("LAD");
  assert.equal(mlbTeamCountProblem(at(0), dodgers), null);
  assert.deepEqual(clubOverages(at(0), dodgers), []);
  assert.deepEqual(rosterRuleSentences({}), []);
});

test("the limit saves as a whole number from 0 to its ceiling", () => {
  assert.equal(validateRules({ roster: { mlbTeamMax: 5 } }), null);
  assert.equal(validateRules({ roster: { mlbTeamMax: 0 } }), null);
  assert.match(String(validateRules({ roster: { mlbTeamMax: MLB_TEAM_LIMIT + 1 } })), /Max Players From One MLB Team/);
  assert.match(String(validateRules({ roster: { mlbTeamMax: 2.5 } })), /Max Players From One MLB Team/);
  assert.match(String(validateRules({ roster: { mlbTeamMax: -1 } })), /Max Players From One MLB Team/);
  assert.equal(resolveRules({ roster: { mlbTeamMax: 5 } }).roster.mlbTeamMax, 5);
});

test("clubs count by canonical code; no club counts for nobody", () => {
  const counts = clubCounts(["WAS", "WSH", "WSN", "FA", null, undefined, "", "ZZZ"]);
  assert.equal(counts.size, 1);
  assert.equal(Array.from(counts.values())[0], 3);
});

test("a move past the limit is refused and names the club", () => {
  const roster = ["LAD", "LAD", "NYY"];
  assert.equal(mlbTeamCountProblem(at(3), [...roster, "LAD"], roster), null);
  assert.equal(mlbTeamCountProblem(at(2), [...roster, "LAD"], roster), "That would put 3 LAD players on the roster; the league allows 2 from one MLB team.");
});

test("a team already over can still make every move that does not add to that club", () => {
  const over = ["LAD", "LAD", "LAD", "NYY"];
  assert.equal(mlbTeamCountProblem(at(2), [...over, "SEA"], over), null, "an add from another club");
  assert.equal(mlbTeamCountProblem(at(2), ["LAD", "LAD", "NYY"], over), null, "a drop");
  assert.equal(mlbTeamCountProblem(at(2), ["LAD", "LAD", "LAD", "SEA"], over), null, "a swap off another club");
  assert.ok(mlbTeamCountProblem(at(2), [...over, "LAD"], over), "another one from the club it is over on");
  assert.ok(mlbTeamCountProblem(at(2), over), "with no roster before it, any overage is a problem");
});

test("the sweep says which club and by how many", () => {
  const o = clubOverages(at(2), ["SEA", "SEA", "SEA", "LAD", "LAD", "LAD", "LAD", "NYY", "NYY"]);
  assert.deepEqual(o.map((x) => x.club), ["LAD", "SEA"]);
  assert.equal(clubOverageLine(o[0]), "4 players from LAD, over the limit of 2 from one MLB team");
});

test("the problem notifies by default and can never touch scoring", () => {
  assert.equal(enforcementFor({}, "mlb_team_over:LAD"), "notify");
  assert.deepEqual([...modesFor("mlb_team_over")], ["notify", "block_moves", "lock_team"]);
  assert.deepEqual([...modesFor("roster_over")], [...ENFORCEMENT_MODES], "every other kind keeps every mode");
  for (const mode of ["zero_lineup", "points_penalty"]) {
    const settings = { legality: { enforcement: { mlb_team_over: mode } } };
    assert.equal(resolveLegalityEnforcement(settings).modes.mlb_team_over, "notify", `a saved ${mode} reads as Notify`);
    assert.deepEqual(markDay({}, settings, "2027-05-01", [{ franchiseId: "f1", code: "mlb_team_over:LAD" }]), {}, "no scoring mark");
    assert.ok("error" in normalizeEnforcementPatch({ enforcement: { mlb_team_over: mode } }), "the save refuses it");
  }
  assert.ok("value" in normalizeEnforcementPatch({ enforcement: { mlb_team_over: "block_moves" } }));
});

test("the Rules page sentence", () => {
  assert.deepEqual(rosterRuleSentences({ rules: { roster: { mlbTeamMax: 5 } } }), ["At most 5 players from one MLB team, every roster spot counted"]);
  assert.deepEqual(rosterRuleSentences({ rules: { roster: { mlbTeamMax: 1 } } }), ["At most 1 player from one MLB team, every roster spot counted"]);
});
