/**
 * League Settings' places in history. A stub
 * window holds the history and the session; nothing renders. The page's own use of these (SettingsFrame) is checked in
 * a real browser for the PR.
 */
import { test, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  ENTRY_KEY, KEPT_PLACES, RESTORE_WAIT_MS, currentPlaceKey, entryIdOf, forgetScrolls, groupInUrl, hrefWithPlace, keepPosition, markEntry, placeKey, pushPlace, rememberScroll,
  replacePlace, restoreScroll, restoreStep, savedScroll, withoutEntry,
} from "./settingsPlace";

interface Entry { state: Record<string, unknown> | null; url: string }
const ORIGIN = "https://league.example.com";

/** A window with a history stack and a session store, moving as a browser does. */
function stubWindow(search = "?tab=settings&settings=league&group=commish") {
  const stack: Entry[] = [{ state: null, url: `/leagues/fun/7${search}` }];
  let at = 0;
  const store = new Map<string, string>();
  const location = {
    get href() { return `${ORIGIN}${stack[at].url}`; },
    get search() { const u = stack[at].url; const i = u.indexOf("?"); return i < 0 ? "" : u.slice(i); },
  };
  const rel = (url: string) => (url.startsWith(ORIGIN) ? url.slice(ORIGIN.length) : url);
  const history = {
    get state() { return stack[at].state; },
    pushState(state: Record<string, unknown>, _t: string, url: string) { stack.splice(at + 1); stack.push({ state, url: rel(url) }); at = stack.length - 1; },
    replaceState(state: Record<string, unknown>, _t: string, url: string) { stack[at] = { state, url: rel(url) }; },
    back() { at = Math.max(0, at - 1); },
    forward() { at = Math.min(stack.length - 1, at + 1); },
  };
  const sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
  (globalThis as { window?: unknown }).window = { history, location, sessionStorage };
  return { stack, history, store, at: () => at };
}

beforeEach(() => { stubWindow(); forgetScrolls(); });
afterEach(() => { delete (globalThis as { window?: unknown }).window; });

test("an entry is the page's own once marked: its id stays through a rewrite, and the key names the entry and its step", () => {
  const w = stubWindow("?tab=settings&settings=league&group=commish");
  assert.equal(currentPlaceKey(), null, "an entry the page never marked has no key");
  const key = markEntry();
  const id = entryIdOf(w.history.state);
  assert.ok(id);
  assert.equal(key, `${id}:commish`);
  assert.equal(markEntry(), key, "marking twice keeps the id");
  replacePlace("rosters", "slots");
  assert.equal(entryIdOf(w.history.state), id, "a section landed on keeps the entry");
  assert.equal(currentPlaceKey(), `${id}:rosters`);
  assert.equal(w.stack.length, 1, "a rewrite adds no entry");
  assert.equal(new URLSearchParams(w.stack[0].url.split("?")[1]).get("section"), "slots");
});

test("moving to another step pushes a new entry with an id of its own; Back and Forward walk them", () => {
  const w = stubWindow("?tab=settings&settings=league&group=commish");
  const hub = markEntry();
  const roster = pushPlace("rosters", "editRoster");
  assert.equal(w.stack.length, 2);
  assert.notEqual(roster, hub);
  assert.ok(roster?.endsWith(":rosters"));
  const q = new URLSearchParams(w.stack[1].url.split("?")[1]);
  assert.deepEqual([q.get("tab"), q.get("settings"), q.get("group"), q.get("section")], ["settings", "league", "rosters", "editRoster"], "the rest of the link stays");
  const basics = pushPlace("basics", null);
  assert.equal(new URLSearchParams(w.stack[2].url.split("?")[1]).get("section"), null, "a step's top drops the section");
  w.history.back();
  assert.equal(currentPlaceKey(), roster);
  w.history.back();
  assert.equal(currentPlaceKey(), hub);
  assert.equal(groupInUrl(), "commish");
  w.history.forward();
  w.history.forward();
  assert.equal(currentPlaceKey(), basics);
});

test("a pushed entry never copies the entry id it leaves, and keeps every other key", () => {
  const w = stubWindow();
  w.history.replaceState({ tab: "settings", other: 1, [ENTRY_KEY]: "old" }, "", "/leagues/fun/7?tab=settings&settings=league&group=commish");
  pushPlace("basics", null);
  assert.equal(w.history.state?.other, 1);
  assert.equal(w.history.state?.tab, "settings");
  assert.notEqual(entryIdOf(w.history.state), "old");
  assert.deepEqual(withoutEntry({ a: 1, [ENTRY_KEY]: "x" }), { a: 1 });
  assert.deepEqual(withoutEntry(null), {});
  assert.deepEqual(withoutEntry("junk"), {});
});

test("an entry another part of the page pushed (a League tab screen) has no key until the page marks it", () => {
  const w = stubWindow();
  const hub = markEntry();
  // openLeagueView: the League tab's screen, the settings step left in the link.
  w.history.pushState({ tab: "league", leagueView: "trades" }, "", "/leagues/fun/7?tab=league&settings=league&group=commish&view=trades");
  assert.equal(currentPlaceKey(), null, "the screen's entry is not a settings place");
  w.history.back();
  assert.equal(currentPlaceKey(), hub, "Back finds the hub's entry and its key");
  assert.equal(placeKey({ [ENTRY_KEY]: "a" }, "?tab=team"), null, "a link that names no step has no key");
});

test("scroll is kept per place, in the session, the newest last, and only the last KEPT_PLACES", () => {
  const w = stubWindow();
  assert.equal(savedScroll("a:commish"), null);
  assert.equal(savedScroll(null), null);
  rememberScroll("a:commish", 812.4);
  assert.equal(savedScroll("a:commish"), 812);
  assert.ok(w.store.get("fr:settings-scroll")?.includes("812"), "kept in the session, so a reload keeps it");
  rememberScroll("a:commish", -5);
  assert.equal(savedScroll("a:commish"), 0, "never above the page");
  let map: Record<string, number> = {};
  for (let i = 0; i < KEPT_PLACES + 5; i++) map = keepPosition(map, `k${i}`, i);
  assert.equal(Object.keys(map).length, KEPT_PLACES);
  assert.equal(map.k0, undefined, "the oldest places go first");
  assert.equal(map[`k${KEPT_PLACES + 4}`], KEPT_PLACES + 4);
  map = keepPosition(map, "k5", 99);
  assert.equal(Object.keys(map).at(-1), "k5", "a place kept again moves to the end");
});

test("a restore waits for the step to draw tall enough, then lands exactly; after the wait it goes as far as the page goes", () => {
  assert.deepEqual(restoreStep(900, 400, 0), { scrollTo: null, done: false }, "the step is still drawing");
  assert.deepEqual(restoreStep(900, 899.5, 10), { scrollTo: 900, done: true });
  assert.deepEqual(restoreStep(900, 2000, 10), { scrollTo: 900, done: true });
  assert.deepEqual(restoreStep(900, 400, RESTORE_WAIT_MS), { scrollTo: 400, done: true });
  assert.deepEqual(restoreStep(900, -10, RESTORE_WAIT_MS), { scrollTo: 0, done: true });
  assert.deepEqual(restoreStep(0, 0, 0), { scrollTo: 0, done: true });
});

test("hrefWithPlace writes the step and section and keeps the rest of the link", () => {
  assert.equal(hrefWithPlace(`${ORIGIN}/leagues/fun/7?tab=settings&settings=league&group=commish&day=2026-06-01`, "rosters", "slots"), `${ORIGIN}/leagues/fun/7?tab=settings&settings=league&group=rosters&day=2026-06-01&section=slots`);
  assert.equal(hrefWithPlace(`${ORIGIN}/leagues/fun/7?tab=settings&group=rosters&section=slots`, "commish", null), `${ORIGIN}/leagues/fun/7?tab=settings&group=commish`);
});

test("a restore never ends before the caller holds its cancel, so the page keeps its spot after the first Back", () => {
  // The page keeps the cancel in a ref until onDone clears it, and keeps no spot while the ref is set. A page already
  // tall enough used to end inside the call, before the ref was set, so the ref stayed set for good.
  const g = globalThis as Record<string, unknown>;
  const saved = { requestAnimationFrame: g.requestAnimationFrame, cancelAnimationFrame: g.cancelAnimationFrame, document: g.document };
  const frames: (() => void)[] = [];
  let y = 0;
  Object.assign(g.window as object, { scrollY: 0, innerHeight: 800, scrollTo: (_x: number, to: number) => { y = to; (g.window as { scrollY: number }).scrollY = to; }, addEventListener: () => {}, removeEventListener: () => {} });
  g.requestAnimationFrame = (f: () => void) => { frames.push(f); return frames.length; };
  g.cancelAnimationFrame = () => {};
  g.document = { documentElement: { scrollHeight: 3000 } };
  try {
    const page: { restoring: (() => void) | null } = { restoring: null };
    page.restoring = restoreScroll(600, () => { page.restoring = null; });
    assert.notEqual(page.restoring, null, "still running when the call returns");
    while (frames.length) frames.shift()!();
    assert.equal(y, 600, "the window is back where it was");
    assert.equal(page.restoring, null, "once done, the page keeps its spot again");
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete g[k]; else g[k] = v; }
  }
});
