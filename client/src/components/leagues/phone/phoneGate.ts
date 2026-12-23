/**
 * What the address asks of the phone screens, and the width they stop at: one answer for a synced league
 * (phoneLook.ts) and a hosted one (pages/hosted/phone/hostedPhoneLook.ts). Pure, so it is unit tested.
 */

/** The width the phone screens stop at: the site's phone breakpoint (hooks/use-mobile.tsx). */
export const PHONE_MAX_WIDTH = 767;

/** What the address asks for: on (?look=phone), off (?look=off or another test view), or nothing. */
export type PhoneParam = "on" | "off" | null;

export function phoneParamOf(search: string): PhoneParam {
  const v = new URLSearchParams(search).get("look");
  if (v === "phone") return "on";
  return v === "off" || v === "classic" || v === "league" ? "off" : null;
}
