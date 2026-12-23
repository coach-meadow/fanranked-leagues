import { useEffect, useState } from "react";
import { fmtDay, fmtTime } from "./AppShell";

/** Re-renders every `everyMs` so countdowns move (playoff readiness D2). */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), everyMs); return () => clearInterval(t); }, [everyMs]);
  return now;
}

export interface LockLine { label: string; value: string; sub: string | null; soon: boolean; locked: boolean }

/** The entry lock as people read it: a countdown inside the last day, the date and time before that, "Locked" after. */
export function lockLine(lockAt: Date | null, now: number): LockLine {
  if (!lockAt) return { label: "Locks", value: "at first pitch", sub: null, soon: false, locked: false };
  // The day on the viewer's clock, as fmtTime reads the time: the UTC date is a day ahead for an evening game out west.
  const localDay = `${lockAt.getFullYear()}-${String(lockAt.getMonth() + 1).padStart(2, "0")}-${String(lockAt.getDate()).padStart(2, "0")}`;
  const when = `${fmtDay(localDay)} ${fmtTime(lockAt)}`;
  const ms = lockAt.getTime() - now;
  if (ms <= 0) return { label: "Locked", value: when, sub: null, soon: false, locked: true };
  const mins = Math.ceil(ms / 60_000);
  if (mins < 60) return { label: "Locks in", value: `${mins} min`, sub: when, soon: true, locked: false };
  const hours = Math.floor(mins / 60);
  if (hours < 24) return { label: "Locks in", value: `${hours} h ${mins % 60} min`, sub: when, soon: true, locked: false };
  const days = Math.floor(hours / 24);
  return { label: "Locks in", value: `${days} ${days === 1 ? "day" : "days"} ${hours % 24} h`, sub: when, soon: false, locked: false };
}
