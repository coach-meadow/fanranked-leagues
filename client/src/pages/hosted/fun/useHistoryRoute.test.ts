/**
 * The hub's one way back (League History PR 9c): a pushed entry never inherits a back key from the entry it leaves,
 * the depth a back key names is how far Back goes, and a place the hub did not open goes back to its list in place.
 * A stub window holds the history; nothing renders.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { HUB_BACK_KEYS, backInHub, deeperInHub, hubBackDepth, pushedHubState, writeHistoryRoute as setRoute } from "./useHistoryRoute";
import type { HistoryRoute } from "./historyRoute";

interface Entry { state: Record<string, unknown> | null; url: string }

/** A window with a history stack: pushState, replaceState and go move it as a browser does. */
function stubWindow(search = "?tab=history&hv=seasons") {
  const stack: Entry[] = [{ state: null, url: `/leagues/x${search}` }];
  let at = 0;
  const gone: number[] = [];
  const location = { pathname: "/leagues/x", hash: "", get search() { const u = stack[at].url; const i = u.indexOf("?"); return i < 0 ? "" : u.slice(i); } };
  const history = {
    get state() { return stack[at].state; },
    pushState(state: Record<string, unknown>, _t: string, url: string) { stack.splice(at + 1); stack.push({ state, url }); at = stack.length - 1; },
    replaceState(state: Record<string, unknown>, _t: string, url: string) { stack[at] = { state, url }; },
    go(n: number) { gone.push(n); at = Math.max(0, Math.min(stack.length - 1, at + n)); },
  };
  (globalThis as { window?: unknown }).window = { history, location, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } };
  return { stack, gone, at: () => at, history };
}

afterEach(() => { delete (globalThis as { window?: unknown }).window; });

test("pushedHubState drops the hub's back keys from the entry it leaves, keeps every other key, and adds what the push names", () => {
  assert.deepEqual(HUB_BACK_KEYS, ["historySeason", "historyTeam"]);
  assert.deepEqual(pushedHubState({ historySeason: 1, historyTeam: 2, tradeReport: true, other: "x" }), { tradeReport: true, other: "x", tab: "history" });
  assert.deepEqual(pushedHubState({ historyTeam: 1 }, { historyTeam: 2 }), { historyTeam: 2, tab: "history" });
  assert.deepEqual(pushedHubState(null), { tab: "history" });
  assert.deepEqual(pushedHubState("junk", { historySeason: 1 }), { historySeason: 1, tab: "history" });
});

test("hubBackDepth: true reads 1, a count reads itself, anything else reads 0", () => {
  const w = stubWindow();
  for (const [v, want] of [[true, 1], [1, 1], [2, 2], [undefined, 0], [0, 0], [-1, 0], [1.5, 0], ["2", 0]] as const) {
    w.history.replaceState({ historyTeam: v }, "", "/leagues/x");
    assert.equal(hubBackDepth("historyTeam"), want, String(v));
  }
  w.history.replaceState({ historySeason: true }, "", "/leagues/x");
  assert.equal(hubBackDepth("historyTeam"), 0, "one key never answers for another");
  delete (globalThis as { window?: unknown }).window;
  assert.equal(hubBackDepth("historySeason"), 0, "no window");
});

test("backInHub goes back as many entries as the place sits above its list; with none it patches in place", () => {
  const w = stubWindow();
  const patched: Partial<HistoryRoute>[] = [];
  const setRoute = (p: Partial<HistoryRoute>) => { patched.push(p); };
  w.history.replaceState({ historyTeam: 2 }, "", "/leagues/x");
  backInHub(setRoute, "historyTeam", { season: null });
  assert.deepEqual(w.gone, [-2]);
  assert.deepEqual(patched, []);
  w.history.replaceState({ tab: "history" }, "", "/leagues/x");
  backInHub(setRoute, "historyTeam", { season: null });
  assert.deepEqual(w.gone, [-2], "no history step");
  assert.deepEqual(patched, [{ season: null }]);
});

test("the setter's push carries only what it names: a season opened from the list counts 1, a push from it counts nothing", () => {
  const w = stubWindow();
  setRoute({ season: 2024, part: "final" }, { push: true, state: { historySeason: 1 } });
  assert.deepEqual(w.history.state, { historySeason: 1, tab: "history" });
  assert.equal(hubBackDepth("historySeason"), 1);
  setRoute({ season: 2023 });
  assert.equal(hubBackDepth("historySeason"), 1, "a replace inside the season keeps its way back");
  setRoute({ view: "records" }, { push: true });
  assert.deepEqual(w.history.state, { tab: "history" }, "the next push does not inherit the season's back key");
  backInHub(() => {}, "historySeason", { season: null });
  assert.deepEqual(w.gone, [], "so its way back is in place");
});

test("a card, then a rival's card, then back: two entries back to the list", () => {
  const w = stubWindow("?tab=history&hv=teams");
  setRoute({ view: "teams" }, { push: true, state: { historyTeam: 1 } });
  setRoute({ view: "teams" }, { push: true, state: deeperInHub("historyTeam") });
  assert.equal(hubBackDepth("historyTeam"), 2);
  backInHub(() => {}, "historyTeam", {});
  assert.deepEqual(w.gone, [-2]);
  assert.equal(w.at(), 0, "back on the list's entry");
});

test("a card the Team tab opened, then a rival's card: All Teams shows the list in place, and Back returns to the first card", () => {
  const w = stubWindow("?tab=history&hv=teams&team=f1");
  assert.deepEqual(deeperInHub("historyTeam"), {}, "the hub did not open this card");
  setRoute({ team: "f2" }, { push: true, state: deeperInHub("historyTeam") });
  assert.equal(hubBackDepth("historyTeam"), 0);
  const patched: Partial<HistoryRoute>[] = [];
  backInHub((p) => { patched.push(p); }, "historyTeam", { team: null });
  assert.deepEqual(w.gone, [], "no step back onto the first card");
  assert.deepEqual(patched, [{ team: null }]);
});
