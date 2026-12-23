import { useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { dropIndexForY } from "@/lib/mockDraft/roomKeys";

/** Which row is being dragged and the row it would land on. */
export interface GripDrag { from: number; over: number }

/**
 * Drag-to-reorder for a queue's rows: native pointer events (mouse, pen, touch) on each row's grip; no library. The
 * rows (every `[data-queue-row]` inside `listRef`) are measured on pointerdown, the drop index is recomputed on every
 * move, and `onMove(from, to)` is called on pointerup when the row changed place. The mock room's Queue and the
 * DraftMachine's share it.
 */
export function useGripReorder(listRef: RefObject<HTMLElement | null>, onMove: (from: number, to: number) => void): {
  drag: GripDrag | null;
  /** The pointer handlers for row `index`'s grip button. */
  grip: (index: number) => {
    onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => void;
    onPointerMove: (e: ReactPointerEvent<HTMLButtonElement>) => void;
    onPointerUp: (e: ReactPointerEvent<HTMLButtonElement>) => void;
    onPointerCancel: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  };
} {
  const [drag, setDrag] = useState<GripDrag | null>(null);
  const dragRef = useRef<{ from: number; over: number; rects: { top: number; bottom: number }[] } | null>(null);

  const onDown = (e: ReactPointerEvent<HTMLButtonElement>, index: number) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-queue-row]") ?? []);
    const rects = rows.map((r) => { const b = r.getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; });
    dragRef.current = { from: index, over: index, rects };
    setDrag({ from: index, over: index });
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    e.preventDefault();
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const over = dropIndexForY(d.rects, e.clientY);
    if (over !== d.over) {
      d.over = over;
      setDrag({ from: d.from, over });
    }
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (d && d.from !== d.over) onMove(d.from, d.over);
  };
  return { drag, grip: (index) => ({ onPointerDown: (e) => onDown(e, index), onPointerMove, onPointerUp, onPointerCancel: onPointerUp }) };
}
