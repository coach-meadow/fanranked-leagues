/**
 * settings.history over a league's life, in one place. Closing a season adds an entry to a list. A rollover also has to
 * remember lastRollover, which a list cannot hold, so from the first rollover on history is an object with the closed
 * seasons under `closed`. Rollovers before Nov 5 2026 spread the list into the object instead, as numbered keys, so a
 * read takes all three shapes. Those numbered keys are why the first close after a rollover used to throw. Pure.
 */

const isNumbered = (key: string) => /^\d+$/.test(key);

/** Every closed season's entry, oldest first, whatever shape the history is in. */
export function closedSeasons(history: unknown): any[] {
  if (Array.isArray(history)) return history;
  if (!history || typeof history !== "object") return [];
  const h = history as Record<string, unknown>;
  const numbered = Object.keys(h).filter(isNumbered).sort((a, b) => Number(a) - Number(b)).map((k) => h[k]);
  return [...numbered, ...(Array.isArray(h.closed) ? h.closed : [])];
}

/** The history once a season closes. A league that never rolled over keeps its plain list. */
export function withClosedSeason(history: unknown, entry: unknown): unknown {
  if (history == null || Array.isArray(history)) return [...closedSeasons(history), entry];
  const rest = Object.fromEntries(Object.entries(history as Record<string, unknown>).filter(([k]) => !isNumbered(k)));
  return { ...rest, closed: [...closedSeasons(history), entry] };
}

/** The history once a season rolls over: every closed season, and the mark the new season reads. */
export function withRollover(history: unknown, lastRollover: unknown): unknown {
  return { closed: closedSeasons(history), lastRollover };
}

/** The history once a rollover is undone (KE7): Roll Over Automatically skips that season (autoRolloverDue), and the
 *  next rollover drops the mark. A league that had never rolled over moves its plain list under `closed`. */
export function withRolloverUndone(history: unknown, undone: { season: number; at: string }): unknown {
  const rest = history && typeof history === "object" && !Array.isArray(history) ? history : { closed: closedSeasons(history) };
  return { ...rest, rolloverUndone: undone };
}

/** A draft that finished before the league's last rollover (settings.history.lastRollover.at): it belongs to last season. */
export function draftBeforeRollover(draft: { completedAt?: Date | string | null }, settings: unknown): boolean {
  const rolledAt = Date.parse(String((settings as any)?.history?.lastRollover?.at ?? ""));
  return Number.isFinite(rolledAt) && new Date(draft.completedAt ?? 0).getTime() <= rolledAt;
}
