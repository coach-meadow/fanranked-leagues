/**
 * My Team A: "make sure that we have all the notifications for all types of information that can be
 * sent". Each new switch gates its notices on the channel it names, and every switch starts on so no member's notices
 * change. "please make sure anything can be turned off if you want", so nothing is Always On.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { createTestDb } from "../testDb";
import { hostedLeagues } from "../../../shared/models/hostedLeagues";
import {
  COMMISH_MESSAGES, COMMISH_NOTES, LEAGUE_CHANGES, LEAGUE_PROBLEMS, PAYMENTS, SEASON_RESULTS, deliveryFor, emailWanted, noticeGroupOf, prefsOf, prefsPatchOf, pushWanted, setPrefs, wantsNotification,
} from "./notifyPrefs";
import { NOTIFY_TOP_KEYS, defaultPrefsFor, type NotifyPrefs } from "../../../shared/hosted/notifyDefaults";

/** Each new top-list switch and notices it now gates (they had no switch before and reached the inbox always). */
const GATED: Record<string, string[]> = {
  draftClock: ["on_the_clock", "clock_warning", "draft_seat_swapped", "auction_lot_won", "auction_lot_lost", "fb_field_set", "fb_last_call", "fb_seat_offer", "fb_room_starting"],
  trades: ["trade_offered", "trade_accepted", "trade_countered", "trade_executed", "trade_vetoed", "trade_expiring", "trade_vote_open"],
  claims: ["waiver_won", "waiver_lost", "waiver_invalid", "waiver_skipped", "faab_adjusted"],
  roster: ["legality_issue", "lineup_reminder", "team_locked", "team_unlocked", "cant_drop_added", "keepers_locked", "team_permissions_changed"],
  scores: ["day_scored", "pick_locked_swapped", "fb_round_recap"],
  mentions: ["chat_mention"],
  commishMessages: ["commish_message", "dues_reminder"],
  commishReminders: ["draft_unscheduled", "seats_open_before_draft", "draft_paused_long", "keepers_unsaved", "helper_finished"],
  eliminations: ["fb_eliminated"],
  // "please make sure anything can be turned off if you want". The old Always On list.
  payments: ["dues_paid", "dues_payment", "prize_paid", "prize_won"],
  leagueChanges: ["league_created", "league_renewed", "commissioner_transferred", "co_commissioner_named", "league_pro_granted", "seat_opened", "room_closed"],
  seasonResults: ["champion", "season_closed", "guillotine_out"],
  leagueProblems: ["trade_review_needed", "draft_start_failed", "rollover_failed", "keeper_cut_failed", "waiver_run_failed", "week_unscored", "import_failed"],
  // League Settings Changes.
  settingsChanges: ["settings_changed"],
};

const at = Date.UTC(2027, 5, 1, 16);

test("each new switch mutes its notices in the inbox and push, and nothing else", () => {
  for (const kind of [null, "dynasty", "playoff_draft", "fb_playoff_draft"]) {
    const base = defaultPrefsFor(kind);
    for (const [key, types] of Object.entries(GATED)) {
      assert.ok((NOTIFY_TOP_KEYS as readonly string[]).includes(key));
      const off = { ...base, [key]: false } as NotifyPrefs;
      for (const t of types) {
        assert.equal(wantsNotification(t, base), true, `${t} sends by default`);
        assert.equal(wantsNotification(t, off), false, `${key} off mutes ${t}`);
      }
      // A switch never mutes another switch's notices.
      for (const [other, ts] of Object.entries(GATED)) if (other !== key) for (const t of ts) assert.equal(wantsNotification(t, off), true, `${key} off leaves ${t}`);
    }
  }
  // The draft night reminder now rides Draft Starts in 1 Hour in the inbox too (its email already did).
  assert.equal(wantsNotification("fb_night_reminder", { ...defaultPrefsFor(null), draftReminder: false }), false);
});

test("no notice is Always On: every switch off stops every notice in the inbox, push and email", () => {
  const allOff = { ...defaultPrefsFor("dynasty") } as any;
  for (const k of NOTIFY_TOP_KEYS) allOff[k] = false;
  allOff.email = Object.fromEntries(Object.keys(allOff.email).map((k) => [k, false]));
  allOff.push = Object.fromEntries(Object.entries(allOff.push).map(([k, v]) => [k, k.startsWith("quiet") ? v : false]));
  for (const t of Object.values(GATED).flat()) {
    // The top list holds back every channel (deliveryFor sends nothing when it is off), push included.
    assert.equal(wantsNotification(t, allOff), false, `${t} inbox and push`);
    assert.equal(emailWanted(allOff, t), false, `${t} email`);
  }
  // The four sets cover the old Always On list, and each email switch stops its own notices only.
  assert.equal(PAYMENTS.size + LEAGUE_CHANGES.size + SEASON_RESULTS.size + LEAGUE_PROBLEMS.size, 21);
  const base = defaultPrefsFor(null);
  for (const [key, set] of [["payments", PAYMENTS], ["leagueChanges", LEAGUE_CHANGES], ["seasonResults", SEASON_RESULTS], ["leagueProblems", LEAGUE_PROBLEMS]] as const) {
    const off = { ...base, email: { ...base.email, [key]: false } };
    for (const t of set) if (t !== "prize_won") { assert.equal(emailWanted(base, t), true, t); assert.equal(emailWanted(off, t), false, t); }
  }
  // A prize won still emails under League News, as before.
  assert.equal(emailWanted(base, "prize_won"), false);
  assert.equal(emailWanted({ ...base, email: { ...base.email, league: true } }, "prize_won"), true);
  // A trade waiting on review keeps pushing with Trades push off, as before; League Problems holds back every channel.
  assert.equal(pushWanted({ ...base, push: { ...base.push, trades: false } }, "trade_review_needed", at), true);
  assert.equal(wantsNotification("trade_review_needed", { ...base, leagueProblems: false }), false);
  assert.equal(noticeGroupOf("trade_review_needed"), "trades");
});

test("email: Commissioner Messages and Commissioner Reminders start on and each turns off on its own", () => {
  const p = prefsOf({}, "bob", "dynasty");
  for (const t of [...COMMISH_MESSAGES, ...COMMISH_NOTES]) assert.equal(emailWanted(p, t), true, `${t} emails by default`);
  const noMsgs = prefsOf({ notifyPrefs: { bob: { email: { commish: false } } } }, "bob", "dynasty");
  for (const t of COMMISH_MESSAGES) assert.equal(emailWanted(noMsgs, t), false, t);
  for (const t of COMMISH_NOTES) assert.equal(emailWanted(noMsgs, t), true, t);
  const noNotes = prefsOf({ notifyPrefs: { bob: { email: { commishNotes: false } } } }, "bob", "dynasty");
  for (const t of COMMISH_NOTES) assert.equal(emailWanted(noNotes, t), false, t);
  for (const t of COMMISH_MESSAGES) assert.equal(emailWanted(noNotes, t), true, t);
  // A member who saved prefs before these switches existed still gets them.
  const legacy = prefsOf({ notifyPrefs: { bob: { email: { trades: true, league: false } } } }, "bob", "dynasty");
  assert.equal(emailWanted(legacy, "commish_message"), true);
  // Push for them still follows League Messages, as before.
  assert.equal(pushWanted({ ...p, push: { ...p.push, chat: false } }, "commish_message", at), false);
});

test("the app inbox keeps its six groups: the commissioner's notices read as league notices", () => {
  for (const t of [...COMMISH_MESSAGES, ...COMMISH_NOTES]) assert.equal(noticeGroupOf(t), "league");
  assert.equal(noticeGroupOf("trade_offered"), "trades");
});

test("the save reads every new switch off the request and keeps them", async () => {
  const body = { draftClock: false, trades: false, claims: true, roster: false, scores: false, mentions: false, commishMessages: false, commishReminders: false, eliminations: false, email: { commish: false, commishNotes: false }, bogus: true, pickReminders: "no" };
  const patch = prefsPatchOf(body) as any;
  assert.equal(patch.bogus, undefined);
  assert.equal(patch.pickReminders, undefined);
  assert.equal(patch.draftClock, false);
  const { db } = await createTestDb();
  const [league] = await db.insert(hostedLeagues).values({ name: "S", commissionerUserId: "host", teamCount: 2, seasonYear: 2026, inviteCode: "ns-1", state: "in_season", kind: "dynasty", settings: {} }).returning();
  const saved = await setPrefs(db as any, league, "amy", patch);
  const [fresh] = await db.select().from(hostedLeagues).where(eq(hostedLeagues.id, league.id));
  const read = prefsOf(fresh.settings, "amy", "dynasty");
  for (const k of ["draftClock", "trades", "roster", "scores", "mentions", "commishMessages", "commishReminders", "eliminations"] as const) {
    assert.equal(saved[k], false, k); assert.equal(read[k], false, k);
  }
  assert.equal(read.claims, true);
  assert.equal(read.email.commish, false);
  assert.equal(read.email.commishNotes, false);
  assert.equal(wantsNotification("trade_offered", read), false);
  assert.equal(await deliveryFor(db as any, { type: "trade_offered", userId: "amy", leagueId: league.id }).then((d) => d.deliver), false);
  assert.equal(await deliveryFor(db as any, { type: "trade_offered", userId: "bob", leagueId: league.id }).then((d) => d.deliver), true);
});

test("League Emails Off: Email the League still emails, unless the member turned Commissioner Messages email off", async () => {
  const { db } = await createTestDb();
  const [league] = await db.insert(hostedLeagues).values({
    name: "O", commissionerUserId: "host", teamCount: 2, seasonYear: 2026, inviteCode: "ns-2", state: "in_season", kind: "dynasty",
    settings: { membership: { emailOff: true }, notifyPrefs: { amy: { email: { commish: false } } } },
  }).returning();
  const bob = await deliveryFor(db as any, { type: "commish_message", userId: "bob", leagueId: league.id });
  assert.deepEqual([bob.deliver, bob.email], [true, true]);
  const amy = await deliveryFor(db as any, { type: "commish_message", userId: "amy", leagueId: league.id });
  assert.deepEqual([amy.deliver, amy.email], [true, false]);
  // Dues reminders and the commissioner's own reminders stop under League Emails Off, as every league email does.
  assert.equal((await deliveryFor(db as any, { type: "dues_reminder", userId: "bob", leagueId: league.id })).email, false);
  assert.equal((await deliveryFor(db as any, { type: "draft_unscheduled", userId: "host", leagueId: league.id })).email, false);
  // A dues receipt's email stops too, as before; the inbox and push still go.
  const paid = await deliveryFor(db as any, { type: "dues_paid", userId: "bob", leagueId: league.id });
  assert.deepEqual([paid.deliver, paid.email], [true, false]);
});
