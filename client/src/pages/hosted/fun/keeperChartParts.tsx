/**
 * What the keeper value charts share (Keeper and Dynasty Values, Phase 3): the validated colors as tokens (index.css:
 * --keeper-cost for the one series or the viewer's mark, --keeper-value, --keeper-muted for the marks behind it, each
 * with its dark pair) and a category tick whose name wraps onto more lines instead of clipping (AGENTS.md: never
 * truncate). Presentation only.
 */
import type { CSSProperties } from "react";
import { textMeasurer, type TextMeasure } from "@/lib/textWidth";

export const KEEPER_COST = "var(--keeper-cost)";
export const KEEPER_VALUE = "var(--keeper-value)";
export const KEEPER_MUTED = "var(--keeper-muted)";
export const CHART_INK = "hsl(var(--foreground))";
export const CHART_RULE = "hsl(var(--border))";
export const AXIS_TEXT = { fontSize: 11, fontFamily: "Inter, system-ui, sans-serif", fill: "hsl(var(--muted-foreground))" };

/** Words in lines no wider than `width` (a word longer than the width keeps its own line). */
export function wrapWords(text: string, width: number, measure: TextMeasure, weight: string, px: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${w}` : w;
    if (line && measure(next, weight, px) > width) { lines.push(line); line = w; } else line = next;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

/**
 * A category axis tick drawn as the team's name, wrapped to `width`. `nameOf` turns the axis value (a franchise id, so
 * two teams with one name stay two bars) into the name; `mine` sets the viewer's team in bold. `anchor` "end" sits left
 * of a horizontal bar, centred on it; "middle" sits under a column.
 */
export function wrapTick(opts: { width: number; anchor: "end" | "middle"; nameOf: (v: string) => string; mine: (v: string) => boolean; px?: number }) {
  const px = opts.px ?? 12;
  const measure = textMeasurer();
  return function WrapTick(props: { x?: number; y?: number; payload?: { value?: unknown } }) {
    const v = String(props.payload?.value ?? "");
    const bold = opts.mine(v);
    const lines = wrapWords(opts.nameOf(v), opts.width, measure, bold ? "700" : "400", px);
    const lh = px + 2;
    const x = Number(props.x ?? 0), y = Number(props.y ?? 0);
    const top = opts.anchor === "end" ? y - ((lines.length - 1) * lh) / 2 + px * 0.35 : y + px;
    const style: CSSProperties = { fontSize: px, fontFamily: "Inter, system-ui, sans-serif", fontWeight: bold ? 700 : 400 };
    return (
      <text x={x} y={top} textAnchor={opts.anchor} fill={CHART_INK} style={style}>
        {lines.map((l, i) => <tspan key={i} x={x} dy={i === 0 ? 0 : lh}>{l}</tspan>)}
      </text>
    );
  };
}

/** The legend key for a bar series: a rounded square in the series color, as the bars are drawn. */
export function BarKey({ color }: { color: string }) {
  return <svg width="12" height="12" aria-hidden="true"><rect x="1" y="1" width="10" height="10" rx="2" fill={color} /></svg>;
}

/** Money on an axis: whole dollars, the sign before the unit. */
export const axisMoney = (unit: string) => (v: number) => `${v < 0 ? "-" : ""}${unit}${Math.abs(Math.round(v)).toLocaleString("en-US")}`;
