/** A site without football: baseball leagues never need the plug, and a football league fails loudly instead of playing baseball rules. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickRuleFor } from "./draftLegality";
import { draftChatLine } from "./draftChatLine";
import { setClockChoices } from "./setClock";

test("with no outside game: baseball works, a football league throws", () => {
  const draft = { status: "active", mode: "live", pickClockSeconds: 60 };
  assert.equal(pickRuleFor("dynasty", {}), null);
  assert.ok(setClockChoices(draft, { kind: "dynasty" }).includes(60));
  assert.deepEqual(draftChatLine({}, " hello "), { body: "hello", problem: null });
  assert.throws(() => pickRuleFor("fb_playoff_draft", {}), /not part of this site/);
  assert.throws(() => setClockChoices(draft, { kind: "fb_playoff_draft" }), /not part of this site/);
});
