/**
 * The frame both desktop editors share: a
 * sidebar fixed on the left under the site header, a navy bar fixed to the bottom with Reset, Cancel and Save, Escape
 * to cancel, and a pointer drag that follows the mouse and scrolls the page near the top and bottom edges. What each
 * editor lists and where a drop lands stay in that editor.
 */
import { useEffect, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { GripVertical } from "lucide-react";
import { SmallButton } from "./AppShell";

export const EDITOR_SIDEBAR_W = 272;

/** Where the site header ends (the sidebar starts under it), room on the left for the sidebar, and Escape to cancel or drop a drag. */
export function useEditorChrome(onCancel: () => void, dragging: boolean, onDropDrag: () => void): number {
  const [top, setTop] = useState(64);
  useEffect(() => {
    const measure = () => setTop(Math.max(0, Math.round(document.querySelector("header")?.getBoundingClientRect().bottom ?? 64)));
    measure();
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    const prev = document.body.style.paddingLeft;
    document.body.style.paddingLeft = `${EDITOR_SIDEBAR_W}px`;
    return () => { window.removeEventListener("scroll", measure); window.removeEventListener("resize", measure); document.body.style.paddingLeft = prev; };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { if (dragging) onDropDrag(); else onCancel(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, dragging, onDropDrag]);
  return top;
}

/**
 * Starts a pointer drag (not the browser's drag and drop) once the pointer has moved a few pixels: `onMove` on every
 * move and every edge scroll, `onDrop` on release. A press on a button, link or field is a click, not a drag.
 */
export function beginPointerDrag(e: ReactPointerEvent, top: number, onMove: (x: number, y: number) => void, onDrop: (x: number, y: number) => void) {
  if (e.button !== 0) return;
  if ((e.target as HTMLElement).closest("button:not([data-lp-handle]), a, input, select")) return;
  const sx = e.clientX, sy = e.clientY;
  let started = false;
  let px = sx, py = sy;
  let raf = 0;
  // Near the top or bottom edge the page scrolls, faster the closer the pointer is.
  const scrollLoop = () => {
    const edge = 90;
    const dy = py < top + edge ? -Math.ceil((top + edge - py) / 6) : py > window.innerHeight - edge - 64 ? Math.ceil((py - (window.innerHeight - edge - 64)) / 6) : 0;
    if (dy) { window.scrollBy(0, dy); onMove(px, py); }
    raf = requestAnimationFrame(scrollLoop);
  };
  const move = (ev: PointerEvent) => {
    px = ev.clientX; py = ev.clientY;
    if (!started) {
      if (Math.abs(px - sx) + Math.abs(py - sy) < 5) return;
      started = true;
      document.body.style.userSelect = "none";
      document.body.style.cursor = "grabbing";
      raf = requestAnimationFrame(scrollLoop);
    }
    onMove(px, py);
  };
  const up = (ev: PointerEvent) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    cancelAnimationFrame(raf);
    document.body.style.userSelect = "";
    document.body.style.cursor = "";
    if (started) onDrop(ev.clientX, ev.clientY);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

/** The card that follows the pointer while dragging: what moves and where it would land. */
export function DragGhost({ x, y, title, where }: { x: number; y: number; title: string; where: string }) {
  return (
    <div className="pointer-events-none fixed z-[60] flex items-center gap-2 rounded-lg border-2 border-primary bg-background px-3 py-2 text-[13px] font-bold shadow-xl" style={{ left: x + 14, top: y + 10 }}>
      <GripVertical className="h-4 w-4 text-muted-foreground" aria-hidden />{title}
      <span className="font-normal text-muted-foreground">{where}</span>
    </div>
  );
}

/** The sidebar: a title, a hint, and the editor's lists. `drop` marks it as a drop target (data attributes) and `over` lights it up. */
export function EditorSidebar({ top, title, hint, label, over, drop, children }: {
  top: number; title: string; hint: string; label: string; over: boolean; drop: Record<string, string | number>; children: ReactNode;
}) {
  return (
    <aside {...drop} aria-label={label}
      className={`fixed left-0 z-40 flex flex-col border-r bg-card ${over ? "border-primary bg-primary/[0.06]" : "border-border"}`}
      style={{ top, bottom: 0, width: EDITOR_SIDEBAR_W }}>
      <div className="border-b border-border px-4 py-3">
        <div className="font-display text-[22px] leading-none">{title}</div>
        <div className="mt-1 text-[12px] leading-snug text-muted-foreground">{hint}</div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-24 pt-3">{children}</div>
    </aside>
  );
}

/** A heading over one of the sidebar's lists. */
export function SidebarHead({ children }: { children: ReactNode }) {
  return <div className="mb-1.5 text-[11px] font-bold text-muted-foreground">{children}</div>;
}

/**
 * The bar fixed to the bottom of the screen (the site's sticky header owns the top, and Save stays in reach while
 * scrolling), with room under the page for it. `extra` sits before Reset (the League page's Start From presets).
 */
export function EditorBar({ title, hint, extra, busy, dirty, onReset, onCancel, onSave }: {
  title: string; hint: string; extra?: ReactNode; busy: boolean; dirty: boolean; onReset: () => void; onCancel: () => void; onSave: () => void;
}) {
  return (
    <div className="fixed bottom-0 right-0 z-50 bg-secondary text-secondary-foreground shadow-[0_-6px_20px_rgba(19,35,58,0.25)]" style={{ left: EDITOR_SIDEBAR_W }}>
        <div className="mx-auto flex max-w-[1232px] flex-wrap items-center gap-x-4 gap-y-2 px-6 py-2.5">
          <span className="font-display text-[22px] leading-none">{title}</span>
          <span className="text-[12px] opacity-80">{hint}</span>
          <span className="ml-auto flex flex-wrap items-center gap-1.5">
            {extra}
            <button type="button" disabled={busy} onClick={onReset} className="h-8 px-2 text-[12px] font-semibold underline underline-offset-2 disabled:opacity-50">Reset to Default</button>
            <button type="button" disabled={busy} onClick={onCancel} className="h-8 rounded-md border border-white/50 px-3.5 text-[12px] font-bold disabled:opacity-50">Cancel</button>
            <SmallButton disabled={busy || !dirty} onClick={onSave}>Save</SmallButton>
          </span>
        </div>
    </div>
  );
}

/** Room under the last card or module for the fixed bar. */
export function EditorBarSpacer() {
  return <div className="h-20" aria-hidden />;
}
