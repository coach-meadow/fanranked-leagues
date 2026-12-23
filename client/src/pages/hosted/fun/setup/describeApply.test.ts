import { test, mock } from "node:test";
import assert from "node:assert/strict";
import type { DescribedSetup } from "@shared/hosted/setupDescribe";
import { applyDescribedSetup } from "./describeApply";
import { initialState, type WizardState } from "./wizardState";

// The rows read three hints from RulesEditor, whose imports reach the Supabase client (it reads import.meta.env at
// load): an inert client is enough.
mock.module("../../../../lib/supabase.ts", {
  namedExports: { supabase: { auth: { getSession: async () => ({ data: { session: null }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } } },
});
const { sheetSections } = await import("./setupRows");

const TODAY = "2026-11-08";
/** The rows that read differently from the Fantasy Baseball Leagues standard, by step: what the League Sheet marks. */
const changedRows = (s: WizardState): Record<string, string[]> => Object.fromEntries(sheetSections(s, { today: TODAY }).map((g) => [g.step, g.rows.filter((r) => r.changed).map((r) => r.key)]));
const none: DescribedSetup = { name: null, leagueType: null, teamCount: null, scoringFormat: null, categories: [], h2hMode: null, rosterPreset: null, slots: [], rosterComplete: false, waiverMode: null, faabBudget: null, tradeReview: null, draftPlan: null, keepersPerTeam: null, playoffTeams: null, weeksPerRound: null, duesPerTeam: null, notDone: [] };
const start = () => initialState(2027, TODAY);
const FIVE = ["R", "HR", "RBI", "SB", "AVG", "W", "SV", "K_P", "ERA", "WHIP"];

test("a full description fills every answer it gives, through each step's own rules", () => {
  const { state: s, filled, skipped } = applyDescribedSetup(start(), {
    ...none, name: "The Sandlot", leagueType: "keeper", teamCount: 14, keepersPerTeam: 4, scoringFormat: "h2h_categories", categories: FIVE,
    draftPlan: "auction", waiverMode: "faab", faabBudget: 1000, tradeReview: "commissioner", playoffTeams: 6, duesPerTeam: 100,
  }, TODAY);
  assert.deepEqual(skipped, []);
  assert.equal(s.name, "The Sandlot");
  assert.equal(s.leagueType, "keeper");
  assert.equal(s.teamCount, 14);
  assert.equal(s.keeperSettings.count, 4);
  assert.equal(s.keeperSettings.template, undefined, "an edit makes the keepers Custom");
  assert.equal(s.scoring.format, "h2h_categories");
  assert.deepEqual(s.scoring.categories, FIVE);
  assert.equal(s.draft.key, "auction");
  assert.equal(s.waiverPreset, "faab");
  assert.equal(s.faab, 1000);
  assert.equal(s.tradePreset, "commissioner");
  assert.equal(s.playoffs.teams, 6);
  assert.equal(s.duesAmount, 100);
  assert.equal(filled.length, 12);
  // Each answer is filed on the step that holds it: waivers on Free Agents, the trade review on Trades.
  assert.deepEqual(filled.map((a) => [a.step, a.label]), [
    ["basics", "League Name"], ["basics", "League Type"], ["basics", "Teams"], ["scoring", "Scoring Format"], ["scoring", "Categories"],
    ["freeagents", "Waiver Mode"], ["freeagents", "FAAB Budget"], ["trades", "Trade Review"], ["draft", "Draft Plan"], ["keepers", "Keepers per Team"], ["season", "Playoff Teams"], ["money", "Dues per Team"],
  ]);
  // Every answer off the standard is a row of its step that reads as changed, so it shows on the League Sheet and
  // Put This Step Back to Standard still resets it. The categories described are the standard ones, so Scoring is not marked.
  const changed = changedRows(s);
  assert.deepEqual(changed.scoring, []);
  for (const [step, key] of [["freeagents", "faab"], ["trades", "review"], ["draft", "plan"], ["keepers", "who"], ["money", "dues"]]) assert.ok(changed[step].includes(key), `${step}.${key}`);
});

test("roster spots the description counts land on the roster; others stay", () => {
  const before = start();
  const { state: s, filled } = applyDescribedSetup(before, { ...none, slots: [{ slot: "C", count: 2 }, { slot: "BN", count: 7 }] }, TODAY);
  assert.equal(s.slots.C, 2);
  assert.equal(s.slots.BN, 7);
  assert.equal(s.slots.SS, before.slots.SS);
  assert.equal(s.rosterPreset, "custom");
  assert.deepEqual(changedRows(s).rosters, ["shape", "spotsHit", "spotsReserve"]);
  assert.deepEqual(filled.map((a) => [a.step, a.label, a.value]), [["rosters", "Roster Spots", "C 2, BN 7"]]);
});

test("a whole lineup replaces the roster; spots it leaves out come off", () => {
  const { state: s } = applyDescribedSetup(start(), { ...none, rosterComplete: true, slots: [{ slot: "C", count: 1 }, { slot: "OF", count: 3 }, { slot: "SP", count: 5 }, { slot: "BN", count: 6 }] }, TODAY);
  assert.deepEqual(s.slots, { C: 1, OF: 3, SP: 5, BN: 6 });
});

test("an answer the league cannot take is left as it was and named, never forced", () => {
  const bestBall = applyDescribedSetup(start(), { ...none, leagueType: "best_ball", waiverMode: "faab", tradeReview: "vote" }, TODAY);
  assert.equal(bestBall.state.leagueType, "best_ball");
  assert.equal(bestBall.skipped.length, 2, "a best ball league has no adds or trades");
  const roto = applyDescribedSetup(start(), { ...none, scoringFormat: "roto_5x5", playoffTeams: 6 }, TODAY);
  assert.equal(roto.state.playoffs.teams, 0);
  assert.match(roto.skipped[0], /standings decide the champion/);
  const dynasty = applyDescribedSetup(start(), { ...none, leagueType: "dynasty", keepersPerTeam: 5 }, TODAY);
  assert.match(dynasty.skipped[0], /only a Keeper league/);
  const tiny = applyDescribedSetup(start(), { ...none, teamCount: 3 }, TODAY);
  assert.equal(tiny.state.teamCount, start().teamCount);
  assert.match(tiny.skipped[0], /^3 teams: a Dynasty league takes \d+ to \d+$/);
});

test("nothing described changes nothing", () => {
  const before = start();
  const { state, filled, skipped } = applyDescribedSetup(before, none, TODAY);
  assert.deepEqual(state, before);
  assert.deepEqual([filled, skipped], [[], []]);
});

test("SW2: the standard roster named keeps the league type's minors spots; a shape or value the league refuses is skipped", () => {
  const dynasty = applyDescribedSetup(start(), { ...none, leagueType: "dynasty", rosterPreset: "standard" }, TODAY);
  assert.equal(dynasty.state.slots.MiLB, 10, "a dynasty league's Fantasy Baseball Leagues Default keeps its ten minors spots");
  assert.deepEqual(dynasty.skipped, []);
  const keeper = applyDescribedSetup(start(), { ...none, leagueType: "keeper", rosterPreset: "standard" }, TODAY);
  assert.equal(keeper.state.slots.MiLB, 5);
  const guillotine = applyDescribedSetup(start(), { ...none, leagueType: "guillotine", rosterPreset: "deep" }, TODAY);
  assert.notEqual(guillotine.state.rosterPreset, "deep");
  assert.match(guillotine.skipped[0], /^Deep Dynasty roster: a Guillotine league does not offer it$/);
  const big = applyDescribedSetup(start(), { ...none, scoringFormat: "h2h_categories", waiverMode: "faab", faabBudget: 50_000, playoffTeams: 6, weeksPerRound: 4 }, TODAY);
  assert.notEqual(big.state.faab, 50_000);
  assert.notEqual(big.state.playoffs.weeksPerRound, 4);
  assert.deepEqual(big.skipped, ["$50,000 FAAB budget: a league's budget goes up to $10,000", "4 weeks per playoff round: a round lasts up to 3 weeks"]);
});
