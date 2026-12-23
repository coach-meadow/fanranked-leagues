import { test } from "node:test";
import assert from "node:assert/strict";
import { inviteOf } from "./siteInvites";

test("each kind of invite link is read, whatever follows the token", () => {
  assert.deepEqual(inviteOf("/leagues/join/aB3-_x9?team=1#x"), { kind: "join", token: "aB3-_x9" });
  assert.deepEqual(inviteOf("/leagues/claim/token123/"), { kind: "claim", token: "token123" });
  assert.deepEqual(inviteOf("/leagues/handoff/token123"), { kind: "handoff", token: "token123" });
  assert.deepEqual(inviteOf("/leagues/co-manage/token123"), { kind: "co-manage", token: "token123" });
});

test("any other page is not an invite", () => {
  for (const p of ["/leagues", "/leagues/fun/12", "/leagues/join/", "/leagues/join/a b", "/leagues/join/token123/more", "https://x.test/leagues/join/token123", null, 7]) assert.equal(inviteOf(p), null, String(p));
});
