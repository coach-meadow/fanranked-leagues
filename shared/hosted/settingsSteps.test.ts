/**
 * League Settings step by step: every section has one step, the steps are the wizard's in the
 * wizard's order with the commissioner's pages after them, and a link written before the steps still lands.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { SETTINGS_GROUPS, SETTINGS_SECTIONS, type SettingsSectionKey } from "./settingsCatalog";
import { SETUP_STEPS, SETUP_STEP_LABEL } from "./setupIndex";
import { isTitleCase } from "./titleCase";
import { contractLeagueKeepers } from "./keeperTemplates";
import {
  SECTION_STEP, SETTINGS_EXTRA_SECTIONS, SETTINGS_RULE_STEPS, SETTINGS_STEPS, SETTINGS_STEP_SUB, SETTINGS_TOOL_STEPS, STEP_SECTIONS, invitesRowWords, openTeamsRowWords, pageSectionLabel, settingsStepLabel, stepOfGroup, stepOfSection, hubMatchesQuery, settingsPageOfGroup
} from "./settingsSteps";
import { SETTINGS_HUB } from "./pageLinks";

test("every League Settings section sits on exactly one step, and so do the page's own rows", () => {
  const placed = SETTINGS_STEPS.flatMap((step) => STEP_SECTIONS[step]);
  assert.equal(new Set(placed).size, placed.length, "a section is listed on two steps");
  for (const key of Object.keys(SETTINGS_SECTIONS) as SettingsSectionKey[]) assert.ok(SECTION_STEP.has(key), `${key} has no step`);
  for (const key of Object.keys(SETTINGS_EXTRA_SECTIONS)) assert.ok(stepOfSection(key), `${key} has no step`);
  for (const key of placed) assert.ok(key in SETTINGS_SECTIONS || key in SETTINGS_EXTRA_SECTIONS, `${key} is not a section`);
  assert.equal(stepOfSection("nope"), null);
});

test("the steps are the wizard's, in the wizard's order and under its names, then the commissioner's pages", () => {
  assert.deepEqual(SETTINGS_RULE_STEPS, SETUP_STEPS.filter((k) => k !== "review"));
  assert.deepEqual(SETTINGS_STEPS, [...SETTINGS_RULE_STEPS, ...SETTINGS_TOOL_STEPS]);
  for (const step of SETTINGS_RULE_STEPS) assert.equal(settingsStepLabel(step), SETUP_STEP_LABEL[step]);
  for (const step of SETTINGS_TOOL_STEPS) assert.equal(settingsStepLabel(step), SETTINGS_GROUPS[step].label);
  for (const step of SETTINGS_STEPS) {
    assert.ok(isTitleCase(settingsStepLabel(step)), `${step}: its name is Title Case`);
    assert.ok(SETTINGS_STEP_SUB[step].length > 0 && !SETTINGS_STEP_SUB[step].includes("—"), `${step}: one plain line`);
  }
});

test("Keepers reads Contracts in a league that runs on contracts, as in the wizard", () => {
  assert.equal(settingsStepLabel("keepers", { leagueType: "dynasty", settings: {} }), "Keepers");
  assert.equal(settingsStepLabel("keepers", { leagueType: "dynasty", settings: { keepers: contractLeagueKeepers(260) } }), "Contracts");
});

test("where the wizard asks a setting, League Settings has it on the same step", () => {
  assert.equal(stepOfSection("format"), "scoring");
  assert.equal(stepOfSection("slots"), "rosters");
  assert.equal(stepOfSection("lineups"), "lineups");
  assert.equal(stepOfSection("waivers"), "freeagents");
  assert.equal(stepOfSection("limits"), "freeagents");
  assert.equal(stepOfSection("trades"), "trades");
  assert.equal(stepOfSection("drafts"), "draft");
  assert.equal(stepOfSection("keepers"), "keepers");
  assert.equal(stepOfSection("dues"), "money");
  assert.equal(stepOfSection("median"), "season");
  // The league's name is asked first, on Basics; Delete stays on Danger.
  assert.equal(stepOfSection("lifecycle"), "basics");
  assert.equal(stepOfSection("deleteLeague"), "danger");
  assert.equal(pageSectionLabel("deleteLeague"), "Delete This League");
  assert.equal(pageSectionLabel("dues"), SETTINGS_SECTIONS.dues.label);
});

test("a link's group names a step; the groups from before the steps still land", () => {
  for (const step of SETTINGS_STEPS) assert.equal(stepOfGroup(step), step);
  // Every League Settings group but Transactions shares its key with a step.
  for (const group of Object.keys(SETTINGS_GROUPS)) assert.ok(stepOfGroup(group), `${group} opens no step`);
  assert.equal(stepOfGroup("transactions"), "freeagents");
  assert.equal(stepOfGroup("money"), "money");
  assert.equal(stepOfGroup("nope"), null);
  assert.equal(stepOfGroup(null), null);
});

test("a tool row's answer is a real count, or nothing", () => {
  assert.equal(invitesRowWords([]), "", "no teams known: no answer");
  assert.equal(invitesRowWords([{ userId: "u1" }, { userId: "u2" }]), "Every team has a manager");
  assert.equal(invitesRowWords([{ userId: "u1" }, { userId: null }]), "1 team has no manager");
  assert.equal(invitesRowWords([{}, { userId: null }, { userId: "u3" }]), "2 teams have no manager");
  assert.equal(openTeamsRowWords(null, true), "None open to take over");
  assert.equal(openTeamsRowWords({ f1: {} }, false), "1 open to take over");
  assert.equal(openTeamsRowWords({ f1: {}, f2: {} }, true), "2 open to take over, listed for managers");
});

test("Commissioner Tools is a page above the steps, not a step: the steps, their numbers and the catalog's groups stay", () => {
  assert.ok(!(SETTINGS_STEPS as readonly string[]).includes(SETTINGS_HUB.key), "the hub is not a numbered step");
  assert.equal(SETTINGS_STEPS[0], "basics", "Settings still opens on Basics");
  assert.ok(!(SETTINGS_HUB.key in SETTINGS_GROUPS), "the hub is not a catalog group (the iPhone app's)");
  assert.ok(Object.values(SETTINGS_SECTIONS).every((sec) => (sec.group as string) !== SETTINGS_HUB.key));
  assert.equal(settingsPageOfGroup("commish"), "commish");
  assert.equal(settingsPageOfGroup("transactions"), "freeagents");
  assert.equal(settingsPageOfGroup(null), null);
  assert.ok(isTitleCase(SETTINGS_HUB.label));
});

test("the Ask box finds Commissioner Tools by its name and by commish", () => {
  for (const q of ["commissioner tools", "Commish", "commis", "where are the commish tools", "all tools"]) assert.ok(hubMatchesQuery(q), q);
  for (const q of ["co", "waivers", "draft order", "keepers"]) assert.ok(!hubMatchesQuery(q), q);
});
