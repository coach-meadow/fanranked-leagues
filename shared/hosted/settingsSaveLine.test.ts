import { test } from "node:test";
import assert from "node:assert/strict";
import { announcedSections, settingsSectionName, settingsUpdatedLine } from "./settingsSaveLine";
import { activityView } from "./activityView";
import { feedLineFor } from "./chatChannels";

test("a settings save names its sections as the Settings pages do, not as stored keys", () => {
  // The Dec 4 line read "scoring, roster, keepers, dues, trades, rollover, tiebreakers, schedule, draft, autoStart, pool, divisions, waivers, playoffs."
  assert.equal(
    settingsUpdatedLine(["scoring", "roster", "keepers", "dues", "trades", "rollover", "tiebreakers", "schedule", "draft", "autoStart", "pool", "divisions", "waivers", "playoffs"]),
    "The commissioner updated league settings: Scoring, Rosters, Keepers, Dues, Trades, Rollover, Tie-Breakers, Schedule, Draft, Auto-Start, Player Pool, Divisions, Waivers, Playoffs.",
  );
  assert.equal(settingsUpdatedLine(["calendar"]), "The commissioner updated league settings: League Calendar.");
  // A section with no name of its own reads as its key in Title Case, never as the key.
  assert.equal(settingsSectionName("fantraxDraft"), "Fantrax Draft");
  assert.equal(settingsSectionName("rules"), "Rules");
});

test("a save of bookkeeping alone posts no line; beside rules it is left out of the list", () => {
  // Each Got It on the import review card saved { setup: ... } and posted "settings: setup."
  assert.equal(settingsUpdatedLine(["setup"]), null);
  assert.equal(settingsUpdatedLine(["membership"]), null);
  assert.equal(settingsUpdatedLine(["template", "setup"]), null);
  assert.equal(settingsUpdatedLine([]), null);
  assert.deepEqual(announcedSections(["setup", "rules", "membership"]), ["rules"]);
  assert.equal(settingsUpdatedLine(["setup", "rules"]), "The commissioner updated league settings: Rules.");
});

test("the line still lands in the Rules feed and reads as a settings update in the activity list", () => {
  const line = settingsUpdatedLine(["roster", "waivers"])!;
  assert.equal(feedLineFor(line).feedKey, "rules");
  assert.deepEqual(activityView("system", line, []), { type: "league", text: "Settings updated: Rosters, Waivers" });
});
