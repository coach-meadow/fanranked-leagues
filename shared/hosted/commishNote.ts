/**
 * The commissioner's note (on-ramp PRD bug 4, Sep 24 2026): one pinned note per league in `settings.note`, written by
 * server/hosted/fun/commish.ts setNote. The older League-tab field (`settings.commishNote`) is retired and dropped on the
 * first write, but a league that never wrote again still holds it, so a reader falls back to it.
 */

export interface LeagueNote { body: string; at?: string | null; byName?: string | null }

/** The retired League-tab note in the current note's shape, or null. */
export function legacyNoteOf(settings: unknown): LeagueNote | null {
  const legacy = (settings as { commishNote?: { text: string; at?: string | null; by?: string | null } | null } | null | undefined)?.commishNote ?? null;
  return legacy ? { body: legacy.text, at: legacy.at, byName: legacy.by } : null;
}
