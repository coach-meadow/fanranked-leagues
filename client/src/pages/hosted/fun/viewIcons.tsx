/**
 * The Team page views' icons. One 24px grid; each icon has up to four layers:
 *   a = an area that only takes the soft fill (the pie slice, the area under a curve, a table's header row)
 *   o = outline shapes, stroked, with a fainter fill
 *   k = lines that sit inside a shape
 *   d = lines that stand on their own
 * A view without a drawing here falls back to the lucide icon the caller passes.
 */
import type { LucideIcon } from "lucide-react";
import { DuotoneIcon, type DuotonePaths } from "@/components/icons/DuotoneIcon";

export type ViewIconPaths = DuotonePaths;

export const VIEW_ICON_PATHS: Readonly<Record<string, ViewIconPaths>> = {
  stats: { a: "M5 3h14a2 2 0 0 1 2 2v4H3V5a2 2 0 0 1 2-2z", o: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z", k: "M3 9h18 M3 15h18 M9 9v12 M15 9v12", d: "" },
  log: { a: "", o: "M7 4h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M9 2.5h6a1 1 0 0 1 1 1V5a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1z", k: "M8.5 11l1.2 1.2 2.3-2.4 M14 11h2 M8.5 16l1.2 1.2 2.3-2.4 M14 16h2", d: "" },
  pergame: { a: "", o: "M8.5 6.5a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0 M12 14.5l3 3-3 3-3-3z", k: "M10.2 4.4c.8.7.8 3.5 0 4.2 M13.8 4.4c-.8.7-.8 3.5 0 4.2", d: "M5 11.5h14" },
  splits: { a: "", o: "M3.5 5.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0 M15.5 5.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0", k: "", d: "M12 21v-6.5 M12 14.5C12 11.5 6 11 6 8 M12 14.5c0-3 6-3.5 6-6.5" },
  trends: { a: "M3 17l5-5.5 4 3 5-6.5 4-3V20H3z", o: "", k: "", d: "M3 17l5-5.5 4 3 5-6.5 4-3 M16 5h5v5 M3 20h18" },
  statcast: { a: "M4 19C7 10 13 6 18 6.4V19z", o: "M18 6.5a2 2 0 1 0 4 0a2 2 0 1 0-4 0", k: "", d: "M2.5 19h19 M4 19C7 10 13 6 18 6.4 M8.5 19a4.5 4.5 0 0 0-1.3-3.2" },
  proj: { a: "M3 18l4-4 3 2.5 3.5-4.5V21H3z", o: "M19.2 5.5a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0-3.6 0", k: "", d: "M3 18l4-4 3 2.5 3.5-4.5 M15.3 10.3l1.4-1.1 M18 8.2l1.1-.9 M3 21h18" },
  sched: { a: "M5 5h14a2 2 0 0 1 2 2v3H3V7a2 2 0 0 1 2-2z", o: "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z", k: "M3 10h18 M9 15.5a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M10.6 13.6c.6.6.6 3.2 0 3.8 M13.4 13.6c-.6.6-.6 3.2 0 3.8", d: "M8 3v4 M16 3v4" },
  board: { a: "", o: "M9 4.5h11a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v-1a1 1 0 0 1 1-1z M9 10.5h8a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v-1a1 1 0 0 1 1-1z M9 16.5h5a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v-1a1 1 0 0 1 1-1z M3 6a1 1 0 1 0 2 0a1 1 0 1 0-2 0 M3 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0 M3 18a1 1 0 1 0 2 0a1 1 0 1 0-2 0", k: "", d: "" },
  z: { a: "M3 19C7 19 8 7 12 7s5 12 9 12z", o: "M15 4.6a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0", k: "", d: "M2 19h20 M3 19C7 19 8 7 12 7s5 12 9 12 M16.2 6V19" },
  ranks: { a: "", o: "M9 9h6v12H9z M3 14h6v7H3z M15 16h6v5h-6z M12 2.8l1 2 2.2.3-1.6 1.5.4 2.2-2-1.1-2 1.1.4-2.2-1.6-1.5 2.2-.3z", k: "", d: "" },
  own: { a: "M12 12V3a9 9 0 0 1 6.4 15.4z", o: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0", k: "M12 3v9l6.4 6.4", d: "" },
  keeper: { a: "", o: "M3 4.5v7.3a1.5 1.5 0 0 0 .44 1.06l8.2 8.2a1.5 1.5 0 0 0 2.12 0l7.3-7.3a1.5 1.5 0 0 0 0-2.12l-8.2-8.2A1.5 1.5 0 0 0 11.8 3H4.5A1.5 1.5 0 0 0 3 4.5z", k: "M7.5 7.5h.01 M14.6 10.3c-.4-.6-1.1-.9-1.9-.9-1 0-1.8.6-1.8 1.3 0 1.8 3.9 1 3.9 2.9 0 .8-.8 1.4-1.9 1.4-.8 0-1.6-.3-2-.9 M12.8 8.4v1 M12.8 15v1", d: "" },
};

/** One view's duotone icon in the current text color. `fallback` draws a view this set has no drawing for. */
export function ViewIcon({ view, fallback: Fallback, className }: { view: string; fallback?: LucideIcon; className?: string }) {
  const p = VIEW_ICON_PATHS[view];
  if (!p) return Fallback ? <Fallback aria-hidden className={className} /> : null;
  return <DuotoneIcon paths={p} className={className} data={{ "data-view-icon": view }} />;
}
