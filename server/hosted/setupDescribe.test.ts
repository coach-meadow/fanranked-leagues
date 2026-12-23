import { test } from "node:test";
import assert from "node:assert/strict";
import { describeSetup } from "./setupDescribe";

const blank = { name: null, leagueType: null, teamCount: null, scoringFormat: null, categories: [], h2hMode: null, rosterPreset: null, slots: [], rosterComplete: false, waiverMode: null, faabBudget: null, tradeReview: null, draftPlan: null, keepersPerTeam: null, playoffTeams: null, weeksPerRound: null, duesPerTeam: null, notDone: [] };

test("a description goes out as written and comes back checked", async () => {
  let sent = "";
  const d = await describeSetup({ text: "12 team dynasty, H2H points" }, async (_s, q) => { sent = q; return JSON.stringify({ ...blank, leagueType: "dynasty", teamCount: 12, scoringFormat: "h2h_points" }); });
  assert.equal(sent, "League description:\n12 team dynasty, H2H points");
  assert.deepEqual([d.leagueType, d.teamCount, d.scoringFormat], ["dynasty", 12, "h2h_points"]);
});

test("too short is refused before anything is sent, and a bad shape is an error", async () => {
  let called = false;
  await assert.rejects(describeSetup({ text: "hi" }, async () => { called = true; return "{}"; }), (e: any) => e.code === "bad_description");
  assert.equal(called, false);
  await assert.rejects(describeSetup({ text: "12 team dynasty league" }, async () => "sorry"), (e: any) => e.code === "ask_unavailable");
});
