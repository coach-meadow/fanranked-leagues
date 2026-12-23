/**
 * Ticking clocks for the draft rooms (speed build, Oct 3 2026). The rooms used
 * to keep `now` in their own state and tick it every second, so the whole room
 * (board, pool list of up to 200 rows, queue, chat) re-rendered once a second.
 * The tick lives here instead: only the small component that shows a countdown
 * re-renders, and the room renders when its data changes.
 */
import { useEffect, useState, type ReactNode } from "react";

/** The time, re-read once a second while `on`. Re-renders only the component that calls it. */
export function useSecondTick(on = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** Milliseconds to `deadlineMs`, ticking once a second; null when there is no deadline. */
export function useMsLeft(deadlineMs: number | null | undefined): number | null {
  const now = useSecondTick(deadlineMs != null);
  return deadlineMs != null ? deadlineMs - now : null;
}

/**
 * Render prop over the time left to a deadline: `children(ms)` re-renders once a second, nothing around it does.
 * `ms` is null when there is no deadline, and can go below zero once the deadline passes (callers say "Time is up").
 */
export function MsLeft({ deadlineMs, children }: { deadlineMs: number | null | undefined; children: (ms: number | null) => ReactNode }) {
  const ms = useMsLeft(deadlineMs);
  return <>{children(ms)}</>;
}
