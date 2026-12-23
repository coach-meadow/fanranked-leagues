/**
 * The League History card pieces, shared by the Trades list and the trade report: a Box is one section
 * (a card with a Bebas head on the desktop, a band with the same head on the phone, as DesktopShell's CardHead and
 * AppShell's Section draw them), and a CardStack is the grey strip of Move Cards inside one.
 */
import type { ReactNode } from "react";

/** One section: a card with a Bebas head on the desktop, a band with the same head on the phone. */
export function Box({ title, sub, children, compact, right }: { title: ReactNode; sub?: ReactNode; children: ReactNode; compact: boolean; right?: ReactNode }) {
  return (
    <section className={compact ? "border-t border-border" : "mb-4 overflow-hidden rounded-[9px] border border-border bg-background"}>
      <div className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 ${compact ? "bg-card px-4 pb-2 pt-3" : "min-h-12 border-b border-border px-6 py-3"}`}>
        <div className="min-w-0">
          <h2 className={`font-display leading-none ${compact ? "text-[20px]" : "text-[22px]"}`}>{title}</h2>
          {sub && <p className="mt-1 max-w-[80ch] text-[12px] leading-snug text-muted-foreground">{sub}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

/** A grey list of cards, with Show more under it while there are more. */
export function CardStack({ children, compact, more }: { children: ReactNode; compact: boolean; more?: ReactNode }) {
  return <div className={`flex flex-col gap-2 bg-muted/40 ${compact ? "px-3" : "px-4"} py-3`}>{children}{more}</div>;
}
