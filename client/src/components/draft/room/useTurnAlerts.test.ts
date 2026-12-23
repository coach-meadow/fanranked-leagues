/**
 * The turn alerts in the browser, with fakes for the device: the alerter carries out each decision (vibrate, the click or
 * the chime, the desktop notification that closes when the turn ends or the tab comes back and brings the tab forward on
 * a click, the up-next tap held a moment and dropped if the draft reaches you first), and the device settings and
 * permission (try/catch localStorage, the browser asked only from a click, the offer done whatever the answer).
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { ON_CLOCK_BUZZ, ON_DECK_BUZZ, OFFER_DONE, TURN_ALERT_DEFAULTS, type NotifyPermission, type TurnAlertSettings } from "./turnAlerts";
import {
  createTurnAlerter, NOTIFY_OFFER_KEY, ON_DECK_HOLD_MS, markNotifyOffered, notifyPermission, reloadTurnAlertPrefs, setTurnAlert,
  turnAlertPrefs, turnOnNotify, type AlertEnv, type TurnFacts,
} from "./useTurnAlerts";

// The device's storage (a fake localStorage that can refuse, as a private window does), and no Notification API until a
// test hands one in.
const store = new Map<string, string>();
let storageThrows = false;
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => { if (storageThrows) throw new Error("blocked"); return store.get(k) ?? null; },
  setItem: (k: string, v: string) => { if (storageThrows) throw new Error("blocked"); store.set(k, v); },
  removeItem: (k: string) => { store.delete(k); },
};
beforeEach(() => { store.clear(); storageThrows = false; delete (globalThis as { Notification?: unknown }).Notification; reloadTurnAlertPrefs(); });

/** A fake device: every call is logged; the clock only moves when the test runs the timers. */
function fakeEnv(over: { hidden?: boolean; permission?: NotifyPermission; reducedMotion?: boolean } = {}) {
  const log: string[] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let nextId = 1;
  const clicks: (() => void)[] = [];
  const state = { hidden: !!over.hidden, permission: over.permission ?? "granted", reducedMotion: !!over.reducedMotion };
  const env: AlertEnv = {
    hidden: () => state.hidden,
    reducedMotion: () => state.reducedMotion,
    permission: () => state.permission,
    vibrate: (p) => { log.push(`vibrate ${p.join(",")}`); },
    play: (s) => { log.push(`play ${s}`); },
    notify: (text, onClick) => {
      log.push(`notify ${text.title} | ${text.body} | ${text.tag}`);
      clicks.push(onClick);
      return { close: () => { log.push(`close ${text.tag}`); } };
    },
    focus: () => { log.push("focus"); },
    setTimeout: (fn, ms) => { const id = nextId++; timers.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => { timers.delete(id as number); },
  };
  const runTimers = () => { const due = [...timers.values()]; timers.clear(); for (const t of due) t.fn(); };
  return { env, log, state, timers, clicks, runTimers };
}

const facts = (overall: number, over: Partial<TurnFacts> = {}): TurnFacts => ({
  overall, onClock: false, onDeck: false, revealing: false, autoDraft: false, pick: `1.${String(overall).padStart(2, "0")}`, league: "Diamond Dynasty", draftId: "d1", ...over,
});
const ON: TurnAlertSettings = { ...TURN_ALERT_DEFAULTS, notify: true };

test("on the clock with the tab open: one vibrate, the click only with the sound button on, no notification", () => {
  const { env, log } = fakeEnv();
  const a = createTurnAlerter(env);
  a.observe(facts(8), ON, true);
  a.observe(facts(9, { onClock: true }), ON, true);
  a.observe(facts(9, { onClock: true }), ON, true); // the next render
  assert.deepEqual(log, [`vibrate ${ON_CLOCK_BUZZ.join(",")}`, "play click"]);
});

test("hidden: the chime and the notification; a click on it brings the tab forward and closes it", () => {
  const { env, log, clicks } = fakeEnv({ hidden: true });
  const a = createTurnAlerter(env);
  a.observe(facts(8), ON, false);
  a.observe(facts(9, { onClock: true, pick: "3.04" }), ON, false);
  assert.deepEqual(log, ["play chime", "notify You're on the clock in Diamond Dynasty | Pick 3.04 | fr-turn-d1-9"]);
  clicks[0]();
  assert.deepEqual(log.slice(2), ["focus", "close fr-turn-d1-9"]);
});

test("the notification closes when the turn ends, and when the tab comes back", () => {
  const ended = fakeEnv({ hidden: true });
  const a = createTurnAlerter(ended.env);
  a.observe(facts(8), ON, false);
  a.observe(facts(9, { onClock: true }), ON, false);
  a.observe(facts(10), ON, false); // the pick went in
  assert.equal(ended.log.at(-1), "close fr-turn-d1-9");

  const back = fakeEnv({ hidden: true });
  const b = createTurnAlerter(back.env);
  b.observe(facts(8), ON, false);
  b.observe(facts(9, { onClock: true }), ON, false);
  back.state.hidden = false;
  b.visible();
  assert.equal(back.log.at(-1), "close fr-turn-d1-9");
  b.observe(facts(9, { onClock: true }), ON, false);
  assert.equal(back.log.filter((l) => l.startsWith("notify")).length, 1, "once per pick");
});

test("back-to-back picks: the first pick's notification goes before the second's", () => {
  const { env, log } = fakeEnv({ hidden: true });
  const a = createTurnAlerter(env);
  a.observe(facts(15), ON, false);
  a.observe(facts(16, { onClock: true }), ON, false);
  a.observe(facts(17, { onClock: true }), ON, false);
  assert.deepEqual(log.filter((l) => !l.startsWith("play")), [
    "notify You're on the clock in Diamond Dynasty | Pick 1.16 | fr-turn-d1-16",
    "close fr-turn-d1-16",
    "notify You're on the clock in Diamond Dynasty | Pick 1.17 | fr-turn-d1-17",
  ]);
});

test("no notification without the setting, or where the browser has not allowed it", () => {
  for (const [settings, permission] of [[TURN_ALERT_DEFAULTS, "granted"], [ON, "default"], [ON, "denied"]] as const) {
    const { env, log } = fakeEnv({ hidden: true, permission });
    const a = createTurnAlerter(env);
    a.observe(facts(8), settings, false);
    a.observe(facts(9, { onClock: true }), settings, false);
    assert.ok(!log.some((l) => l.startsWith("notify")), `${permission}, notify ${settings.notify}`);
  }
});

test("up next: the light tap waits a moment, then goes if you're still next", () => {
  const { env, log, timers, runTimers } = fakeEnv();
  const a = createTurnAlerter(env);
  a.observe(facts(7), ON, false);
  a.observe(facts(8, { onDeck: true }), ON, false);
  assert.deepEqual(log, [], "held");
  assert.equal([...timers.values()][0].ms, ON_DECK_HOLD_MS);
  runTimers();
  assert.deepEqual(log, [`vibrate ${ON_DECK_BUZZ.join(",")}`]);
});

test("up next, but the team before you picks at once: the tap is dropped and only the on-the-clock alert goes", () => {
  const { env, log, timers, runTimers } = fakeEnv();
  const a = createTurnAlerter(env);
  a.observe(facts(7), ON, false);
  a.observe(facts(8, { onDeck: true }), ON, false);
  a.observe(facts(9, { onClock: true }), ON, false);
  assert.equal(timers.size, 0, "the held tap was cancelled");
  runTimers();
  assert.deepEqual(log, [`vibrate ${ON_CLOCK_BUZZ.join(",")}`]);
});

test("up next, then paused, hidden or vibrate turned off before the tap: it has passed", () => {
  const paused = fakeEnv();
  const a = createTurnAlerter(paused.env);
  a.observe(facts(7), ON, false);
  a.observe(facts(8, { onDeck: true }), ON, false);
  a.observe(facts(8), ON, false); // paused: the band no longer says up next
  paused.runTimers();
  assert.deepEqual(paused.log, []);

  const hidden = fakeEnv();
  const b = createTurnAlerter(hidden.env);
  b.observe(facts(7), ON, false);
  b.observe(facts(8, { onDeck: true }), ON, false);
  hidden.state.hidden = true;
  hidden.runTimers();
  assert.deepEqual(hidden.log, []);

  const off = fakeEnv();
  const c = createTurnAlerter(off.env);
  c.observe(facts(7), ON, false);
  c.observe(facts(8, { onDeck: true }), ON, false);
  c.observe(facts(8, { onDeck: true }), { ...ON, vibrate: false }, false);
  off.runTimers();
  assert.deepEqual(off.log, []);
});

test("leaving the room drops a held tap and closes the notification", () => {
  const { env, log, timers } = fakeEnv({ hidden: true });
  const a = createTurnAlerter(env);
  a.observe(facts(8), ON, false);
  a.observe(facts(9, { onClock: true }), ON, false);
  a.dispose();
  assert.equal(log.at(-1), "close fr-turn-d1-9");
  const d = fakeEnv();
  const b = createTurnAlerter(d.env);
  b.observe(facts(7), ON, false);
  b.observe(facts(8, { onDeck: true }), ON, false);
  b.dispose();
  assert.equal(d.timers.size, 0);
  assert.equal(timers.size, 0);
});

test("opening the room on the clock: nothing goes off", () => {
  const { env, log } = fakeEnv({ hidden: true });
  const a = createTurnAlerter(env);
  a.observe(facts(9, { onClock: true }), ON, true);
  a.observe(facts(9, { onClock: true }), ON, true);
  assert.deepEqual(log, []);
});

// ── Device settings and permission ──

test("settings: the defaults on an empty device, and when storage is blocked", () => {
  assert.deepEqual(turnAlertPrefs(), { ...TURN_ALERT_DEFAULTS, offeredIn: null });
  storageThrows = true;
  reloadTurnAlertPrefs();
  assert.deepEqual(turnAlertPrefs(), { ...TURN_ALERT_DEFAULTS, offeredIn: null });
  setTurnAlert("vibrate", false); // still holds for this visit
  assert.equal(turnAlertPrefs().vibrate, false);
});

test("settings: each switch is stored on the device and read back", () => {
  setTurnAlert("vibrate", false);
  setTurnAlert("hiddenChime", false);
  setTurnAlert("notify", true);
  markNotifyOffered("d1");
  assert.deepEqual(Object.fromEntries(store), { fr_turn_vibrate: "0", fr_turn_hidden_chime: "0", fr_turn_notify: "1", [NOTIFY_OFFER_KEY]: "d1" });
  reloadTurnAlertPrefs();
  assert.deepEqual(turnAlertPrefs(), { vibrate: false, hiddenChime: false, notify: true, offeredIn: "d1" });
});

function fakeNotification(answer: NotificationPermission, start: NotificationPermission = "default") {
  const calls: string[] = [];
  const N = { permission: start, requestPermission: async () => { calls.push("ask"); N.permission = answer; return answer; } };
  (globalThis as { Notification?: unknown }).Notification = N;
  return calls;
}

test("permission: unsupported where the browser has none, else the browser's word", () => {
  assert.equal(notifyPermission(), "unsupported");
  fakeNotification("granted", "denied");
  assert.equal(notifyPermission(), "denied");
});

test("turning notifications on: granted turns the setting on, and the offer is done", async () => {
  const calls = fakeNotification("granted");
  assert.equal(await turnOnNotify(), "granted");
  assert.deepEqual(calls, ["ask"]);
  assert.equal(turnAlertPrefs().notify, true);
  assert.equal(turnAlertPrefs().offeredIn, OFFER_DONE);
});

test("turning notifications on: blocked, or the browser's prompt closed, leaves it off and never offers again", async () => {
  fakeNotification("denied");
  assert.equal(await turnOnNotify(), "denied");
  assert.deepEqual({ notify: turnAlertPrefs().notify, offeredIn: turnAlertPrefs().offeredIn }, { notify: false, offeredIn: OFFER_DONE });
  store.clear();
  reloadTurnAlertPrefs();
  fakeNotification("default");
  assert.equal(await turnOnNotify(), "default");
  assert.deepEqual({ notify: turnAlertPrefs().notify, offeredIn: turnAlertPrefs().offeredIn }, { notify: false, offeredIn: OFFER_DONE });
});

test("turning notifications on where the browser has none does nothing", async () => {
  assert.equal(await turnOnNotify(), "unsupported");
  assert.deepEqual(Object.fromEntries(store), {});
});
