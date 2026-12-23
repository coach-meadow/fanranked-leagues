/**
 * IL and Prospect tags for the draft rooms: injured and minor-league players stay
 * draftable, just denoted. Same look as the league Players tab: a red "IL" badge and an orange prospect
 * mark. `compact` shrinks the prospect mark to its "P" square for board cells.
 */
import type { DraftStatusFlags } from "@shared/hosted/draftPoolFilter";

export type { DraftStatusFlags };

export function DraftStatusTags({ p, compact = false }: { p: DraftStatusFlags | null | undefined; compact?: boolean }) {
  if (!p || (!p.onIl && !p.prospect)) return null;
  const h = compact ? "h-3.5 text-[9px]" : "h-4 text-[10px]";
  return (
    <span className="inline-flex shrink-0 items-center gap-1 align-middle">
      {p.onIl && (
        <span className={`inline-flex ${h} shrink-0 items-center justify-center rounded bg-destructive px-1 font-bold leading-none text-white`} title="On the injured list" aria-label="On the injured list" data-testid="tag-il">IL</span>
      )}
      {p.prospect && (
        <span className={`inline-flex ${h} shrink-0 items-center justify-center rounded bg-orange-500 px-1 font-bold leading-none text-white`} title="Prospect, not on an active MLB roster" aria-label="Prospect" data-testid="tag-prospect">{compact ? "P" : "Prospect"}</span>
      )}
    </span>
  );
}

/** "Hide IL" / "Hide Prospects": the rule lives with the pool's filter (shared/hosted/draftPoolFilter.ts), where the app's pool reads it too. */
export { passesStatusFilter } from "@shared/hosted/draftPoolFilter";
