import { test } from "node:test";
import assert from "node:assert/strict";
import { SETTINGS_HELP, type SettingsHelpKey } from "./settingsHelp";
import { SETTINGS_GROUPS, SETTINGS_SECTIONS, HELP_ELSEWHERE, allSettingsEntries, settingsIndexEntry, type SettingsSectionKey } from "./settingsCatalog";

const sections = Object.entries(SETTINGS_SECTIONS) as [SettingsSectionKey, (typeof SETTINGS_SECTIONS)[SettingsSectionKey]][];
const inSections = new Set<SettingsHelpKey>(sections.flatMap(([, s]) => ("help" in s ? [...s.help] : [])));

test("every help entry has a home: a League Settings section, or the page HELP_ELSEWHERE names", () => {
  // 89 of 258 entries were in no section on Nov 7 2026, so the search could not find them (draft settings among them).
  const homeless = (Object.keys(SETTINGS_HELP) as SettingsHelpKey[]).filter((k) => !inSections.has(k) && !HELP_ELSEWHERE[k]);
  assert.deepEqual(homeless, [], `give each a section in SETTINGS_SECTIONS or a page in HELP_ELSEWHERE: ${homeless.join(", ")}`);
});

test("a help entry is either in League Settings or elsewhere, never both", () => {
  const both = (Object.keys(HELP_ELSEWHERE) as SettingsHelpKey[]).filter((k) => inSections.has(k));
  assert.deepEqual(both, []);
});

test("every section names a real group and a Title Case label", () => {
  for (const [key, s] of sections) {
    assert.ok(s.group in SETTINGS_GROUPS, `${key}: unknown group ${s.group}`);
    assert.ok(s.label.trim().length > 0, key);
    assert.equal(s.label, s.label.trim(), key);
    assert.ok(/^[A-Z0-9]/.test(s.label), `${key}: a label starts with a capital`);
  }
});

test("settingsIndexEntry: the catalog entry with its key and group name, and a page's overrides on top", () => {
  const e = settingsIndexEntry("keeperLock", { label: "Lock Salaries" });
  assert.equal(e.key, "keeperLock");
  assert.equal(e.label, "Lock Salaries");
  assert.equal(e.groupLabel, "Offseason");
  assert.equal(e.acts, true);
  assert.equal(settingsIndexEntry("lineups", { help: ["ipMax"] }).help?.join(), "ipMax");
  assert.equal(allSettingsEntries().length, sections.length);
});

test("SE1: no trade verdict setting anywhere until a verdict exists: no help entry, no Trade Desk field, no assistant path", () => {
  const help = SETTINGS_HELP as Record<string, unknown>;
  assert.equal(help.tradeConfidence, undefined);
  assert.equal(help.verdictBasis, undefined);
  assert.deepEqual([...SETTINGS_SECTIONS.tradeDesk.help], ["nextSeasonFaab", "tradeAdds", "shopToMany"]);
});
