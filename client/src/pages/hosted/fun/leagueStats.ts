/**
 * Two rules every league table shares.
 *
 * Even stat columns: "the columns all have similar widths and they're not necessarily super narrow", so every stat column
 * in a table takes one width, sized to its widest header or value. R is as wide as SLG.
 *
 * Shading: a cell's place in its column, as a light green or red behind dark text.
 */
import { textMeasurer, type TextMeasure } from "@/lib/textWidth";

/** The one width, in pixels, for a table's stat columns: the widest header (11px bold) or value (at `px`), plus `pad`. */
export function evenStatWidth(heads: readonly string[], rows: readonly (readonly (string | null | undefined)[])[], o: { px?: number; headPx?: number; pad?: number; min?: number; measure?: TextMeasure } = {}): number {
  const { px = 13, headPx = 11, pad = 16, min = 44, measure = textMeasurer() } = o;
  let w = 0;
  for (const h of heads) w = Math.max(w, measure(h, "700", headPx));
  const seen = new Set<string>();
  for (const r of rows) for (const v of r) if (v && !seen.has(v)) { seen.add(v); w = Math.max(w, measure(v, "600", px)); }
  return Math.max(min, Math.ceil(w) + pad);
}

/** Two-way shade for a share of the range (0 the worst, 1 the best): red below the middle, green above, clear at it. */
export function twoWayShade(share: number, strength = 0.3): string {
  const a = Math.min(1, Math.abs(share - 0.5) * 2) * strength;
  return share >= 0.5 ? `rgba(47,125,50,${a.toFixed(3)})` : `rgba(180,35,24,${a.toFixed(3)})`;
}

/** One-way shade for a board of values (draft picks): clear at 0, the fullest green at 1. */
export function oneWayShade(share: number, strength = 0.34): string | undefined {
  const a = Math.min(1, Math.max(0, share)) * strength;
  return a < 0.01 ? undefined : `rgba(63,127,34,${a.toFixed(3)})`;
}
