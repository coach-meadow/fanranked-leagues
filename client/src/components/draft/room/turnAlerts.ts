/**
 * Turn alerts: what the live room does when your pick comes
 * up, as plain data. Pure; useTurnAlerts.ts carries it out in the browser.
 *
 * - On the clock: a vibrate on phones and, while the tab is hidden, a chime (both on by default, per device), plus the
 *   desktop notification once you turn it on. While the tab is open the room's sound button still decides the click.
 * - Up next (yours is the very next pick): one short buzz and nothing else, so it never reads as your turn.
 * - Once per pick. A refetch, a pause and resume or a settings change never repeats it; an undo that puts the pick back
 *   on you does, since that is a new turn. Nothing on the first look (opening the room mid-draft), while picks are still
 *   landing on the board, while auto-draft picks for you, or on a commissioner's pick for another team (the room's
 *   onClock is only ever the caller's own turn).
 */

/** What the manager has on for this device. */
export interface TurnAlertSettings {
  /** Vibrate on phones when you are up (and a short buzz when you are next). */
  vibrate: boolean;
  /** A chime when you are up while the tab is hidden, whatever the sound button says. */
  hiddenChime: boolean;
  /** A desktop notification when you are up while the tab is hidden (opt-in; the browser must allow it too). */
  notify: boolean;
}

export const TURN_ALERT_DEFAULTS: TurnAlertSettings = { vibrate: true, hiddenChime: true, notify: false };

/** The browser's notification permission, or "unsupported" where there is none (iPhone Safari, a test). */
export type NotifyPermission = "granted" | "denied" | "default" | "unsupported";

/** The room as the alerts see it, each time it renders. */
export interface TurnNow {
  /** The pick on the clock in the room's state. */
  overall: number;
  /** The room's onClockNow: the draft is live and the server has one of your teams up. */
  onClock: boolean;
  /** The band's onDeck: another team is picking and yours is the very next pick. */
  onDeck: boolean;
  /** Picks are still landing on the board, so the pick shown is not the live one yet. */
  revealing: boolean;
  /** Auto-draft is on for you: the room picks 2 seconds after you are up, so there is nothing to call you back for. */
  autoDraft: boolean;
}

/** What the last look saw, so each alert goes off once. */
export interface TurnSeen {
  overall: number;
  /** The pick the on-the-clock alert went off for (or was passed over for), until the draft moves off it. */
  alerted: number | null;
  /** The pick the up-next buzz went off for (the one before yours), until the draft moves off it. */
  warned: number | null;
}

/** The device around the room at that moment. */
export interface TurnContext {
  hidden: boolean;
  settings: TurnAlertSettings;
  /** The room's sound button (the click). */
  soundOn: boolean;
  permission: NotifyPermission;
  reducedMotion: boolean;
}

export interface TurnAlertActions {
  vibrate: readonly number[] | null;
  sound: "click" | "chime" | null;
  notify: boolean;
  /** The up-next buzz. useTurnAlerts holds it a moment and drops it if the draft reaches you first. */
  deckBuzz: readonly number[] | null;
}

/** On the clock: two firm pulses. Under reduced motion, one. */
export const ON_CLOCK_BUZZ: readonly number[] = [200, 100, 200];
export const ON_CLOCK_BUZZ_CALM: readonly number[] = [200];
/** Up next: one light tap. */
export const ON_DECK_BUZZ: readonly number[] = [60];

export const NO_ALERTS: TurnAlertActions = { vibrate: null, sound: null, notify: false, deckBuzz: null };

export function turnAlerts(seen: TurnSeen | null, now: TurnNow, ctx: TurnContext): { seen: TurnSeen; actions: TurnAlertActions } {
  // The first look: what the room opened on is already on screen. Remember it and say nothing.
  if (seen == null) {
    return { seen: { overall: now.overall, alerted: now.onClock ? now.overall : null, warned: now.onDeck ? now.overall : null }, actions: NO_ALERTS };
  }
  const stay = seen.overall === now.overall;
  const next: TurnSeen = { overall: now.overall, alerted: stay ? seen.alerted : null, warned: stay ? seen.warned : null };
  const { hidden, settings, reducedMotion } = ctx;

  if (now.onClock && next.alerted !== now.overall) {
    next.alerted = now.overall;
    // Auto-draft makes the pick; the pick still counts as seen, so turning auto-draft off mid-turn stays quiet.
    if (now.autoDraft) return { seen: next, actions: NO_ALERTS };
    // A hidden page cannot vibrate (Vibration API), so only an open tab asks.
    const vibrate = settings.vibrate && !hidden ? (reducedMotion ? ON_CLOCK_BUZZ_CALM : ON_CLOCK_BUZZ) : null;
    const sound = hidden && settings.hiddenChime ? "chime" : ctx.soundOn ? "click" : null;
    const notify = hidden && settings.notify && ctx.permission === "granted";
    return { seen: next, actions: { vibrate, sound, notify, deckBuzz: null } };
  }

  if (now.onDeck && !now.onClock && !now.revealing && next.warned !== now.overall) {
    next.warned = now.overall;
    const deckBuzz = settings.vibrate && !hidden && !reducedMotion && !now.autoDraft ? ON_DECK_BUZZ : null;
    return { seen: next, actions: { ...NO_ALERTS, deckBuzz } };
  }

  return { seen: next, actions: NO_ALERTS };
}

/** The desktop notification: "You're on the clock in Diamond Dynasty", "Pick 3.04". */
export function turnNotice(league: string, pick: string): { title: string; body: string } {
  const name = league.trim();
  return { title: name ? `You're on the clock in ${name}` : "You're on the clock", body: `Pick ${pick}` };
}

/** The stored offer value once the manager has answered it (turned it on, said no, or the browser's prompt closed). */
export const OFFER_DONE = "done";

/**
 * The room's one-time desktop notification offer: on a desktop, to a manager with picks, while the draft is still to come
 * or going and they are not on the clock. It belongs to the first draft it shows in (`offeredIn` holds that draft's id)
 * and never comes up in another; once answered it never comes back on this device. Not where the browser has no
 * notifications or has blocked them, and not once they are on.
 */
export function showNotifyOffer(x: {
  phone: boolean; hasPicks: boolean; status?: string; complete: boolean; onClock: boolean;
  permission: NotifyPermission; notify: boolean; offeredIn: string | null; draftId: string | null;
}): boolean {
  if (x.phone || !x.hasPicks || x.complete || x.onClock || !x.draftId || x.notify) return false;
  if (x.status !== "scheduled" && x.status !== "active" && x.status !== "paused") return false;
  if (x.permission !== "default" && x.permission !== "granted") return false;
  return x.offeredIn == null || x.offeredIn === x.draftId;
}
