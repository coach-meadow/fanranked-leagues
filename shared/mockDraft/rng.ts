/**
 * Deterministic RNG for the draft engine. Mulberry32: tiny, fast, good
 * enough for pick noise — and the 32-bit state is a plain number, so it
 * serializes with the rest of the draft state and resumes exactly.
 */

export function mulberry32(state: number): { next: () => number; getState: () => number } {
  let a = state >>> 0;
  return {
    next() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    getState() {
      return a;
    },
  };
}

/** Standard normal via Box–Muller, driven by the supplied uniform source. */
export function gaussian(next: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = next();
  while (v === 0) v = next();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}
