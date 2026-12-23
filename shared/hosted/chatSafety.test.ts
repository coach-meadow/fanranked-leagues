import test from "node:test";
import assert from "node:assert/strict";
import { CHAT_HIDDEN_EVENT, REPORT_KINDS, REPORT_REASONS, SYSTEM_USER, blockProblem, hasWords, isReportResolution, maskBlockedEvent, reportFilterOf, reportInputProblem, reportReasonLabel, reportTargetProblem, suspendProblem } from "./chatSafety";
import { postWords } from "./board";

const good = { contentKind: "league_chat", contentId: "abc", reason: "spam", note: null };

test("a report's fields: every kind and reason passes; anything else says what is wrong", () => {
  for (const contentKind of REPORT_KINDS) assert.equal(reportInputProblem({ ...good, contentKind }), null);
  for (const r of REPORT_REASONS) assert.equal(reportInputProblem({ ...good, reason: r.id }), null);
  assert.equal(reportInputProblem({ ...good, note: undefined }), null);
  assert.equal(reportInputProblem({ ...good, note: `  ${"x".repeat(500)}  ` }), null, "the note is measured trimmed");
  assert.ok(reportInputProblem({ ...good, contentKind: "dm" }));
  assert.ok(reportInputProblem({ ...good, contentId: "" }));
  assert.ok(reportInputProblem({ ...good, contentId: 7 }));
  assert.ok(reportInputProblem({ ...good, reason: "boring" }));
  assert.ok(reportInputProblem({ ...good, note: "x".repeat(501) }));
  assert.ok(reportInputProblem({ ...good, note: 7 }));
  assert.ok(reportInputProblem(null));
});

test("nobody reports their own line or Fantasy Baseball Leagues's", () => {
  assert.equal(reportTargetProblem("u1", "u2"), null);
  assert.equal(reportTargetProblem("u1", "u1"), "You cannot report your own message");
  assert.ok(reportTargetProblem("u1", SYSTEM_USER));
});

test("nobody blocks themselves or Fantasy Baseball Leagues, and a user id has to look like one", () => {
  assert.equal(blockProblem("u1", "u2"), null);
  assert.equal(blockProblem("u1", "discord:308"), null);
  assert.equal(blockProblem("u1", "u1"), "You cannot block yourself");
  assert.ok(blockProblem("u1", SYSTEM_USER));
  assert.ok(blockProblem("u1", ""));
  assert.ok(blockProblem("u1", undefined));
  assert.ok(blockProblem("u1", 42));
  assert.ok(blockProblem("u1", "x".repeat(65)));
});

test("a resolution is dismiss or remove", () => {
  assert.ok(isReportResolution("dismiss"));
  assert.ok(isReportResolution("remove"));
  assert.equal(isReportResolution("delete"), false);
});

test("reason labels are Title Case, and an old id still prints", () => {
  assert.equal(reportReasonLabel("hate"), "Hate Speech");
  assert.equal(reportReasonLabel("retired"), "retired");
});

test("a blocked line keeps its event number and loses everything else; every other event passes through", () => {
  const hidden = new Set(["bad"]);
  const line = { seq: 9, type: "chat", payload: { userId: "bad", displayName: "Bad", body: "words", messageId: "m" }, createdAt: "t" };
  assert.deepEqual(maskBlockedEvent(line, hidden), { seq: 9, type: CHAT_HIDDEN_EVENT, payload: {}, createdAt: "t" });
  const other = { seq: 10, type: "chat", payload: { userId: "good", body: "hi" } };
  assert.equal(maskBlockedEvent(other, hidden), other);
  const pick = { seq: 11, type: "pick_made", payload: { userId: "bad" } };
  assert.equal(maskBlockedEvent(pick, hidden), pick);
  assert.equal(maskBlockedEvent(line, new Set()), line);
});

test("the filter reads every word a board post shows", () => {
  assert.equal(postWords({ title: "T", body: "B", poll: { question: "Q", options: ["A", "C"] } }), "T\nB\nQ\nA\nC");
  assert.equal(postWords({ body: "only" }), "only");
  assert.equal(postWords({ body: 7, poll: { options: "nope" } }), "");
  assert.equal(postWords(null), "");
});

test("who an admin may suspend: a member's id, never Fantasy Baseball Leagues's lines or the admin themself", () => {
  assert.equal(suspendProblem("admin", "bob"), null);
  assert.equal(suspendProblem("admin", "discord:308"), null, "a Discord-only member, by the id their lines carry");
  assert.equal(suspendProblem("admin", SYSTEM_USER), "Fantasy Baseball Leagues lines come from no account");
  assert.equal(suspendProblem("admin", "admin"), "You cannot suspend yourself");
  for (const bad of ["", null, undefined, 7, "x".repeat(65)]) assert.equal(suspendProblem("admin", bad), "Say who to suspend");
});

test("a note with words in it, read as the trade engine reads one", () => {
  for (const yes of ["hi", "  hi  ", 5]) assert.equal(hasWords(yes), true);
  for (const no of ["", "   ", "\n\t", null, undefined]) assert.equal(hasWords(no), false);
});

test("the admin list's filter: a status or all, else open", () => {
  for (const f of ["open", "removed", "dismissed", "all"]) assert.equal(reportFilterOf(f), f);
  for (const f of ["", "closed", undefined, ["open"], 1]) assert.equal(reportFilterOf(f), "open");
});
