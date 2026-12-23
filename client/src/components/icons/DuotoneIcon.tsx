/**
 * FanRanked's duotone icons:
 * one 24px grid, drawn in the current text color, up to four layers:
 *   a = an area that only takes the soft fill (the pie slice, the area under a curve, a table's header row)
 *   o = outline shapes, stroked, with a fainter fill
 *   k = lines that sit inside a shape
 *   d = lines that stand on their own
 * The sets live with their callers (pages/hosted/fun/viewIcons.tsx, leagues/syncMap/groupIcons.ts); this draws any of them.
 */
export interface DuotonePaths { a: string; o: string; k: string; d: string }

/** `data`: data attributes for the svg (tests find an icon by them, e.g. { "data-view-icon": "stats" }). */
export function DuotoneIcon({ paths, className, strokeWidth = 1.75, data }: { paths: DuotonePaths; className?: string; strokeWidth?: number; data?: Record<`data-${string}`, string> }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...data}>
      {paths.a && <path d={paths.a} stroke="none" fill="currentColor" fillOpacity={0.24} />}
      {paths.o && <path d={paths.o} fill="currentColor" fillOpacity={0.12} />}
      {paths.k && <path d={paths.k} />}
      {paths.d && <path d={paths.d} />}
    </svg>
  );
}
