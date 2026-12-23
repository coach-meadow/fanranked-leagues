/**
 * Two-Way Players: a league picks one player or a separate hitter and pitcher when it is made, and may
 * change it until the draft. A new league with no pick is a separate hitter and pitcher; a league made before Oct 26
 * 2026 with nothing stored still reads as one player.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { keepTwoWayRule, newLeagueRules, resolveRules, twoWayIsOnePlayer, twoWayStateLock, validateRules, TWO_WAY_LABELS, TWO_WAY_RULE_TEXT, TWO_WAY_STATE_LOCK } from "./rules";
import { ruleBook } from "./rulesBook";
import { checkSettingChanges, settingField, settingFieldSpec, settingsFacts, type SettingsLeague } from "./settingsFields";
import { planAssistantSettings } from "./assistantApply";
import { SETTINGS_HELP } from "./settingsHelp";

/** A league made before Oct 26 2026: no two-way value stored at all. */
const NEVER_STORED = { rules: { lineups: { cadence: "daily", lock: "first_pitch" }, roster: { il: { qualifies: "any" } } } };
const STORED_ONE = { rules: { roster: { twoWay: "one" } } };
const NEW_LEAGUE = { rules: { roster: { twoWay: "two" } } };

test("a new league takes the rule its payload picks, else a separate hitter and pitcher", () => {
  assert.equal(newLeagueRules(null).roster?.twoWay, "two");
  assert.equal(newLeagueRules({}).roster?.twoWay, "two");
  assert.equal(newLeagueRules({ roster: { twoWay: "one" } }).roster?.twoWay, "one");
  assert.equal(newLeagueRules({ roster: { twoWay: "two" } }).roster?.twoWay, "two");
  assert.equal(newLeagueRules({ roster: { twoWay: "both" as any } }).roster?.twoWay, "two", "an unknown value is not kept");
  assert.equal(newLeagueRules({ roster: { twoWay: "one", mlbTeamMax: 4 } }).roster?.mlbTeamMax, 4);
  assert.equal(resolveRules(newLeagueRules({ roster: { twoWay: "one" } })).roster.twoWay, "one");
});

test("stored rules read and validate as they always have", () => {
  assert.equal(resolveRules(NEVER_STORED.rules as any).roster.twoWay, "one", "a missing value still reads as one player");
  assert.equal(twoWayIsOnePlayer(resolveRules(STORED_ONE.rules as any)), true);
  assert.equal(twoWayIsOnePlayer(resolveRules(NEW_LEAGUE.rules as any)), false);
  assert.equal(validateRules({ roster: { twoWay: "one" } }), null);
  assert.equal(validateRules({ roster: { twoWay: "two" } }), null);
});

test("the rule changes only before the draft", () => {
  for (const state of ["setup", "predraft", undefined, null]) assert.equal(twoWayStateLock(state), null, String(state));
  for (const state of ["drafting", "in_season", "playoffs", "offseason", "complete"]) assert.equal(twoWayStateLock(state), TWO_WAY_STATE_LOCK, state);
});

test("keepTwoWayRule: a changeable save stores what it sent, any other save keeps the league's rule", () => {
  assert.equal(keepTwoWayRule(NEW_LEAGUE.rules as any, { roster: { twoWay: "one" } } as any, true).roster.twoWay, "one");
  assert.equal(keepTwoWayRule(STORED_ONE.rules as any, { roster: { twoWay: "two" } } as any, true).roster.twoWay, "two");
  assert.equal(keepTwoWayRule(NEW_LEAGUE.rules as any, { roster: { mlbTeamMax: 3 } } as any, true).roster.twoWay, "two", "a roster part with the key left out keeps the rule");
  // Not changeable: the resolved echo or an explicit value cannot move it.
  assert.equal(keepTwoWayRule(NEW_LEAGUE.rules as any, { roster: { twoWay: "one", mlbTeamMax: 3 } } as any).roster.twoWay, "two");
  assert.equal(keepTwoWayRule(STORED_ONE.rules as any, { roster: { twoWay: "two" } } as any).roster.twoWay, "one");
  const kept = keepTwoWayRule(NEVER_STORED.rules as any, { roster: { twoWay: "one", mlbTeamMax: 3 } } as any);
  assert.equal("twoWay" in kept.roster, false);
  assert.equal(kept.roster.mlbTeamMax, 3);
  const noRoster = { lineups: { cadence: "weekly" } };
  assert.equal(keepTwoWayRule(NEW_LEAGUE.rules as any, noRoster as any, true), noRoster);
  assert.equal(keepTwoWayRule(NEW_LEAGUE.rules as any, null), null);
});

test("the Rules tab names the league's rule in plain words", () => {
  const book = (settings: any) => ruleBook({ league: { kind: "dynasty", leagueType: "dynasty", state: "in_season", seasonYear: 2027, settings }, isCommissioner: false, today: "2027-05-01" });
  const rowOf = (settings: any) => book(settings).rosters.rows.find((r) => r.label === SETTINGS_HELP.twoWayPlayers.label);
  assert.deepEqual(rowOf(NEW_LEAGUE), { label: "Two-Way Players", short: "Separate hitter and pitcher", full: TWO_WAY_RULE_TEXT.two });
  assert.deepEqual(rowOf(STORED_ONE), { label: "Two-Way Players", short: TWO_WAY_LABELS.one, full: TWO_WAY_RULE_TEXT.one });
  assert.deepEqual(rowOf(NEVER_STORED), { label: "Two-Way Players", short: TWO_WAY_LABELS.one, full: TWO_WAY_RULE_TEXT.one });
  assert.doesNotMatch(TWO_WAY_RULE_TEXT.one, /New leagues/, "a league that picked one player is not told it is out of date");
  for (const t of [...Object.values(TWO_WAY_RULE_TEXT), TWO_WAY_STATE_LOCK, SETTINGS_HELP.twoWayPlayers.help]) assert.doesNotMatch(t, /—/, "no em-dashes");
});

test("League Settings and the app's catalog offer both rules before the draft and lock them after", () => {
  const league = (settings: any, state: string): SettingsLeague => ({ kind: "dynasty", leagueType: "dynasty", state, teamCount: 12, settings });
  const spec = settingFieldSpec("rules.roster.twoWay")!;
  const open = settingField(spec, settingsFacts(league(NEW_LEAGUE, "predraft")));
  assert.deepEqual([open.value, open.options?.map((o) => o.value), open.locked], ["two", ["one", "two"], false]);
  const ok = checkSettingChanges([{ key: "rules.roster.twoWay", value: "one" }], settingsFacts(league(NEW_LEAGUE, "predraft")));
  assert.ok(!("refusal" in ok), JSON.stringify(ok));
  const shut = settingField(spec, settingsFacts(league(STORED_ONE, "in_season")));
  assert.deepEqual([shut.value, shut.valueText, shut.locked, shut.lockKind, shut.lockReason], ["one", TWO_WAY_LABELS.one, true, "season", TWO_WAY_STATE_LOCK]);
  const r = checkSettingChanges([{ key: "rules.roster.twoWay", value: "two" }], settingsFacts(league(STORED_ONE, "in_season")));
  assert.ok("refusal" in r && r.refusal.code === "setting_locked", JSON.stringify(r));
});

test("the setup assistant's patch keeps the league's rule", () => {
  const fresh = planAssistantSettings(NEW_LEAGUE, { rules: { roster: { twoWay: "one", mlbTeamMax: 4 } } });
  assert.deepEqual(fresh.changes.map((c) => c.path), ["rules.roster.mlbTeamMax"]);
  assert.equal(fresh.patch.rules.roster.twoWay, "two");
});
