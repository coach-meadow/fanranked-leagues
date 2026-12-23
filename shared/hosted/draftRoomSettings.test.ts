/** Draft Room Settings: the defaults and the check a save goes through. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { revealNote, roomSettingsOf, roomSettingsPatch, tvShowChoices } from "./draftRoomSettings";

test("defaults: phones and the commissioner, straight in, suspense, the board", () => {
  assert.deepEqual(roomSettingsOf(null), { source: "phones", phonePicks: "straight", reveal: "suspense", tv: "auto", replay: null });
  assert.deepEqual(roomSettingsOf({ reveal: "off", tv: "bogus" as never }), { source: "phones", phonePicks: "straight", reveal: "off", tv: "auto", replay: null });
});

test("a save: only known choices, named by their label when refused", () => {
  assert.deepEqual(roomSettingsPatch({ reveal: "instant", tv: "needs" }), { patch: { reveal: "instant", tv: "needs" } });
  assert.deepEqual(roomSettingsPatch({ source: "commish", phonePicks: "approve" }), { patch: { source: "commish", phonePicks: "approve" } });
  assert.match((roomSettingsPatch({ reveal: "loud" }) as { error: string }).error, /^The Pick Is In must be one of: Suspense, Right Away, Off\.$/);
  assert.deepEqual(roomSettingsPatch({}), { error: "Nothing to change." });
  assert.deepEqual(roomSettingsPatch({ replay: { pickNo: 1, at: 1 } }), { error: "Nothing to change." }, "Show Last Pick Again has its own route");
});

test("words: Keepers only where the draft has keepers; a note for each reveal", () => {
  assert.ok(!tvShowChoices(false).some(([k]) => k === "keepers"));
  assert.deepEqual(tvShowChoices(true).map(([, l]) => l), ["Auto", "Board", "Open Spots", "Best Available", "Keepers"]);
  assert.match(revealNote("suspense"), /3 seconds/);
});
