/**
 * A hosted phone screen that names itself differently from the shell's default (the Team screen's bar names the league,
 * as today: spec block `team`) sets the title bar here: useHostedBar({ title, sub }). Cleared when the screen leaves.
 * A screen with its own search puts a search button in the bar before the settings
 * button: `search` says whether the field is open and toggles it (keep `toggle` stable: a state setter or a callback).
 */
import { createContext, useContext, useEffect } from "react";

export interface HostedBarOverride { title?: string; sub?: string; search?: { on: boolean; toggle: () => void; label: string } }

export const HostedBarContext = createContext<{ override: HostedBarOverride | null; set: (o: HostedBarOverride | null) => void } | null>(null);

/** Sets the bar's title and second line while the calling screen is on screen. */
export function useHostedBar(o: HostedBarOverride): void {
  const ctx = useContext(HostedBarContext);
  const set = ctx?.set;
  useEffect(() => {
    if (!set) return;
    set(o);
    return () => set(null);
  }, [set, o.title, o.sub, o.search?.on, o.search?.toggle]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function useHostedBarOverride(): HostedBarOverride | null {
  return useContext(HostedBarContext)?.override ?? null;
}
