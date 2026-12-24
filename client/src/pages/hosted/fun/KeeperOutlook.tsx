/**
 * The player card's Keeper Outlook tab: four tiles (this
 * season earned, next season's keeper cost with the raise, Frank's next season, the surplus), the Cost vs Value chart
 * for the next four seasons (Frank's value with his 25th to 75th percentile band, the keeper cost), and the table under
 * it. Every number and word comes from GET /keeper-outlook?player= (shared/hosted/keeperOutlook.ts); this file only
 * lays them out. The chart follows ProjectionConeChart's recharts conventions; its two colors are the --keeper-cost
 * and --keeper-value tokens (index.css, validated light and dark).
 */
import { useQuery } from "@tanstack/react-query";
import { ComposedChart, Area, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, LabelList } from "recharts";
import type { PlayerOutlookPayload, KeeperOutlookPayload, OutlookSeason, OutlookTile } from "@shared/hosted/keeperOutlook";
import { Loading, LoadError } from "./AppShell";
import { toneText } from "./keeperTone";

const COST = "var(--keeper-cost)";
const VALUE = "var(--keeper-value)";
const SURFACE = "hsl(var(--card))";
const AXIS_TEXT = { fontSize: 11, fontFamily: "Inter, system-ui, sans-serif", fill: "hsl(var(--muted-foreground))" };

export const keeperOutlookKey = (leagueId: string, playerId: string) => `/api/hosted/leagues/${leagueId}/keeper-outlook?player=${encodeURIComponent(playerId)}`;

function Tile({ t }: { t: OutlookTile }) {
  return (
    <div className="rounded-[10px] border border-border bg-card px-3.5 py-3">
      <div className="text-[12px] font-semibold text-muted-foreground">{t.label}</div>
      <div className={`mt-1.5 font-display text-[28px] leading-none sm:text-[32px] ${toneText(t.tone)}`}>{t.value}</div>
      <div className="mt-1 text-[12px] leading-snug text-muted-foreground">{t.sub}</div>
    </div>
  );
}

/** The legend's keys mirror the marks: a line with its dot or square, and the band as a wash. */
export function LegendKey({ kind }: { kind: "value" | "range" | "cost" }) {
  if (kind === "range") return <svg width="22" height="10" aria-hidden="true"><rect x="1" y="2" width="20" height="6" rx="2" fill={VALUE} fillOpacity={0.16} /></svg>;
  const color = kind === "value" ? VALUE : COST;
  return (
    <svg width="22" height="10" aria-hidden="true">
      <line x1="1" y1="5" x2="21" y2="5" stroke={color} strokeWidth="2" />
      {kind === "value" ? <circle cx="11" cy="5" r="3.5" fill={color} /> : <rect x="7.5" y="1.5" width="7" height="7" rx="1.5" fill={color} />}
    </svg>
  );
}

type Row = { season: string; value: number | null; band: [number, number] | null; cost: number | null; s: OutlookSeason };

/** The hover readout: every series at the season, values first and the series names after, keyed by short strokes. */
function ChartTooltip({ active, payload, priced }: { active?: boolean; payload?: { payload: Row }[]; priced: boolean }) {
  if (!active || !payload?.length) return null;
  const { s } = payload[0].payload;
  const line = (color: string, value: string, label: string) => (
    <div className="flex items-center gap-2"><span className="h-0.5 w-3 shrink-0 rounded" style={{ background: color }} /><b className="tabular-nums text-foreground">{value}</b><span className="text-muted-foreground">{label}</span></div>
  );
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2 text-[12px] shadow-md">
      <div className="mb-1 font-semibold text-foreground">{s.season}</div>
      {line(VALUE, s.valueLabel, "Proj $")}
      {s.rangeLabel !== "-" && <div className="pl-5"><span className="tabular-nums text-foreground">{s.rangeLabel}</span> <span className="text-muted-foreground">Likely Range</span></div>}
      {priced && line(COST, s.cost.amountLabel ? `${s.cost.label} (${s.cost.amountLabel})` : s.cost.label, "Keeper Cost")}
      {priced && <div className={`pl-5 font-semibold tabular-nums ${toneText(s.tone)}`}>{s.surplusLabel} <span className="font-normal text-muted-foreground">Keeper Surplus</span></div>}
    </div>
  );
}

/** A direct label at the first and last point only (label selectively), beside the mark. */
const endLabel = (rows: Row[], text: (s: OutlookSeason) => string, dy: number, every = false) => (props: any) => {
  const { x, y, index } = props;
  if (x == null || y == null || (!every && index !== 0 && index !== rows.length - 1)) return null;
  if (every) {
    // Above the higher of the season's two points and under the lower, so two close ones never write over each other.
    const { value, cost } = rows[index], isValue = dy < 0;
    const above = value == null || cost == null || value === cost ? isValue : isValue === value > cost;
    return <text x={x} y={y + (above ? -12 : 22)} textAnchor="middle" fontSize={13} fontWeight={600} fill="hsl(var(--foreground))">{text(rows[index].s)}</text>;
  }
  const last = index === rows.length - 1;
  return <text x={last ? x - 10 : x + 10} y={y + dy} textAnchor={last ? "end" : "start"} fontSize={12} fontWeight={600} fill="hsl(var(--foreground))">{text(rows[index].s)}</text>;
};

function CostSquare(props: any) {
  const { cx, cy, index } = props;
  if (cx == null || cy == null) return <g key={`c${index}`} />;
  return <rect key={`c${index}`} x={cx - 5} y={cy - 5} width={10} height={10} rx={2} fill={COST} stroke={SURFACE} strokeWidth={2} />;
}

/** `every`: a label on each point, not the ends alone (the desktop hosted card, Dec 24 2026). */
export function CostValueChart({ p, priced, every = false }: { p: PlayerOutlookPayload["player"]; priced: boolean; every?: boolean }) {
  const rows: Row[] = p.chart.map((c, i) => ({ season: String(c.season), value: c.value, band: c.band, cost: c.cost, s: p.seasons[i] }));
  return (
    <div role="img" aria-label={p.summary} className={every ? "h-[300px]" : "h-[220px] sm:h-[270px]"}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: every ? 26 : 14, right: 16, left: 0, bottom: 0 }} accessibilityLayer>
          <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeWidth={1} />
          <XAxis dataKey="season" tick={AXIS_TEXT} tickLine={false} axisLine={{ stroke: "hsl(var(--border))" }} tickMargin={6} height={24} padding={{ left: 24, right: 24 }} />
          <YAxis tick={AXIS_TEXT} tickLine={false} axisLine={false} width={44} tickMargin={4} tickFormatter={(v: number) => `${v < 0 ? "-" : ""}$${Math.abs(Math.round(v))}`} domain={[(min: number) => Math.min(0, Math.floor(min)), "auto"]} allowDecimals={false} />
          <Tooltip content={(props) => <ChartTooltip {...(props as any)} priced={priced} />} cursor={{ stroke: "hsl(var(--muted-foreground))", strokeWidth: 1 }} isAnimationActive={false} />
          <Area dataKey="band" stroke="none" fill={VALUE} fillOpacity={0.14} isAnimationActive={false} activeDot={false} />
          <Line dataKey="value" stroke={VALUE} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" connectNulls isAnimationActive={false}
            dot={{ r: 5, fill: VALUE, stroke: SURFACE, strokeWidth: 2 }} activeDot={{ r: 6, fill: VALUE, stroke: SURFACE, strokeWidth: 2 }}>
            <LabelList dataKey="value" content={endLabel(rows, (s) => s.valueLabel, -9, every)} />
          </Line>
          {priced && (
            <Line dataKey="cost" stroke={COST} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" connectNulls isAnimationActive={false} dot={CostSquare} activeDot={CostSquare}>
              <LabelList dataKey="cost" content={endLabel(rows, (s) => s.cost.amountLabel ?? s.cost.label, 18, every)} />
            </Line>
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** The Keeper Outlook tab's body for one rostered player. */
export function KeeperOutlookPanel({ leagueId, playerId }: { leagueId: string; playerId: string }) {
  const q = useQuery<KeeperOutlookPayload>({ queryKey: [keeperOutlookKey(leagueId, playerId)], staleTime: 5 * 60_000 });
  if (q.isLoading) return <Loading pad="px-0" />;
  if (q.error) return <LoadError pad="px-0" error={q.error} retry={() => q.refetch()} />;
  const d = q.data;
  if (!d || !d.available || !("player" in d)) return <div className="rounded-[10px] border border-border bg-card px-3.5 py-3 text-[13px] text-muted-foreground">No keeper outlook for him here. It shows for a player on a roster in a league that keeps players.</div>;
  const p = d.player;
  const priced = d.kind !== "values";
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{p.tiles.map((t) => <Tile key={t.key} t={t} />)}</div>
      <div className="rounded-[10px] border border-border bg-card px-3.5 py-3 sm:px-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
          <span className="font-display text-[22px] leading-none text-secondary">{priced ? "Cost vs Value, Next Four Seasons" : "Value, Next Four Seasons"}</span>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5"><LegendKey kind="value" />Proj $</span>
            <span className="inline-flex items-center gap-1.5"><LegendKey kind="range" />Likely Range</span>
            {priced && <span className="inline-flex items-center gap-1.5"><LegendKey kind="cost" />Keeper Cost</span>}
          </div>
        </div>
        <div className="mt-2"><CostValueChart p={p} priced={priced} /></div>
        <div className="mt-1 text-[12px] leading-snug text-muted-foreground">{p.hint}</div>
      </div>
      <div className="overflow-x-auto rounded-[10px] border border-border bg-card">
        <table className="w-full text-[12.5px] tabular-nums sm:text-[13px]">
          <thead>
            <tr className="bg-secondary text-[11.5px] font-semibold text-secondary-foreground sm:text-[12px]">
              <th className="px-3 py-2 text-left">Season</th>
              {priced && <th className="px-2 py-2 text-right sm:px-3">Keeper Cost</th>}
              <th className="px-2 py-2 text-right sm:px-3">Proj $</th>
              <th className="px-2 py-2 text-right sm:px-3">Likely Range</th>
              {priced && <th className="px-3 py-2 text-right">Keeper Surplus</th>}
            </tr>
          </thead>
          <tbody>
            {p.seasons.map((s, i) => (
              <tr key={s.season} className={`border-t border-border/60 ${i % 2 ? "bg-muted/30" : ""}`}>
                <td className="px-3 py-2 text-left">{s.season}</td>
                {priced && <td className="px-2 py-2 text-right sm:px-3">{s.cost.label}{s.cost.amountLabel && <span className="block text-[11px] text-muted-foreground">{s.cost.amountLabel}</span>}</td>}
                <td className="px-2 py-2 text-right sm:px-3">{s.valueLabel}</td>
                <td className="px-2 py-2 text-right text-muted-foreground sm:px-3">{s.rangeLabel}</td>
                {priced && <td className={`px-3 py-2 text-right font-bold ${toneText(s.tone)}`}>{s.surplusLabel}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
