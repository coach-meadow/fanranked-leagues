/**
 * Extra Lock Days: a weekly league's lineups lock on any days of the week the commissioner picks, the
 * matchup still the week. The lock windows themselves are server/hosted/weeklyRoster.ts lockWindows (weeklyRoster.test.ts).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { lineupRuleWords, lockDaysHint, lockDaysOf, lockUnit, resolveRules, validateRules, weekLockPeriods } from "./rules";
import { checkSettingChanges, planSettingChanges, settingField, settingFieldSpec, settingsFacts, type SettingsLeague } from "./settingsFields";
import { SETTINGS_HELP } from "./settingsHelp";

const FRI = { cadence: "weekly", lock: "first_pitch", lockDays: [5] };
const MWF = { cadence: "weekly", lock: "first_pitch", lockDays: [5, 3] };

test("the days are kept only under a weekly deadline, cleaned and sorted, and the week's start day cuts nothing", () => {
  assert.deepEqual(resolveRules({ lineups: MWF } as any).lineups.lockDays, [3, 5]);
  assert.deepEqual(resolveRules({ lineups: { ...MWF, lockDays: [5, 5, 9, 3] } } as any).lineups.lockDays, [3, 5]);
  for (const lineups of [{ ...FRI, cadence: "daily" }, { ...FRI, cadence: "period" }, { ...FRI, lockDays: [] }, { cadence: "weekly", lock: "first_pitch" }]) {
    assert.equal("lockDays" in resolveRules({ lineups } as any).lineups, false, JSON.stringify(lineups));
  }
  assert.deepEqual(lockDaysOf(resolveRules({ lineups: MWF } as any), 1), [3, 5]);
  assert.deepEqual(lockDaysOf(resolveRules({ lineups: { ...MWF, lockDays: [1, 3] } } as any), 1), [3], "the start day is left out");
  assert.deepEqual(lockDaysOf(resolveRules({ lineups: { ...MWF, lockDays: [0, 3] } } as any), 4), [0, 3], "in week order from a Thursday start");
  assert.equal(validateRules({ lineups: MWF } as any), null);
  assert.equal(validateRules({ lineups: { ...MWF, lockDays: [7] } } as any), "Extra Lock Days must be days of the week.");
});

test("the Rules page and the hints name every lineup period", () => {
  assert.equal(weekLockPeriods(1, [5]), "Monday to Thursday and Friday to Sunday");
  assert.equal(weekLockPeriods(1, [3, 5]), "Monday to Tuesday, Wednesday to Thursday and Friday to Sunday");
  assert.equal(weekLockPeriods(1, [2, 5]), "Monday, Tuesday to Thursday and Friday to Sunday");
  assert.equal(lockDaysHint(1, []), "Lineups lock once a week.");
  assert.equal(lockDaysHint(1, [3, 5]), "3 lineup periods a week: Monday to Tuesday, Wednesday to Thursday and Friday to Sunday.");
  const words = (lineups: object, settings: object = {}) => lineupRuleWords(resolveRules({ lineups } as any), settings);
  assert.deepEqual(words(FRI), { short: "Twice a week, Mon and Fri, lock at first pitch", text: "Set twice a week, Monday to Thursday and Friday to Sunday. The lineup locks at each period's first pitch and holds all period; adds, drops and trades made during a period land the following period." });
  assert.equal(words(MWF).short, "3 times a week, Mon, Wed and Fri, lock at first pitch");
  assert.match(words(MWF).text, /^Set 3 times a week, Monday to Tuesday, Wednesday to Thursday and Friday to Sunday\./);
  assert.equal(words({ ...FRI, lock: "13:00" }).short, "Twice a week, Mon and Fri, lock at 1:00 PM ET");
  assert.match(words({ ...FRI, lockScope: "player" }).text, /^Set twice a week, Monday to Thursday and Friday to Sunday\. Each player locks at his club's first game of the period/);
  assert.match(words({ ...FRI, lockDays: [4] }, { schedule: { period: { kind: "weekly", startDay: 0 } } }).text, /^Set twice a week, Sunday to Wednesday and Thursday to Saturday\./);
  assert.equal(lockUnit(resolveRules({ lineups: FRI } as any), {}), "period");
  assert.equal(lockUnit(resolveRules({ lineups: { cadence: "weekly", lock: "first_pitch" } } as any), {}), "week");
  for (const t of [words(MWF).text, SETTINGS_HELP.lockDays.help, SETTINGS_HELP.lockDays.example ?? ""]) assert.doesNotMatch(t, /—/);
});

test("League Settings and the app offer the lock days under a weekly deadline, any days but the week's start", () => {
  const league = (settings: any): SettingsLeague => ({ kind: "dynasty", leagueType: "dynasty", state: "predraft", teamCount: 12, settings: { scoring: { format: "h2h_points" }, roster: { slots: { C: 1, BN: 2 } }, ...settings } });
  const spec = settingFieldSpec("rules.lineups.lockDays")!;
  const weekly = settingsFacts(league({ rules: { lineups: { cadence: "weekly", lock: "first_pitch" } } }));
  const off = settingField(spec, weekly);
  assert.deepEqual([off.value, off.valueText, off.label], [[], "None", "Extra Lock Days"]);
  assert.deepEqual(off.options?.map((o) => o.label), ["Sunday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]);
  const ok = checkSettingChanges([{ key: "rules.lineups.lockDays", value: [5, 3] }], weekly);
  assert.ok("changes" in ok, JSON.stringify(ok));
  const plan = planSettingChanges(ok.changes, weekly);
  assert.deepEqual(plan.after.rules.lineups.lockDays, [3, 5]);
  assert.deepEqual(plan.lines.map((l) => [l.label, l.before, l.after]), [["Extra Lock Days", "None", "Wednesday, Friday"]]);
  const on = settingsFacts(league({ rules: { lineups: MWF } }));
  assert.equal(settingField(spec, on).valueText, "Wednesday, Friday");
  const cleared = planSettingChanges([{ key: "rules.lineups.lockDays", value: [] }], on);
  assert.equal(resolveRules(cleared.after.rules).lineups.lockDays, undefined, "none clears it");
  assert.ok("refusal" in checkSettingChanges([{ key: "rules.lineups.lockDays", value: [1] }], weekly), "the week's own start day is not offered");
  const daily = checkSettingChanges([{ key: "rules.lineups.lockDays", value: [5] }], settingsFacts(league({ rules: { lineups: { cadence: "daily", lock: "first_pitch" } } })));
  assert.ok("refusal" in daily && daily.refusal.code === "not_offered");
});
