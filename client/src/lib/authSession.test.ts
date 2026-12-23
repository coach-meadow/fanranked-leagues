/**
 * The session store behind useAuth(): one Supabase listener no matter how many
 * hooks subscribe, and repeated INITIAL_SESSION / TOKEN_REFRESHED events for the
 * same person never invalidate billing (that fan-out was the 6x
 * /api/billing/status per page load, Sep 26 2026).
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";

type Listener = (event: string, session: unknown) => void;
const authListeners: Listener[] = [];
let getSessionCalls = 0;

mock.module("./supabase.ts", {
  namedExports: {
    supabase: {
      auth: {
        getSession: async () => { getSessionCalls++; return { data: { session: null }, error: null }; },
        onAuthStateChange: (cb: Listener) => { authListeners.push(cb); return { data: { subscription: { unsubscribe() {} } } }; },
        exchangeCodeForSession: async () => ({ data: { session: null }, error: null }),
      },
    },
  },
});

const g = globalThis as Record<string, unknown>;
g.window = { location: { search: "", hostname: "www.fanranked.com" }, addEventListener() {}, dispatchEvent() { return true; } };
g.CustomEvent = class { constructor(public type: string, public init?: unknown) {} };

const { subscribeAuth, registerAuthQueryClient, registerRequestTokenSink, getAuthSnapshot } = await import("./authSession");

type Filter = { queryKey?: unknown[]; type?: string; predicate?: (q: { queryKey: unknown[] }) => boolean };
const calls: { op: string; filter: Filter }[] = [];
const fakeClient = {
  invalidateQueries: (filter: Filter) => { calls.push({ op: "invalidate", filter }); },
  removeQueries: (filter: Filter) => { calls.push({ op: "remove", filter }); },
  resetQueries: (filter: Filter) => { calls.push({ op: "reset", filter }); },
};
registerAuthQueryClient(fakeClient as never);
const tokens: (string | null)[] = [];
registerRequestTokenSink((t) => { tokens.push(t); });
const matches = (f: Filter, key: unknown[]) => !f.predicate || f.predicate({ queryKey: key });

// The tests share the module's identity, so they run in order: boot restore, sign-out, sign-in.

test("one listener; the boot-time restore and token refreshes refetch nothing", () => {
  let renders = 0;
  const unsubs = Array.from({ length: 6 }, () => subscribeAuth(() => { renders++; }));
  assert.equal(authListeners.length, 1, "one onAuthStateChange listener for the app");
  assert.equal(getSessionCalls, 1, "one getSession for the app");

  // A returning visitor: the first answer is a session, and no request went out signed out.
  const alice = { access_token: "t1", user: { id: "alice" } };
  authListeners[0]("INITIAL_SESSION", alice);
  authListeners[0]("SIGNED_IN", alice); // tab refocus re-emits SIGNED_IN
  authListeners[0]("TOKEN_REFRESHED", { access_token: "t2", user: { id: "alice" } });
  assert.deepEqual(calls, [], "session restore at boot is not a sign-in: no refetch storm");
  assert.deepEqual(tokens, []);
  assert.equal(getAuthSnapshot().session && (getAuthSnapshot().session as { access_token: string }).access_token, "t2");
  assert.ok(renders > 0);
  unsubs.forEach((u) => u());
});

test("sign-out drops the old user's data and refetches the page signed out", () => {
  authListeners[0]("SIGNED_OUT", null);
  assert.deepEqual(tokens, [null], "the request token is gone before anything refetches");
  assert.deepEqual(calls.map((c) => c.op), ["remove", "remove", "reset"]);
  assert.deepEqual(calls[0].filter.queryKey, ["/api/auth/user"]);
  assert.equal(calls[1].filter.type, "inactive", "unmounted entries are dropped");
  const reset = calls[2].filter;
  assert.equal(reset.type, "active", "mounted entries go back to empty and refetch");
  assert.ok(matches(reset, ["/api/billing/status"]), "billing is re-read signed out by the reset");
  assert.ok(matches(reset, ["/api/admin/check"]), "the admin answer is dropped, so the page stops treating the visitor as admin");
  assert.ok(!matches(reset, ["/api/auth/user", "alice"]));
  assert.ok(!calls.some((c) => c.op === "invalidate"), "no second billing invalidation");

  calls.length = 0;
  authListeners[0]("SIGNED_OUT", null);
  assert.deepEqual(calls, [], "a repeat sign-out event changes nothing");
});

test("sign-in from signed out refetches everything once, except the identity-keyed user read", () => {
  calls.length = 0;
  tokens.length = 0;
  authListeners[0]("SIGNED_IN", { access_token: "tb", user: { id: "bob" } });
  assert.deepEqual(tokens, ["tb"], "the new token is in place before the refetch");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].op, "invalidate");
  assert.ok(matches(calls[0].filter, ["/api/hq/card"]));
  assert.ok(matches(calls[0].filter, ["/api/billing/status"]), "billing rides the one invalidation");
  assert.ok(matches(calls[0].filter, ["/api/admin/check"]), "the admin answer is re-read for the new user");
  assert.ok(!matches(calls[0].filter, ["/api/auth/user", null]));

  calls.length = 0;
  authListeners[0]("SIGNED_IN", { access_token: "tc", user: { id: "carol" } });
  assert.deepEqual(calls.map((c) => c.op), ["invalidate"], "an account switch refetches too");
});
