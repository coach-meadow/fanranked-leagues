/**
 * Text width in the site's face (Inter), for columns sized to their longest text: names never truncate, so a column
 * is as wide as what it must hold. Without one (server render, tests) it estimates at 0.58 of
 * the font size per character. One measurer per table: make it once (useMemo) and reuse it.
 */
export type TextMeasure = (text: string, weight: string, px: number) => number;

export function textMeasurer(): TextMeasure {
  let ctx: CanvasRenderingContext2D | null = null;
  try { ctx = document.createElement("canvas").getContext("2d"); } catch { ctx = null; }
  return (t, weight, px) => {
    if (ctx) {
      ctx.font = `${weight} ${px}px Inter, system-ui, sans-serif`;
      return ctx.measureText(t).width;
    }
    return t.length * px * 0.58;
  };
}
