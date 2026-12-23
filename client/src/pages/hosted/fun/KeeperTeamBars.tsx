/**
 * One bar a team across a money axis, the viewer's team in the series color and the rest behind it in gray: the drawing
 * Dynasty Power's season charts and the Keeper Market's Cap Room by Team share. The bars come ranked and labelled from
 * the server; the caller says the axis, the name beside each bar and what the hover readout reads.
 */
import type { ReactNode } from "react";
import { BarChart, Bar, Cell, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, LabelList } from "recharts";
import { KEEPER_COST, KEEPER_MUTED, CHART_INK, CHART_RULE, AXIS_TEXT, wrapTick, axisMoney } from "./keeperChartParts";

interface TeamBar { franchiseId: string; name: string; amount: number; label: string; mine: boolean }

export function KeeperTeamBars<B extends TeamBar>({ bars, summary, compact, rowH, labelW, right, domain, ticks, nameOf, tip, className, testId }: {
  bars: B[]; /** The chart in a sentence, for a screen reader. */ summary: string; compact: boolean; rowH: number; labelW: number; /** Room for the figure after the longest bar. */ right: number;
  domain: [number, number]; ticks: number[]; nameOf: (b: B) => string; /** The hover readout's line under the team's name. */ tip: (b: B) => ReactNode; className?: string; testId: string;
}) {
  const byId = new Map(bars.map((b) => [b.franchiseId, b]));
  const tick = wrapTick({ width: labelW - 10, anchor: "end", nameOf: (v) => { const b = byId.get(v); return b ? nameOf(b) : ""; }, mine: (v) => !!byId.get(v)?.mine, px: compact ? 11.5 : 12 });
  return (
    <div role="img" aria-label={summary} className={className} style={{ height: bars.length * rowH + 28 }} data-testid={testId}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={bars} layout="vertical" margin={{ top: 2, right, bottom: 2, left: 0 }} barCategoryGap={compact ? 9 : 7}>
          <CartesianGrid horizontal={false} stroke={CHART_RULE} strokeWidth={1} />
          <XAxis type="number" domain={domain} ticks={ticks} tickFormatter={axisMoney("$")} tick={AXIS_TEXT} tickLine={false} axisLine={false} />
          <YAxis type="category" dataKey="franchiseId" width={labelW} tick={tick} tickLine={false} axisLine={{ stroke: CHART_RULE }} interval={0} />
          <Tooltip content={(p) => <BarTip {...(p as any)} tip={tip} />} cursor={{ fill: "hsl(var(--muted) / 0.45)" }} isAnimationActive={false} />
          <Bar dataKey="amount" maxBarSize={18} radius={[0, 4, 4, 0]} isAnimationActive={false}>
            {bars.map((b) => <Cell key={b.franchiseId} fill={b.mine ? KEEPER_COST : KEEPER_MUTED} />)}
            <LabelList dataKey="label" position="right" offset={6} style={{ fontSize: 12, fontWeight: 600, fill: CHART_INK, fontFamily: "Inter, system-ui, sans-serif" }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** The hover readout on a team's bar: the team, then its figure with what it is. */
function BarTip<B extends TeamBar>({ active, payload, tip }: { active?: boolean; payload?: { payload: B }[]; tip: (b: B) => ReactNode }) {
  if (!active || !payload?.length) return null;
  const b = payload[0].payload;
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2 text-[12px] shadow-md">
      <div className="mb-0.5 font-semibold text-foreground">{b.name}</div>
      {tip(b)}
    </div>
  );
}
