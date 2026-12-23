/** A draft room panel that collapses to a one-line summary: its header with the chevron, and the card around it. */
import type { ReactNode } from "react";
import { ChevronUp } from "lucide-react";
import { Card } from "@/components/ui/card";

/** Panel header with the collapse chevron. */
export function PanelHead({ title, sub, collapsed, onToggle, testId, children }: {
  title: string;
  sub?: ReactNode;
  collapsed: boolean;
  onToggle: () => void;
  testId: string;
  children?: ReactNode;
}) {
  return (
    <div className={`flex items-center gap-2${collapsed ? "" : " mb-1.5"}`}>
      <h2 className="whitespace-nowrap font-display text-[20px] leading-none text-secondary">{title}</h2>
      {children}
      <span className="ml-auto min-w-0 text-right text-[11px] text-muted-foreground" data-testid={`${testId}-sub`}>{sub}</span>
      <button
        type="button"
        onClick={onToggle}
        className="inline-flex h-[22px] w-6 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:text-foreground"
        aria-expanded={!collapsed}
        title={collapsed ? "Expand" : "Collapse"}
        data-testid={`${testId}-toggle`}
      >
        <ChevronUp className={`h-3.5 w-3.5 transition-transform${collapsed ? " rotate-180" : ""}`} />
        <span className="sr-only">{collapsed ? `Expand ${title}` : `Collapse ${title}`}</span>
      </button>
    </div>
  );
}

/** Card wrapper with the collapse header; a collapsed card keeps its one-line summary.
 *  The body scrolls inside the card when the room's fixed view runs out of height. */
export function CcCard({ title, sub, collapsedSub, collapsed, onToggle, testId, className = "", children, head }: {
  title: string;
  sub?: ReactNode;
  collapsedSub?: ReactNode;
  collapsed: boolean;
  onToggle: () => void;
  testId: string;
  className?: string;
  children: ReactNode;
  head?: ReactNode;
}) {
  return (
    <Card className={`flex min-h-0 flex-col p-3${collapsed ? " shrink-0" : ""} ${className}`} data-testid={testId} data-collapsed={collapsed ? "true" : undefined}>
      <PanelHead title={title} sub={collapsed ? collapsedSub ?? sub : sub} collapsed={collapsed} onToggle={onToggle} testId={testId}>{head}</PanelHead>
      {!collapsed && <div className="min-h-0 overflow-y-auto">{children}</div>}
    </Card>
  );
}
