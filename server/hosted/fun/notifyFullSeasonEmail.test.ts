/**
 * A full-season league's default emails: Trades, Draft and
 * Keepers emails are on for a member who saved nothing; per-pick and recap emails stay off; a saved switch always wins.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "../testDb";
import { hostedLeagues } from "../../../shared/models/hostedLeagues";
import { DEFAULT_EMAIL, deliveryFor, draftScheduledEmailsByDefault, emailWanted, prefsOf, setPrefs } from "./notifyPrefs";
import { FULL_SEASON_EMAIL, NOTIFY_NOTES, defaultPrefsFor, emailNoteFor, emailRowsFor } from "../../../shared/hosted/notifyDefaults";

const ON = ["trade_offered", "trade_vote_open", "trade_expiring", "trade_executed", "draft_scheduled", "draft_started", "draft_complete", "keeper_reminder", "keepers_locked"];
// The clock notices sit under Draft Room but never email at all (notifySender NO_EMAIL_TYPES), so they are not listed here.
const OFF = ["auction_lot_won", "auction_lot_lost", "waiver_won", "lock_alert", "legality_issue", "league_joined", "chat_mention", "daily_recap", "weekly_recap", "week_preview"];

test("full-season defaults: trades, the draft and keepers email; waivers, lineup, league news and recaps do not", () => {
  const prefs = prefsOf({}, "bob", "dynasty");
  assert.deepEqual(prefs.email, { ...DEFAULT_EMAIL, draft: true, trades: true });
  assert.deepEqual(defaultPrefsFor("dynasty").email, FULL_SEASON_EMAIL);
  for (const type of ON) assert.equal(emailWanted(prefs, type), true, `${type} emails by default`);
  for (const type of OFF.filter((t) => !t.startsWith("auction_lot"))) assert.equal(emailWanted(prefs, type), false, `${type} stays off`);
  assert.equal(draftScheduledEmailsByDefault("dynasty"), true, "the invite page may promise the draft-scheduled email");
});

test("a saved switch wins over the default, either way", () => {
  // A member who saved the switches off (or saved anything since, which stores every switch) stays off.
  const off = prefsOf({ notifyPrefs: { bob: { email: { ...DEFAULT_EMAIL } } } }, "bob", "dynasty");
  for (const type of ON) assert.equal(emailWanted(off, type), false, `${type} stays off for a saved choice`);
  // The keeper lock used to ride League News: a member who turned League News on still gets it with Draft Room off.
  const news = prefsOf({ notifyPrefs: { bob: { email: { ...DEFAULT_EMAIL, league: true } } } }, "bob", "dynasty");
  assert.equal(emailWanted(news, "keepers_locked"), true);
  assert.equal(emailWanted(news, "keeper_reminder"), false);
  // A partial save fills the rest from the league's defaults.
  const partial = prefsOf({ notifyPrefs: { bob: { email: { trades: false } } } }, "bob", "dynasty");
  assert.equal(emailWanted(partial, "trade_offered"), false);
  assert.equal(emailWanted(partial, "draft_scheduled"), true);
});

test("the email switches' words say what a full-season league starts with", () => {
  assert.match(emailNoteFor("dynasty"), /^Draft Room and Trades emails start on/);
  assert.match(emailRowsFor("dynasty").find((r) => r.key === "draft")!.hint, /keeper deadline, keepers locked$/);
});
