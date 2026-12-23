import { useCallback, useState } from "react";

/**
 * Collapsible panels in the Command Center room: every panel
 * collapses to a one-line summary, and the choice sticks per browser. Pure
 * parse/serialize + a small hook; storage access is always wrapped.
 */
export const PANEL_KEYS = ["impact", "meter", "list", "team", "queue", "drawer", "pop", "phimp", "phpop", "plan", "between", "picks", "picksSm"] as const;
export type PanelKey = (typeof PANEL_KEYS)[number];
export type PanelState = Record<PanelKey, boolean>;

export const PANELS_STORAGE_KEY = "fr_mdm_room_panels";

export const ALL_OPEN: PanelState = Object.fromEntries(PANEL_KEYS.map((k) => [k, false])) as PanelState;

/** First visit: every panel open except the Draft Board drawer, which starts
 *  closed so the Players list keeps the height on a laptop screen, and Picks where it shares the short column under Pick Impact
 *  (`picksSm`, under 1440px wide): closed it is one line, the latest pick,
 *  and My Team and the Queue keep their height.
 */
export const DEFAULT_PANELS: PanelState = { ...ALL_OPEN, drawer: true, picksSm: true };

/** Stored JSON -> state. Keys the visitor never toggled, and anything
 *  unreadable, take the default. */
export function parsePanels(raw: string | null | undefined): PanelState {
  if (!raw) return { ...DEFAULT_PANELS };
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    const out = { ...DEFAULT_PANELS };
    for (const k of PANEL_KEYS) if (obj && typeof obj[k] === "boolean") out[k] = obj[k] as boolean;
    return out;
  } catch {
    return { ...DEFAULT_PANELS };
  }
}

/** Only the keys that differ from the default are stored. */
export function serializePanels(state: PanelState): string {
  return JSON.stringify(Object.fromEntries(PANEL_KEYS.filter((k) => state[k] !== DEFAULT_PANELS[k]).map((k) => [k, state[k]])));
}

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* blocked storage: the choice lasts this visit */ }
}

/** `saved: false` (the landing's preview room) ignores and never writes the visitor's stored choice, so the preview
 *  always shows the first-visit layout. */
export function useRoomPanels(initial?: Partial<PanelState>, saved = true): [PanelState, (k: PanelKey) => void] {
  const [state, setState] = useState<PanelState>(() => ({ ...(saved ? parsePanels(read(PANELS_STORAGE_KEY)) : DEFAULT_PANELS), ...initial }));
  const toggle = useCallback((k: PanelKey) => {
    setState((prev) => {
      const next = { ...prev, [k]: !prev[k] };
      if (saved) write(PANELS_STORAGE_KEY, serializePanels(next));
      return next;
    });
  }, [saved]);
  return [state, toggle];
}

export type RoomView = "cc" | "board";

/** The Command Center / Board switch. Every room opens on the Command
 *  Center.
 */
export function useRoomView(initial?: RoomView): [RoomView, (v: RoomView) => void] {
  return useState<RoomView>(initial ?? "cc");
}
