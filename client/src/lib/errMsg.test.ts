import test from "node:test";
import assert from "node:assert/strict";
import { errMsg, errStatus, errCode } from "./errMsg";

test("a JSON error body becomes its sentence", () => {
  assert.equal(errMsg(new Error('409: {"error":"Bobby Witt Jr.\'s game has started. Lineup changes reopen tomorrow."}')), "Bobby Witt Jr.'s game has started. Lineup changes reopen tomorrow.");
  assert.equal(errMsg(new Error('401: {"error":"Unauthorized"}')), "Unauthorized");
  assert.equal(errMsg(new Error('500: {"message":"Failed to move player","requestId":"abc"}')), "Failed to move player");
});

test("a cut-off body and plain text still read", () => {
  assert.equal(errMsg(new Error('409: {"error":"That team was just taken. Try the link again.","co…')), "That team was just taken. Try the link again.");
  assert.equal(errMsg(new Error("404: League not found")), "League not found");
  assert.equal(errMsg("plain words"), "plain words");
  assert.equal(errMsg(null), "Something went wrong.");
});

test("the status comes from the error object or its message", () => {
  assert.equal(errStatus(Object.assign(new Error("401: x"), { status: 401 })), 401);
  assert.equal(errStatus(new Error("403: {\"error\":\"no\"}")), 403);
  assert.equal(errStatus(new Error("boom")), null);
});

test("errMsg: a bare error code with a message sentence reads the sentence (admin view-as)", () => {
  assert.equal(errMsg(new Error('403: {"error":"view_only","code":"view_only","message":"You are viewing as Bombers. Switch back to act."}')), "You are viewing as Bombers. Switch back to act.");
});

test("the code comes from the JSON body, whole or cut off", () => {
  assert.equal(errCode(new Error('409: {"error":"His game has started.","code":"locked"}')), "locked");
  assert.equal(errCode(Object.assign(new Error("409: {\"error\":\"x\"…"), { bodyText: '{"error":"x","code":"cant_drop"}' })), "cant_drop");
  assert.equal(errCode(new Error('409: {"error":"x","code":"locked","requestId":"ab…')), "locked");
  assert.equal(errCode(new Error("404: League not found")), null);
  assert.equal(errCode(null), null);
});

test("a whole web page is never shown as the error", () => {
  assert.equal(errMsg(new Error("502: <!DOCTYPE html> <!--[if lt IE 7]> <html class=\"no-js ie6 oldie\"…")), "Something went wrong. Try again in a minute.");
});
