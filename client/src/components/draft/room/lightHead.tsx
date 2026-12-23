/**
 * The league Players list's table header, for the live room's tables. No navy band: a row of group labels, each over a rule
 * ("2027 Projections", "Value", "Your Pick"), then the column labels in 12px semibold gray on the table's own
 * background, the sorted column in navy on a light tint with its arrow, and a hairline under the row. A header with
 * hover text wears the list's dotted underline. The classes follow pages/hosted/fun/PlayersDesktop.tsx.
 *
 * The room's headers stick while their panel scrolls, so every fill here is solid and the row's rule is drawn inside
 * the cell (a collapsed border does not travel with a sticky cell).
 */
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { cn } from "@/lib/utils";

type Dir = "asc" | "desc" | null | false | undefined;

const RULE = "shadow-[inset_0_-1px_0_hsl(var(--border))]";
/** A column label's cell. */
export const LIGHT_TH = `whitespace-nowrap bg-background px-2.5 pb-2 pt-2 align-bottom text-[12px] font-semibold ${RULE}`;
/** A label's ink: quiet until its column is the sort. */
export const LIGHT_INK = "text-foreground/75";
export const LIGHT_SORTED_INK = "text-secondary dark:text-foreground";
/** The sorted column's tint, solid (the Players list's bg-secondary/[0.06], mixed onto the background). */
export const LIGHT_SORTED_BG = "bg-[color-mix(in_srgb,hsl(var(--secondary))_6%,hsl(var(--background)))] dark:bg-[color-mix(in_srgb,hsl(var(--secondary))_30%,hsl(var(--background)))]";
/** A sort button in a label (the kit's focus ring, as its own sort buttons wear it). */
export const LIGHT_SORT_BTN = "inline-flex items-center gap-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary";
const DOTTED = "underline decoration-muted-foreground/60 decoration-dotted underline-offset-[3px]";

/** The ▲ / ▼ beside a sorted label. */
export function LightArrow({ dir }: { dir: Dir }) {
  return dir ? <span className="text-[9px]" aria-hidden>{dir === "asc" ? "▲" : "▼"}</span> : null;
}

/** A column label. Numbers right-align (the default); `onSort` makes it a sort button; `tint={false}` keeps the sorted
 *  label's navy ink without the column tint (a column whose cells are not tinted). */
export function LightTh({ align = "r", sorted, onSort, tint = true, className, children, title, ...rest }: Omit<ComponentPropsWithoutRef<"th">, "align"> & { align?: "l" | "r"; sorted?: Dir; onSort?: () => void; tint?: boolean }) {
  const label = title ? <span className={DOTTED}>{children}</span> : children;
  return (
    <th scope="col" title={title} aria-sort={sorted ? (sorted === "asc" ? "ascending" : "descending") : undefined}
      className={cn(LIGHT_TH, align === "r" ? "text-right" : "text-left", sorted ? LIGHT_SORTED_INK : LIGHT_INK, sorted && tint && LIGHT_SORTED_BG, className)} {...rest}>
      {onSort
        ? <button type="button" onClick={onSort} className={LIGHT_SORT_BTN}>{label}<LightArrow dir={sorted} /></button>
        : <span className="inline-flex items-center gap-0.5">{label}<LightArrow dir={sorted} /></span>}
    </th>
  );
}

/** A cell of the row above the labels: a group's name over its rule, or a blank over columns with no group. */
export function LightGroupTh({ colSpan, className, children }: { colSpan: number; className?: string; children?: ReactNode }) {
  if (colSpan < 1) return null;
  if (children == null) return <th colSpan={colSpan} aria-hidden data-group="" className={cn("bg-background pt-2", className)} />;
  return (
    <th colSpan={colSpan} scope="colgroup" data-group="" className={cn("bg-background px-1 pt-2 align-bottom", className)}>
      <span className="flex items-center justify-center whitespace-nowrap border-b-2 border-border pb-[5px] text-[11.5px] font-semibold text-foreground/75">{children}</span>
    </th>
  );
}
