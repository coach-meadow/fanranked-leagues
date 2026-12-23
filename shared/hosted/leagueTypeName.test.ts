/**
 * A league that runs on contracts is named Contract. The name comes from one owner, leagueType.ts, read off Contract Mode in the league's settings: nothing new
 * is stored, and the league is still the dynasty (or keeper) league it is saved as for every rule and for the format
 * key the phone apps decode.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { leagueTypeChoiceOf, leagueTypeLabelOf, namedContract, hostedFormatOf, hostedFormatLabelOf, hostedFormatLabel, liveRoomMode, HOSTED_FORMATS } from "./leagueType";
import { LEAGUE_TYPES } from "./setup";
import { contractLeagueKeepers } from "./keeperTemplates";
import { contractModeOn } from "./keeperSalaryCap";
import { frontOfficeKindOf } from "./frontOfficeKind";
import { rolloverRosterRule } from "./keeperRules";
import { rulesSummary } from "./rulesSummary";
import { leagueContextLines } from "./settingsAsk";

const CONTRACTS = { keepers: contractLeagueKeepers(260) };
const league = (leagueType: string, settings: Record<string, unknown> = {}) => ({ kind: "dynasty", leagueType, settings });

test("only the name changes: the league is still the league it is saved as for every rule and for the apps' format key", () => {
  const dynasty = league("dynasty", CONTRACTS), keeper = league("keeper", CONTRACTS);
  assert.deepEqual([leagueTypeChoiceOf(dynasty), leagueTypeChoiceOf(keeper)], ["dynasty", "keeper"]);
  assert.deepEqual([hostedFormatOf(dynasty), hostedFormatOf(keeper)], ["dynasty", "keeper"]);
  assert.ok(!(HOSTED_FORMATS as readonly string[]).includes("contract"), "no contract key in the nine formats");
  // A format key is named as before: a contract league has no key of its own, so its name comes from the league.
  assert.equal(hostedFormatLabel(hostedFormatOf(dynasty)), "Dynasty");
  assert.equal(liveRoomMode("startup", dynasty.leagueType), "startup");
  assert.equal(rolloverRosterRule(dynasty), "keep_all");
  assert.equal(frontOfficeKindOf(dynasty), "contract");
});

test("the places that put the type into words read the owner: the rules summary's League Type and the Ask box's context", () => {
  const row = (leagueType: string, settings: Record<string, unknown>) => rulesSummary(settings, { leagueType, teamCount: 12 }).find((r) => r.label === "League Type")?.value;
  assert.equal(row("dynasty", CONTRACTS), "Contract");
  assert.equal(row("keeper", CONTRACTS), "Contract");
  assert.equal(row("dynasty", {}), "Dynasty");
  const ask = (l: Parameters<typeof leagueContextLines>[0]) => leagueContextLines(l, 12, [])[1];
  assert.equal(ask({ kind: "dynasty", leagueType: "dynasty", settings: CONTRACTS, state: "in_season", seasonYear: 2027 }), "League: Contract, 12 teams, season 2027, state in_season.");
  assert.equal(ask({ kind: "dynasty", leagueType: "dynasty", settings: {}, state: "setup", seasonYear: 2027 }), "League: Dynasty, 12 teams, season 2027, state setup.");
  // A league saved under another type is named for it (the kind used to be read as the type, so every one was Dynasty).
  assert.equal(ask({ kind: "dynasty", leagueType: "redraft", settings: { guillotine: { enabled: true } }, state: "setup", seasonYear: 2027 }), "League: Guillotine, 12 teams, season 2027, state setup.");
  assert.equal(ask({ kind: "dynasty", state: "inseason", seasonYear: 2026 }), "League: Dynasty, 12 teams, season 2026, state inseason.");
  assert.equal(ask({ kind: "long_ball", state: "setup", seasonYear: 2027 }), "League: long_ball, 12 teams, season 2027, state setup.", "a fun format reads as before");
});

test("a synced league its host runs as best ball is named Best Ball, whatever type it is stored as (Dec 3 2026)", () => {
  assert.equal(leagueTypeLabelOf({ leagueType: "redraft" }, { bestBall: true }), "Best Ball");
  assert.equal(leagueTypeLabelOf({ leagueType: "redraft" }, { bestBall: false }), "Redraft");
  assert.equal(leagueTypeLabelOf({ leagueType: "redraft" }), "Redraft");
});
