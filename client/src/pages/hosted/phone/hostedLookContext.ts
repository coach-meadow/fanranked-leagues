/**
 * Whether a part of today's page is drawn inside the hosted phone shell, and the screen registry, for the parts that are
 * not places of their own (the player card, the contract panels on Team, Arbitration). The shell's Frame provides it;
 * a today component (fun/PlayerCard.tsx for slice H1, say) reads it with useHostedLook() and draws the registered
 * phone version, so nothing outside the switch changes. No imports at run time: reading it never loads the phone chunk.
 */
import { createContext, useContext } from "react";
import type { HostedScreenRegistry } from "./types";

export interface HostedLookValue { screens: HostedScreenRegistry }

export const HostedLookContext = createContext<HostedLookValue | null>(null);

/** Inside the hosted phone shell: the registry; everywhere else (today's page, desktop): null. */
export function useHostedLook(): HostedLookValue | null {
  return useContext(HostedLookContext);
}
