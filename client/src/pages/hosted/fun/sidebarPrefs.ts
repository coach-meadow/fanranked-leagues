/**
 * The Team page views sidebar's settings, kept in this browser for every league: the pinned
 * views, the folded groups, whether the sidebar is folded down to icons, and the light or navy panel (light
 * unless the manager switches it at the sidebar's foot). `collapsed` is null until the manager folds or opens it:
 * then the sidebar folds by itself when the roster needs the room.
 */
export interface SidebarPrefs {
  pinned: string[];
  shut: string[];
  collapsed: boolean | null;
  navy: boolean;
}

export const SIDEBAR_PREFS_KEY = "fr.teamViewSidebar.v2";
/** The first key (#4097) saved `collapsed: false` with every pin, so it never meant a choice: its pins, folds and
 *  panel color carry over, its open/fold does not. */
export const SIDEBAR_PREFS_KEY_V1 = "fr.teamViewSidebar.v1";
export const DEFAULT_SIDEBAR_PREFS: SidebarPrefs = { pinned: ["stats", "proj"], shut: [], collapsed: null, navy: false };

const strings = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null);

/** A stored value made safe: anything missing or the wrong shape takes the default. */
export function parseSidebarPrefs(raw: string | null | undefined): SidebarPrefs {
  if (!raw) return { ...DEFAULT_SIDEBAR_PREFS, pinned: [...DEFAULT_SIDEBAR_PREFS.pinned] };
  try {
    const o = JSON.parse(raw) ?? {};
    return {
      pinned: strings(o.pinned) ?? [...DEFAULT_SIDEBAR_PREFS.pinned],
      shut: strings(o.shut) ?? [],
      collapsed: typeof o.collapsed === "boolean" ? o.collapsed : null,
      navy: o.navy === true,
    };
  } catch {
    return { ...DEFAULT_SIDEBAR_PREFS, pinned: [...DEFAULT_SIDEBAR_PREFS.pinned] };
  }
}

export function readSidebarPrefs(): SidebarPrefs {
  try {
    const now = localStorage.getItem(SIDEBAR_PREFS_KEY);
    if (now) return parseSidebarPrefs(now);
    return { ...parseSidebarPrefs(localStorage.getItem(SIDEBAR_PREFS_KEY_V1)), collapsed: null };
  } catch { return parseSidebarPrefs(null); }
}

export function writeSidebarPrefs(p: SidebarPrefs): void {
  try { localStorage.setItem(SIDEBAR_PREFS_KEY, JSON.stringify(p)); } catch { /* storage blocked: the choice lasts this visit */ }
}

/** Adds the key if it is missing, takes it out if it is there. */
export function toggleIn(list: readonly string[], key: string): string[] {
  return list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
}
