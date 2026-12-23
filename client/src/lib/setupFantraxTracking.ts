/**
 * The setup wizard's Importing a League From Fantrax? link. One event per step, so Google Analytics counts each from its first click with no custom dimension to
 * register; Admin › Leagues › Funnel reads them back by these names, in this order, under these labels.
 *
 * Its own file, not lib/analytics.ts: that one loads on every page and sits at the entry bundle's budget, and only
 * the Start a League page and the admin read this.
 */
import { arrivalClass, trackEvent } from "./analytics";

export const SETUP_FANTRAX_STEPS = [
  { key: "click", event: "setup_fantrax_click", label: "Clicked the Link" },
  { key: "signIn", event: "setup_fantrax_sign_in", label: "Was Asked to Sign In" },
  { key: "lookup", event: "setup_fantrax_lookup", label: "Looked a League Up" },
  { key: "lookupFailed", event: "setup_fantrax_lookup_failed", label: "League Lookup Failed" },
  { key: "imported", event: "setup_fantrax_import", label: "Imported a League" },
  { key: "importFailed", event: "setup_fantrax_import_failed", label: "Import Failed" },
] as const;
export type SetupFantraxStep = (typeof SETUP_FANTRAX_STEPS)[number]["key"];

const KEY = "fr_setup_fantrax";
/** The steps this visit has sent, so the later ones count only people who came through the link. */
function sentThisVisit(): string[] {
  try { return (sessionStorage.getItem(KEY) ?? "").split(",").filter(Boolean); } catch { return []; }
}

/**
 * One step of the link's path. The click starts it; every later step is sent only in a visit that clicked the link, so
 * someone who opened the Fantrax card another way is not counted. The sign-in step is sent once a visit.
 */
export function trackSetupFantraxStep(step: SetupFantraxStep) {
  const sent = sentThisVisit();
  if (step !== "click" && !sent.includes("click")) return;
  if (step === "signIn" && sent.includes("signIn")) return;
  if (!sent.includes(step)) { try { sessionStorage.setItem(KEY, [...sent, step].join(",")); } catch { /* storage blocked: the click still counts */ } }
  trackEvent(SETUP_FANTRAX_STEPS.find((s) => s.key === step)!.event, { arrival: arrivalClass() });
}
