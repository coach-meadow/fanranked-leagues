import { test } from "node:test";
import assert from "node:assert/strict";
import { validatePost, validatePoll, normalizePoll, pollOpen, tallyPoll } from "./board";

test("board posts and polls validate, normalize, open and close, and tally", () => {
  assert.equal(validatePost({ title: "Trade deadline moves", body: "Who is buying?" }, true), null);
  assert.match(validatePost({ body: "" }, true) ?? "", /write something|title/);
  assert.equal(validatePost({ body: "Me" }, false), null);
  assert.match(validatePost({ body: "x", poll: { question: "q", options: ["a", "b"] } }, false) ?? "", /replies|reply/);
  assert.equal(validatePost({ title: "", body: "", poll: { question: "Expand to 14 teams?", options: ["Yes", "No"] } }, true), null, "a poll alone makes a thread");
  assert.match(validatePoll({ question: "q?", options: ["a"] }) ?? "", /2 to 8/);
  assert.match(validatePoll({ question: "q?", options: ["a", "A "] }) ?? "", /repeat/);
  assert.equal(validatePoll({ question: "Keep the FAAB budget?", options: ["Yes", "No", "Raise it"], multi: false, closesAt: "2027-06-01T00:00:00Z" }), null);
  const poll = normalizePoll({ question: " Keep it? ", options: [" Yes", "No "], multi: "yes", closesAt: "2027-06-01T00:00:00.000Z" });
  assert.deepEqual(poll, { question: "Keep it?", options: ["Yes", "No"], multi: false, closesAt: "2027-06-01T00:00:00.000Z" });
  assert.equal(pollOpen(poll, Date.parse("2027-05-01T00:00:00Z")), true);
  assert.equal(pollOpen(poll, Date.parse("2027-07-01T00:00:00Z")), false);
  assert.equal(pollOpen({ ...poll, closesAt: null }, Date.parse("2030-01-01T00:00:00Z")), true);
  const t = tallyPoll(poll, [{ userId: "a", optionIdx: 0 }, { userId: "b", optionIdx: 0 }, { userId: "c", optionIdx: 1 }, { userId: "d", optionIdx: 9 }], "c");
  assert.deepEqual(t.counts, [2, 1]); assert.equal(t.total, 3); assert.equal(t.voters, 3); assert.equal(t.leader, 0); assert.deepEqual(t.mine, [1]); assert.deepEqual(t.pct, [67, 33]);
});
