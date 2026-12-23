import { test } from "node:test";
import assert from "node:assert/strict";
import { editorKeyDateUses, hostedFormatOf, hostedFormatLabel, HOSTED_FORMATS, keyDateUses, tradesEverClosed } from "./leagueType";

test("season-long leagues read the league type, Guillotine and Best Ball from their flags", () => {
  assert.equal(hostedFormatOf({ kind: "dynasty", leagueType: "dynasty" }), "dynasty");
  assert.equal(hostedFormatOf({ kind: "dynasty", leagueType: "keeper" }), "keeper");
  assert.equal(hostedFormatOf({ kind: "dynasty", leagueType: "redraft" }), "redraft");
  assert.equal(hostedFormatOf({ kind: "dynasty", leagueType: "redraft", settings: { guillotine: { enabled: true } } }), "guillotine");
  assert.equal(hostedFormatOf({ kind: "dynasty", leagueType: "redraft", settings: { bestBallLeague: { enabled: true } } }), "best_ball");
  assert.equal(hostedFormatOf({ kind: null, leagueType: null }), "dynasty");
});

test("nine formats, season-long first", () => {
  assert.equal(HOSTED_FORMATS.length, 9);
  assert.deepEqual(HOSTED_FORMATS.slice(0, 5), ["dynasty", "keeper", "redraft", "guillotine", "best_ball"]);
});

test("editorKeyDateUses: the commissioner's editor lists what keyDateUses does, the Draft Date always", () => {
  const redraft = { kind: "dynasty", leagueType: "redraft", state: "in_season", hasPlayedASeason: false, settings: { scoring: { format: "roto_5x5" }, calendar: {} } };
  assert.equal(keyDateUses(redraft).draft, false, "no draft date stored");
  assert.deepEqual(editorKeyDateUses(redraft), { keepers: false, playoffs: false, trades: true, reopen: false });
  assert.equal("draft" in editorKeyDateUses(redraft), false, "the editor is where a draft date gets set, so it always shows");
});
