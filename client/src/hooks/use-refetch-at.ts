import { useEffect, useRef } from "react";

/** A moment past the lock, so the server already counts it when the refetch lands. */
const AFTER_MS = 2_000;
/** setTimeout holds at most ~24.8 days; anything further waits for a later render. */
const MAX_DELAY_MS = 2_147_000_000;

/**
 * Call `refetch` once when the clock reaches `at` (an ISO time, e.g. team-day's `nextLockAt`), so a page left
 * open picks up a lock the server already scheduled (L10, Oct 11 2026). A null, past or unparseable `at` does
 * nothing; a new `at` replaces the pending timer.
 */
export function useRefetchAt(at: string | null | undefined, refetch: () => unknown): void {
  const fn = useRef(refetch);
  fn.current = refetch;
  useEffect(() => {
    if (!at) return;
    const ms = Date.parse(at);
    if (!Number.isFinite(ms)) return;
    const delay = ms - Date.now() + AFTER_MS;
    if (delay <= 0 || delay > MAX_DELAY_MS) return;
    const t = setTimeout(() => { void fn.current(); }, delay);
    return () => clearTimeout(t);
  }, [at]);
}
