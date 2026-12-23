import { test } from "node:test";
import assert from "node:assert/strict";
import { askLogOfAnswer, askLogOfDescribe, askLogOfDraft, askLogQuestion, askLogSettingLabel, ASK_LOG_TEXT_MAX, COULD_NOT_ANSWER } from "./settingsAskLog";
import type { AskModelAnswer } from "./settingsAsk";
import type { DescribedSetup } from "./setupDescribe";

const answer = (o: Partial<AskModelAnswer>): AskModelAnswer => ({ answer: "Yes.", settings: [], sections: [], supported: true, onTopic: true, wantsChange: false, ...o });

test("an answer that names a setting is Answered, and keeps the settings and section it named", () => {
  assert.deepEqual(askLogOfAnswer(answer({ answer: "Bench holds any player.", settings: ["slotBench"], sections: ["invites"] as any })), {
    outcome: "answered", answer: "Bench holds any player.", settings: ["slotBench", "invites"],
  });
});

test("an answer that names no setting is No Setting Named: the model answered, but there is nowhere to send them", () => {
  assert.equal(askLogOfAnswer(answer({ answer: "I'm not sure." })).outcome, "no_setting");
});

test("not supported beats a named closest setting, and off topic beats both", () => {
  assert.equal(askLogOfAnswer(answer({ supported: false, settings: ["faabBudget"] })).outcome, "not_supported");
  assert.equal(askLogOfAnswer(answer({ onTopic: false, supported: false })).outcome, "off_topic");
});

test("Couldn't Answer is every outcome a fix could turn into an answer, never off topic or a success", () => {
  assert.deepEqual([...COULD_NOT_ANSWER].sort(), ["failed", "no_setting", "not_drafted", "not_supported"]);
});

test("a draft with changes and no problem is Drafted, with each change and its path", () => {
  const r = askLogOfDraft({ changes: [{ path: "roster.slots.BN", label: "Bench Spots", before: "14", after: "15" }], problem: null });
  assert.deepEqual(r, { outcome: "drafted", answer: "Bench Spots: 14 → 15", settings: ["roster.slots.BN"] });
});

test("a draft stopped by a problem, or with nothing to change, is Not Drafted with the reason", () => {
  const locked = askLogOfDraft({ changes: [{ path: "teamCount", label: "Teams", before: "12", after: "14" }], problem: "Teams lock once the draft starts." });
  assert.equal(locked.outcome, "not_drafted");
  assert.equal(locked.answer, "Teams lock once the draft starts. Teams: 12 → 14");
  assert.deepEqual(askLogOfDraft({ changes: [], problem: "Fantasy Baseball Leagues has no pickup fee." }), { outcome: "not_drafted", answer: "Fantasy Baseball Leagues has no pickup fee.", settings: [] });
});

const described = (o: Partial<DescribedSetup>): DescribedSetup => ({
  name: null, leagueType: null, teamCount: null, scoringFormat: null, categories: [], h2hMode: null, rosterPreset: null, slots: [], rosterComplete: false,
  waiverMode: null, faabBudget: null, tradeReview: null, draftPlan: null, keepersPerTeam: null, playoffTeams: null, weeksPerRound: null, duesPerTeam: null, notDone: [], ...o,
});

test("a Describe Your League fill counts its answers and lists what Fantasy Baseball Leagues does not have", () => {
  assert.deepEqual(askLogOfDescribe(described({ leagueType: "dynasty", teamCount: 12, categories: ["R", "HR"] })), { outcome: "answered", answer: "Filled 3 answers.", settings: [] });
  assert.deepEqual(askLogOfDescribe(described({ teamCount: 12, notDone: ["a fee for every pickup", "a slush fund"] })), {
    outcome: "not_supported", answer: "Filled 1 answer. Not on Fantasy Baseball Leagues: a fee for every pickup; a slush fund.", settings: [],
  });
  assert.equal(askLogOfDescribe(described({ rosterComplete: true })).outcome, "no_setting", "the roster flag alone is not an answer");
});

test("a row keeps the words trimmed and no longer than the longest thing anyone can send", () => {
  assert.equal(askLogQuestion("  add a bench spot \n"), "add a bench spot");
  assert.equal(askLogQuestion("x".repeat(ASK_LOG_TEXT_MAX + 50)).length, ASK_LOG_TEXT_MAX);
  assert.equal(askLogQuestion(undefined), "");
});

test("a setting reads by its label: help key, section key or settings path, else the key itself", () => {
  assert.equal(askLogSettingLabel("faabBudget"), "FAAB Budget");
  assert.equal(askLogSettingLabel("drafts"), "Drafts");
  assert.equal(askLogSettingLabel("faab.budget"), "FAAB Budget");
  assert.equal(askLogSettingLabel("somethingElse"), "somethingElse");
});
