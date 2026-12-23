import { cn } from "@/lib/utils";

/**
 * The site's text tabs: 13.5px words, the chosen one semibold over a 2px green bar (Front Office's views, the Team
 * tab's periods). Lay them on a 1px rule (`border-b border-border` on the row) so the bar sits on it.
 */
export function TextTabs<T extends string>({ items, active, onChange, label, testIdPrefix, className }: {
  items: readonly { key: T; label: string }[];
  active: T | null;
  onChange: (k: T) => void;
  /** Names the tabs for a screen reader. */
  label: string;
  /** Each tab's data-testid is this plus its key. */
  testIdPrefix?: string;
  className?: string;
}) {
  return (
    <div role="tablist" aria-label={label} className={cn("flex flex-wrap gap-x-5", className)}>
      {items.map((t) => (
        <button key={t.key} type="button" role="tab" aria-selected={t.key === active} data-testid={testIdPrefix ? `${testIdPrefix}${t.key}` : undefined} onClick={() => onChange(t.key)}
          className={cn("border-0 border-b-2 bg-transparent px-0 pb-3 pt-3.5 text-[13.5px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary", t.key === active ? "border-primary font-semibold text-foreground" : "border-transparent text-foreground")}>
          {t.label}
        </button>
      ))}
    </div>
  );
}
