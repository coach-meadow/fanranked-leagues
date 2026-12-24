/**
 * Player page time chart: dated lines, bands and markers on a calendar x
 * axis, drawn to scale at the card's measured width. One engine for the
 * Rankings tab (Rank Over Time, Rostered %, Every Board Over Time); the
 * scaffolding (measure, step path, crosshair) is the one the old combined
 * trend chart used. Values arrive computed; this file only places them.
 */
import { useState, type MouseEvent as ReactMouseEvent, type TouchEvent as ReactTouchEvent } from "react";
import { shortDate } from "@shared/playerStatsCard";
import { ChartReadout, labelGutter, useMeasure } from "./shared";

export interface TimeLine {
  key: string;
  /** Hover readout name; lines without one are left out of the readout. */
  label?: string;
  color: string;
  width?: number;
  dashed?: boolean;
  /** Ranks hold between samples. */
  step?: boolean;
  opacity?: number;
  /** Ascending by date; null breaks the line. */
  points: { date: string; value: number | null }[];
  /** Hold the last value flat to the end of the axis (a board that is still live). */
  holdToEnd?: boolean;
  /** Dot and value at the line's last point. */
  endLabel?: boolean;
}

export interface TimeBand {
  key: string;
  color: string;
  opacity?: number;
  points: { date: string; lo: number | null; hi: number | null }[];
}

/** A labelled point on the plot (the league card's Rank Over Time: his lowest week and his best). */
export interface TimePin {
  date: string;
  value: number;
  label: string;
  color: string;
  /** The label's side, centered over or under the dot and in the text color; without it, beside the dot in its color. */
  place?: "above" | "below";
}

export interface TimeMarker {
  date: string;
  label: string;
  color: string;
}

/** rank: 1 at the top, domain from the data. log: 1 at the top on a log scale to `max`. percent: `min`..`max` bottom to top. */
export type TimeScale =
  | { kind: "rank" }
  | { kind: "log"; max: number; ticks: number[] }
  | { kind: "percent"; min: number; max: number; ticks: number[] };

const DAY_MS = 86_400_000;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const t = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);

/** Rank axis: top at #1, bottom at a round number just past the deepest visible rank. */
function rankTicks(maxValue: number): number[] {
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500];
  const step = steps.find((s) => maxValue / s <= 4) ?? 1000;
  const top = Math.max(step, Math.ceil(maxValue / step) * step);
  const ticks = [1];
  for (let v = step; v <= top; v += step) if (v > 1) ticks.push(v);
  return ticks;
}

export function TimeChart({
  start,
  end,
  lines,
  bands = [],
  markers = [],
  pins = [],
  scale,
  height,
  fmt,
  ariaLabel,
  compact = false,
  axisPx = 10,
  hover: hoverOn = true,
}: {
  /** YYYY-MM-DD axis ends. */
  start: string;
  end: string;
  lines: TimeLine[];
  bands?: TimeBand[];
  markers?: TimeMarker[];
  pins?: TimePin[];
  scale: TimeScale;
  height: number;
  fmt: (v: number) => string;
  ariaLabel: string;
  compact?: boolean;
  /** Size of the axis words. */
  axisPx?: number;
  hover?: boolean;
}) {
  const [ref, w] = useMeasure();
  const [hoverDay, setHoverDay] = useState<string | null>(null);

  const padR = 14;
  // Marker labels ("60-Day IL Aug 1") sit in their own band above the plot,
  // so they never cross a line drawn near the top (a 95% rostered line, a #3 rank).
  const markerBand = markers.length ? 14 : 0;
  const padT = 14 + markerBand;
  const padB = 22;
  const ih = height - padT - padB;
  const t0 = t(start);
  const t1 = Math.max(t(end), t0 + DAY_MS);

  const lastOf = (l: TimeLine) => {
    for (let i = l.points.length - 1; i >= 0; i--) if (l.points[i].value != null) return l.points[i] as { date: string; value: number };
    return null;
  };
  let ticks: number[];
  let yPx: (v: number) => number;
  if (scale.kind === "log") {
    ticks = scale.ticks;
    const L = (v: number) => Math.log(Math.min(Math.max(v, 1), scale.max));
    yPx = (v) => padT + (ih * L(v)) / Math.log(scale.max);
  } else if (scale.kind === "percent") {
    ticks = scale.ticks;
    const span = scale.max - scale.min || 1;
    yPx = (v) => padT + ih - (ih * (Math.min(Math.max(v, scale.min), scale.max) - scale.min)) / span;
  } else {
    const vals = [
      ...lines.flatMap((l) => l.points.map((p) => p.value)),
      ...bands.flatMap((b) => b.points.flatMap((p) => [p.lo, p.hi])),
    ].filter((v): v is number => v != null);
    ticks = rankTicks(vals.length ? Math.max(...vals) : 10);
    const top = ticks[ticks.length - 1];
    yPx = (v) => padT + (ih * (Math.min(Math.max(v, 1), top) - 1)) / (top - 1 || 1);
  }

  // Left gutter sized to the widest tick label so "100%" never clips.
  const padL = labelGutter(ticks.map((v) => fmt(v)), compact);
  const iw = Math.max(0, w - padL - padR);
  const xPx = (iso: string) => padL + (iw * (Math.min(Math.max(t(iso), t0), t1) - t0)) / (t1 - t0);

  // End labels sit above their dot; when two would collide the lower one moves below its dot.
  const endLabels = lines
    .filter((l) => l.endLabel)
    .map((l) => ({ l, p: lastOf(l) }))
    .filter((e): e is { l: TimeLine; p: { date: string; value: number } } => e.p != null)
    .map((e) => ({ ...e, x: e.l.holdToEnd ? xPx(end) : xPx(e.p.date), y: yPx(e.p.value) }))
    .sort((a, b) => a.y - b.y)
    .map((e, i, all) => {
      const above = Math.min(Math.max(e.y - 8, padT + 9), padT + ih - 4);
      const prev = all[i - 1];
      const clash = prev && Math.abs(prev.y - e.y) < 16;
      return { ...e, ty: clash ? Math.min(e.y + 16, padT + ih - 4) : above };
    });

  // Month ticks on the 1st; every other month when the axis is crowded.
  const monthTicks: string[] = [];
  {
    const d = new Date(t0);
    let m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + (d.getUTCDate() === 1 ? 0 : 1), 1));
    while (m.getTime() <= t1) {
      monthTicks.push(m.toISOString().slice(0, 10));
      m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1));
    }
  }
  const everyOther = iw / Math.max(1, monthTicks.length) < (compact ? 40 : 34);
  const shownMonths = monthTicks.filter((_, i) => !everyOther || i % 2 === 0);

  /** A line's segments (split at nulls) as path data; step lines hold each value until the next sample. */
  const pathOf = (l: TimeLine) => {
    let d = "";
    let pen = false;
    for (const p of l.points) {
      if (p.value == null) {
        pen = false;
        continue;
      }
      const x = xPx(p.date);
      const y = yPx(p.value);
      if (!pen) d += `M${x},${y} `;
      else if (l.step) d += `H${x} V${y} `;
      else d += `L${x},${y} `;
      pen = true;
    }
    if (pen && l.holdToEnd) d += `H${xPx(end)} `;
    return d.trim();
  };
  /** Value under the crosshair: the latest sample on or before the day. */
  const valueAt = (l: TimeLine, day: string): number | null => {
    let v: number | null = null;
    let seen = false;
    for (const p of l.points) {
      if (p.date > day) break;
      v = p.value;
      seen = true;
    }
    if (!seen) return null;
    const last = l.points[l.points.length - 1];
    if (!l.holdToEnd && last && day > last.date && t(day) - t(last.date) > 10 * DAY_MS) return null;
    return v;
  };

  const hoverAt = (clientX: number, el: SVGSVGElement) => {
    const r = el.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (clientX - r.left - padL) / (iw || 1)));
    setHoverDay(new Date(t0 + frac * (t1 - t0)).toISOString().slice(0, 10));
  };
  const onMove = (e: ReactMouseEvent<SVGSVGElement>) => hoverOn && hoverAt(e.clientX, e.currentTarget);
  const onTouch = (e: ReactTouchEvent<SVGSVGElement>) => {
    if (hoverOn && e.touches.length === 1) hoverAt(e.touches[0].clientX, e.currentTarget);
  };
  const readout = hoverDay
    ? lines
        .filter((l) => l.label)
        .map((l) => ({ key: l.key, label: l.label!, color: l.color, v: valueAt(l, hoverDay) }))
        .filter((r) => r.v != null)
    : [];

  return (
    <div ref={ref} className="w-full">
      {w > 0 && (
        <svg
          width={w}
          height={height}
          role="img"
          aria-label={ariaLabel}
          className="block tabular-nums touch-pan-y"
          onMouseMove={onMove}
          onMouseLeave={() => setHoverDay(null)}
          onTouchStart={onTouch}
          onTouchMove={onTouch}
          onTouchEnd={() => setHoverDay(null)}
        >
          {ticks.map((v) => (
            <g key={v}>
              <line x1={padL} x2={w - padR} y1={yPx(v)} y2={yPx(v)} stroke="hsl(var(--border))" strokeWidth="1" />
              <text x={padL - 6} y={yPx(v) + 3.5} textAnchor="end" fontSize={axisPx} fill="hsl(var(--muted-foreground))">
                {fmt(v)}
              </text>
            </g>
          ))}
          {shownMonths.map((m) => (
            <text key={m} x={xPx(m)} y={height - 6} textAnchor="middle" fontSize={axisPx} fill="hsl(var(--muted-foreground))">
              {MON[Number(m.slice(5, 7)) - 1]}
            </text>
          ))}
          {bands.map((b) => {
            const pts = b.points.filter((p) => p.lo != null && p.hi != null) as { date: string; lo: number; hi: number }[];
            if (pts.length < 2) return null;
            const top = pts.map((p) => `${xPx(p.date)},${yPx(p.lo)}`).join(" ");
            const bot = [...pts].reverse().map((p) => `${xPx(p.date)},${yPx(p.hi)}`).join(" ");
            return <polygon key={b.key} points={`${top} ${bot}`} fill={b.color} fillOpacity={b.opacity ?? 0.12} />;
          })}
          {markers.map((m) => {
            const x = xPx(m.date);
            const right = x > padL + iw * 0.7;
            return (
              <g key={m.date + m.label}>
                <line x1={x} x2={x} y1={padT - markerBand} y2={padT + ih} stroke={m.color} strokeDasharray="3 3" />
                <text x={right ? x - 4 : x + 4} y={padT - markerBand + 1} textAnchor={right ? "end" : "start"} fontSize="10" fontWeight="700" fill={m.color}>
                  {m.label}
                </text>
              </g>
            );
          })}
          {lines.map((l) => (
            <path
              key={l.key}
              d={pathOf(l)}
              fill="none"
              stroke={l.color}
              strokeWidth={l.width ?? 2}
              strokeOpacity={l.opacity ?? 1}
              strokeDasharray={l.dashed ? "5 4" : undefined}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
          {pins.map((pin) => {
            const x = xPx(pin.date);
            const y = yPx(pin.value);
            const left = x > padL + iw * 0.7;
            const ty = y - padT < 12 ? y + 14 : y + 4;
            return (
              <g key={"pin" + pin.date + pin.label}>
                <circle cx={x} cy={y} r="4" fill={pin.color} stroke="hsl(var(--card))" strokeWidth="1.5" />
                <text x={pin.place ? Math.min(Math.max(x, padL + 34), w - padR - 34) : left ? x - 7 : x + 7} y={pin.place ? (pin.place === "above" ? y - 10 : y + 18) : ty} textAnchor={pin.place ? "middle" : left ? "end" : "start"} fontSize={pin.place ? 12 : "10.5"} fontWeight="600" fill={pin.place ? "hsl(var(--foreground))" : pin.color} style={{ paintOrder: "stroke", stroke: "hsl(var(--card))", strokeWidth: 3 }}>
                  {pin.label}
                </text>
              </g>
            );
          })}
          {endLabels.map(({ l, p, x, y, ty }) => (
            <g key={"end" + l.key}>
              <circle cx={x} cy={y} r="4" fill={l.color} stroke="hsl(var(--card))" strokeWidth="1.5" />
              <text x={x - 8} y={ty} textAnchor="end" fontSize="11" fontWeight="700" fill={l.color}>
                {fmt(p.value)}
              </text>
            </g>
          ))}
          {hoverDay && (
            <g pointerEvents="none">
              <line x1={xPx(hoverDay)} x2={xPx(hoverDay)} y1={padT} y2={padT + ih} stroke="hsl(var(--foreground))" strokeOpacity="0.2" />
              {readout.map((r) => (
                <circle key={r.key} cx={xPx(hoverDay)} cy={yPx(r.v!)} r="3.5" fill={r.color} stroke="hsl(var(--card))" strokeWidth="1.5" />
              ))}
            </g>
          )}
        </svg>
      )}
      {hoverOn && <ChartReadout head={hoverDay ? shortDate(hoverDay) : null} items={readout.map((r) => ({ key: r.key, label: r.label, value: fmt(r.v!), color: r.color }))} />}
    </div>
  );
}

/** Legend under a time chart: a swatch and a label per key. */
export function ChartLegend({ items }: { items: { label: string; color: string; dashed?: boolean; band?: boolean }[] }) {
  return (
    <div className="mt-1 flex flex-wrap gap-x-3.5 gap-y-1 text-[11px] text-muted-foreground">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <i
            className="inline-block w-3.5 rounded-sm"
            style={
              i.band
                ? { height: 8, background: i.color, opacity: 0.25 }
                : i.dashed
                  ? { height: 0, borderTop: `2px dashed ${i.color}` }
                  : { height: 3, background: i.color }
            }
          />
          {i.label}
        </span>
      ))}
    </div>
  );
}

/** The charts' navy as a CSS variable, so light and dark each get a readable one. Set on the element around a chart. */
export const chartVars = "[--pp-navy:hsl(var(--secondary))] dark:[--pp-navy:hsl(var(--chart-2))]";
