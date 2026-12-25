/** Where a Front Office chart's ticks and names sit, for the keeper and the dynasty league alike. Pure: pixels and words, never a player's figure. */

/** The last name a plot labels a dot with ("Witt Jr." for "Bobby Witt Jr."). */
export const plotName = (name: string): string => name.split(" ").slice(1).join(" ") || name;

/** Round-number ticks from 0 up to `max`, about `n` of them. */
export function roundTicks(max: number, n = 5): number[] {
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2500, 5000].find((s) => max / s <= n) ?? max / n;
  return Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step);
}

/** Heights pushed apart so no two are closer than `gap`, kept between `lo` and `hi`. The order given is the order kept. */
export function spreadApart(ys: readonly number[], gap: number, lo: number, hi: number): number[] {
  const y = [...ys];
  for (let pass = 0; pass < 60; pass++) for (let k = 1; k < y.length; k++) {
    const d = gap - (y[k] - y[k - 1]);
    if (d > 0) { y[k] += d / 2; y[k - 1] -= d / 2; }
  }
  if (y.length && y[y.length - 1] > hi) { y[y.length - 1] = hi; for (let k = y.length - 2; k >= 0; k--) y[k] = Math.min(y[k], y[k + 1] - gap); }
  if (y.length && y[0] < lo) { y[0] = lo; for (let k = 1; k < y.length; k++) y[k] = Math.max(y[k], y[k - 1] + gap); }
  return y;
}

export type Box = readonly [number, number, number, number];
export interface NamePoint { key: string; x: number; y: number; text: string }
export interface PlacedName extends NamePoint { anchor: "start" | "middle" | "end"; tx: number; ty: number }

/** A name beside each dot where it covers no other name or dot, inside `w`; a dot with no clear place goes unnamed. */
export function placeNames(pts: readonly NamePoint[], taken: readonly Box[], w: number): PlacedName[] {
  const used: Box[] = [...taken], out: PlacedName[] = [];
  const SPOTS = [[10, 4, "start"], [-10, 4, "end"], [0, -11, "middle"], [0, 20, "middle"], [10, -8, "start"], [10, 16, "start"], [-10, -8, "end"], [-10, 16, "end"]] as const;
  for (const p of pts) {
    const len = p.text.length * 7 + 4;
    for (const [dx, dy, anchor] of SPOTS) {
      const x = p.x + dx - (anchor === "end" ? len : anchor === "middle" ? len / 2 : 0), y = p.y + dy - 10;
      const b: Box = [x, y, x + len, y + 13];
      if (x < 0 || b[2] > w || y < 0 || used.some((q) => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1])) continue;
      used.push(b);
      out.push({ ...p, anchor, tx: p.x + dx, ty: p.y + dy });
      break;
    }
  }
  return out;
}
