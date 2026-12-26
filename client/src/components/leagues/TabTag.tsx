import { cn } from "@/lib/utils";

/**
 * The word a league menu prints after a new tab's label ("Draft Kit New"): plain colored text, never a pill
 * (AGENTS.md). `onNavy` is the row the member is on in the rail and the phone menu, which is navy in both themes.
 */
export function TabTag({ tag, onNavy = false }: { tag?: string; onNavy?: boolean }) {
  if (!tag) return null;
  return <span className={cn("ml-1 text-[12px] font-bold", onNavy ? "text-[color:var(--brand-on-navy)]" : "text-[color:var(--brand-ink)] dark:text-primary")} data-testid="tab-tag">{tag}</span>;
}
