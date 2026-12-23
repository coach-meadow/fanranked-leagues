import { test } from "node:test";
import assert from "node:assert/strict";
import { claimLines, claimResultLine } from "./actions";

test("the claim card explains timing, bid and drop for each waiver mode", () => {
  const faab = claimLines({ playerLine: "Claim Bobby Witt Jr. (SS, KC)", timing: "claim", runsAt: "2026-09-27T07:00:00Z", mode: "faab", faab: 88, minBid: 1, bid: null, dropName: null });
  assert.equal(faab[0], "**Claim Bobby Witt Jr. (SS, KC)**");
  assert.match(faab[1], /^A claim\. It runs <t:\d+:f>\.$/);
  assert.equal(faab[2], "Bid: not set. You have $88 left, bids start at $1.");
  assert.equal(faab[3], "Drop: nobody.");

  const rolling = claimLines({ playerLine: "Claim X", timing: "claim", runsAt: null, mode: "rolling", faab: null, minBid: 0, bid: null, dropName: "Trea Turner" });
  assert.equal(rolling[1], "A claim. It runs at the next waiver run.");
  assert.equal(rolling[2], "Waiver order decides ties; no bid.");
  assert.equal(rolling[3], "Drop: Trea Turner.");

  const instant = claimLines({ playerLine: "Claim X", timing: "now", runsAt: null, mode: "continual", faab: null, minBid: 0, bid: null, dropName: null });
  assert.deepEqual(instant, ["**Claim X**", "Added at once.", "Drop: nobody."]);

  const locked = claimLines({ playerLine: "Claim X", timing: "deferred", runsAt: null, mode: "faab", faab: 10, minBid: 0, bid: 4, dropName: null });
  assert.equal(locked[1], "Runs when the roster unlocks.");
  assert.equal(locked[2], "Bid: $4. You have $10 left.");
  // A contract league bids out of cap room (rules v2, rule 9): the card says so, never "left" of a budget it does not have.
  const capRoom = claimLines({ playerLine: "Claim X", timing: "claim", runsAt: null, mode: "faab", faab: 37, limit: "cap_room", minBid: 1, bid: null, dropName: null });
  assert.equal(capRoom[2], "Bid: not set. You have $37 of cap room, bids start at $1.");
});

test("the result line matches what the engine did", () => {
  assert.match(claimResultLine({ claimed: true, processAt: "2026-09-27T07:00:00Z" }, "Bobby Witt Jr.", "Trea Turner"), /^Claim in for Bobby Witt Jr\., dropping Trea Turner\. It runs <t:\d+:f>\.$/);
  assert.equal(claimResultLine({ claimed: true, processAt: null }, "X", null), "Claim in for X. It runs at the next waiver run.");
  assert.match(claimResultLine({ queued: true, body: { processAt: "2026-09-28T04:05:00Z" } }, "X", null), /^X is queued\. It runs <t:\d+:f>\.$/);
  assert.equal(claimResultLine({ added: "p1", dropped: "p2", deadCap: 3 }, "X", "Y"), "X added, Y dropped. Dead cap: $3.");
  assert.equal(claimResultLine({ added: "p1", dropped: null, deadCap: 0 }, "X", null), "X added.");
});
