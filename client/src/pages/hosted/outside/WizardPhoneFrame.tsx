/**
 * The setup wizard's frame on a phone (spec block wizard, "Proposed: Step 1"): the step line and pips, the step, then
 * ONE sticky footer: the League Sheet line on top (the league as answered so far, or what the last change moved, and
 * the League Sheet link that opens the sheet full screen) over the step's two buttons. It stands in for StepFrame's
 * phone layout (the sticky footer over a separate fixed sheet bar over the site's tab bar: three bars) only for an
 * admin with the hosted phone switch on; StepFrame stays the frame for everyone else and for League Settings. Layout
 * only: the wizard hands in the head, the step, the buttons and the sheet, exactly as it does to StepFrame.
 */
import type { ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";

export function WizardPhoneFrame({ rootRef, head, children, footer, sheet, sheetOpen, onSheetOpen, line, backTo, after }: {
  rootRef: RefObject<HTMLDivElement>;
  /** The step line, the pips and the step's search-style row. */
  head: ReactNode;
  children: ReactNode;
  /** The two buttons (or Start Over's question in their place). */
  footer: ReactNode;
  sheet: ReactNode;
  sheetOpen: boolean;
  onSheetOpen: (open: boolean) => void;
  /** The footer's top line: "Unnamed League · Dynasty · 12 Teams", or the last change. `fresh` marks a change. */
  line: { text: string; fresh: boolean };
  /** The full-screen sheet's way back: "Back to <this step>". */
  backTo: string;
  after?: ReactNode;
}) {
  return (
    <div ref={rootRef} className="scroll-mt-[56px]" data-testid="wizard-phone">
      {head}
      <div className="min-w-0">{children}</div>
      <div style={{ height: 24 }} />
      <div className="stickybar hpo-foot" data-testid="wizard-foot">
        <div className="xs" style={{ display: "flex", justifyContent: "space-between", gap: 10, marginBottom: 6 }}>
          <span style={line.fresh ? { color: "var(--tx)", fontWeight: 600 } : undefined}>{line.text}</span>
          <button type="button" className="link" onClick={() => onSheetOpen(true)} aria-label="Open the League Sheet">League Sheet</button>
        </div>
        {footer}
      </div>
      {sheetOpen && createPortal(
        // The League Sheet full screen, as StepFrame opens it on a phone, with its way back at the bottom. It is today's
        // sheet, so it opens on document.body, outside the phone scope, and draws exactly as today.
        <div role="dialog" aria-label="League Sheet" className="fixed inset-0 z-50 flex flex-col bg-background pt-[env(safe-area-inset-top,0px)]">
          {sheet}
          <button type="button" onClick={() => onSheetOpen(false)} className="h-[52px] shrink-0 border-t border-border bg-background pb-[env(safe-area-inset-bottom,0px)] text-[14px] font-bold text-primary">Back to {backTo}</button>
        </div>,
        document.body,
      )}
      {after}
    </div>
  );
}

/** The phone's step line: "Step 1 of 11 · Basics" with a pip per step (filled up to this one; a problem step hollow and red). */
export function WizardStepLine({ index, steps, label }: { index: number; steps: readonly { key: string; status: string }[]; label: string }) {
  return (
    <div className="pad" style={{ paddingTop: 12, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
      <span className="xs">Step {index + 1} of {steps.length} · {label}</span>
      <span className="pips" style={{ width: 140, padding: 0, ["--n" as string]: steps.length }} aria-hidden="true">
        {steps.map((st, i) => <i key={st.key} className={st.status === "problem" ? "bad" : i <= index ? "on" : undefined} />)}
      </span>
    </div>
  );
}
