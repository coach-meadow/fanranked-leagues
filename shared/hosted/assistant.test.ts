import { test } from "node:test";
import assert from "node:assert/strict";
import { contextBlock, parseAnswer, validateQuestion, SYSTEM_PROMPT } from "./assistant";

test("assistant context, answer parsing, and question validation", () => {
  const block = contextBlock({ leagueName: "The Long Haul", kind: "dynasty", seasonYear: 2027, state: "in_season", teams: 12, settingsSummary: "scoring roto_5x5; cap $260", constitution: "Article 1. Rosters are 26.", constitutionVersion: 3, keyDates: ["trade deadline Jul 31"], standings: ["1 Alpha 40-20"], recentAudit: ["note_set"], pendingTrades: 2, legality: [], boardThreads: ["Expand?"] });
  assert.match(block, /League: The Long Haul \(dynasty, 2027, in_season, 12 teams\)/);
  assert.match(block, /Constitution \(version 3\):\nArticle 1/);
  assert.match(block, /Legality flags: none/);
  assert.match(SYSTEM_PROMPT, /never apply/);
  const a = parseAnswer('Sure. {"answer":"Rosters are 26 per Article 1.","citations":["Article 1"],"suggestion":{"kind":"settings","label":"Raise rosters to 28","settings":{"roster":{"slots":{"BN":5}}}}} trailing');
  assert.equal(a.answer, "Rosters are 26 per Article 1."); assert.deepEqual(a.citations, ["Article 1"]); assert.equal(a.suggestion!.kind, "settings"); assert.deepEqual(a.suggestion!.settings, { roster: { slots: { BN: 5 } } });
  const plain = parseAnswer("I could not find that in the constitution.");
  assert.equal(plain.answer, "I could not find that in the constitution."); assert.equal(plain.suggestion, null);
  const bad = parseAnswer('{"answer":"x","suggestion":{"kind":"delete_league"}}');
  assert.equal(bad.suggestion, null);
  assert.equal(validateQuestion({ question: "Can we trade picks after the deadline?" }), null);
  assert.match(validateQuestion({ question: "" }) ?? "", /ask/);
  assert.match(validateQuestion({ question: "q", history: [{ role: "system", text: "x" }] }) ?? "", /history/);
});
