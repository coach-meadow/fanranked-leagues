import { test } from "node:test";
import assert from "node:assert/strict";
import { issuesFor, lineupPeriodOpen, lineupsHidden, LINEUP_VISIBILITY_LABELS, maskedSeat, NO_LINEUP_VIEWER, seesLineup } from "./lineupVisibility";
import { DEFAULT_RULES, resolveRules, validateRules } from "./rules";
import { rosterRuleSentences } from "./rulesSummary";

const HIDDEN = resolveRules({ roster: { lineupVisibility: "own" } });

test("off by default: an old league shows every lineup", () => {
  assert.equal(DEFAULT_RULES.roster.lineupVisibility, "all");
  assert.equal(resolveRules({}).roster.lineupVisibility, "all");
  assert.equal(resolveRules(null).roster.lineupVisibility, "all");
  assert.equal(lineupsHidden(resolveRules({})), false);
  assert.equal(resolveRules({ roster: { lineupVisibility: "bogus" as any } }).roster.lineupVisibility, "all");
  assert.deepEqual(rosterRuleSentences({}), []);
});

test("the choices are All Teams and Own Team, and nothing else saves", () => {
  assert.deepEqual(LINEUP_VISIBILITY_LABELS, { all: "All Teams", own: "Own Team" });
  assert.equal(validateRules({ roster: { lineupVisibility: "own" } }), null);
  assert.equal(validateRules({ roster: { lineupVisibility: "all" } }), null);
  assert.equal(validateRules({ roster: { lineupVisibility: "league" } }), 'Hide Rosters Until the Deadline must be "All Teams" or "Own Team".');
});

test("a best ball league sets no lineups, so the rule does nothing there", () => {
  assert.equal(lineupsHidden(HIDDEN), true);
  assert.equal(lineupsHidden(resolveRules({ bestBall: true, roster: { lineupVisibility: "own" } })), false);
});

test("the commissioner and a team's own manager always see it; nobody else does", () => {
  assert.equal(seesLineup({ franchiseIds: [], isCommissioner: true }, "t1"), true);
  assert.equal(seesLineup({ franchiseIds: ["t1"], isCommissioner: false }, "t1"), true);
  assert.equal(seesLineup({ franchiseIds: ["t2", "t3"], isCommissioner: false }, "t3"), true, "a manager with two teams");
  assert.equal(seesLineup({ franchiseIds: ["t2"], isCommissioner: false }, "t1"), false);
  assert.equal(seesLineup(NO_LINEUP_VIEWER, "t1"), false, "a league API token");
  assert.equal(seesLineup({ franchiseIds: ["t2"], isCommissioner: false }, null), false);
});

test("a start or a bench seat is hidden; a reserve spot is a roster fact and stays", () => {
  for (const slot of ["C", "OF", "UTIL", "SP", "X1", "BN", "bench", "auto", "active", null, undefined]) assert.equal(maskedSeat(slot), null, String(slot));
  for (const slot of ["IR", "IR60", "il", "il60", "MiLB", "minors", "NA", "TAXI"]) assert.equal(maskedSeat(slot), slot);
});

test("a stored lineup's period: a plan and today's snapshot stay open, a closed day and a locked week do not", () => {
  const today = "2027-05-10";
  assert.equal(lineupPeriodOpen("P2027-05-20", today, false), true);
  assert.equal(lineupPeriodOpen("P2027-05-01", today, true), true, "a plan is private whatever the flag says");
  assert.equal(lineupPeriodOpen("D2027-05-10", today, false), true, "today is rewritten while it is live");
  assert.equal(lineupPeriodOpen("D2027-05-11", today, false), true);
  assert.equal(lineupPeriodOpen("D2027-05-09", today, false), false, "a closed day");
  assert.equal(lineupPeriodOpen("W7-2027", today, false), true);
  assert.equal(lineupPeriodOpen("W7-2027", today, true), false);
});

test("another team's short starting spot stays out of the issues; every other issue stays in", () => {
  const issues = [
    { franchiseId: "t1", code: "min_active:C" }, { franchiseId: "t2", code: "min_active:SP" },
    { franchiseId: "t1", code: "roster_over" }, { franchiseId: "t2", code: "rookies_max" },
  ];
  const mine = { franchiseIds: ["t1"], isCommissioner: false };
  assert.deepEqual(issuesFor(HIDDEN, issues, mine).map((i) => i.code), ["min_active:C", "roster_over", "rookies_max"]);
  assert.equal(issuesFor(HIDDEN, issues, { franchiseIds: [], isCommissioner: true }).length, 4);
  assert.equal(issuesFor(resolveRules({}), issues, mine).length, 4, "off by default");
});

test("the Rules page sentence", () => {
  assert.deepEqual(rosterRuleSentences({ rules: { roster: { lineupVisibility: "own" } } }), ["Each team sees only its own lineup until it locks"]);
});
