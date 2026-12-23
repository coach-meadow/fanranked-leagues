/**
 * The notification switches' rows: each email switch's hint names only what that switch emails in
 * this kind of league, checked here against the send rules themselves (which types never email, which group a type
 * falls under), so a hint cannot name an email that is never sent.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_EMAIL, alertRowsFor, emailRowsFor } from "../../../shared/hosted/notifyDefaults";
import { emailGroupOf } from "./notifyPrefs";
import { NO_EMAIL_TYPES } from "../notifySender";

const hintOf = (kind: string, key: string) => emailRowsFor(kind).find((r) => r.key === key)?.hint ?? null;

test("email rows: a season league's Draft Room hint names no draft clock email, and League News names the keeper lock", () => {
  // The clock notices sit in the Draft Room group but never email, whatever the switch says.
  for (const type of ["on_the_clock", "clock_warning"]) { assert.equal(emailGroupOf(type), "draft"); assert.ok(NO_EMAIL_TYPES.has(type)); }
  const draft = hintOf("dynasty", "draft")!;
  assert.equal(draft, "Draft scheduled, started, paused and finished, keeper deadline, keepers locked");
  assert.doesNotMatch(draft, /clock/i);
  // What the League News email switch holds in a keeper league: the keeper lock's result and the rollover.
  for (const type of ["keepers_locked", "season_rolled_over", "league_joined", "chat_mention"]) assert.equal(emailGroupOf(type), "league");
  const news = hintOf("dynasty", "league")!;
  assert.equal(news, "New members, keepers locked, season rollover, chat mentions");
  assert.doesNotMatch(news, /picks opening|bombs/);
});
