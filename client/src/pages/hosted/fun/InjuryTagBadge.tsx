/**
 * A commissioner's custom injury status as a badge beside the IL badge's spot:
 * the type's short text, with the full label, end date and note in the tooltip.
 */
export interface InjuryTagMark { key: string; label: string; abbr: string; until?: string | null; note?: string | null }

export function injuryTagTitle(t: InjuryTagMark): string {
  return `${t.label}${t.until ? ` through ${t.until}` : ""}${t.note ? `. ${t.note}` : ""}`;
}

export function InjuryTagBadge({ tag }: { tag: InjuryTagMark | null | undefined }) {
  if (!tag) return null;
  const title = injuryTagTitle(tag);
  return <span className="inline-flex h-4 shrink-0 items-center justify-center rounded bg-amber-600 px-1 text-[10px] font-bold leading-none text-white" title={title} aria-label={title}>{tag.abbr}</span>;
}
