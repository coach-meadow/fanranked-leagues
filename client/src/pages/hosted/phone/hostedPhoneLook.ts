/**
 * Who sees Hosted Leagues on Phones. The new phone screens render only when every one of these holds: the viewer is an admin,
 * the screen is narrower than 768px, and the admin turned the switch on in this browser (`?look=phone` once on a hosted
 * league, stored under HOSTED_PHONE_LOOK_KEY). `?look=off` turns it off (so do the other test views' words, `classic` and
 * `league`, as on a synced league). Everyone else, an admin on a desktop, and an admin with the switch off get today's
 * page (DynastyPhone) unchanged.
 *
 It lives here now,
 * unchanged, with the hosted switch's own browser key, so the two never turn each other on or off.
 */
import { PHONE_MAX_WIDTH, phoneParamOf, type PhoneParam } from "@/components/leagues/phone/phoneGate";

/** The browser flag that keeps the hosted phone screens on after `?look=phone`. */
export const HOSTED_PHONE_LOOK_KEY = "fr.hostedPhoneLook";

/** The widest screen the hosted phone screens draw on: the site's phone breakpoint (767px; hooks/use-mobile.tsx). */
export const HOSTED_PHONE_MAX_WIDTH = PHONE_MAX_WIDTH;

export type HostedPhoneParam = PhoneParam;

/** What the address asks the switch for: "on" (`?look=phone`), "off" (`?look=off`, `classic`, `league`), or nothing. */
export const hostedPhoneParamOf = (search: string): HostedPhoneParam => phoneParamOf(search);

/** The facts the switch reads. `eligible`: the page can draw the hosted phone screens at all (a hosted league; the
 *  leagues hub, the setup flow and the invite page for slice H6). */
export interface HostedPhoneFacts { isAdmin: boolean; eligible: boolean; stored: boolean; param: HostedPhoneParam; narrow: boolean }

/** Whether the page needs the admin answer: only when the screens could turn on here (narrow, eligible, switch asked). */
export function hostedPhoneWanted(g: Omit<HostedPhoneFacts, "isAdmin">): boolean {
  return g.narrow && g.eligible && g.param !== "off" && (g.stored || g.param === "on");
}

/** True when the viewer sees the hosted phone screens: an admin, below 768px, the switch on, on an eligible page. */
export function hostedPhoneOn(g: HostedPhoneFacts): boolean {
  return g.isAdmin && hostedPhoneWanted(g);
}

/** What this visit does to the browser flag: an admin's `?look=phone` sets it (at any width, so a desktop admin can turn
 *  it on before narrowing the window); `?look=off` clears it; anything else leaves it. A non-admin's never writes it. */
export function hostedPhoneFlagWrite(g: Omit<HostedPhoneFacts, "narrow">): "set" | "clear" | null {
  if (g.param === "off") return g.stored ? "clear" : null;
  return g.param === "on" && g.isAdmin && g.eligible && !g.stored ? "set" : null;
}

/** Reads the flag as stored ("1" is on). Storage that throws (a private window) reads as off. */
export function readHostedPhoneFlag(store: Pick<Storage, "getItem"> | null | undefined): boolean {
  try {
    return store?.getItem(HOSTED_PHONE_LOOK_KEY) === "1";
  } catch {
    return false;
  }
}

/** Writes the flag (on: "1", off: removed). Storage that throws leaves the switch where it was, for this visit only. */
export function writeHostedPhoneFlag(store: Pick<Storage, "setItem" | "removeItem"> | null | undefined, on: boolean): void {
  try {
    if (on) store?.setItem(HOSTED_PHONE_LOOK_KEY, "1");
    else store?.removeItem(HOSTED_PHONE_LOOK_KEY);
  } catch {
    /* private window: the switch just does not stick */
  }
}
