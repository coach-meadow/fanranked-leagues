import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { SETUP_FANTRAX_STEPS, trackSetupFantraxStep } from "./setupFantraxTracking";

const g = globalThis as unknown as { window?: unknown; sessionStorage?: unknown };
afterEach(() => { delete g.window; delete g.sessionStorage; });

/** A browser tab: its analytics calls and its session storage. */
function fakeTab() {
  const sent: string[] = [];
  const store = new Map<string, string>();
  g.window = { location: { pathname: "/leagues/new" }, gtag: (_kind: string, name: string) => sent.push(name) };
  g.sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  return sent;
}

test("the steps after the click count only a visit that clicked the link", () => {
  const sent = fakeTab();
  trackSetupFantraxStep("lookup");
  trackSetupFantraxStep("signIn");
  trackSetupFantraxStep("imported");
  assert.deepEqual(sent, []);
  trackSetupFantraxStep("click");
  trackSetupFantraxStep("lookup");
  trackSetupFantraxStep("imported");
  assert.deepEqual(sent, ["setup_fantrax_click", "setup_fantrax_lookup", "setup_fantrax_import"]);
});

test("the sign-in step is sent once a visit; clicks and lookups are sent every time", () => {
  const sent = fakeTab();
  trackSetupFantraxStep("click");
  trackSetupFantraxStep("signIn");
  trackSetupFantraxStep("signIn");
  trackSetupFantraxStep("click");
  trackSetupFantraxStep("lookupFailed");
  trackSetupFantraxStep("lookupFailed");
  assert.deepEqual(sent, ["setup_fantrax_click", "setup_fantrax_sign_in", "setup_fantrax_click", "setup_fantrax_lookup_failed", "setup_fantrax_lookup_failed"]);
});

test("the click still counts when the browser blocks session storage", () => {
  const sent = fakeTab();
  g.sessionStorage = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  trackSetupFantraxStep("click");
  assert.deepEqual(sent, ["setup_fantrax_click"]);
});

test("every step's event is a name Google Analytics and the admin's event read accept", () => {
  const names = SETUP_FANTRAX_STEPS.map((s) => s.event);
  assert.equal(new Set(names).size, names.length);
  for (const n of names) assert.match(n, /^[a-z][a-z0-9_]{0,39}$/);
});
