/**
 * The league player card's redesigned tabs: the pieces the Rankings and Value
 * tabs repeat, one component each: a section head, a tile, a view chip, a note, the table's cell classes, and the
 * boundary each new tab body sits in, so a fault in a tab never takes the card (or the draft room around it) down.
 */
import type { ReactNode } from "react";
import { ErrorBoundary } from "@/components/ErrorBoundary";

/** A section head in the title face, with a short note on the right. */
export function CardHead({ title, note }: { title: string; note?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
      <h3 className="m-0 font-display text-[21px] font-normal leading-none text-secondary dark:text-foreground">{title}</h3>
      {note && <span className="text-[11.5px] text-muted-foreground">{note}</span>}
    </div>
  );
}

/** One figure tile: its label, the figure in the title face and a line under it. */
export function CardTile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "pos" | null }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-xl bg-muted px-3.5 py-3">
      <div className="text-[11.5px] font-semibold leading-snug text-muted-foreground">{label}</div>
      <div className={`font-display text-[24px] leading-[1.05] ${tone === "pos" ? "text-primary" : "text-secondary dark:text-foreground"}`}>{value}</div>
      {sub && <div className="text-[11.5px] leading-snug text-muted-foreground">{sub}</div>}
    </div>
  );
}

/** The tiles in a row of four (two on a phone). */
export function CardTiles({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">{children}</div>;
}

/** A view chip; an off chip keeps its place and says why in its title (the line under the chips says it too). */
export function CardChip({ on, off, onClick, children }: { on: boolean; off?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} disabled={off} aria-pressed={on}
      className={`h-[30px] whitespace-nowrap rounded-full px-3 text-[12px] font-semibold disabled:cursor-not-allowed disabled:opacity-45 ${on ? "bg-secondary text-secondary-foreground" : "bg-muted text-secondary dark:text-foreground"}`}>
      {children}
    </button>
  );
}

/** A note under a section. */
export function CardNote({ children }: { children: ReactNode }) {
  return <div className="text-[11.5px] leading-[1.45] text-muted-foreground">{children}</div>;
}

/** The tables' header and cell classes. */
export const TH = "whitespace-nowrap border-b border-border px-2 py-[7px] text-right text-[11.5px] font-semibold text-muted-foreground";
export const TD = "border-b border-border/60 px-2 py-[7px] text-right";
export const TABLE = "w-full border-separate border-spacing-0 text-[12.5px] tabular-nums text-secondary dark:text-foreground";

/** A new tab's body: its own boundary, so a fault shows a line here and the rest of the card keeps working. */
export function TabBoundary({ name, resetKey, children }: { name: string; resetKey: string; children: ReactNode }) {
  return (
    <ErrorBoundary resetKey={resetKey} fallback={<div className="rounded-[10px] border border-border bg-card px-3.5 py-3 text-[13px] text-muted-foreground" data-testid="card-tab-fault">The {name} tab did not load. The rest of the card still works.</div>}>
      {children}
    </ErrorBoundary>
  );
}
