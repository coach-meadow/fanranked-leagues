/**
 * The Keepers desk's Cost vs Value Map: every player with a
 * next-season keeper cost and a Proj $, kept (circles) or not (squares) by the desk's selection, the break-even
 * line, a few direct labels and a hover readout; the desk's table beside it holds every value. Every number and word
 * comes from shared/hosted/keeperOutlook.ts keeperDeskMap; this file only lays it out. Its two colors are the
 * --keeper-value (kept) and --keeper-cost (not kept) tokens (index.css, validated light and dark).
 */
import { ScatterChart, Scatter, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine } from "recharts";
import { KEEPER_MAP_NOTE, type DeskMap, type DeskMapPoint } from "@shared/hosted/keeperOutlook";
import { toneText } from "./keeperTone";

const COST = "var(--keeper-cost)";
const VALUE = "var(--keeper-value)";
const SURFACE = "hsl(var(--card))";
const INK = "hsl(var(--foreground))";
const AXIS_TEXT = { fontSize: 11, fontFamily: "Inter, system-ui, sans-serif", fill: "hsl(var(--muted-foreground))" };
const AXIS_TITLE = { fontSize: 11.5, fontWeight: 600, fontFamily: "Inter, system-ui, sans-serif", fill: "hsl(var(--muted-foreground))" };

/** The legend's keys mirror the marks: a circle, a square, the line. */
function Key({ kind }: { kind: "kept" | "not" | "line" }) {
  if (kind === "line") return <svg width="16" height="12" aria-hidden="true"><line x1="1" y1="11" x2="15" y2="1" stroke={INK} strokeWidth="1.5" /></svg>;
  return (
    <svg width="12" height="12" aria-hidden="true">
      {kind === "kept" ? <circle cx="6" cy="6" r="5" fill={VALUE} /> : <rect x="1" y="1" width="10" height="10" rx="2" fill={COST} />}
    </svg>
  );
}

/** The hover readout: his name, then each value with its name after it. */
function MapTip({ active, payload, valueHead }: { active?: boolean; payload?: { payload: DeskMapPoint }[]; valueHead: string }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2 text-[12px] shadow-md">
      <div className="mb-1 whitespace-nowrap font-semibold text-foreground">{p.name}</div>
      <div><b className="tabular-nums text-foreground">{p.costLabel}</b> <span className="text-muted-foreground">Keeper Cost</span></div>
      <div><b className="tabular-nums text-foreground">{p.valueLabel}</b> <span className="text-muted-foreground">{valueHead}</span></div>
      <div className={`font-semibold tabular-nums ${toneText(p.tone)}`}>{p.surplusLabel} <span className="font-normal text-muted-foreground">Keeper Surplus</span></div>
      <div className="mt-0.5 text-muted-foreground">{p.kept ? "Kept" : "Not kept"}</div>
    </div>
  );
}

export function KeeperDeskMap({ map, unit = "$", phone = false }: { map: DeskMap; unit?: string; phone?: boolean }) {
  const kept = map.points.filter((p) => p.kept);
  const rest = map.points.filter((p) => !p.kept);
  const money = (v: number) => `${v < 0 ? "-" : ""}${unit}${Math.abs(Math.round(v))}`;
  // A label sits on the side of its mark away from the plot's right edge, so it never runs off the chart (a phone's plot
  // is narrower, so its labels turn left sooner). On a phone each mark also carries a clear 44 px disc to tap.
  const flipAt = phone ? 0.45 : 0.6;
  const mark = (isKept: boolean) => function Mark(props: any) {
    const { cx, cy, payload } = props;
    if (cx == null || cy == null) return <g />;
    const p = payload as DeskMapPoint;
    const left = p.x > map.xMax * flipAt;
    return (
      <g>
        {phone && <circle cx={cx} cy={cy} r={22} fill="transparent" />}
        {isKept
          ? <circle cx={cx} cy={cy} r={6} fill={VALUE} stroke={SURFACE} strokeWidth={2} />
          : <rect x={cx - 6} y={cy - 6} width={12} height={12} rx={2} fill={COST} stroke={SURFACE} strokeWidth={2} />}
        {p.label && <text x={left ? cx - 10 : cx + 10} y={cy - 8} textAnchor={left ? "end" : "start"} fontSize={11.5} fontWeight={600} fontFamily="Inter, system-ui, sans-serif" fill={INK}>{p.label}</text>}
      </g>
    );
  };
  const [[x0, y0], [x1, y1]] = map.breakEven;
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="font-display text-[22px] leading-none text-secondary">Cost vs Value Map</span>
        <span className="flex flex-wrap gap-x-3.5 gap-y-1 text-[12px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><Key kind="kept" />Kept</span>
          <span className="inline-flex items-center gap-1.5"><Key kind="not" />Not Kept</span>
          <span className="inline-flex items-center gap-1.5"><Key kind="line" />Break-Even Line</span>
        </span>
      </div>
      <div role="img" aria-label={map.summary} className={`mt-2 ${phone ? "h-[260px]" : "h-[360px]"}`}>
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 14, right: 14, bottom: 22, left: 6 }}>
            <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeWidth={1} />
            <XAxis type="number" dataKey="x" domain={[0, map.xMax]} tick={AXIS_TEXT} tickLine={false} axisLine={{ stroke: "hsl(var(--border))" }} tickFormatter={money} allowDecimals={false}
              label={{ value: map.xLabel, position: "insideBottom", offset: -16, style: AXIS_TITLE }} />
            <YAxis type="number" dataKey="y" domain={[map.yMin, map.yMax]} tick={AXIS_TEXT} tickLine={false} axisLine={{ stroke: "hsl(var(--border))" }} tickFormatter={money} width={phone ? 40 : 48} allowDecimals={false}
              label={{ value: map.yLabel, angle: -90, position: "insideLeft", offset: phone ? 4 : 8, style: { ...AXIS_TITLE, textAnchor: "middle" } }} />
            <ReferenceLine segment={[{ x: x0, y: y0 }, { x: x1, y: y1 }]} stroke={INK} strokeWidth={1.5} ifOverflow="hidden" />
            <Tooltip content={(props) => <MapTip {...(props as any)} valueHead={map.yLabel} />} cursor={false} isAnimationActive={false} />
            <Scatter data={rest} shape={mark(false)} isAnimationActive={false} />
            <Scatter data={kept} shape={mark(true)} isAnimationActive={false} />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-1 text-[12px] leading-snug text-muted-foreground">
        {KEEPER_MAP_NOTE} {phone ? "Tap a mark for his values; the list below holds every one." : "Hover a mark for his values; the table beside it holds every one."}
      </div>
    </div>
  );
}
