/** What a Discord Accept says (actions.ts acceptedLine): a trade held for the day boundary is not "in the review window". */
import { test } from "node:test";
import assert from "node:assert/strict";
import { acceptedLine } from "./actions";

const name = (id: string) => ({ b: "Harbor Hawks" } as Record<string, string>)[id] ?? "A team";

test("a no-review league's accept is held for the day boundary, never sent to a review window", () => {
  const line = acceptedLine({ status: "accepted", heldFor: "day" }, name);
  assert.doesNotMatch(line, /review window/);
  assert.match(line, /^Accepted\. It takes effect at 12:05 AM ET\./);
  assert.equal(acceptedLine({ status: "accepted", heldFor: "week" }, name), "Accepted. It takes effect when next week's lineups open.");
});

test("each review mode, a finished trade and one still waiting read as before", () => {
  assert.equal(acceptedLine({ status: "accepted", review: "vote" }, name), "Accepted. It now goes to a league vote.");
  assert.equal(acceptedLine({ status: "accepted", review: "commissioner" }, name), "Accepted. It now goes to the commissioner.");
  assert.equal(acceptedLine({ status: "accepted", review: "window" }, name), "Accepted. It now goes to the review window.");
  assert.equal(acceptedLine({ status: "executed" }, name), "Accepted. The trade took effect and rosters are updated.");
  assert.equal(acceptedLine({ status: "offered", waitingOn: ["b"] }, name), "Accepted. Waiting on Harbor Hawks.");
});
