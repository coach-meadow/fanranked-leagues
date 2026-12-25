/**
 * Where things go on the contract Front Office's drawings (pure geometry, no league rule): round axis steps, which dots
 * of the contract map get a name and on which side, and the Team Sheet's treemap.
 */

/** A round step that cuts 0 to `max` into about `want` parts. */
export function axisStep(max: number, want: number): number {
  const raw = Math.max(max, 1) / want;
  const p = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 2.5, 5, 10].find((m) => m * p >= raw) ?? 10) * p;
}

export interface Dot { id: string; x: number; y: number; name: string; /** Wants its name written; the picked dot always gets one. */ named: boolean }
export interface DotLabel { x: number; anchor: "start" | "end" }

/** A name beside each dot that wants one, right or left of it, only where it covers no other dot or name. */
export function dotLabels(dots: readonly Dot[], picked: string | null, width: number, left: number): Map<string, DotLabel> {
  const out = new Map<string, DotLabel>();
  const used: { x: number; y: number; w: number }[] = [];
  const order = [...dots].sort((a, b) => Number(b.id === picked) - Number(a.id === picked));
  for (const d of order) {
    const on = d.id === picked;
    if (!d.named && !on) continue;
    const w = d.name.length * 6.4 + 12;
    const gap = on ? 14 : 8;
    const free = (side: 1 | -1) => {
      const a = side > 0 ? d.x + gap : d.x - w - gap;
      return a > left && a + w < width && !dots.some((q) => q.id !== d.id && q.x > a - 5 && q.x < a + w + 5 && Math.abs(q.y - d.y) < 11) && !used.some((q) => q.x < a + w && q.x + q.w > a && Math.abs(q.y - d.y) < 13);
    };
    const side = free(1) ? 1 : free(-1) ? -1 : on ? (d.x > width - 170 ? -1 : 1) : null;
    if (side == null) continue;
    used.push({ x: side > 0 ? d.x + gap : d.x - w - gap, y: d.y, w });
    out.set(d.id, { x: d.x + side * (on ? 16 : 11), anchor: side > 0 ? "start" : "end" });
  }
  return out;
}

export interface Box { x: number; y: number; w: number; h: number }

/** Areas laid into a box, each as big as its share, kept as square as they go (the squarified treemap). Biggest first in. */
export function treemap(values: readonly number[], box: Box): Box[] {
  const total = values.reduce((s, v) => s + v, 0);
  if (!(total > 0) || !(box.w > 0) || !(box.h > 0)) return values.map(() => ({ x: box.x, y: box.y, w: 0, h: 0 }));
  const area = values.map((v) => (v / total) * box.w * box.h);
  const out: Box[] = [];
  let { x, y, w, h } = box, i = 0;
  const worst = (row: number[], side: number) => { const s = row.reduce((a, b) => a + b, 0); return Math.max(...row.map((a) => Math.max((side * side * a) / (s * s), (s * s) / (side * side * a)))); };
  while (i < area.length) {
    const side = Math.min(w, h);
    const row = [area[i]];
    while (i + row.length < area.length && worst([...row, area[i + row.length]], side) <= worst(row, side)) row.push(area[i + row.length]);
    const deep = row.reduce((a, b) => a + b, 0) / side;
    let at = 0;
    for (const a of row) {
      const long = a / deep;
      out.push(w >= h ? { x, y: y + at, w: deep, h: long } : { x: x + at, y, w: long, h: deep });
      at += long;
    }
    if (w >= h) { x += deep; w -= deep; } else { y += deep; h -= deep; }
    i += row.length;
  }
  return out;
}
