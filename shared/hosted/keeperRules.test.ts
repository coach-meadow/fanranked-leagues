import { test } from "node:test";
import assert from "node:assert/strict";
import { rolloverRosterRule } from "./keeperRules";

test("rolloverRosterRule: redraft releases everyone, keeper cuts later, dynasty and unknown keep all", () => {
  assert.equal(rolloverRosterRule({ kind: "dynasty", leagueType: "redraft", settings: {} }), "release_all");
  assert.equal(rolloverRosterRule({ kind: "dynasty", leagueType: "redraft", settings: { keepers: { count: 0 } } }), "release_all");
  assert.equal(rolloverRosterRule({ leagueType: "redraft", settings: null }), "release_all", "no kind is a season-long league");
  assert.equal(rolloverRosterRule({ kind: "dynasty", leagueType: "keeper", settings: { keepers: { count: 3 } } }), "keeper_cut");
  assert.equal(rolloverRosterRule({ kind: "dynasty", leagueType: "dynasty", settings: {} }), "keep_all");
  assert.equal(rolloverRosterRule({ kind: "dynasty", leagueType: "dynasty", settings: { keepers: { count: 5 } } }), "keeper_cut", "today's rule: a keeper count cuts, whatever the type");
  assert.equal(rolloverRosterRule({ kind: "dynasty", leagueType: "keeper", settings: {} }), "keep_all", "a keeper league with no count yet keeps everyone, as today");
  assert.equal(rolloverRosterRule({ kind: "dynasty", leagueType: null, settings: {} }), "keep_all");
  assert.equal(rolloverRosterRule({ kind: "dynasty", leagueType: "legacy", settings: {} }), "keep_all");
});

test("LS6: what a keeper cost save is checked against: a pending startup draft, else the settings' format with none, else nothing once the last one finished", async () => {
  const { keeperSaveDraft, keeperLastDraft } = await import("./keeperPreview");
  assert.equal(keeperSaveDraft({ pending: "auction", lastFinished: "snake" }, {}), "auction", "a startup draft not finished yet");
  assert.equal(keeperSaveDraft({ pending: null, lastFinished: "auction" }, {}), null, "the newest finished: the next format is not decided");
  assert.equal(keeperSaveDraft(null, {}), "snake", "no startup draft: the settings' format (wizard parity)");
  assert.equal(keeperSaveDraft(null, { draft: { format: "auction" } }), "auction");
  assert.equal(keeperLastDraft({ pending: null, lastFinished: "auction" }), "auction");
  assert.equal(keeperLastDraft({ pending: "snake", lastFinished: "auction" }), null, "a pending draft decides the format");
  assert.equal(keeperLastDraft(null), null);
});
