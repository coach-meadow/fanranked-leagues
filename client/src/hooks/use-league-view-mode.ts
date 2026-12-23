/**
 * "Desktop view" on a phone for a league page.
 *
 * The mobile/desktop split on these pages is width-driven (useIsMobile at
 * 768px, Tailwind `md:`/`lg:`/`xl:`), so the cheapest way to give a phone the
 * full desktop layout is the same trick the browser's own "Request Desktop
 * Site" uses: swap the viewport meta from `device-width` to a fixed layout
 * width. Every breakpoint and `window.innerWidth` then report a desktop-sized
 * viewport, the page zooms out to fit, and the user pinches and scrolls
 * around it. No per-component work.
 *
 * The preference persists per browser (localStorage) and only ever applies
 * while the page that called the hook is mounted; leaving it restores the
 * normal viewport so the rest of the site is unaffected.
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useState } from "react";

export type LeagueViewMode = "auto" | "desktop";

const STORAGE_KEY = "fr:league-hub-view";
/** Default layout width: clears the `lg:` (1024px) breakpoint. */
const DEFAULT_LAYOUT_WIDTH = 1024;
/** Must match client/index.html so restoring is a no-op on desktop. */
const DEVICE_VIEWPORT = "width=device-width, initial-scale=1.0";
/** Same line as MOBILE_BREAKPOINT in use-mobile.tsx. */
const NARROW_DEVICE_MAX = 768;

/**
 * Whether the physical screen is phone-sized. `screen.width` is in CSS px at
 * scale 1 and does not follow the viewport meta, so this stays stable while
 * the toggle is on. The shorter edge is used so a phone in landscape still
 * counts (Android swaps width/height on rotate, iOS does not).
 */
function isNarrowDevice(): boolean {
  if (typeof window === "undefined" || !window.screen) return false;
  return Math.min(window.screen.width, window.screen.height) < NARROW_DEVICE_MAX;
}

function readStored(): LeagueViewMode {
  try {
    return localStorage.getItem(STORAGE_KEY) === "desktop" ? "desktop" : "auto";
  } catch {
    return "auto";
  }
}

function applyViewport(content: string) {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (meta && meta.getAttribute("content") !== content) meta.setAttribute("content", content);
}

export function useLeagueViewMode(opts: { layoutWidth?: number } = {}): {
  mode: LeagueViewMode;
  setMode: (m: LeagueViewMode) => void;
  /** False on tablets and desktops, where the toggle would be a no-op. */
  canToggle: boolean;
} {
  const layoutWidth = opts.layoutWidth ?? DEFAULT_LAYOUT_WIDTH;
  const [canToggle] = useState(isNarrowDevice);
  const [mode, setModeState] = useState<LeagueViewMode>(() => (isNarrowDevice() ? readStored() : "auto"));

  // Layout effect so the meta flips before the first paint on entry; children
  // that read innerWidth on mount (useIsMobile) then see the desktop width
  // straight away instead of painting mobile and snapping.
  useLayoutEffect(() => {
    if (!canToggle) return;
    applyViewport(mode === "desktop" ? `width=${layoutWidth}` : DEVICE_VIEWPORT);
  }, [canToggle, mode, layoutWidth]);

  // Leaving the hub always hands the normal viewport back to the site.
  useEffect(() => {
    if (!canToggle) return;
    return () => applyViewport(DEVICE_VIEWPORT);
  }, [canToggle]);

  const setMode = useCallback((m: LeagueViewMode) => {
    setModeState(m);
    try {
      if (m === "desktop") localStorage.setItem(STORAGE_KEY, m);
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      // private mode / storage blocked: the toggle still works for this visit
    }
  }, []);

  return { mode, setMode, canToggle };
}

/**
 * The league page's toggle, handed down so the phone More sheet can offer
 * "Switch to Desktop" without scrolling to the footer.
 * Null outside a league page.
 */
export const LeagueViewModeContext = createContext<ReturnType<typeof useLeagueViewMode> | null>(null);

export function useLeagueViewModeContext() {
  return useContext(LeagueViewModeContext);
}
