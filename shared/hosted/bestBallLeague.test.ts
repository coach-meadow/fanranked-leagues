import { test } from "node:test";
import assert from "node:assert/strict";
import { bestBallLeagueOn, bestBallLeagueProblem, withBestBallLeague, autoSetLineupOffered, bestBallRosterProblem, bestBallSlotKeys, BEST_BALL_MOVES_CLOSED, bestBallPeriodLabel } from "./bestBallLeague";
import { isLeagueTypeChoice, storedLeagueType, standardSetup, defaultDraftPlan, formatsForLeagueType, rosterPresetsFor, LEAGUE_TYPES } from "./setup";
import { leagueTypeChoiceOf, leagueTypeLabelOf } from "./leagueType";
import { resolveSeasonMode, addsClosedMessage, tradesClosedMessage, ADDS_CLOSED_MESSAGE, TRADES_CLOSED_MESSAGE } from "./seasonMode";
import { rulesSummary } from "./rulesSummary";

const BB = { leagueType: "redraft", settings: withBestBallLeague({ scoring: { format: "points" } }) };

test("best ball league type: picked at setup, saved as redraft, read back by its flag", () => {
  assert.ok(isLeagueTypeChoice("best_ball"));
  assert.equal(storedLeagueType("best_ball"), "redraft");
  assert.equal(LEAGUE_TYPES.find((t) => t.key === "best_ball")!.label, "Best Ball");
  assert.equal(leagueTypeChoiceOf(BB), "best_ball");
  assert.equal(leagueTypeLabelOf(BB), "Best Ball");
  assert.equal(leagueTypeChoiceOf({ leagueType: "redraft", settings: { rules: { bestBall: true } } }), "redraft", "the best ball toggle alone is not the type");
  assert.ok(LEAGUE_TYPES.every((t) => !t.desc.includes("—")), "no em-dashes in copy");
});

test("best ball standards: season points, the Best Ball roster, a live snake, no bracket", () => {
  assert.deepEqual(formatsForLeagueType("best_ball"), ["points", "h2h_points"]);
  assert.deepEqual(formatsForLeagueType("dynasty"), ["h2h_categories", "roto_5x5", "h2h_points", "points"]);
  const s = standardSetup("best_ball", 12);
  assert.equal(s.scoring.format, "points");
  // One best ball standard: the Best Ball 40 room's 40-man roster and Fantrax's points.
  assert.equal(s.roster.slots.BN, 16);
  assert.equal(s.scoring.weights?.QS, 3);
  assert.equal(s.playoffs.teams, 0);
  assert.equal(defaultDraftPlan("best_ball", null).key, "live_snake");
  assert.equal(rosterPresetsFor("best_ball")[0].key, "best_ball");
  assert.ok(!rosterPresetsFor("dynasty").some((p) => p.key === "best_ball"), "other types don't offer the Best Ball roster");
  assert.equal(standardSetup("dynasty", 12).roster.slots.MiLB, 10, "other types keep their standard");
  // Draft and hold makes no moves (W018): no waiver, FAAB or trade answers; every other type keeps all three.
  for (const k of ["waivers", "faab", "trades"] as const) {
    assert.equal(s[k], undefined, `best ball ${k}`);
    assert.ok(standardSetup("dynasty", 12)[k], `dynasty ${k}`);
  }
});

test("a best ball league keeps points scoring and the best ball rule", () => {
  assert.equal(bestBallLeagueOn(BB.settings), true);
  assert.equal(bestBallLeagueProblem(BB.settings), null);
  assert.equal(bestBallLeagueProblem({ ...BB.settings, scoring: { format: "h2h_points" } }), null);
  assert.match(String(bestBallLeagueProblem({ ...BB.settings, scoring: { format: "h2h_categories" } })), /scores by points/);
  assert.match(String(bestBallLeagueProblem({ ...BB.settings, rules: { bestBall: false } })), /can't be turned off/);
  assert.equal(bestBallLeagueProblem({ scoring: { format: "roto_5x5" } }), null, "not a best ball league");
});

test("draft and hold: adds, drops and trades closed in both modes, with the best ball message", () => {
  const league = { kind: "dynasty", state: "in_season", seasonYear: 2027, settings: { ...BB.settings, season: { offseasonAdds: true } } };
  for (const day of ["2027-07-15", "2027-10-15"]) {
    const info = resolveSeasonMode(league, day)!;
    assert.deepEqual([info.draftAndHold, info.addsOpen, info.dropsOpen, info.tradesOpen], [true, false, false, false], day);
    assert.equal(addsClosedMessage(info), BEST_BALL_MOVES_CLOSED);
    assert.equal(tradesClosedMessage(info), BEST_BALL_MOVES_CLOSED);
  }
  const plain = resolveSeasonMode({ kind: "dynasty", state: "in_season", seasonYear: 2027, settings: { season: { offseasonTrades: false } } }, "2027-10-15")!;
  assert.deepEqual([plain.draftAndHold, plain.dropsOpen, plain.tradesOpen], [false, true, false]);
  assert.equal(addsClosedMessage(plain), ADDS_CLOSED_MESSAGE);
  assert.equal(tradesClosedMessage(plain), TRADES_CLOSED_MESSAGE);
});

test("the rules summary says draft and hold and drops the waiver and trade tiles", () => {
  const lines = rulesSummary({ ...BB.settings, roster: { slots: { OF: 3, BN: 14 } } });
  const bb = lines.find((l) => l.label === "Best Ball");
  assert.ok(bb && /no adds, drops, waiver claims or trades/.test(bb.detail));
  assert.ok(!lines.some((l) => l.label === "Waiver Mode" || l.label === "Trade Review"));
  assert.ok(rulesSummary({ scoring: { format: "points" } }).some((l) => l.label === "Waiver Mode"), "other leagues keep them");
  assert.ok(lines.every((l) => !`${l.value} ${l.detail}`.includes("—")), "no em-dashes in copy");
});

test("a new best ball league keeps no waiver, FAAB or trade section (W018)", () => {
  const out = withBestBallLeague({ scoring: { format: "points" }, trades: { review: "window" }, waivers: { mode: "faab" }, faab: { budget: 100 } });
  for (const k of ["waivers", "faab", "trades"]) assert.equal(out[k], undefined, k);
  assert.equal(out.bestBallLeague.enabled, true);
  assert.equal(out.rules.bestBall, true);
});

test("Auto-Set Best Lineup (W023): offered outside roto and outside best ball leagues; a best ball league can't turn it off", () => {
  assert.equal(autoSetLineupOffered("h2h_points", false), true);
  assert.equal(autoSetLineupOffered("points", false), true);
  assert.equal(autoSetLineupOffered("roto_5x5", false), false, "roto ignores the flag");
  assert.equal(autoSetLineupOffered("points", true), false, "a best ball league has it forced on");
  assert.match(String(bestBallLeagueProblem({ ...BB.settings, rules: { bestBall: false } })), /Auto-Set Best Lineup can't be turned off/);
});

test("a best ball roster has no IL, NA, taxi or minor league spots (W082)", () => {
  const bb = rosterPresetsFor("best_ball")[0].slots;
  assert.equal(bestBallRosterProblem(bb), null);
  assert.match(String(bestBallRosterProblem({ BN: 14, IL: 1 })), /no IL, NA, taxi or minors spots/);
  assert.match(String(bestBallRosterProblem({ BN: 14, MiLB: 2 })), /no IL, NA, taxi or minors spots/);
  assert.match(String(bestBallRosterProblem({ BN: 14, IL60: 1 })), /bench is the depth/);
  assert.equal(bestBallRosterProblem(null), null, "no slots, no reserve spots");
  assert.ok(!String(bestBallRosterProblem({ IL: 1 })).includes("—"), "no em-dashes in copy");
  // The slot grid lists the bench always and a reserve spot only while the roster still holds one.
  assert.deepEqual(bestBallSlotKeys(["C", "BN", "IL", "IL60", "NA", "TAXI", "MiLB"], { C: 1, BN: 14, IL: 2 }), ["C", "BN", "IL"]);
  assert.deepEqual(bestBallSlotKeys(["BN", "IL", "MiLB"], null), ["BN"]);
});

test("the Counted Lineup's period name: a weekly league's week and its days, a daily league's day", () => {
  assert.equal(bestBallPeriodLabel({ kind: "week", number: 3, startsOn: "2027-04-05", endsOn: "2027-04-11" }), "Week 3, Apr 5 to 11");
  assert.equal(bestBallPeriodLabel({ kind: "week", number: 6, startsOn: "2027-04-26", endsOn: "2027-05-02" }), "Week 6, Apr 26 to May 2");
  assert.equal(bestBallPeriodLabel({ kind: "day", number: null, startsOn: "2027-04-14", endsOn: "2027-04-14" }), "Apr 14");
});
