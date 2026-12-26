/** The claim sheets' words and who reads the pending high bids (shared/hosted/waivers.ts), as the website and the app print them. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { claimModeLine, claimSheetLine, highBidsVisibleTo, namedHighBids } from "./waivers";

test("claimModeLine: the FAAB bid line, the priority list, the standings, nothing for a first come league", () => {
  assert.equal(claimModeLine("faab", undefined), "Blind bid. ");
  assert.equal(claimModeLine("faab", null), "No bids yet. ");
  assert.equal(claimModeLine("faab", { bid: 12, team: "Rally Boys" }), "High bid $12, Rally Boys. ");
  assert.equal(claimModeLine("rolling", { bid: 12, team: "Rally Boys" }), "Priority list decides. ");
  assert.equal(claimModeLine("reverse_standings", undefined), "Worst record wins ties. ");
  assert.equal(claimModeLine("continual", undefined), "");
});

test("claimSheetLine: the mode, when claims run and the team's claims already in", () => {
  const runs = "2026-07-02T08:00:00.000Z";
  assert.equal(claimSheetLine({ mode: "faab", highBid: null, nextRunAt: runs, pendingCount: 2, pendingBids: 14 }), "No bids yet. Claims run Thu 4:00 AM ET. You have 2 claims in for $14.");
  assert.equal(claimSheetLine({ mode: "rolling", nextRunAt: null, pendingCount: 1 }), "Priority list decides. You have 1 claim in.");
  assert.equal(claimSheetLine({ mode: "faab", pendingCount: 1 }), "Blind bid. You have 1 claim in for $0.");
  // One space between sentences when a part is missing, and none left at either end.
  assert.equal(claimSheetLine({ mode: "continual", nextRunAt: null, pendingCount: 1 }), "You have 1 claim in.");
  assert.equal(claimSheetLine({ mode: "faab" }), "Blind bid.");
});

test("highBidsVisibleTo: a league that shows them, to a commissioner or a manager; never to a visitor", () => {
  const on = { mode: "faab" as const, showHighBids: true };
  assert.equal(highBidsVisibleTo(on, { isCommissioner: false, franchiseIds: ["a"] }), true);
  assert.equal(highBidsVisibleTo(on, { isCommissioner: true, franchiseIds: [] }), true);
  assert.equal(highBidsVisibleTo(on, { isCommissioner: false, franchiseIds: [] }), false);
  assert.equal(highBidsVisibleTo({ mode: "rolling", showHighBids: true }, { isCommissioner: true, franchiseIds: ["a"] }), false);
  assert.equal(highBidsVisibleTo({ mode: "faab", showHighBids: false }, { isCommissioner: true, franchiseIds: ["a"] }), false);
});

test("namedHighBids: the top pending bid a player, its team named", () => {
  const claims = [
    { playerId: "p1", franchiseId: "a", status: "pending", bid: 5, createdAt: "2026-07-01T10:00:00Z" },
    { playerId: "p1", franchiseId: "b", status: "pending", bid: 9, createdAt: "2026-07-01T11:00:00Z" },
    { playerId: "p2", franchiseId: "gone", status: "pending", bid: 3, createdAt: "2026-07-01T11:00:00Z" },
  ];
  assert.deepEqual(namedHighBids(claims, (id) => ({ a: "Alpha", b: "Beta" } as Record<string, string>)[id]), {
    p1: { bid: 9, franchiseId: "b", team: "Beta" },
    p2: { bid: 3, franchiseId: "gone", team: "A team" },
  });
});
