/**
 * The synced league page's two looks. "next" is the one-table-style
 * format and the default for every synced league, both sports. "current" is the old
 * markup, kept for a short time as a per-browser fallback (PreviewBar.tsx). Panels
 * read the look from context, and the context default is "current", so a table
 * shared with a public page or a hosted league (the streamer boards, Schedule
 * Comparison) only changes inside the synced league page.
 *
 * TEMPORARY: once the new look has settled, this file, the `pick(old, next)` calls
 * and every `look === "current"` branch are deleted.
 */
import { createContext, useCallback, useContext, type ReactNode } from "react";

export type SyncLook = "current" | "next";

const SyncLookContext = createContext<SyncLook>("current");

export function SyncLookProvider({ look, children }: { look: SyncLook; children: ReactNode }) {
  return <SyncLookContext.Provider value={look}>{children}</SyncLookContext.Provider>;
}

/** True inside the synced league page when the new look is on. */
export function useNextLook(): boolean {
  return useContext(SyncLookContext) === "next";
}

/** `pick(old, next)`: today's value in the current look, the new one in the preview. */
export function usePick(): <T>(current: T, next: T) => T {
  const next = useNextLook();
  return useCallback(<T,>(c: T, n: T): T => (next ? n : c), [next]);
}
