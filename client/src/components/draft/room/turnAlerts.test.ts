/**
 * Turn alerts, the pure decision: vibrate and the hidden-tab chime on by
 * default, the desktop notification opt-in and only while hidden, the sound button's click while the tab is open, a light
 * tap when you're up next, and each alert once per pick: never on the first look, during a reveal, under auto-draft or
 * on a commissioner's pick for another team.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NO_ALERTS, ON_CLOCK_BUZZ, ON_CLOCK_BUZZ_CALM, ON_DECK_BUZZ, OFFER_DONE, TURN_ALERT_DEFAULTS,
  showNotifyOffer, turnAlerts, turnNotice, type TurnContext, type TurnNow, type TurnSeen,
} from "./turnAlerts";

const ctx = (over: Partial<TurnContext> = {}): TurnContext => ({
  hidden: false, settings: TURN_ALERT_DEFAULTS, soundOn: false, permission: "default", reducedMotion: false, ...over,
});
const waiting = (overall: number, over: Partial<TurnNow> = {}): TurnNow => ({ overall, onClock: false, onDeck: false, revealing: false, autoDraft: false, ...over });
const up = (overall: number, over: Partial<TurnNow> = {}): TurnNow => waiting(overall, { onClock: true, ...over });
const deck = (overall: number, over: Partial<TurnNow> = {}): TurnNow => waiting(overall, { onDeck: true, ...over });

/** Run looks in order from a first look, returning every look's actions after the first. */
function run(looks: { now: TurnNow; ctx?: TurnContext }[]) {
  let seen: TurnSeen | null = null;
  return looks.map(({ now, ctx: c }) => {
    const out = turnAlerts(seen, now, c ?? ctx());
    seen = out.seen;
    return out.actions;
  }).slice(1);
}

test("defaults: vibrate and the hidden-tab chime on, desktop notifications off", () => {
  assert.deepEqual(TURN_ALERT_DEFAULTS, { vibrate: true, hiddenChime: true, notify: false });
});

test("the first look never alerts, even on the clock (opening the room mid-draft), and remembers it", () => {
  const first = turnAlerts(null, up(9), ctx({ soundOn: true, hidden: true, settings: { ...TURN_ALERT_DEFAULTS, notify: true }, permission: "granted" }));
  assert.deepEqual(first.actions, NO_ALERTS);
  // A refetch of the same turn says nothing either.
  assert.deepEqual(turnAlerts(first.seen, up(9), ctx({ soundOn: true })).actions, NO_ALERTS);
  // Nor the first look on deck.
  assert.deepEqual(turnAlerts(null, deck(8), ctx()).actions, NO_ALERTS);
});

test("waiting, then on the clock with the tab open: vibrate; the sound button decides the click", () => {
  const [quiet] = run([{ now: waiting(8) }, { now: up(9) }]);
  assert.deepEqual(quiet, { vibrate: ON_CLOCK_BUZZ, sound: null, notify: false, deckBuzz: null });
  const [click] = run([{ now: waiting(8) }, { now: up(9), ctx: ctx({ soundOn: true }) }]);
  assert.equal(click.sound, "click");
  // The tab is open, so no notification, whatever the setting.
  const [open] = run([{ now: waiting(8) }, { now: up(9), ctx: ctx({ settings: { ...TURN_ALERT_DEFAULTS, notify: true }, permission: "granted" }) }]);
  assert.equal(open.notify, false);
});

test("on the clock while the tab is hidden: the chime (sound button or not), no vibrate, the notification when on and allowed", () => {
  const hidden = (over: Partial<TurnContext>) => run([{ now: waiting(8) }, { now: up(9), ctx: ctx({ hidden: true, ...over }) }])[0];
  assert.deepEqual(hidden({}), { vibrate: null, sound: "chime", notify: false, deckBuzz: null });
  assert.equal(hidden({ soundOn: true }).sound, "chime", "one sound, not the click and the chime");
  assert.equal(hidden({ settings: { ...TURN_ALERT_DEFAULTS, notify: true }, permission: "granted" }).notify, true);
  assert.equal(hidden({ settings: { ...TURN_ALERT_DEFAULTS, notify: true }, permission: "default" }).notify, false, "the browser has not allowed it");
  assert.equal(hidden({ settings: { ...TURN_ALERT_DEFAULTS, notify: true }, permission: "denied" }).notify, false);
  assert.equal(hidden({ settings: TURN_ALERT_DEFAULTS, permission: "granted" }).notify, false, "allowed, but the manager has it off");
});

test("chime turned off: a hidden tab falls back to the sound button's click, else silence", () => {
  const off = { ...TURN_ALERT_DEFAULTS, hiddenChime: false };
  assert.equal(run([{ now: waiting(8) }, { now: up(9), ctx: ctx({ hidden: true, settings: off, soundOn: true }) }])[0].sound, "click");
  assert.equal(run([{ now: waiting(8) }, { now: up(9), ctx: ctx({ hidden: true, settings: off }) }])[0].sound, null);
});

test("vibrate turned off: no buzz on the clock or up next", () => {
  const off = ctx({ settings: { ...TURN_ALERT_DEFAULTS, vibrate: false } });
  const [onDeck, onClock] = run([{ now: waiting(7), ctx: off }, { now: deck(8), ctx: off }, { now: up(9), ctx: off }]);
  assert.equal(onDeck.deckBuzz, null);
  assert.equal(onClock.vibrate, null);
});

test("reduced motion: one pulse on the clock, no up-next tap", () => {
  const calm = ctx({ reducedMotion: true });
  const [onDeck, onClock] = run([{ now: waiting(7), ctx: calm }, { now: deck(8), ctx: calm }, { now: up(9), ctx: calm }]);
  assert.equal(onDeck.deckBuzz, null);
  assert.deepEqual(onClock.vibrate, ON_CLOCK_BUZZ_CALM);
});

test("once per pick: a refetch, a settings change or a pause and resume on the same pick stay quiet", () => {
  const looks = run([
    { now: waiting(8) },
    { now: up(9) },
    { now: up(9) }, // refetch
    { now: up(9), ctx: ctx({ soundOn: true }) }, // the sound button flipped
    { now: waiting(9) }, // paused on your pick
    { now: up(9) }, // resumed
  ]);
  assert.deepEqual(looks[0].vibrate, ON_CLOCK_BUZZ);
  for (const a of looks.slice(1)) assert.deepEqual(a, NO_ALERTS);
});

test("each pick of a back-to-back turn alerts, and an undo that puts the pick back on you alerts again", () => {
  const [first, second] = run([{ now: waiting(15) }, { now: up(16) }, { now: up(17) }]);
  assert.deepEqual(first.vibrate, ON_CLOCK_BUZZ);
  assert.deepEqual(second.vibrate, ON_CLOCK_BUZZ);
  const looks = run([{ now: waiting(8) }, { now: up(9) }, { now: waiting(10) }, { now: up(9) }]);
  assert.deepEqual(looks[2].vibrate, ON_CLOCK_BUZZ, "the undo made it a new turn");
});

test("a commissioner's pick for another team is not your turn: nothing goes off", () => {
  // The room's onClock is the caller's own turn only; the force-pick turn reads as waiting (and is not up next either).
  assert.deepEqual(run([{ now: waiting(8) }, { now: waiting(9) }, { now: waiting(10) }]), [NO_ALERTS, NO_ALERTS]);
});

test("picks still landing on the board: nothing until the reveal ends, then once", () => {
  const looks = run([
    { now: waiting(5) },
    { now: waiting(6, { revealing: true }) },
    { now: deck(8, { revealing: true }) }, // passing through the pick before yours
    { now: waiting(9, { revealing: true }) }, // the reveal reaches your pick (the room holds onClock until it ends)
    { now: up(9) },
    { now: up(9) },
  ]);
  assert.deepEqual(looks.slice(0, 3), [NO_ALERTS, NO_ALERTS, NO_ALERTS]);
  assert.deepEqual(looks[3].vibrate, ON_CLOCK_BUZZ);
  assert.deepEqual(looks[4], NO_ALERTS);
});

test("auto-draft picks for you: no alert, and turning it off mid-turn stays quiet", () => {
  const looks = run([{ now: waiting(7) }, { now: deck(8, { autoDraft: true }) }, { now: up(9, { autoDraft: true }) }, { now: up(9) }]);
  assert.deepEqual(looks, [NO_ALERTS, NO_ALERTS, NO_ALERTS]);
});

test("up next: one light tap, once, and the on-the-clock alert still comes at your pick", () => {
  const looks = run([{ now: waiting(7) }, { now: deck(8) }, { now: deck(8) }, { now: up(9) }]);
  assert.deepEqual(looks[0], { ...NO_ALERTS, deckBuzz: ON_DECK_BUZZ });
  assert.deepEqual(looks[1], NO_ALERTS);
  assert.deepEqual(looks[2], { vibrate: ON_CLOCK_BUZZ, sound: null, notify: false, deckBuzz: null });
  // Only a tap: no sound or notification, even hidden with everything on.
  const all = ctx({ hidden: true, soundOn: true, settings: { ...TURN_ALERT_DEFAULTS, notify: true }, permission: "granted" });
  assert.deepEqual(run([{ now: waiting(7), ctx: all }, { now: deck(8), ctx: all }])[0], NO_ALERTS, "a hidden page cannot vibrate");
});

test("the notification's words", () => {
  assert.deepEqual(turnNotice("Diamond Dynasty", "3.04"), { title: "You're on the clock in Diamond Dynasty", body: "Pick 3.04" });
  assert.deepEqual(turnNotice("  ", "1.01"), { title: "You're on the clock", body: "Pick 1.01" });
});

test("the notification offer: once, on a desktop, to a manager waiting in the first draft it shows in", () => {
  const base = { phone: false, hasPicks: true, status: "active", complete: false, onClock: false, permission: "default" as const, notify: false, offeredIn: null, draftId: "d1" };
  assert.equal(showNotifyOffer(base), true);
  assert.equal(showNotifyOffer({ ...base, status: "scheduled" }), true, "before the start is a good time");
  assert.equal(showNotifyOffer({ ...base, offeredIn: "d1" }), true, "still this draft's offer");
  assert.equal(showNotifyOffer({ ...base, offeredIn: "d0" }), false, "offered in another draft already");
  assert.equal(showNotifyOffer({ ...base, offeredIn: OFFER_DONE }), false, "answered (or the browser's prompt closed): never again");
  assert.equal(showNotifyOffer({ ...base, permission: "denied" }), false, "blocked: never nag");
  assert.equal(showNotifyOffer({ ...base, permission: "unsupported" }), false);
  assert.equal(showNotifyOffer({ ...base, permission: "granted" }), true, "allowed for the site, but not on for the room yet");
  assert.equal(showNotifyOffer({ ...base, permission: "granted", notify: true }), false);
  assert.equal(showNotifyOffer({ ...base, phone: true }), false, "phones get the vibrate");
  assert.equal(showNotifyOffer({ ...base, onClock: true }), false, "never while you pick");
  assert.equal(showNotifyOffer({ ...base, hasPicks: false }), false, "a spectator");
  assert.equal(showNotifyOffer({ ...base, complete: true }), false);
  assert.equal(showNotifyOffer({ ...base, status: "complete" }), false);
  assert.equal(showNotifyOffer({ ...base, draftId: null }), false);
});
