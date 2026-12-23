/**
 * The step list down the left of the setup wizard's frame, and the row of pips that stands in for it on a phone. League Settings draws in the same frame, so both
 * screens list their steps through this one component. Markup only: the caller says each step's name and state.
 */
import type { ReactNode } from "react";
import { Check } from "lucide-react";

/**
 * A step's state in the list. The wizard walks its steps in order: `done` is seen and clean (a check), `problem` has
 * something to fix, `todo` is not reached yet. League Settings has no order to walk, so its steps are all `open`.
 */
export type RailStatus = "problem" | "done" | "todo" | "open";
export interface RailStep { key: string; label: string; status: RailStatus }

export function StepRail({ label, steps, index, onPick, ruleBefore, children }: {
  /** The list's name for a screen reader. */
  label: string; steps: readonly RailStep[]; index: number; onPick: (i: number) => void;
  /** A hairline above this step: where League Settings' commissioner pages start. */
  ruleBefore?: number;
  /** A note under the list. */
  children?: ReactNode;
}) {
  return (
    <nav aria-label={label}>
      <ol className="grid gap-0.5">
        {steps.map((step, i) => { const status = step.status; const on = i === index; return (
          <li key={step.key} className={ruleBefore === i ? "mt-2 border-t border-border pt-2" : undefined}><button type="button" onClick={() => onPick(i)} aria-current={on ? "step" : undefined} className={`flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] ${on ? "bg-primary/10 font-bold text-primary" : status === "done" || status === "open" ? "text-foreground" : "text-muted-foreground"}`}>
            <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold ${status === "problem" ? "border-destructive text-destructive" : status === "done" && !on ? "border-primary bg-primary text-primary-foreground" : on ? "border-primary" : "border-border"}`}>{status === "done" && !on ? <Check className="h-3 w-3" /> : i + 1}</span>{step.label}{status === "problem" && <span className="sr-only">, has a problem to fix</span>}
          </button></li>
        ); })}
      </ol>
      {children}
    </nav>
  );
}

/** The phone's pips: one per step, filled up to the step on screen; a step with a problem is hollow and red. `slim` fits a long list on one line. */
export function StepPips({ steps, index, slim = false }: { steps: readonly RailStep[]; index: number; slim?: boolean }) {
  return <span className="flex shrink-0 gap-1">{steps.map((step, i) => <span key={step.key} className={`inline-block h-1.5 ${slim ? "w-1.5" : "w-4"} rounded-full ${step.status === "problem" ? "bg-background ring-2 ring-inset ring-destructive" : i <= index ? "bg-primary" : "bg-border"}`} aria-hidden />)}</span>;
}
