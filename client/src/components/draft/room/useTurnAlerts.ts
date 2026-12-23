/**
 * The live room's turn alerts in the browser (draft room overhaul #4; turnAlerts.ts decides what goes off):
 *
 * - the device's settings, in try/catch localStorage like the room's other device settings, shared by the room and its
 *   Alerts menu (one small store, so the app bar's menu and the room read the same values);
 * - notification permission, asked only from a click (the menu or the room's one-time offer, never on page load);
 * - the alerter, which carries out each decision: vibrate, the click or the chime, the notification (closed again when
 *   the turn ends or the tab comes back; a click on it brings the tab forward), and the up-next buzz, held a moment and
 *   dropped if the draft reaches you first, so it never lands on top of the on-the-clock alert;
 * - useTurnAlerts, the room's one call.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { playOnClockClick, playTurnChime, prefersReducedMotion, unlockRoomAudio } from "@/components/draft/usePacedReveal";
import { OFFER_DONE, turnAlerts, turnNotice, type NotifyPermission, type TurnAlertSettings, type TurnNow, type TurnSeen } from "./turnAlerts";

// ── Device settings ──────────────────────────────────────────────────────────────────────────────────────────────────

const KEYS: Record<keyof TurnAlertSettings, string> = { vibrate: "fr_turn_vibrate", hiddenChime: "fr_turn_hidden_chime", notify: "fr_turn_notify" };
/** The draft the notification offer first showed in, or "done" once answered. */
export const NOTIFY_OFFER_KEY = "fr_turn_notify_offer";

export interface TurnAlertPrefs extends TurnAlertSettings {
  /** The one-time notification offer: the draft it belongs to, "done" once answered, null before it has shown. */
  offeredIn: string | null;
}

function stored(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function readPrefs(): TurnAlertPrefs {
  return {
    vibrate: stored(KEYS.vibrate) !== "0",
    hiddenChime: stored(KEYS.hiddenChime) !== "0",
    notify: stored(KEYS.notify) === "1",
    offeredIn: stored(NOTIFY_OFFER_KEY),
  };
}

let prefs: TurnAlertPrefs | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

export function turnAlertPrefs(): TurnAlertPrefs {
  return (prefs ??= readPrefs());
}

/** Read the settings again (another tab changed them, or a test reset the storage). */
export function reloadTurnAlertPrefs(): void {
  prefs = readPrefs();
  emit();
}

function save(next: TurnAlertPrefs, key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* the setting still holds for this visit */ }
  prefs = next;
  emit();
}

export function setTurnAlert(which: keyof TurnAlertSettings, on: boolean): void {
  save({ ...turnAlertPrefs(), [which]: on }, KEYS[which], on ? "1" : "0");
  // Turned on with a tap: the audio is ready for a chime from a hidden tab.
  if (on && which === "hiddenChime") unlockRoomAudio();
}

export function markNotifyOffered(value: string): void {
  save({ ...turnAlertPrefs(), offeredIn: value }, NOTIFY_OFFER_KEY, value);
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  const fromOtherTab = (e: StorageEvent) => { if (e.key == null || e.key.startsWith("fr_turn_")) reloadTurnAlertPrefs(); };
  if (typeof window !== "undefined") window.addEventListener("storage", fromOtherTab);
  return () => {
    listeners.delete(onChange);
    if (typeof window !== "undefined") window.removeEventListener("storage", fromOtherTab);
  };
}

export function useTurnAlertPrefs(): TurnAlertPrefs {
  return useSyncExternalStore(subscribe, turnAlertPrefs, turnAlertPrefs);
}

// ── Notification permission ──────────────────────────────────────────────────────────────────────────────────────────

export function notifyPermission(): NotifyPermission {
  try { return typeof Notification === "undefined" ? "unsupported" : (Notification.permission as NotifyPermission); } catch { return "unsupported"; }
}

/**
 * Turn desktop notifications on from a click: the browser asks (when it has not been asked), and whatever the answer,
 * the offer is done on this device. Granted turns the setting on; blocked or closed leaves it off.
 */
export async function turnOnNotify(): Promise<NotifyPermission> {
  if (notifyPermission() === "unsupported") return "unsupported";
  let answer: NotifyPermission;
  try { answer = (await Notification.requestPermission()) as NotifyPermission; } catch { answer = notifyPermission(); }
  markNotifyOffered(OFFER_DONE);
  setTurnAlert("notify", answer === "granted");
  return answer;
}

// ── The alerter ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Everything the alerter touches in the browser, so the tests can hand in fakes. */
export interface AlertEnv {
  hidden(): boolean;
  reducedMotion(): boolean;
  permission(): NotifyPermission;
  vibrate(pattern: readonly number[]): void;
  play(sound: "click" | "chime"): void;
  /** Show a notification; null when the browser will not (an Android phone allows them only from a service worker). */
  notify(text: { title: string; body: string; tag: string }, onClick: () => void): { close(): void } | null;
  focus(): void;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** What the room hands in each render: the turn, and the words for the notification. */
export interface TurnFacts extends TurnNow {
  /** "3.04" */
  pick: string;
  league: string;
  draftId: string | null;
}

/** How long the up-next buzz waits: a bot or an auto-drafting team before you picks within about 2 seconds. */
export const ON_DECK_HOLD_MS = 3000;
const NOTIFY_ICON = "/icons/leagues-192.png";

export interface TurnAlerter {
  observe(now: TurnFacts, settings: TurnAlertSettings, soundOn: boolean): void;
  /** The tab came back: the notification has done its job. */
  visible(): void;
  dispose(): void;
}

export function createTurnAlerter(env: AlertEnv): TurnAlerter {
  let seen: TurnSeen | null = null;
  let last: TurnFacts | null = null;
  let lastSettings: TurnAlertSettings | null = null;
  let hold: unknown = null;
  let shown: { close(): void } | null = null;
  const closeShown = () => { shown?.close(); shown = null; };
  const dropHold = () => { if (hold != null) env.clearTimeout(hold); hold = null; };
  return {
    observe(now, settings, soundOn) {
      // The turn is over (the pick went in, the draft moved, a pause): its notification goes.
      if (shown && (!now.onClock || last?.overall !== now.overall)) closeShown();
      if (last && last.overall !== now.overall) dropHold();
      const out = turnAlerts(seen, now, { hidden: env.hidden(), settings, soundOn, permission: env.permission(), reducedMotion: env.reducedMotion() });
      seen = out.seen;
      last = now;
      lastSettings = settings;
      const a = out.actions;
      if (a.vibrate) env.vibrate(a.vibrate);
      if (a.sound) env.play(a.sound);
      if (a.notify) {
        closeShown();
        shown = env.notify({ ...turnNotice(now.league, now.pick), tag: `fr-turn-${now.draftId ?? "room"}-${now.overall}` }, () => { env.focus(); closeShown(); });
      }
      if (a.deckBuzz) {
        const at = now.overall;
        const buzz = a.deckBuzz;
        dropHold();
        hold = env.setTimeout(() => {
          hold = null;
          // Still up next at that pick, the tab still open and vibrate still on: the buzz goes. Otherwise it has passed.
          if (last && last.overall === at && last.onDeck && !last.onClock && lastSettings?.vibrate && !env.hidden()) env.vibrate(buzz);
        }, ON_DECK_HOLD_MS);
      }
    },
    visible() { closeShown(); },
    dispose() { dropHold(); closeShown(); },
  };
}

export function browserAlertEnv(): AlertEnv {
  return {
    hidden: () => typeof document !== "undefined" && document.visibilityState === "hidden",
    reducedMotion: prefersReducedMotion,
    permission: notifyPermission,
    vibrate: (pattern) => { try { navigator.vibrate?.([...pattern]); } catch { /* no vibration here */ } },
    play: (sound) => (sound === "chime" ? playTurnChime() : playOnClockClick()),
    notify: (text, onClick) => {
      try {
        const n = new Notification(text.title, { body: text.body, tag: text.tag, icon: NOTIFY_ICON });
        n.onclick = () => onClick();
        return n;
      } catch { return null; }
    },
    focus: () => { try { window.focus(); } catch { /* the notification still closes */ } },
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
}

/**
 * The live room's turn alerts: pass the turn on every render (null turns them off: a spectator, a mock). Each alert
 * goes off once per pick (turnAlerts.ts); the first render only looks.
 */
export function useTurnAlerts(now: TurnFacts | null, soundOn: boolean): void {
  const settings = useTurnAlertPrefs();
  const alerter = useRef<TurnAlerter | null>(null);
  const on = now != null;
  useEffect(() => {
    if (!on || typeof document === "undefined") return;
    const a = (alerter.current ??= createTurnAlerter(browserAlertEnv()));
    const back = () => { if (document.visibilityState === "visible") a.visible(); };
    // Audio may only start after a tap or a key in the page: the first one readies it, so the chime can play later from
    // a hidden tab.
    const unlock = () => { if (turnAlertPrefs().hiddenChime) unlockRoomAudio(); };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      a.dispose();
    };
  }, [on]);
  // Keyed on the turn itself: a clock tick or a refetch that changes nothing about it does not look again.
  const key = now ? `${now.overall}|${now.onClock}|${now.onDeck}|${now.revealing}|${now.autoDraft}` : "";
  // The latest turn for the keyed look below; this effect runs first, every render.
  const latest = useRef(now);
  useEffect(() => { latest.current = now; });
  useEffect(() => {
    const facts = latest.current;
    if (!facts || typeof document === "undefined") return;
    (alerter.current ??= createTurnAlerter(browserAlertEnv())).observe(facts, settings, soundOn);
  }, [key, settings, soundOn]);
}
