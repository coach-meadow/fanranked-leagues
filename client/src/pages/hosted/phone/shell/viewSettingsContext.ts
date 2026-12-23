/**
 * A hosted phone screen's own rows in View Settings (the Front Office's Suggested Keepers, Clear and Undo, League Books'
 * Show Frank's Values: spec blocks fo-keeper and fo-books, "goes to the screen's View Settings"). The screen hands its
 * rows over with useHostedViewSettings(node); View Settings draws them above Share Card. Cleared when the screen leaves.
 *
 * A small store rather than state: the screen writes after every render and only the open sheet reads, so a write
 * never renders the screen again.
 */
import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";

/** Share Card's line, in View Settings and the Team tab's Team Settings. */
export const SHARE_CARD_HINT = "An image of the league's day to send to the group chat.";

export interface HostedViewSettingsSlot {
  get: () => ReactNode; set: (node: ReactNode) => void; subscribe: (fn: () => void) => () => void;
  /** A screen's own settings sheet in place of View Settings: the title
   *  bar's settings button opens it while the screen is on show.
   */
  opener: { get: () => (() => void) | null; set: (open: (() => void) | null) => void };
}

export function createViewSettingsSlot(): HostedViewSettingsSlot {
  let node: ReactNode = null;
  let open: (() => void) | null = null;
  const subs = new Set<() => void>();
  return {
    get: () => node,
    set: (n) => { node = n; subs.forEach((fn) => fn()); },
    subscribe: (fn) => { subs.add(fn); return () => { subs.delete(fn); }; },
    opener: { get: () => open, set: (fn) => { open = fn; } },
  };
}

/** While the calling screen is on show, the title bar's settings button calls `open` instead of opening View Settings.
 *  `open` should keep its identity (a state setter, or a callback with no changing inputs). */
export function useHostedSettingsOpener(open: (() => void) | null): void {
  const slot = useContext(HostedViewSettingsContext);
  useEffect(() => {
    slot?.opener.set(open);
    return () => { if (slot?.opener.get() === open) slot.opener.set(null); };
  }, [slot, open]);
}

/** The settings button's action: the screen's own sheet when it has one, else `fallback` (View Settings). */
export function useHostedSettingsButton(fallback: () => void): () => void {
  const slot = useContext(HostedViewSettingsContext);
  return () => { const open = slot?.opener.get(); if (open) open(); else fallback(); };
}

export const HostedViewSettingsContext = createContext<HostedViewSettingsSlot | null>(null);

/** Puts the calling screen's rows in View Settings while it is on screen (null for none). */
export function useHostedViewSettings(node: ReactNode): void {
  const slot = useContext(HostedViewSettingsContext);
  useEffect(() => { slot?.set(node); });
  useEffect(() => () => slot?.set(null), [slot]);
}

const NO_SUB = () => () => {};
const NONE = () => null;

/** The rows the screen on show put in View Settings, for the sheet to draw. */
export function useHostedViewSettingsRows(): ReactNode {
  const slot = useContext(HostedViewSettingsContext);
  return useSyncExternalStore(slot?.subscribe ?? NO_SUB, slot?.get ?? NONE);
}
