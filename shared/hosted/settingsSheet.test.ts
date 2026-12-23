/**
 * League Settings' League Sheet: the league's settings step by step in words, read from the owners
 * the phone app's catalog and the Rules tab read, and what is not saved yet.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { settingsCatalog, settingsFacts } from "./settingsFields";
import { SETTINGS_STEPS, stepOfSection } from "./settingsSteps";
import { changeLine } from "./changeLine";
import { contractLeagueKeepers } from "./keeperTemplates";
import { markSheetChanges, settingsSheet, settingsSheetHeadLine, settingsWithEdits, sheetChanges, type SheetLeague } from "./settingsSheet";

const league = (settings: Record<string, unknown> = {}, o: Partial<SheetLeague> = {}): SheetLeague => ({ kind: "dynasty", leagueType: "dynasty", state: "predraft", teamCount: 12, name: "Sheet Check", seasonYear: 2027, visibility: "private", settings, ...o });
const SETTINGS = { scoring: { format: "h2h_categories", categories: ["R", "HR", "RBI", "SB", "AVG", "W", "SV", "K_P", "ERA", "WHIP"] }, roster: { slots: { C: 1, "1B": 1, OF: 3, SP: 5, RP: 2, BN: 5, IL: 2 } }, playoffs: { teams: 6 }, dues: { amount: 100 }, trades: { review: "commissioner" } };

test("the header says the type, the size and the season, as the wizard's sheet does", () => {
  assert.equal(settingsSheetHeadLine(league()), "Dynasty · 12 Teams · 2027 Season");
  assert.equal(settingsSheetHeadLine(league({ keepers: contractLeagueKeepers(260) })), "Contract · 12 Teams · 2027 Season");
});

test("every setting of the phone app's catalog is on the sheet once, on the step its section sits on", () => {
  const lg = league(SETTINGS);
  const sheet = settingsSheet(lg);
  const at = new Map(sheet.flatMap((g) => g.rows.map((r) => [r.key, g.step] as const)));
  for (const group of settingsCatalog(settingsFacts(lg))) for (const sec of group.sections) for (const f of sec.fields) {
    assert.equal(at.get(f.key), stepOfSection(sec.key), `${f.key} is on the wrong step`);
    const row = sheet.flatMap((g) => g.rows).find((r) => r.key === f.key)!;
    assert.equal(row.value, f.valueText);
    assert.equal(row.label, f.label);
  }
  // No key twice on a step, and the sections come in page order.
  for (const g of sheet) assert.equal(new Set(g.rows.map((r) => r.key)).size, g.rows.length, `${g.step} lists a row twice`);
  const order = sheet.map((g) => SETTINGS_STEPS.indexOf(g.step));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test("the settings edited as a list read from the Rules tab's lines, and the key rows are the wizard's", () => {
  const sheet = settingsSheet(league(SETTINGS));
  const row = (key: string) => sheet.flatMap((g) => g.rows).find((r) => r.key === key);
  assert.match(row("sum.scoring")!.value, /5x5/);
  assert.match(row("sum.roster")!.value, /hitters/i);
  assert.equal(row("sum.playoffs")!.value, "6 Teams");
  assert.equal(row("sum.roster")!.section, "slots");
  assert.ok(row("sum.roster")!.keyRow && row("scoring.format")!.keyRow && row("trades.review")!.keyRow && row("dues.amount")!.keyRow);
  assert.equal(row("trades.expiryHours")!.keyRow, false);
  assert.equal(row("visibility")!.value, "Private");
  assert.equal(row("membership.openJoin")!.value, "On");
  // A step with nothing to list has no section; a step the page does not show is left out.
  assert.ok(!sheet.some((g) => g.step === "tools" || g.step === "danger"));
  assert.ok(!settingsSheet(league(SETTINGS), ["basics", "scoring"]).some((g) => g.step === "money"));
});

test("the sheet reads the form as edited: an edit marks its row and says what changed", () => {
  const saved = settingsSheet(league(SETTINGS));
  const edited = settingsWithEdits(SETTINGS, { dues: { amount: 150 }, trades: { review: "none" } });
  // A block's own keys replace the stored ones; the rest of the block and every other block stay.
  assert.deepEqual(edited.dues, { amount: 150 });
  assert.deepEqual(edited.playoffs, SETTINGS.playoffs);
  const now = markSheetChanges(saved, settingsSheet(league(edited)));
  const changed = now.flatMap((g) => g.rows.filter((r) => r.changed).map((r) => r.key));
  assert.ok(changed.includes("dues.amount") && changed.includes("trades.review"));
  assert.equal(now.find((g) => g.step === "money")!.changed, 1);
  const lines = sheetChanges(saved, now).map(changeLine);
  assert.ok(lines.includes("Dues per Team: $100 to $150"), lines.join(" | "));
  // Nothing edited: nothing marked, nothing listed.
  const same = markSheetChanges(saved, settingsSheet(league(settingsWithEdits(SETTINGS, {}))));
  assert.equal(same.reduce((n, g) => n + g.changed, 0), 0);
  assert.deepEqual(sheetChanges(saved, same), []);
});

test("a changed answer as a sentence: changed, added, no longer used", () => {
  assert.equal(changeLine({ label: "Rounds", from: "23", to: "31" }), "Rounds: 23 to 31");
  assert.equal(changeLine({ label: "FAAB Budget", from: null, to: "$100" }), "FAAB Budget: $100 (added)");
  assert.equal(changeLine({ label: "FAAB Budget", from: "$100", to: null }), "FAAB Budget: no longer used");
});
