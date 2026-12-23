/**
 * The ledger and trade report rules moved out of the website's client and route bodies so the app reads
 * the same: a league vote's tally and the viewer's vote, the line under a ledger move, a ledger move's filter tab and
 * teams, who may vote and who may reverse, the trade report's mode names and which trees it shows.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ledgerFootnote, myVoteOf, reviewOutcome, voteCounts } from "./transactions";
import { ledgerListable, ledgerMoveKind, ledgerTeams, matchesFilter } from "./historyMoves";
import { commissionerMayReverse, mayVoteOnTrade, tradeActions } from "./trades";
import { tradeTreeShown, VALUE_MODE_HINT, VALUE_MODE_LABEL, VALUE_MODES } from "./tradeHistoryWalk";

test("voteCounts and myVoteOf: the tally, and the acting team's vote before a sibling's", () => {
  assert.deepEqual(voteCounts({ a: "veto", b: "approve", c: "veto" }), { approves: 1, vetoes: 2 });
  assert.deepEqual(voteCounts(null), { approves: 0, vetoes: 0 });
  assert.equal(myVoteOf({ a: "veto", b: "approve" }, "b", ["a", "b"]), "approve");
  assert.equal(myVoteOf({ a: "veto" }, "b", ["a", "b"]), "veto", "a sibling's vote when the acting team has none");
  assert.equal(myVoteOf({ a: "veto" }, null, ["a"]), null, "no team, no vote");
  assert.equal(myVoteOf({}, "b", ["b"]), null);
  // reviewOutcome reads the same tally as before the move.
  const policy = { mode: "vote" as const, votesToVeto: 2, windowHours: 48, reviewHours: 72 };
  assert.equal(reviewOutcome(policy, { mode: "vote", votes: { a: "veto", b: "veto" }, windowEndsAt: null }, 3, 0), "rejected");
  assert.equal(reviewOutcome(policy, { mode: "vote", votes: { a: "approve", b: "approve" }, windowEndsAt: null }, 3, 0), "approved");
});

test("ledgerFootnote: the website's ledger line, word for word", () => {
  assert.equal(ledgerFootnote("review", { mode: "vote", hoursLeft: 31, votes: { a: "veto", b: "approve", c: "approve" } }), "League vote: 1 veto, 2 approves, closes in 31h");
  assert.equal(ledgerFootnote("review", { mode: "vote", hoursLeft: null, votes: { a: "veto", b: "veto", c: "approve" } }), "League vote: 2 vetoes, 1 approve");
  assert.equal(ledgerFootnote("review", { mode: "window", hoursLeft: 5 }), "Goes through in 5h unless the commissioner stops it");
  assert.equal(ledgerFootnote("review", { mode: "window", hoursLeft: null }), "Goes through in 0h unless the commissioner stops it");
  assert.equal(ledgerFootnote("review", { mode: "commissioner" }), "Waiting on the commissioner");
  assert.equal(ledgerFootnote("reversed", { reason: "removed Extra 20" }), "removed Extra 20");
  assert.equal(ledgerFootnote("executed", {}), null);
  assert.equal(ledgerFootnote("executed", null), null);
});

test("ledgerMoveKind, ledgerTeams and ledgerListable: the website's card rules for the filter tabs and the team filter", () => {
  const name = (id: string) => `Team ${id}`;
  assert.equal(ledgerMoveKind({ kind: "trade" }), "trade");
  assert.equal(ledgerMoveKind({ kind: "waiver", payload: { playerId: "p1" } }), "claim");
  assert.equal(ledgerMoveKind({ kind: "commissioner", payload: { add: "p1" } }), "commish");
  assert.equal(ledgerMoveKind({ kind: "add_drop", payload: { add: "p1", drop: "p2" } }), "add_drop");
  assert.equal(ledgerMoveKind({ kind: "add_drop", payload: { drop: "p2" } }), "drop", "an add_drop row with only a drop reads as a drop");
  assert.equal(ledgerMoveKind({ kind: "add", payload: { add: "p1" } }), "add");
  assert.equal(ledgerMoveKind({ kind: "add", payload: {} }), "other");
  const trade = { kind: "trade", franchiseId: "a", payload: { assets: [{ from: "a", to: "b" }, { from: "b", to: "a" }, { from: "c", to: "a" }] } };
  assert.deepEqual(ledgerTeams(trade), ["a", "b", "c"]);
  assert.deepEqual(ledgerTeams({ kind: "add", franchiseId: "a" }), ["a"]);
  assert.deepEqual(ledgerTeams({ kind: "add", franchiseId: null }), []);
  assert.deepEqual(ledgerListable(trade, name), { kind: "trade", added: [], dropped: [], sides: [{ teamId: "a", teamName: "Team a" }, { teamId: "b", teamName: "Team b" }, { teamId: "c", teamName: "Team c" }] });
  const claim = ledgerListable({ kind: "waiver", franchiseId: "b", payload: { franchiseId: "b", playerId: "p1", dropPlayerId: "p2" } }, name);
  assert.deepEqual(claim, { kind: "claim", added: ["p1"], dropped: ["p2"], teamId: "b", teamName: "Team b" });
  assert.ok(matchesFilter(claim, "waiver") && matchesFilter(claim, "add") && matchesFilter(claim, "drop") && !matchesFilter(claim, "trade"));
  assert.deepEqual(ledgerListable({ kind: "drop", franchiseId: "x", payload: { franchiseId: "a", drop: "p3" } }, name), { kind: "drop", added: [], dropped: ["p3"], teamId: "a", teamName: "Team a" }, "the payload's team wins, as on the card");
});

test("mayVoteOnTrade is tradeActions' vote; commissionerMayReverse wants a commissioner and an executed move", () => {
  const o = { mine: "k", teams: ["a", "b"], underReview: true, reviewMode: "vote", siblings: ["k"] };
  assert.equal(mayVoteOnTrade(o), true);
  assert.equal(mayVoteOnTrade({ ...o, siblings: ["k", "a"] }), false, "a sibling in the deal");
  assert.equal(mayVoteOnTrade({ ...o, mine: "a" }), false, "in the deal");
  assert.equal(mayVoteOnTrade({ ...o, mine: null }), false, "no team");
  assert.equal(mayVoteOnTrade({ ...o, reviewMode: "window" }), false);
  assert.equal(mayVoteOnTrade({ ...o, underReview: false }), false);
  assert.equal(tradeActions({ status: "accepted", proposerFranchiseId: "a", acceptances: ["a", "b"] }, { ...o, expired: false }).vote, mayVoteOnTrade(o));
  assert.equal(commissionerMayReverse({ executed: true }, { isCommissioner: true }), true);
  assert.equal(commissionerMayReverse({ executed: false }, { isCommissioner: true }), false);
  assert.equal(commissionerMayReverse({ executed: true }, { isCommissioner: false }), false);
});

test("the trade report's modes and trees: the website's names, and a tree only for an asset traded on", () => {
  assert.deepEqual(VALUE_MODES.map((m) => VALUE_MODE_LABEL[m]), ["While on Their Roster", "Wherever They Played"]);
  assert.ok(VALUE_MODES.every((m) => VALUE_MODE_HINT[m].endsWith(".")));
  const leaf = (kind: string) => ({ kind, children: [] as { kind: string; children: never[] }[] });
  assert.equal(tradeTreeShown({ kind: "arrive", children: [leaf("flip")] }), true, "flipped");
  assert.equal(tradeTreeShown({ kind: "arrive", children: [leaf("held")] }), false, "kept");
  assert.equal(tradeTreeShown({ kind: "draft", children: [{ kind: "arrive", children: [leaf("flip")] }] }), true, "the pick's player flipped in turn");
  assert.equal(tradeTreeShown({ kind: "arrive", children: [{ kind: "arrive", children: [leaf("flip")] }] }), false, "only under a draft does a flip one level down count");
});
