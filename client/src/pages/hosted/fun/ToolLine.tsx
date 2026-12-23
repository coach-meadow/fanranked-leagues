/**
 * A tool opened under its Commissioner Tools row says what happened in place: a green Saved line inside the tool where the page used to show a toast for a few seconds, and an error as a
 * red line. The tools are the same components the steps and the League tab draw; each asks `useToolToast` for its toast,
 * which is the line inside an open tool (InlineTool) and the site's toast everywhere else, so nothing changes there.
 *
 * Undo: a tool may offer one on the line for the save it
 * just made (`useToolUndo`). The offer goes with the line: the next save or closing the tool takes it away. What Undo
 * sends is the tool's own rule (shared/), through the same route as any change.
 *
 * A tool may put the line where its own design has it (ToolLineSlot, above its buttons); otherwise it sits at the foot.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { toast as siteToast } from "@/hooks/use-toast";

export type ToolToastInput = Parameters<typeof siteToast>[0];
/** A tool's toast: the line inside an open tool, the site's toast anywhere else. */
export type ToolToast = (t: ToolToastInput) => void;

/** What the line says: `ok` green (Saved), `bad` red (Not saved); `undo` takes the save back. */
export interface ToolLineValue { tone: "ok" | "bad"; title: ReactNode; text?: ReactNode; undo?: () => void }

interface ToolCtx { say: (l: ToolLineValue) => void; offerUndo: (run: () => void) => void; line: ToolLineValue | null; slot: (on: boolean) => void }
const Ctx = createContext<ToolCtx | null>(null);

/** The toast a tool calls: inside an open tool it becomes the tool's line. */
export function useToolToast(): { toast: ToolToast } {
  const ctx = useContext(Ctx);
  if (!ctx) return { toast: (t) => { siteToast(t); } };
  return { toast: (t) => ctx.say({ tone: t.variant === "destructive" ? "bad" : "ok", title: t.title, text: t.description }) };
}

/** Whether this is drawn in a tool open under its Commissioner Tools row, where the row above already says what it is. */
export function useInTool(): boolean {
  return useContext(Ctx) !== null;
}

/** Offers Undo on the line the tool just said; null outside an open tool, where there is no line to carry it. */
export function useToolUndo(): ((run: () => void) => void) | null {
  return useContext(Ctx)?.offerUndo ?? null;
}

/** For a tool whose save is made by the page that draws it: hands that save the toast of the place it is drawn. */
export function WithToolToast({ children }: { children: (toast: ToolToast) => ReactNode }) {
  return <>{children(useToolToast().toast)}</>;
}

/** Trades are off for ..."). */
const sentence = (n: ReactNode): ReactNode => (typeof n === "string" && n && !/[.!?]$/.test(n.trim()) ? `${n.trim()}.` : n);

const CheckMark = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M8 12.5l2.6 2.6L16 9.6" /></svg>;
const AlertMark = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.5v.01" /></svg>;

/** The line itself: green with a check, or red with a mark, the title bold, then what happened, then Undo. */
export function ToolLineView({ line }: { line: ToolLineValue }) {
  const ok = line.tone === "ok";
  return (
    <div className={ok ? "tool-ok" : "tool-bad"} role={ok ? "status" : "alert"}>
      {ok ? <CheckMark /> : <AlertMark />}
      <span className="grow"><b>{sentence(line.title)}</b>{line.text ? <> {sentence(line.text)}</> : null}</span>
      {line.undo && <button type="button" className="u" onClick={line.undo}>Undo</button>}
    </div>
  );
}

/** Where a tool wants its line (above its buttons, as drawn); nothing outside an open tool. */
export function ToolLineSlot() {
  const ctx = useContext(Ctx);
  const slot = ctx?.slot;
  useEffect(() => { if (!slot) return; slot(true); return () => slot(false); }, [slot]);
  return ctx?.line ? <ToolLineView line={ctx.line} /> : null;
}

/** One tool opened under its row: holds its line, which goes away with the tool. `line` seeds it (a test, a screenshot). */
export function InlineTool({ children, line: seed = null }: { children: ReactNode; line?: ToolLineValue | null }) {
  const [line, setLine] = useState<ToolLineValue | null>(seed);
  const [slotted, setSlotted] = useState(false);
  const [value] = useState(() => ({
    say: (l: ToolLineValue) => setLine(l),
    // Undo runs once: it leaves the line, and the save it sends says its own line.
    offerUndo: (run: () => void) => setLine((l) => (l ? { ...l, undo: () => { setLine((x) => (x ? { ...x, undo: undefined } : x)); run(); } } : l)),
    slot: (on: boolean) => setSlotted(on),
  }));
  return (
    <Ctx.Provider value={{ ...value, line }}>
      {children}
      {!slotted && line && <div className="tool-foot"><ToolLineView line={line} /></div>}
    </Ctx.Provider>
  );
}
