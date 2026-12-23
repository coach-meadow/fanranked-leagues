import { test } from "node:test";
import assert from "node:assert/strict";

// A per-test sessionStorage and window (the module reads them at call time).
function install(search = "") {
  const m = new Map<string, string>();
  (globalThis as any).sessionStorage = {
    getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); },
    removeItem: (k: string) => { m.delete(k); }, key: (i: number) => Array.from(m.keys())[i] ?? null, get length() { return m.size; },
  };
  const loc = { pathname: "/leagues/fun/2026001", search, hash: "" };
  (globalThis as any).window = { location: loc, history: { state: null, replaceState: (_s: any, _t: string, url: string) => { const [p, q] = url.split("?"); loc.pathname = p; loc.search = q ? `?${q}` : ""; } } };
  return { m, loc };
}

const FID = "2f1b7c1e-8d1c-4f7a-9a51-2b7c4c7e9d10";
const UUID = "9e3a6f0a-1111-4c2b-8d3e-5f6a7b8c9d0e";

test("league view-as: headers ride only on that league's hosted requests", async () => {
  install();
  const va = await import("./leagueViewAs");
  va.setLeagueViewAs(["2026001", UUID], { mode: "manager", franchiseId: FID, teamName: "Bombers" });
  assert.deepEqual(va.viewAsHeaders("/api/hosted/leagues/2026001/fun"), { "x-fr-view-as": FID, "x-fr-view-as-league": "2026001" });
  assert.deepEqual(va.viewAsHeaders(`/api/hosted/leagues/${UUID}/fun/standings`), { "x-fr-view-as": FID, "x-fr-view-as-league": UUID });
  // Another league: nothing. A non-hosted URL: nothing. A URL naming no league: the active one.
  assert.deepEqual(va.viewAsHeaders("/api/hosted/leagues/2026999/fun"), {});
  assert.deepEqual(va.viewAsHeaders("/api/admin/leagues/all"), {});
  assert.equal(va.viewAsHeaders("/api/hosted/trades/abc/accept")["x-fr-view-as"], FID);
  assert.equal(va.viewAsHeaders("/api/hosted/drafts/d1/pool")["x-fr-view-as"], FID);
  // Creating a league, the list, push: never viewed-as, never refused.
  for (const url of ["/api/hosted/leagues", "/api/hosted/leagues/home", "/api/hosted/push/subscribe", "/api/hosted/claim/tok"]) {
    assert.deepEqual(va.viewAsHeaders(url), {}, url);
    assert.equal(va.viewOnlyWriteMessage(url, "POST"), null, url);
  }
  // Manager view is read-only on the client too.
  assert.equal(va.viewOnlyWriteMessage("/api/hosted/leagues/2026001/fun/lineup", "PUT"), "You are viewing as Bombers. Switch back to act.");
  assert.equal(va.viewOnlyWriteMessage("/api/hosted/leagues/2026001/fun", "GET"), null);
  // A draft stream ticket only opens a read: the live room streams in manager view (admin draft room, Sep 27 2026).
  assert.equal(va.viewOnlyWriteMessage("/api/hosted/drafts/d1/stream/ticket", "POST"), null);
  assert.equal(va.viewOnlyWriteMessage("/api/hosted/drafts/d1/pick", "POST"), "You are viewing as Bombers. Switch back to act.");
  va.clearAllLeagueViewAs();
  assert.deepEqual(va.viewAsHeaders("/api/hosted/leagues/2026001/fun"), {});
  assert.equal(va.anyLeagueViewAs(), false);
});

test("league view-as: ?viewAs= seeds, strips itself, and aliases to the league's other ids", async () => {
  const { loc } = install("?tab=team&viewAs=commissioner");
  const va = await import("./leagueViewAs");
  va.clearAllLeagueViewAs();
  assert.equal(va.seedLeagueViewAsFromUrl("2026001", true), true);
  assert.equal(loc.search, "?tab=team");
  assert.equal(va.getLeagueViewAs("2026001")?.mode, "commissioner");
  assert.equal(va.seedLeagueViewAsFromUrl("2026001", true), false, "no parameter left");
  va.aliasLeagueViewAs("2026001", [UUID, 2026001]);
  assert.equal(va.viewAsHeaders(`/api/hosted/leagues/${UUID}/fun`)["x-fr-view-as"], "commissioner");
  assert.equal(va.viewOnlyWriteMessage(`/api/hosted/leagues/${UUID}/fun/note`, "PUT"), null, "commissioner view writes");
  // The seed never notifies during render; the page flushes it after mount.
  let heard = 0;
  const unsub = va.subscribeLeagueViewAs(() => { heard++; });
  loc.search = "?viewAs=" + FID;
  assert.equal(va.seedLeagueViewAsFromUrl("2026001", true), true);
  assert.equal(heard, 0);
  assert.equal(typeof va.flushSeededLeagueViewAs(), "number");
  assert.equal(heard, 1);
  assert.equal(va.flushSeededLeagueViewAs(), null);
  unsub();
  // ?viewAs=off clears everything, even when the active league is another one.
  va.setLeagueViewAs(["2026999"], { mode: "commissioner", franchiseId: null });
  loc.search = "?viewAs=off";
  assert.equal(va.viewAsSeedPending(), false, "off never waits on the admin check");
  assert.equal(va.seedLeagueViewAsFromUrl("2026555", null), true);
  assert.equal(va.getLeagueViewAs(UUID), null);
  assert.equal(va.activeLeagueViewAs(), null);
  assert.equal(va.anyLeagueViewAs(), false);
  loc.search = "?viewAs=not-a-team";
  assert.equal(va.seedLeagueViewAsFromUrl("2026001", true), false);
});

test("league view-as: a ?viewAs= link turns the mode on for a confirmed admin only", async () => {
  const { loc } = install("?tab=team&viewAs=" + FID);
  const va = await import("./leagueViewAs");
  va.clearAllLeagueViewAs();
  va.flushSeededLeagueViewAs(); // a seed left by an earlier test
  // The admin check has not answered: the parameter waits and nothing changes.
  assert.equal(va.viewAsSeedPending(), true);
  assert.equal(va.seedLeagueViewAsFromUrl("2026001", null), false);
  assert.equal(loc.search, "?tab=team&viewAs=" + FID);
  assert.equal(va.anyLeagueViewAs(), false);
  // Not an admin: the parameter goes and the member keeps their own writes.
  assert.equal(va.seedLeagueViewAsFromUrl("2026001", false), false);
  assert.equal(loc.search, "?tab=team");
  assert.equal(va.viewAsSeedPending(), false);
  assert.equal(va.anyLeagueViewAs(), false);
  assert.equal(va.viewOnlyWriteMessage("/api/hosted/leagues/2026001/fun/lineup", "PUT"), null);
  assert.equal(va.flushSeededLeagueViewAs(), null);
});

test("league view-as: Stop viewing returns to the admin page in &from=, same-site only", async () => {
  const { loc } = install("?viewAs=commissioner&from=%2Fadmin%2Fleagues%3Fq%3Dscv");
  const va = await import("./leagueViewAs");
  va.clearAllLeagueViewAs();
  va.takeLeagueViewAsReturn();
  assert.equal(va.seedLeagueViewAsFromUrl("2026001", true), true);
  assert.equal(loc.search, "", "from is stripped with viewAs");
  assert.equal(va.anyLeagueViewAs(), true);
  assert.equal(va.takeLeagueViewAsReturn(), "/admin/leagues?q=scv");
  assert.equal(va.takeLeagueViewAsReturn(), "/admin/leagues", "read once, then the directory");
  // An off-site target is ignored.
  va.clearAllLeagueViewAs();
  loc.search = "?viewAs=commissioner&from=%2F%2Fevil.example";
  va.seedLeagueViewAsFromUrl("2026001", true);
  assert.equal(va.takeLeagueViewAsReturn(), "/admin/leagues");
  // Only the return path is left after clearing; it never reads as view-as on.
  loc.search = "?viewAs=commissioner&from=%2Fadmin%2Fleagues";
  va.seedLeagueViewAsFromUrl("2026001", true);
  va.clearAllLeagueViewAs();
  assert.equal(va.anyLeagueViewAs(), false);
});
