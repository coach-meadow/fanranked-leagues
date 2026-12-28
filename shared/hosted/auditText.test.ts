import { test } from "node:test";
import assert from "node:assert/strict";
import { auditFeedText, auditLogText, LOG_ONLY_ACTIONS, type AuditNames } from "./auditText";

const TEAMS: Record<string, string> = { t1: "The Soto Show", t2: "Rally Boys" };
const PLAYERS: Record<string, string> = { p1: "Aaron Judge" };
const names: AuditNames = { team: (id) => TEAMS[String(id)] ?? null, player: (id) => PLAYERS[String(id)] ?? null };
const log = (action: string, payload: unknown) => auditLogText(action, payload, names);

/** Every log-only action, with the row its writer leaves and the sentence the log prints. */
const CASES: [string, unknown, string][] = [
  ["commissioner_transferred", { to: "u2", franchiseId: "t2", franchiseName: "Rally Boys" }, "Commissioner role handed to the manager of Rally Boys"],
  ["seat_opened", { franchiseId: "t2", franchiseName: "Rally Boys", userId: "u2", managerName: "Bob" }, "Rally Boys opened for a new manager"],
  ["manager_removed", { franchiseId: "t2", franchiseName: "Rally Boys", userId: "u2", managerName: "Bob", teamRemoved: false }, "Bob removed from Rally Boys"],
  ["team_assigned", { franchiseId: "t2", franchiseName: "Rally Boys", userId: "u1", managerName: "Sam", alsoRuns: "The Soto Show" }, "Rally Boys assigned to Sam"],
  ["manager_joined", { franchiseId: "t2", franchiseName: "Rally Boys", userId: "u4", door: "invite" }, "Rally Boys joined with the invite link"],
  ["invite_dismissed", { email: "bob@example.com" }, "Emailed invite to bob@example.com dismissed"],
  ["co_commissioner_named", { franchiseId: "t2", franchiseName: "Rally Boys", userId: "u2", managerName: "Bob", on: true }, "Bob named co-commissioner"],
  ["co_manager_added", { franchiseId: "t2", franchiseName: "Rally Boys", userId: "u3", managerName: "Cal" }, "Cal joined Rally Boys as a co-manager"],
  ["co_manager_removed", { franchiseId: "t2", franchiseName: "Rally Boys", userId: "u3", managerName: "Cal" }, "Cal removed as a co-manager of Rally Boys"],
  ["co_manager_left", { franchiseId: "t2", franchiseName: "Rally Boys", userId: "u3", managerName: "Cal" }, "Cal stopped co-managing Rally Boys"],
  ["co_manager_link", { franchiseId: "t2", franchiseName: "Rally Boys", on: false }, "Co-manager link turned off for Rally Boys"],
  ["team_handed_over", { franchiseId: "t2", franchiseName: "Rally Boys", userId: "u3", managerName: "Cal" }, "Rally Boys handed over to Cal"],
  ["roster_edit_retro", { franchiseName: "The Soto Show", toFranchiseName: null, effectiveDate: "2026-09-03", add: "p1", drop: null, names: { p1: "Aaron Judge" } }, "Roster edited for The Soto Show, effective Sep 3"],
  ["transaction_reversed", { franchiseId: "t1", kind: "add", add: "p1" }, "Move reversed for The Soto Show"],
  ["keeper_cost_set", { playerId: "p1", franchiseId: "t1", round: 5, kept: 1, keptTotal: 2, price: 12, priceField: "paid", reason: "Kept in 2025 on the old site" }, "Keeper record fixed for Aaron Judge (The Soto Show): round 5, kept 1 season in a row and 2 in all, price paid $12 (Kept in 2025 on the old site)"],
  ["waivers_run", { processed: 3, awarded: 2, invalid: 1, mode: "faab" }, "Waivers run: 3 claims processed, 2 awarded"],
  ["waiver_awarded", { franchiseId: "t1", playerId: "p1", bid: 12, dropPlayerId: null }, "The Soto Show won Aaron Judge on waivers for $12"],
  ["waiver_order_set", { order: ["t1", "t2"], preset: "reverse_standings" }, "Waiver order set to reverse standings"],
  ["faab_adjusted", { franchiseId: "t1", amount: -12, season: 2026, reason: null }, "FAAB adjusted for The Soto Show: -$12 (2026)"],
  ["cant_drop_updated", { added: ["p1", "p2"], removed: ["p3"], count: 4 }, "Can't-drop list updated: 2 added, 1 removed"],
  ["team_locked", { franchiseId: "t1", note: null }, "The Soto Show locked"],
  ["team_unlocked", { franchiseId: "t1", note: null }, "The Soto Show unlocked"],
  ["team_permissions_changed", { franchiseId: "t1", off: ["trades", "drops"] }, "The Soto Show: Trades and Drops off"],
  ["trade_executed", { tradeId: "x", assets: [{ kind: "player", from: "t1", to: "t2" }, { kind: "player", from: "t2", to: "t1" }] }, "Trade executed between The Soto Show and Rally Boys"],
  ["trade_reversed", { tradeId: "x", assets: [{ kind: "player", from: "t1", to: "t2" }], reason: "Entered by mistake" }, "Trade reversed between The Soto Show and Rally Boys (Entered by mistake)"],
  ["playoffs_started", { teams: 6, seeds: {}, round1: 2 }, "Playoffs started with 6 teams"],
  ["playoff_round_created", { round: 2, matchups: 2 }, "Playoffs advanced to round 2 (2 matchups)"],
  ["playoff_champion", { franchiseId: "t2" }, "Rally Boys won the championship"],
  ["consolation_champion", { franchiseId: "t1" }, "The Soto Show won the consolation bracket"],
  ["toilet_bowl_loser", { franchiseId: "t1" }, "The Soto Show finished last in the toilet bowl"],
  ["week_rescored", { week: 5, changed: 1, dates: [] }, "Week 5 re-scored: 1 result changed"],
  ["season_rescored", { weeks: [1, 2, 3], changed: 2, rescored: [] }, "3 finished weeks re-scored with the current scoring rules: 2 results changed"],
  ["dues_paid", { franchiseId: "t1", season: 2026, method: "manual" }, "Dues marked paid for The Soto Show (2026)"],
  ["dues_payment", { franchiseId: "t1", season: 2026, paid: 40, total: 60, of: 100 }, "Payment of $40 recorded for The Soto Show ($60 of $100, 2026)"],
  ["dues_waived", { franchiseId: "t1", season: 2026 }, "Dues waived for The Soto Show (2026)"],
  ["dues_refunded", { franchiseId: "t1", season: 2026 }, "Dues refunded for The Soto Show (2026)"],
  ["dues_undone", { franchiseId: "t1", season: 2026 }, "Dues for The Soto Show set back to due (2026)"],
  ["dues_amounts", { season: 2026, amounts: {}, updated: 3 }, "Dues amounts set for 2026"],
  ["dues_reminded", { season: 2026, sent: 2, skipped: 0, unclaimed: 1 }, "Dues reminder sent to 2 teams (2026)"],
  ["board_thread", { postId: "b1", title: "Trade deadline talk", poll: false }, "Thread posted on the board: Trade deadline talk"],
  ["board_removed", { postId: "b1", thread: true }, "Board thread removed"],
  ["board_pinned", { postId: "b1", title: "Trade deadline talk", pinned: true }, "Pinned a board post: Trade deadline talk"],
  ["bracket_started", { size: 16, seeds: [] }, "Prospect bracket started with 16 players"],
  ["bracket_round_closed", { round: 2, winners: [] }, "Prospect bracket round 2 closed"],
  ["bracket_cleared", {}, "Prospect bracket cleared"],
  ["slot_override_set", { name: "Aaron Judge", franchiseName: "Rally Boys", slot: "minors", ends: "opening_day", until: "2027-03-24" }, "The commissioner put Aaron Judge (Rally Boys) in a Minors spot until Opening Day"],
  ["pick_owners_set", { lines: ["2027 1st (Rally Boys) from Rally Boys to The Soto Show"] }, "The commissioner set who owns 1 draft pick: 2027 1st (Rally Boys) from Rally Boys to The Soto Show"],
];

test("every log-only action reads as a sentence naming its team, player and amount", () => {
  assert.deepEqual(CASES.map(([a]) => a).sort(), [...LOG_ONLY_ACTIONS].sort(), "every log-only sentence is pinned here");
  for (const [action, payload, text] of CASES) {
    assert.equal(log(action, payload), text, action);
    assert.doesNotMatch(log(action, payload), /—/, `${action}: no em-dashes`);
  }
});

test("variants: a gain, a reason, a lock note, a move between teams, a card payment, a reply, presets", () => {
  assert.equal(log("faab_adjusted", { franchiseId: "t2", amount: 5, season: 2027, reason: "late trade" }), "FAAB adjusted for Rally Boys: +$5 (2027, late trade)");
  assert.equal(log("team_locked", { franchiseId: "t2", note: "Inactive owner" }), "Rally Boys locked: Inactive owner");
  assert.equal(log("roster_edit_retro", { franchiseName: "The Soto Show", toFranchiseName: "Rally Boys", effectiveDate: "2026-08-01", drop: "p1", names: { p1: "Aaron Judge" } }), "Roster edited: Aaron Judge moved from The Soto Show to Rally Boys, effective Aug 1");
  assert.equal(log("dues_paid", { franchiseId: "t1", season: 2026, method: "stripe" }), "Dues paid by card for The Soto Show (2026)");
  assert.equal(log("board_removed", { postId: "b2", thread: false }), "Board reply removed");
  assert.equal(log("board_thread", { postId: "b3", title: "MVP?", poll: true }), "Poll posted on the board: MVP?");
  assert.equal(log("waiver_order_set", { preset: "reverse_draft" }), "Waiver order set to reverse draft order");
  assert.equal(log("waiver_order_set", { order: ["t1"] }), "Waiver order set");
  assert.equal(log("cant_drop_updated", { added: [], removed: [], count: 0 }), "Can't-drop list updated");
  assert.equal(log("commissioner_transferred", {}), "Commissioner role handed over");
  // A team the league no longer has still reads as a sentence.
  assert.equal(log("team_locked", { franchiseId: "gone" }), "A team locked");
  assert.equal(auditLogText("faab_adjusted", { franchiseId: "t1", amount: -3, season: 2026 }), "FAAB adjusted for a team: -$3 (2026)", "no names at hand");
});

test("seat, board pin and by-hand re-score variants: a removed team, a manager with no name, an unpin, the commissioner's re-score", () => {
  assert.equal(log("week_rescored", { week: 14, changed: 0, total: 6, byHand: true }), "Week 14 re-scored by the commissioner: 0 results changed");
  assert.equal(log("board_pinned", { postId: "b1", title: "MVP?", pinned: false }), "Unpinned a board post: MVP?");
  assert.equal(log("board_pinned", { postId: "b1", title: null, pinned: true }), "Pinned a board post");
  assert.equal(log("manager_removed", { franchiseId: "gone", franchiseName: "Old Team", managerName: "Bob", teamRemoved: true }), "Old Team removed from the league (Bob)");
  assert.equal(log("manager_removed", { franchiseId: "t1", franchiseName: null, managerName: null, teamRemoved: false }), "The manager removed from The Soto Show", "today's team name when the row has none");
  assert.equal(log("team_assigned", { franchiseId: "t2", franchiseName: "Rally Boys", managerName: null, alsoRuns: "The Soto Show" }), "Rally Boys assigned to the manager of The Soto Show");
  assert.equal(log("co_commissioner_named", { franchiseId: "t2", franchiseName: "Rally Boys", managerName: null, on: false }), "The manager of Rally Boys removed as co-commissioner");
  assert.equal(log("co_commissioner_named", { franchiseId: null, franchiseName: null, managerName: null, on: true }), "A manager named co-commissioner");
  assert.equal(log("seat_opened", { franchiseId: "gone" }), "A team opened for a new manager");
  assert.equal(log("manager_joined", { franchiseId: "t1", door: "claim" }), "The Soto Show claimed with its claim link");
});

test("the feed's sentences are the log's too, and only the feed's actions reach the activity feed", () => {
  assert.equal(log("roster_edit", { franchiseName: "The Soto Show" }), "Roster edited for The Soto Show");
  assert.equal(auditFeedText("roster_edit", { franchiseName: "The Soto Show" }), "Roster edited for The Soto Show");
  assert.equal(auditFeedText("settings_updated", { sections: [] }), "Settings updated");
  for (const action of LOG_ONLY_ACTIONS) assert.equal(auditFeedText(action, {}), null, `${action} stays out of the activity feed`);
  assert.equal(log("something_new", {}), "something new", "an action with no sentence yet reads as its name");
});
