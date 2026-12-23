/** The in-page ask: one component, so every ask in the app reads and announces the same way. */
import type { ComponentType, ReactNode } from "react";
import { SheetActions, SmallButton } from "./AppShell";

type AskButton = ComponentType<{ children: ReactNode; onClick?: () => unknown; disabled?: boolean; variant?: "outline" }>;

/**
 * One tap asks, a second confirms, in the page: the question and its two buttons, in place of the button that asked.
 * `pair` is the phone layout: the question on its own line, then the way out and the verb side by side (SheetActions).
 */
export function AskFirst({ question, yes, no = "Cancel", onYes, onNo, busy = false, Button = SmallButton, pair = false, testId }: { question: ReactNode; yes: ReactNode; no?: ReactNode; onYes: () => unknown; onNo: () => void; busy?: boolean; Button?: AskButton; pair?: boolean; testId?: string }) {
  if (pair) {
    return (
      <div className="grid gap-2 rounded-md border border-border bg-card px-3 py-2 text-[13px]" role="alert" data-testid={testId}>
        <span className="font-semibold">{question}</span>
        <SheetActions className=""><Button variant="outline" onClick={onNo}>{no}</Button><Button onClick={onYes} disabled={busy}>{yes}</Button></SheetActions>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-[13px]" role="alert" data-testid={testId}>
      <span className="min-w-0 flex-1 font-semibold">{question}</span>
      <Button onClick={onYes} disabled={busy}>{yes}</Button>
      <Button variant="outline" onClick={onNo}>{no}</Button>
    </div>
  );
}
