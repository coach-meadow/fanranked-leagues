/**
 * The public pool's entry close: new members are taken until
 * the last game of the pool's first day starts, then never again. Pure, so it runs under node:test.
 */
export interface PoolEntries { firstDay: string; closesAt: string | null; closed: boolean }

/** Closed by the server's word or by the clock (a page left open past the close flips without a refetch). */
export const entriesClosed = (e: PoolEntries | null | undefined, nowMs = Date.now()): boolean =>
  !!e && (e.closed || (e.closesAt != null && nowMs >= Date.parse(e.closesAt)));

const etDay = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

/** One line for the pool page: when entries close, or that they have. Null for a league without a close. */
export function entriesLine(e: PoolEntries | null | undefined, nowMs = Date.now()): string | null {
  if (!e) return null;
  if (entriesClosed(e, nowMs)) return "Entries are closed. The pool stopped taking new members when the last game of its first day started.";
  if (!e.closesAt) return "Entries close when the last game of the first playoff day starts.";
  const at = Date.parse(e.closesAt);
  const time = new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
  const day = etDay(at) === etDay(nowMs) ? "tonight" : `on ${new Date(at).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "America/New_York" })}`;
  return `Entries close at ${time} ET ${day}, when the last game of the first day starts. After that the pool takes no new members.`;
}
