/**
 * Where the League Map's dots go (TeamWindowCard): each team's two numbers on the plot's pixels, then dots that would
 * cover each other moved just far enough apart to read. Drawing only.
 */
export interface MapDot { x: number; y: number; r: number }
interface MapBox { left: number; right: number; top: number; bottom: number }

/** `v` between the lowest and highest of `all`, as pixels from `from` to `to`; the middle when they are all level. */
export function along(v: number, all: readonly number[], from: number, to: number): number {
  const lo = Math.min(...all), hi = Math.max(...all);
  return hi > lo ? from + ((v - lo) / (hi - lo)) * (to - from) : (from + to) / 2;
}

/** Push overlapping dots apart, `gap` pixels between edges, inside the box. The same dots always land the same way. */
export function spreadDots(dots: readonly MapDot[], box: MapBox, gap = 1): MapDot[] {
  const out = dots.map((d) => ({ ...d }));
  const clamp = (d: MapDot) => { d.x = Math.min(box.right - d.r, Math.max(box.left + d.r, d.x)); d.y = Math.min(box.bottom - d.r, Math.max(box.top + d.r, d.y)); };
  out.forEach(clamp);
  for (let round = 0; round < 300; round++) {
    let moved = false;
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
      const a = out[i], b = out[j];
      let dx = b.x - a.x, dy = b.y - a.y, far = Math.hypot(dx, dy);
      const short = a.r + b.r + gap - far;
      if (short <= 0.05) continue;
      // Two teams on one spot part along an angle of their own.
      if (far < 0.01) { dx = Math.cos(i + j * 2.4); dy = Math.sin(i + j * 2.4); far = 1; }
      const mx = (dx / far) * (short / 2), my = (dy / far) * (short / 2);
      a.x -= mx; a.y -= my; b.x += mx; b.y += my;
      clamp(a); clamp(b);
      moved = true;
    }
    if (!moved) break;
  }
  return out;
}
