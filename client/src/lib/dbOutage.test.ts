import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { noteDbHeader, dbOutageActive, clearDbOutage, checkDbHealth, signInFailureText, SIGN_IN_OUTAGE_MESSAGE } from "./dbOutage";

const res = (headers: Record<string, string>) => ({ headers: new Headers(headers) });
const healthz = (body: unknown) => (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;

beforeEach(() => clearDbOutage());

test("the server's outage header turns the outage on; other answers leave it as it is", () => {
  noteDbHeader(res({}));
  assert.equal(dbOutageActive(), false);
  noteDbHeader(res({ "X-FanRanked-Db": "down" }));
  assert.equal(dbOutageActive(), true);
  noteDbHeader(res({}));
  assert.equal(dbOutageActive(), true, "only /healthz clears it");
  noteDbHeader(null);
  noteDbHeader({ headers: undefined as unknown as Headers });
});

test("checkDbHealth clears the outage when the database answers and keeps it while it does not", async () => {
  noteDbHeader(res({ "X-FanRanked-Db": "down" }));
  assert.equal(await checkDbHealth(healthz({ status: "degraded", db: "busy" })), false);
  assert.equal(dbOutageActive(), true);
  assert.equal(await checkDbHealth(healthz({ status: "ok", db: "ok" })), true);
  assert.equal(dbOutageActive(), false);
});

test("checkDbHealth: a site that does not answer at all is not called a database outage", async () => {
  const offline = (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
  assert.equal(await checkDbHealth(offline), true);
  assert.equal(dbOutageActive(), false);
});

test("a sign-in that fails on Supabase's side says so in plain words; a bad code keeps its own", () => {
  assert.equal(signInFailureText({ status: 500, message: "Database error saving new user" }), SIGN_IN_OUTAGE_MESSAGE);
  assert.equal(signInFailureText({ status: 504, message: "Gateway Timeout" }), SIGN_IN_OUTAGE_MESSAGE);
  assert.equal(signInFailureText({ name: "AuthRetryableFetchError", status: 0, message: "Failed to fetch" }), SIGN_IN_OUTAGE_MESSAGE);
  assert.equal(signInFailureText({ status: 403, message: "Token has expired or is invalid" }), "Token has expired or is invalid");
  assert.equal(signInFailureText({ status: 429, message: "Too many requests" }), "Too many requests");
  assert.doesNotMatch(SIGN_IN_OUTAGE_MESSAGE, /expired|invalid|otp/i, "the code screen's own rewrite must leave it alone");
  assert.doesNotMatch(SIGN_IN_OUTAGE_MESSAGE, /—/, "no em-dashes in UI text");
});
