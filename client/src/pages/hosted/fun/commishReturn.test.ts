/**
 * The way back to Commissioner Tools: the mark a row leaves on the entry it
 * opens, where the bar shows, how Back to Commissioner Tools steps back, and the You Were Here row. A stub window holds
 * the history and the session; the page's own use is checked in a real browser for the PR
 *.
 */
import { test, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { backStep, commishFromOf, legRowAt, onPlace, openFromHub, placeOfTarget, takeLegAt, type CommishFrom } from "./commishReturn";
import { COMMISH_FROM_KEY, ENTRY_KEY, markEntry, pushPlace, withoutEntry } from "./settingsPlace";
import type { HubRow } from "@shared/hosted/commishHub";

interface Entry { state: Record<string, unknown> | null; url: string }
const ORIGIN = "https://league.example.com";

function stubWindow(search = "?tab=settings&settings=league&group=commish") {
  const stack: Entry[] = [{ state: null, url: `/leagues/fun/7${search}` }];
  let at = 0;
  const store = new Map<string, string>();
  const said: string[] = [];
  const location = {
    get href() { return `${ORIGIN}${stack[at].url}`; },
    get search() { const u = stack[at].url; const i = u.indexOf("?"); return i < 0 ? "" : u.slice(i); },
  };
  const rel = (url: string) => (url.startsWith(ORIGIN) ? url.slice(ORIGIN.length) : url);
  const history = {
    get state() { return stack[at].state; },
    pushState(state: Record<string, unknown>, _t: string, url?: string) { stack.splice(at + 1); stack.push({ state, url: url ? rel(url) : stack[at].url }); at = stack.length - 1; },
    replaceState(state: Record<string, unknown>, _t: string, url?: string) { stack[at] = { state, url: url ? rel(url) : stack[at].url }; },
    back() { at = Math.max(0, at - 1); },
  };
  const sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
  (globalThis as { window?: unknown }).window = { history, location, sessionStorage, dispatchEvent: (e: Event) => { said.push(e.type); return true; } };
  return { stack, history, said, at: () => at };
}

beforeEach(() => { stubWindow(); });
afterEach(() => { delete (globalThis as { window?: unknown }).window; });

const row = (key: string, label: string, target: HubRow["target"]): Pick<HubRow, "key" | "label" | "target"> => ({ key, label, target });
const SCHEDULE = row("schedule", "Schedule", { kind: "section", step: "season", section: "schedule" } as HubRow["target"]);
const LINEUP = row("setLineup", "Set a Team's Lineup", { kind: "jump", jump: "lineup" });

test("each row's target opens a page the bar knows", () => {
  assert.deepEqual(placeOfTarget(SCHEDULE.target), { tab: "settings" });
  assert.deepEqual(placeOfTarget({ kind: "screen", view: "cap" }), { tab: "league", view: "cap" });
  assert.deepEqual(placeOfTarget(LINEUP.target), { tab: "team" });
  assert.deepEqual(placeOfTarget({ kind: "jump", jump: "tradeForOthers" }), { tab: "league", view: "trades" });
});

test("a mark reads back only when it is whole", () => {
  const from: CommishFrom = { hub: "h1", row: "dues", label: "Dues and Payouts", at: { tab: "settings" } };
  assert.deepEqual(commishFromOf({ tab: "x", [COMMISH_FROM_KEY]: from }), from);
  assert.equal(commishFromOf(null), null);
  assert.equal(commishFromOf({ [COMMISH_FROM_KEY]: { hub: "h1", row: "dues" } }), null);
  assert.equal(commishFromOf({ [COMMISH_FROM_KEY]: { ...from, at: { tab: "league" } } }), null, "a League screen names its view");
});

test("the bar shows only on the page the row opened", () => {
  const cap: CommishFrom = { hub: "h", row: "salary", label: "Change a Salary or Contract", at: { tab: "league", view: "cap" } };
  assert.equal(onPlace(cap, { tab: "league", view: "cap" }), true);
  assert.equal(onPlace(cap, { tab: "league", view: null }), false, "Back to League leaves the screen");
  assert.equal(onPlace(cap, { tab: "team", view: null }), false);
  assert.equal(onPlace({ ...cap, at: { tab: "team" } }, { tab: "team", view: null }), true);
  assert.equal(onPlace(null, { tab: "team", view: null }), false);
});

test("a row marks the entry its page opens on, naming the list's entry, and keeps the row for the way back", () => {
  const w = stubWindow();
  const hubKey = markEntry();
  const hubId = String(w.history.state?.[ENTRY_KEY]);
  assert.ok(hubKey);
  openFromHub(SCHEDULE, () => { pushPlace("season", "schedule"); });
  const from = commishFromOf(w.history.state);
  assert.deepEqual(from, { hub: hubId, row: "schedule", label: "Schedule", at: { tab: "settings" } });
  assert.ok(w.said.includes("fr:commish-from"));
  assert.equal(w.stack.length, 2, "no entry of its own: Back is what it was");
  // Back on the list's entry: the row, once.
  w.history.back();
  assert.equal(takeLegAt(String(w.history.state?.[ENTRY_KEY])), "schedule");
  assert.equal(takeLegAt(String(w.history.state?.[ENTRY_KEY])), null, "marked once");
});

test("a go that leaves the list where it is marks nothing", () => {
  const w = stubWindow();
  markEntry();
  openFromHub(SCHEDULE, () => { /* nowhere */ });
  assert.equal(commishFromOf(w.history.state), null);
});

test("a new place never carries the mark; the same entry marked by the list keeps it", () => {
  const w = stubWindow();
  markEntry();
  openFromHub(LINEUP, () => { w.history.pushState({ tab: "team" }, "", "/leagues/fun/7?tab=team"); });
  assert.ok(commishFromOf(w.history.state));
  assert.equal(withoutEntry(w.history.state)[COMMISH_FROM_KEY], undefined);
  markEntry();
  assert.ok(commishFromOf(w.history.state), "markEntry on the same entry keeps the mark");
  pushPlace("basics", null);
  assert.equal(commishFromOf(w.history.state), null, "another step is a new place");
});

test("Back to Commissioner Tools steps back to the list's entry, past later entries of the same page", () => {
  const from: CommishFrom = { hub: "h1", row: "setLineup", label: "Set a Team's Lineup", at: { tab: "team" } };
  assert.equal(backStep("h1", { [ENTRY_KEY]: "h1" }), "done");
  assert.equal(backStep("h1", { tab: "team", [COMMISH_FROM_KEY]: from }), "again");
  assert.equal(backStep("h1", { tab: "league" }), "open");
  assert.equal(backStep("h1", null), "open");
});

test("the You Were Here row is the leg's on its list entry, or on any list entry once the list was opened as a link", () => {
  assert.equal(legRowAt({ hub: "h1", row: "dues" }, "h1"), "dues");
  assert.equal(legRowAt({ hub: "h1", row: "dues" }, "h2"), null);
  assert.equal(legRowAt({ hub: "*", row: "dues" }, null), "dues");
  assert.equal(legRowAt(null, "h1"), null);
  assert.equal(legRowAt({ hub: "h1" }, "h1"), null);
});
