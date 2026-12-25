/**
 * The trade report: what each
 * side's players earned in the league's auction dollars every season since the
 * trade, in two modes. Wherever They Played follows the players wherever they
 * went; While on Their Roster counts only their time on the team that got
 * them, plus what came back when it traded them on.
 *
 * Sections: Value Counted (the mode switch); the deal as the same trade card
 * the League History list shows, each asset in its side's color; Running Total
 * (day by day inside each season, flat offseasons, dashed marks at later
 * trades of these players, which are listed under it); Season by Season
 * (stacked by player); Who Held Them, and When; the trade tree; The Numbers (a
 * table on the desktop, a list on the phone). Plain SVG like the rest of the
 * league pages, drawn at the phone's own width there. Opens at
 * ?report=<trade id> inside the league.
 */
import { useMemo, useState, type ReactNode, type TouchEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { buildingQuery, showLoadError } from "./buildingQuery";
import { LoadError } from "./AppShell";
import { CardRowsSkeleton } from "./Skeletons";
import { MoveCard, teamLooks } from "./MoveCard";
import { Box } from "./historyParts";
import { Card, CardHead } from "./DesktopShell";
import { FRAME_TH, FrameBand, InfoPop, LeagueFrameProvider } from "./leagueFrame";
import { AccuracyTag, ValueCounted, VALUE_MODE_LABEL, useReportMode, useReportPicks } from "./tradeReportNav";
import { TradeReportHead, useTradeList } from "./TradeReportHead";
import { fmtTradeDate, teamThenNow, tradeMove, type TradeAsset } from "./tradeMove";
import { activeLineText, earnedThrough, isoMs, runningTotal, sideWithoutPicks, tradeLines, tradeStanding, tradeTreeShown, tradeWinner, type Mode, type Segment, type TradeLine } from "@shared/hosted/tradeHistoryWalk";
import { andList } from "@shared/words";
import { fmtDollarTenths, fmtMoney } from "./numbers";
import { PlayerName } from "./PlayerCard";
import { Dash } from "@/components/leagues/look/kit";
import { ChartReadout, barPath, labelGutter, useMeasure } from "@/components/player/shared";
import { textMeasurer } from "@/lib/textWidth";

// ── Types (server/hosted/tradeHistory.ts tradeReport) ───────────────────────

interface Row { id: string; kind: "player" | "pick" | "return"; label: string; asset: string; ref: string | null; bySeason: Record<string, number>; total: number; segments: Segment[]; unpriced?: number[]; inferred?: boolean; note?: string | null; flippedOn?: string; lines?: Record<string, { line: Record<string, number>; days: number; side: "H" | "P" }> }
interface SideValue { owner: string; total: number; bySeason: Record<string, number>; rows: Row[] }
interface TreeNode { at: string; text: string; amount: number | null; children: TreeNode[]; kind: string }
interface Side {
  id: string; name: string; nameThen: string | null; franchiseId: string | null; logoUrl?: string | null;
  players: { ref: string; name: string; playerId: string | null }[];
  picks: { pick?: string; status?: string; round: number; year: number | null; originalName: string | null; player: { ref?: string; name: string | null; playerId: string | null; inferred: boolean } | null; note: string | null }[];
  other: { kind: string; amount: number | null }[];
  /** What the side got, as the League History card shows it. */
  assets?: TradeAsset[];
}
interface Report {
  building?: boolean; refreshing?: boolean; message?: string;
  id: string; date: string; at: string; season: number; today: string; source: "import" | "native";
  league: { id: string; name: string };
  pricing?: { teams: number; categories: number; points: boolean };
  isCommissioner?: boolean;
  pricingBySeason?: Record<string, { teams: number; categories: number; points: boolean; own: boolean }>;
  accuracy?: { kind: "exact" | "estimated"; reasons: string[] };
  teamLog?: Record<string, { source: "yahoo" | "native"; verified: boolean; matched: string | null }>;
  sides: Side[]; owners: Record<string, { name: string }>;
  budgetText: string; seasons: number[]; windows: Record<string, { start: string; end: string }>;
  total: SideValue[]; team: SideValue[];
  trees: Record<string, { asset: string; label: string; node: TreeNode }[]>;
  markers: { at: string; label: string; tradeId: string }[];
  early: { weeks: number; text: string; pace: Record<Mode, Record<string, number | null>> } | null;
  /** Each side's received, sent and net, per mode (server tradeNets). */
  nets: Record<Mode, TradeLine[]>;
  holders: { ref: string; name: string; stints: { owner: string; ownerName: string; from: string; to: string | null; out: string | null; gap: string | null }[] }[];
}

// ── Formatting and colors ───────────────────────────────────────────────────

const DAY = 86_400_000;
const ms = isoMs;
const mon = (iso: string) => new Date(ms(iso)).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
const dayText = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const fmtDate = fmtTradeDate;
/** Side A in the trade blue (the ledger's), side B in orange. Green and red mean a gain and a loss on these pages, so no
 *  side wears them. The light theme's orange and teal are deep enough to
 *  read at 4.5:1 as text on the page.
 */
const SIDE_CLASS = ["text-[#2F6BBF] dark:text-[#7FA8E6]", "text-[#A85F0C] dark:text-[#F0A450]", "text-[#7B4BA8] dark:text-[#B592DA]", "text-[#17798F] dark:text-[#5CC3D8]"];
/** The desktop's sides: the league's green, then navy, then the phone's purple and teal. */
const DESK_SIDE = ["text-primary", "text-[#1C3155] dark:text-[#9DB4DE]", SIDE_CLASS[2], SIDE_CLASS[3]];
const sideCls = (i: number, compact: boolean) => (compact ? SIDE_CLASS : DESK_SIDE)[i % SIDE_CLASS.length];
/** A player's color is his side's, in shades. */
const SHADES = [1, 0.55, 0.28, 0.78];
interface Swatch { side: number; opacity: number }
/** Teams outside the trade in Who Held Them: none of them a side's hue or the gain and loss green and red, each with a
 *  dark theme value, and each carrying its bar label at 4.5:1 in both themes. Past the fifth team the colors repeat;
 *  the legend under the chart names every bar, and a bar too short for its name still names it on hover. */
const OTHER = ["text-[#8A6D1F] dark:text-[#D1B25A]", "text-[#B83280] dark:text-[#E57AB8]", "text-[#5B6B82] dark:text-[#9AABC2]", "text-[#6B4F2A] dark:text-[#B8956A]", "text-[#474747] dark:text-[#B8B8B8]"];
const AXIS = "hsl(var(--muted-foreground))";
const GRID = "hsl(var(--border))";
const BAND = "hsl(var(--muted))";
/** Chart text: Inter 10px on the phone, as the site's other charts draw their axes, and 11px on the desktop. */
const chartFs = (compact: boolean) => (compact ? 10 : 11);
/** The most seasons The Numbers fits in the desktop's side rail; a longer report's table runs under the charts instead. */
const RAIL_SEASONS = 2;
const shortName = (n: string) => { const w = n.replace(/\s+(Jr\.?|Sr\.?|II|III|IV)$/i, "").replace(/\s*\((Pitcher|Batter)\)$/i, "").trim().split(/\s+/); return w.length > 1 ? w.slice(1).join(" ") : n; };
/** An asset's color key: a player and a pick keep theirs in both modes; what came back for a player has its own. */
const swatchKey = (row: Row) => (row.kind === "return" ? row.id : row.asset);

function seasonLabel(y: number, r: Report, long: boolean): string {
  const w = r.windows[String(y)];
  if (y === r.season && w && r.at.slice(0, 10) > w.start) return long ? `${y} (Since ${mon(r.at)})` : `'${String(y).slice(2)} (${mon(r.at)})`;
  if (w && w.end === r.today) return long ? `${y} (To Date)` : `'${String(y).slice(2)} (To Date)`;
  return long ? String(y) : `'${String(y).slice(2)}`;
}

// ── Pieces ──────────────────────────────────────────────────────────────────

/** A section's body inside the shared history card: the card's own edge padding. */
function Body({ compact, children, className = "" }: { compact: boolean; children: ReactNode; className?: string }) {
  return <div className={`${compact ? "px-4" : "px-6"} py-3 ${className}`}>{children}</div>;
}

/** A player's swatch: his side's color at his shade; an inferred player (a pick read from the draft order) is outlined. */
function Dot({ sw, compact, inferred = false }: { sw: Swatch; compact: boolean; inferred?: boolean }) {
  return (
    <span className={`relative inline-block h-2.5 w-2.5 shrink-0 ${sideCls(sw.side, compact)}`} aria-hidden="true">
      <span className={`absolute inset-0 rounded-sm ${inferred ? "border-[1.5px] border-dashed border-current" : "bg-current"}`} style={inferred ? undefined : { opacity: sw.opacity }} />
    </span>
  );
}

/** A section of the report: League History's own card on the phone, the page's framed card on the desktop, where `sub`
 *  sits behind the title's "i". */
function Section({ compact, title, sub, children }: { compact: boolean; title: string; sub?: ReactNode; children: ReactNode }) {
  if (compact) return <Box compact title={title} sub={sub}>{children}</Box>;
  return <Card><CardHead title={title} info={sub ? <p>{sub}</p> : undefined} />{children}</Card>;
}

/** Labels at the ends of lines, pushed apart to `gap` so two close totals never print over each other, inside top..bottom. */
export function spreadLabels(ys: number[], gap: number, top: number, bottom: number): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y || a.i - b.i);
  order.forEach((o, k) => { o.y = Math.max(o.y, k ? order[k - 1].y + gap : top); });
  for (let k = order.length - 1; k >= 0; k--) order[k].y = Math.min(order[k].y, k === order.length - 1 ? bottom : order[k + 1].y - gap);
  const out = [...ys];
  order.forEach((o) => { out[o.i] = o.y; });
  return out;
}

/** The first of each month inside a chart that covers less than a year, left out where it would touch the dates at the ends. */
function monthMarks(t0: number, t1: number, x: (t: number) => number, room: number): { t: number; label: string }[] {
  const out: { t: number; label: string }[] = [];
  const d = new Date(t0);
  for (let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); t < t1; ) {
    const last = out.length ? x(out[out.length - 1].t) : x(t0);
    if (x(t) - last >= room && x(t1) - x(t) >= room) out.push({ t, label: dayText(t) });
    const m = new Date(t); t = Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1);
  }
  return out;
}

/** A chart legend under its chart, as the site's other charts draw theirs. */
const LEGEND = "mt-1.5 flex flex-wrap gap-x-3.5 gap-y-1 text-[11px] text-muted-foreground";

/** The charts' drawing sizes. W is only the first guess: ChartBox draws at the box's measured width, so text keeps its
 *  real size from a phone to a tablet to the desktop, and nothing scrolls sideways. */
const chartSize = (compact: boolean) => (compact ? { W: 360, H: 230 } : { W: 940, H: 300 });

/** A chart drawn at its box's own width. Before the box is measured, and in tests, it draws at chartSize's width.
 */
function ChartBox({ compact, children }: { compact: boolean; children: (W: number) => ReactNode }) {
  const [ref, w] = useMeasure();
  return <div ref={ref}>{children(w >= 240 ? Math.round(w) : chartSize(compact).W)}</div>;
}
/** A name on a Who Held Them bar: white on the light theme's deep colors, the page's dark on the dark theme's light
 *  ones, so it reads at AA either way. */
const BAR_TEXT = "fill-white dark:fill-background";
/** Room over the tallest value, so a bar or a line end never touches the top line. */
const HEADROOM = 1.08;
/** A trade too early to call has a few dollars to draw, so its running total is shorter. */
const runningHeight = (compact: boolean, early: boolean) => (early ? (compact ? 170 : 190) : chartSize(compact).H);
/** Where a pointer or a finger sits on a chart, in the chart's own units. */
const pointerX = (clientX: number, el: SVGSVGElement, W: number) => { const b = el.getBoundingClientRect(); return ((clientX - b.left) * W) / (b.width || W); };

/** A chart that reads the pointer or one finger across it (`at`), its text at real size. */
function PointerSvg({ W, H, label, at, leave, children }: { W: number; H: number; label: string; at: (clientX: number, el: SVGSVGElement) => void; leave: () => void; children: ReactNode }) {
  const touch = (e: TouchEvent<SVGSVGElement>) => e.touches.length === 1 && at(e.touches[0].clientX, e.currentTarget);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full touch-pan-y overflow-visible tabular-nums" role="img" aria-label={label}
      onMouseMove={(e) => at(e.clientX, e.currentTarget)} onMouseLeave={leave} onTouchStart={touch} onTouchMove={touch} onTouchEnd={leave}>
      {children}
    </svg>
  );
}

/** The dollar lines across a chart, zero the strongest, each named in the left gutter. */
function DollarLines({ ticks, y, left, right, fs }: { ticks: number[]; y: (v: number) => number; left: number; right: number; fs: number }) {
  return <>{ticks.map((v) => <g key={v}><line x1={left} x2={right} y1={y(v)} y2={y(v)} stroke={v === 0 ? AXIS : GRID} strokeOpacity={v === 0 ? 0.5 : 1} /><text x={left - 6} y={y(v) + 3.5} textAnchor="end" fontSize={fs} fill={AXIS}>{fmtMoney(v)}</text></g>)}</>;
}

/** Later trades' labels in a band over the plot, in up to two rows, so a label never crosses a line (as TimeChart lays
 *  out its markers). A third crowded label is left off: Later Trades under the chart names every one. */
function markerRows(xs: { label: string; xm: number }[], flipAt: number, fs: number): (number | null)[] {
  const rows: [number, number][][] = [[], []];
  return xs.map(({ label, xm }) => {
    const w = label.length * fs * 0.56;
    const span: [number, number] = xm > flipAt ? [xm - 4 - w, xm - 4] : [xm + 4, xm + 4 + w];
    const row = rows.findIndex((taken) => taken.every(([a, b]) => span[1] + 8 <= a || span[0] >= b + 8));
    if (row < 0) return null;
    rows[row].push(span);
    return row;
  });
}

function RunningChart({ r, sides, names, compact, W }: { r: Report; sides: SideValue[]; names: string[]; compact: boolean; W: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const H = runningHeight(compact, !!r.early), fs = chartFs(compact);
  // The desktop names each line at its end, in a right margin as wide as the longest name.
  const endText = sides.map((s, i) => `${names[i]} ${fmtDollarTenths(s.total)}`);
  const endKey = compact ? "" : endText.join("\n");
  const endW = useMemo(() => { const m = textMeasurer(); return Math.ceil(Math.max(...endKey.split("\n").map((t) => m(t, "700", 12)))) + 18; }, [endKey]);
  const R = compact ? 16 : endW, B = 24;
  const t0 = ms(r.at), t1 = ms(r.today) + DAY;
  const segs = sides.map((s) => s.rows.flatMap((row) => row.segments));
  const series = segs.map((sg) => runningTotal(sg, t0, t1));
  const vals = series.flatMap((p) => p.map((q) => q[1]));
  const unit = compact ? 10 : 5;
  const step = Math.max(unit, Math.ceil(Math.max(2 * unit, ...vals.map(Math.abs)) / 5 / unit) * unit);
  const ymax = Math.max(step, Math.ceil((Math.max(0, ...vals) * HEADROOM) / step) * step), ymin = Math.min(0, Math.floor(Math.min(0, ...vals) / step) * step);
  const ticks: number[] = []; for (let v = ymin; v <= ymax + 1e-9; v += step) ticks.push(v);
  const L = labelGutter(ticks.map((v) => fmtMoney(v)), compact);
  // A trade made today still gets a day's width, so the crosshair and the line share one scale.
  const span = Math.max(DAY, t1 - t0);
  const x = (t: number) => L + ((t - t0) / span) * (W - L - R);
  // The phone draws the dashed lines alone and lists the trades under the chart.
  const marks = r.markers.filter((m) => ms(m.at) > t0 && ms(m.at) < t1).map((m) => ({ ...m, xm: x(ms(m.at)) }));
  const flipAt = L + (W - L - R) * 0.7;
  const rows = compact ? marks.map(() => null) : markerRows(marks, flipAt, fs);
  const band = 14 * (rows.some((k) => k === 1) ? 2 : rows.some((k) => k === 0) ? 1 : 0);
  const T = 14 + band;
  const y = (v: number) => T + (1 - (v - ymin) / (ymax - ymin || 1)) * (H - T - B);
  const years = r.seasons.filter((yr) => r.windows[String(yr)]);
  const path = (p: [number, number][]) => p.map((q, i) => `${i ? "L" : "M"}${x(q[0]).toFixed(1)} ${y(q[1]).toFixed(1)}`).join(" ");
  const endY = spreadLabels(series.map((p) => (p.length ? y(p[p.length - 1][1]) : y(0))), 16, T + 4, H - B);
  // Under a year, dates name the axis; past that, each season's band carries its year.
  const short = !compact && span < 330 * DAY;
  const at = (clientX: number, el: SVGSVGElement) => setHover(Math.min(t1, t0 + Math.min(1, Math.max(0, (pointerX(clientX, el, W) - L) / (W - L - R))) * span));
  const read = hover == null ? [] : segs.map((sg) => earnedThrough(sg, hover));
  return (
    <>
      <PointerSvg W={W} H={H} label="Running total of dollars earned by each side since the trade" at={at} leave={() => setHover(null)}>
        {years.map((yr) => {
          const w = r.windows[String(yr)];
          const a = Math.max(t0, ms(w.start)), b = Math.min(t1, ms(w.end) + DAY);
          if (b <= a) return null;
          return <g key={yr}><rect x={x(a)} y={T} width={Math.max(1, x(b) - x(a))} height={H - T - B} fill={BAND} opacity={compact ? 0.7 : 0.45} />{!short && <text x={(x(a) + x(b)) / 2} y={H - 8} textAnchor="middle" fontSize={fs} fill={AXIS}>{seasonLabel(yr, r, false)}</text>}</g>;
        })}
        {short && [{ t: t0, label: dayText(t0) }, ...monthMarks(t0, t1, x, 64), { t: t1, label: dayText(ms(r.today)) }].map((d, i, all) => <text key={d.t} x={x(d.t)} y={H - 8} textAnchor={i === 0 ? "start" : i === all.length - 1 ? "end" : "middle"} fontSize={fs} fill={AXIS}>{d.label}</text>)}
        <DollarLines ticks={ticks} y={y} left={L} right={W - R} fs={fs} />
        {marks.map((m, i) => {
          const row = rows[i], end = m.xm > flipAt;
          return <g key={m.tradeId}><line x1={m.xm} x2={m.xm} y1={T - band} y2={H - B} stroke={AXIS} strokeDasharray="3 3" />{row != null && <text x={end ? m.xm - 4 : m.xm + 4} y={T - band + 10 + row * 14} textAnchor={end ? "end" : "start"} fontSize={fs} fontWeight={700} fill={AXIS}>{m.label}</text>}</g>;
        })}
        {series.map((p, i) => <g key={i} className={sideCls(i, compact)}><path d={path(p)} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />{p.length > 0 && <circle cx={x(p[p.length - 1][0])} cy={y(p[p.length - 1][1])} r={4} fill="currentColor" stroke="hsl(var(--background))" strokeWidth={1.5} />}{!compact && <text x={W - R + 11} y={endY[i] + 4} fontSize={12} fontWeight={700} fill="currentColor">{endText[i]}</text>}</g>)}
        {hover != null && (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="hsl(var(--foreground))" strokeOpacity={0.2} />
            {read.map((v, i) => <circle key={i} className={sideCls(i, compact)} cx={x(hover)} cy={y(v)} r={3.5} fill="currentColor" stroke="hsl(var(--background))" strokeWidth={1.5} />)}
          </g>
        )}
      </PointerSvg>
      <ChartReadout head={hover == null ? null : fmtDate(new Date(Math.min(hover, ms(r.today))).toISOString().slice(0, 10))}
        items={read.map((v, i) => ({ key: sides[i].owner, className: sideCls(i, compact), label: names[i], value: fmtDollarTenths(v) }))} />
    </>
  );
}

function BarsChart({ r, seasons, sides, names, swatchOf, labelOf, compact, W }: { r: Report; seasons: number[]; sides: SideValue[]; names: string[]; swatchOf: (row: Row) => Swatch; labelOf: (row: Row) => string; compact: boolean; W: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const { H } = chartSize(compact), fs = chartFs(compact);
  const R = 10, T = 18, B = 24;
  const stacks = sides.map((s) => seasons.map((yr) => {
    let pos = 0, neg = 0;
    const segs: { row: Row; a: number; b: number; v: number }[] = [];
    for (const row of s.rows) { const v = Number(row.bySeason[String(yr)] ?? 0); if (!v) continue; if (v > 0) { segs.push({ row, a: pos, b: pos + v, v }); pos += v; } else { segs.push({ row, a: neg + v, b: neg, v }); neg += v; } }
    return segs;
  }));
  const ends = stacks.flat(2).map((sg) => [sg.a, sg.b]).flat();
  const top = Math.max(10, ...ends) * HEADROOM, bottom = Math.min(0, ...ends);
  const step = Math.max(5, Math.ceil((top - bottom) / 5 / 5) * 5);
  const max = Math.ceil(top / step) * step, min = Math.floor(bottom / step) * step;
  const y = (v: number) => T + (1 - (v - min) / (max - min || 1)) * (H - T - B);
  const ticks: number[] = []; for (let v = min; v <= max + 1e-9; v += step) ticks.push(v);
  const L = labelGutter(ticks.map((v) => fmtMoney(v)), compact);
  const n = Math.max(1, seasons.length), gw = (W - L - R) / n, bw = Math.min(40, (gw * 0.8 - 4 * (sides.length - 1)) / Math.max(1, sides.length));
  const at = (clientX: number, el: SVGSVGElement) => { const i = Math.floor((pointerX(clientX, el, W) - L) / gw); setHover(i >= 0 && i < seasons.length ? i : null); };
  const yr = hover == null ? null : seasons[hover];
  return (
    <>
      <PointerSvg W={W} H={H} label="Dollars by season and player for each side" at={at} leave={() => setHover(null)}>
        {hover != null && <rect x={L + gw * hover} y={T} width={gw} height={H - T - B} fill="hsl(var(--foreground))" opacity={0.04} pointerEvents="none" />}
        <DollarLines ticks={ticks} y={y} left={L} right={W - R} fs={fs} />
        {seasons.map((season, i) => {
          const cx = L + gw * i + gw / 2;
          const x0 = cx - (bw * sides.length + 4 * (sides.length - 1)) / 2;
          return (
            <g key={season}>
              {stacks.map((col, si) => {
                const segs = col[i];
                const lastUp = segs.reduce((k, sg, j) => (sg.v > 0 ? j : k), -1);
                const up = segs.reduce((n, sg) => n + Math.max(0, sg.v), 0);
                // The side's season total over its bar, in red when it lost money that season; left off a bar too narrow for it.
                const total = Number(sides[si].bySeason[String(season)] ?? 0);
                const text = fmtDollarTenths(total);
                const showTotal = Math.abs(total) >= 0.05 && bw >= 28 && text.length * fs * 0.6 <= bw + 6;
                const bx = x0 + si * (bw + 4);
                return (
                  <g key={si} className={sideCls(si, compact)}>
                    {segs.map((sg, k) => {
                      const top = y(Math.max(sg.a, sg.b)), h = Math.max(0.5, Math.abs(y(sg.a) - y(sg.b)));
                      const sw = swatchOf(sg.row);
                      // Segments of one bar part on a thin line of the card's color; an inferred player is a dashed outline.
                      const look = { fill: "currentColor", fillOpacity: sg.row.inferred ? 0.12 : sw.opacity, stroke: sg.row.inferred ? "currentColor" : "hsl(var(--background))", strokeWidth: sg.row.inferred ? 1.5 : 1, strokeDasharray: sg.row.inferred ? "3 2" : undefined };
                      const title = <title>{`${labelOf(sg.row)} ${season}: ${fmtDollarTenths(sg.v)}${sg.row.inferred ? " (best guess)" : ""}`}</title>;
                      return k === lastUp
                        ? <path key={k} d={barPath(bx, top, bw, h, 3)} {...look}>{title}</path>
                        : <rect key={k} x={bx} y={top} width={bw} height={h} {...look}>{title}</rect>;
                    })}
                    {showTotal && <text x={bx + bw / 2} y={y(up) - 4} textAnchor="middle" fontSize={fs} fontWeight={700} fill={total < 0 ? "hsl(var(--destructive))" : "hsl(var(--foreground))"}>{text}</text>}
                  </g>
                );
              })}
              <text x={cx} y={H - 8} textAnchor="middle" fontSize={fs} fill={AXIS}>{seasonLabel(season, r, false)}</text>
            </g>
          );
        })}
      </PointerSvg>
      <ChartReadout head={yr == null ? null : seasonLabel(yr, r, true)}
        items={yr == null ? [] : sides.map((s, i) => ({ key: s.owner, className: sideCls(i, compact), label: names[i], value: fmtDollarTenths(Number(s.bySeason[String(yr)] ?? 0)) }))} />
    </>
  );
}

/** `counts` (While on Their Roster): whether a stint counts for the team that traded for him; the rest draw faded.
 *  `labelOf` names a team as the deal did, so a side's bar matches the charts above. */
function HoldersChart({ r, rows, sideOwners, clsOf, labelOf, counts, compact, W }: { r: Report; rows: Report["holders"]; sideOwners: string[]; clsOf: (owner: string) => string; labelOf: (owner: string, ownerName: string) => string; counts?: (ref: string, stint: number) => boolean; compact: boolean; W: number }) {
  // One rule for every row: the last name on the phone, the full name on the desktop, in a gutter sized to the longest.
  const nameOf = (h: Report["holders"][number]) => (compact ? shortName(h.name) : h.name);
  const fs = chartFs(compact), barFs = compact ? fs : 12, nameFs = compact ? 11 : 13;
  const L = Math.min(W * 0.4, Math.max(compact ? 72 : 96, Math.max(0, ...rows.map((h) => nameOf(h).length)) * (compact ? 6.4 : 7.4) + 12));
  const R = compact ? 16 : 0, T = compact ? 10 : 4, rowH = compact ? 30 : 40, barH = compact ? 20 : 30;
  const t0 = ms(r.at), t1 = ms(r.today) + DAY;
  const x = (t: number) => L + ((Math.min(t1, Math.max(t0, t)) - t0) / Math.max(DAY, t1 - t0)) * (W - L - R);
  const years: number[] = []; for (let yr = new Date(t0).getUTCFullYear() + 1; yr <= new Date(t1).getUTCFullYear(); yr++) years.push(yr);
  const H = T + rows.length * rowH + 22;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full overflow-visible tabular-nums" role="img" aria-label="Timeline of which team rostered each player">
      {years.map((yr) => { const xx = x(Date.UTC(yr, 0, 1)); if (!compact && (xx - L < 60 || W - xx < 130)) return <line key={yr} x1={xx} x2={xx} y1={T} y2={T + rows.length * rowH} stroke={GRID} />; return <g key={yr}><line x1={xx} x2={xx} y1={T} y2={T + rows.length * rowH} stroke={GRID} /><text x={xx + 3} y={T + rows.length * rowH + 14} fontSize={fs} fill={AXIS}>{yr}</text></g>; })}
      {!compact && <><text x={L} y={T + rows.length * rowH + 14} fontSize={fs} fill={AXIS}>{dayText(t0)}{years.length ? `, ${new Date(t0).getUTCFullYear()}` : ""}</text><text x={W} y={T + rows.length * rowH + 14} textAnchor="end" fontSize={fs} fill={AXIS}>Today, {dayText(ms(r.today))}</text></>}
      {compact && years.length === 0 && <text x={L} y={T + rows.length * rowH + 14} fontSize={fs} fill={AXIS}>{fmtDate(r.at)} to today</text>}
      {rows.map((h, i) => {
        const yy = T + i * rowH;
        return (
          <g key={h.ref}>
            <text x={0} y={yy + (compact ? 20 : 25)} fontSize={nameFs} fontWeight={600} fill={`hsl(var(--${compact ? "foreground" : "primary"}))`}><title>{h.name}</title>{nameOf(h)}</text>
            {h.stints.map((s, j) => {
              const a = x(ms(s.from)), b = x(s.to ? ms(s.to) : t1);
              const si = sideOwners.indexOf(s.owner);
              const label = labelOf(s.owner, s.ownerName);
              const traded = j > 0 && h.stints[j - 1].out === "trade" && Math.abs(ms(h.stints[j - 1].to ?? s.from) - ms(s.from)) < 2 * DAY;
              // A team's name rides on its bar only where it fits whole; the legend under the chart names every bar.
              const fits = label.length * barFs * 0.56 <= b - a - 12;
              // While on Their Roster: time that does not count for the team that traded for him draws faded.
              const faded = !!counts && !counts(h.ref, j);
              return (
                <g key={j} className={si >= 0 ? sideCls(si, compact) : clsOf(s.owner)}>
                  <rect x={a} y={yy + 6} width={Math.max(2, b - a)} height={barH} rx={4} fill="currentColor" opacity={faded ? 0.28 : 1}><title>{`${label}: ${fmtDate(s.from)} to ${s.to ? fmtDate(s.to) : "today"}${s.gap ? ` (${s.gap})` : ""}${faded ? ", not counted in While on Their Roster" : ""}`}</title></rect>
                  {fits && <text x={a + (compact ? 6 : 10)} y={yy + (compact ? 19.5 : 25)} fontSize={barFs} fontWeight={600} className={faded ? "fill-foreground" : BAR_TEXT}>{label}</text>}
                  {traded && <rect x={a - 5} y={yy + 1 + barH / 2} width={10} height={10} transform={`rotate(45 ${a} ${yy + 6 + barH / 2})`} fill="hsl(var(--foreground))" />}
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

function Tree({ node, depth = 0 }: { node: TreeNode; depth?: number }) {
  const [open, setOpen] = useState(depth < 3);
  const kids = node.children ?? [];
  return (
    <div className={depth ? "ml-1.5 border-l-2 border-border pl-3" : ""}>
      <div className="flex items-baseline justify-between gap-3 border-t border-border/70 py-1.5 first:border-t-0">
        <div className="min-w-0">
          <div className="text-[11px] font-bold text-muted-foreground">{node.kind === "return" ? "Came Back" : fmtDate(node.at)}</div>
          <div className="text-[13px] leading-snug">{node.kind === "return" ? node.text.replace(/^Came back: /, "") : node.text}</div>
        </div>
        <span className="shrink-0 text-[13px] font-bold tabular-nums">{node.amount != null ? fmtDollarTenths(node.amount) : ""}</span>
      </div>
      {kids.length > 0 && (open
        ? kids.map((c, i) => <Tree key={i} node={c} depth={depth + 1} />)
        : <button type="button" onClick={() => setOpen(true)} className="ml-1.5 flex items-center border-l-2 border-border pl-3 text-left text-[12px] font-semibold text-primary hover:underline">Show the Rest of the Chain</button>)}
    </div>
  );
}

// ── The page ────────────────────────────────────────────────────────────────

export function TradeReport({ leagueId, tradeId, compact = false, onOpenTrade }: { leagueId: string; tradeId: string; compact?: boolean; onOpenTrade?: (id: string, mode?: Mode) => void }) {
  const key = `/api/hosted/leagues/${leagueId}/trade-history/${encodeURIComponent(tradeId)}`;
  const q = useQuery<Report>({ queryKey: [key], ...buildingQuery });
  // The mode lives in the address (?mode=), so the report opens on the list's view and a shared link keeps it.
  const [mode, setMode] = useReportMode();
  // Opened from a League History list that leaves draft picks out, the report leaves them out too.
  const [noPicks, setNoPicks] = useReportPicks();
  // The desktop head picks among the league's trades, and that read carries each player's positions and club.
  const list = useTradeList(leagueId, !compact);
  const r = q.data;
  const pad = compact ? "px-4" : "px-0";
  // Each side's assets in its own color, shaded in the order the deal lists them, the same shade in both modes.
  const swatches = useMemo(() => {
    const m = new Map<string, Swatch>();
    if (!r || r.building) return m;
    r.sides.forEach((side, si) => {
      let k = 0;
      for (const sv of [r.team, r.total]) for (const row of sv.find((x) => x.owner === side.id)?.rows ?? []) {
        const id = swatchKey(row);
        if (!m.has(id)) m.set(id, { side: si, opacity: SHADES[k++ % SHADES.length] });
      }
    });
    return m;
  }, [r]);
  if (q.isLoading) return <div className={pad}><CardRowsSkeleton pad="px-0" rows={6} rowH={64} label="Loading the trade report" /></div>;
  if (showLoadError(q)) return <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />;
  if (!r) return null;
  if (r.building) return (
    <div className={`${pad} py-6`}>
      <div className="font-display text-[22px] leading-none">Working on It</div>
      <p className="mt-1 max-w-prose text-[13px] text-muted-foreground">{r.message ?? "Pricing the league's history."} This page fills in by itself.</p>
      <div className="mt-3"><CardRowsSkeleton pad="px-0" rows={4} rowH={48} label="Building" /></div>
    </div>
  );
  const sides = (mode === "total" ? r.total : r.team).map((s) => (noPicks ? sideWithoutPicks(s) : s));
  const sideOwners = r.sides.map((s) => s.id);
  const ordered = sideOwners.map((o) => sides.find((s) => s.owner === o)).filter(Boolean) as SideValue[];
  const sideIdx = (o: string) => Math.max(0, sideOwners.indexOf(o));
  const nameOf = (o: string) => r.sides.find((s) => s.id === o)?.nameThen ?? r.owners[o]?.name ?? "A team";
  const swatchOf = (row: Row): Swatch => swatches.get(swatchKey(row)) ?? { side: sideIdx(ordered.find((s) => s.rows.includes(row))?.owner ?? ""), opacity: 1 };
  const assets = new Map(r.sides.flatMap((s) => (s.assets ?? []).map((a) => [a.key, a] as const)));
  /** The pick whose own draft speaks for a row: a pick row, unless the side traded it away before its draft (then the
   *  row is what came back for it, whatever the draft holds). */
  const ownPick = (row: Row) => (row.kind === "pick" && !row.flippedOn ? assets.get(row.asset) : undefined);
  /** A pick still to be drafted counts nothing yet: it stays out of the charts' keys and reads Pending. */
  const pendingPick = (row: Row) => ownPick(row)?.status === "pending";
  /** A pick named as the League History card names it: "2024 Round 1 Pick: Junior Caminero". */
  const rowLabel = (row: Row) => {
    const a = row.kind === "pick" ? assets.get(row.asset) : null;
    const became = ownPick(row)?.became?.name;
    return a ? `${a.name}${became ? `: ${became}` : ""}` : row.label;
  };
  const playerIds = new Map(r.sides.flatMap((s) => s.players.map((p) => [p.ref, p.playerId] as const)));
  /** A row's total, or why a pick has none. */
  const rowTotal = (row: Row): ReactNode => {
    const a = ownPick(row);
    if (a?.status === "pending") return <span className="font-medium text-muted-foreground">Pending</span>;
    if (a && !a.became && a.status !== "confirmed") return <span className="font-medium text-muted-foreground">Not found</span>;
    if ((row.kind === "player" || a) && assets.get(row.asset)?.noStats) return <span className="font-medium text-muted-foreground">No stats</span>;
    return fmtDollarTenths(row.total);
  };

  // The deal, as the League History card draws it, with each asset's chart color.
  const card = { id: r.id, at: r.at, early: r.early?.text ?? null, sides: r.sides.map((s) => ({ owner: s.id, nameThen: s.nameThen, assets: s.assets ?? [], other: s.other })) };
  const lines = r.nets ? tradeLines({ sides: card.sides, team: r.nets.team, total: r.nets.total }, mode, noPicks) : [];
  const deal = tradeMove(
    { t: card, lines, ...tradeWinner(lines) },
    {
      mode, noPicks, nameOf: (o) => r.owners[o]?.name ?? nameOf(o), leagueId, isCommissioner: r.isCommissioner,
      // The pace counts the picks, so it shows only while they count.
      pace: r.early && !noPicks ? (o) => r.early!.pace[mode]?.[o] ?? null : undefined,
      players: compact ? undefined : list?.players,
      // The desktop's head leaves the chart colors to the charts.
      swatch: !compact ? undefined : (k, part) => { const sw = swatches.get(part === "back" ? `${k}#ret` : k); return sw ? <Dot sw={sw} compact={compact} /> : null; },
    },
  );
  deal.when = `Traded ${r.date}`;
  const look = teamLooks(r.sides.map((s) => ({ id: s.id, name: s.name, logoUrl: s.logoUrl ?? null })));

  const cats = r.pricing ? (r.pricing.points ? "points scoring" : `${r.pricing.categories} categories`) : "scoring";
  // An imported season is priced with its own categories and team count.
  const per = Object.values(r.pricingBySeason ?? {});
  const perOwn = per.some((p) => p.own);
  const range = (xs: number[]) => { const lo = Math.min(...xs), hi = Math.max(...xs); return lo === hi ? String(lo) : `${lo} to ${hi}`; };
  const pricedWith = perOwn
    ? `each season's real stats priced with that season's own scoring (${per.every((p) => p.points) ? "points" : `${range(per.filter((p) => !p.points).map((p) => p.categories))} categories`}, ${range(per.map((p) => p.teams))} teams) and today's roster slots`
    : `each season's real stats priced with the league's ${cats}${r.pricing ? ` and ${r.pricing.teams} teams` : ""}`;
  const title = andList(r.sides.map((s) => s.nameThen ?? s.name));
  // A tree for every asset its team traded on: a player flipped, a pick flipped before its draft, or the player a pick
  // became flipped in turn (his flip sits one level down, under the draft).
  const flipped = r.sides.flatMap((s) => (r.trees[s.id] ?? []).filter((t) => !(noPicks && t.asset.startsWith("k:")) && tradeTreeShown(t.node)).map((t) => ({ side: s, t })));
  // A season where nothing was earned (an offseason trade's) gets no column and no bars.
  const lively = (yr: number) => ordered.some((s) => s.rows.some((row) => Number(row.bySeason[String(yr)] ?? 0) !== 0 || row.unpriced?.includes(yr)));
  const seasons = r.seasons.some(lively) ? r.seasons.filter(lively) : r.seasons;
  const quiet = r.seasons.filter((yr) => !seasons.includes(yr));
  const allRows = ordered.flatMap((s) => s.rows);
  // Who Held Them, side by side in the deal's order; teams outside the deal in colors of their own.
  const holderRank = (ref: string) => {
    const i = r.sides.findIndex((s) => s.players.some((p) => p.ref === ref) || s.picks.some((k) => k.player?.ref === ref));
    return i < 0 ? r.sides.length : i;
  };
  const pickPlayer = (ref: string) => !r.sides.some((s) => s.players.some((p) => p.ref === ref)) && r.sides.some((s) => s.picks.some((k) => k.player?.ref === ref));
  const holders = r.holders.filter((h) => h.stints.length && !(noPicks && pickPlayer(h.ref))).map((h, i) => ({ h, i })).sort((a, b) => holderRank(a.h.ref) - holderRank(b.h.ref) || a.i - b.i).map((x) => x.h);
  const holderTeams = Array.from(new Map(holders.flatMap((h) => h.stints.map((s) => [s.owner, s.ownerName] as const))).entries()).sort((a, b) => {
    const ia = sideOwners.indexOf(a[0]), ib = sideOwners.indexOf(b[0]);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  const others = holderTeams.map(([o]) => o).filter((o) => !sideOwners.includes(o));
  // While on Their Roster counts a player's first stint with the team that got him in this trade, and nothing after.
  const receiverOf = (ref: string) => r.sides.find((s) => s.players.some((p) => p.ref === ref) || s.picks.some((k) => k.player?.ref === ref))?.id ?? null;
  const stintCounts = (ref: string, j: number) => {
    const h = holders.find((x) => x.ref === ref);
    const to = receiverOf(ref);
    return !!h && !!to && h.stints.findIndex((x) => x.owner === to) === j;
  };
  const otherCls = (o: string) => OTHER[Math.max(0, others.indexOf(o)) % OTHER.length];
  // Who Held Them names a side as the deal does, and any other team by its name today.
  const holderLabel = (o: string, ownerName: string) => (sideOwners.includes(o) ? nameOf(o) : ownerName);
  const names = ordered.map((s) => nameOf(s.owner));
  const seasonSub = [
    `Each season's dollars by player, stacked${ordered.length === 2 ? `: ${nameOf(ordered[0].owner)} on the left, ${nameOf(ordered[1].owner)} on the right` : ordered.length > 2 ? `, left to right: ${andList(ordered.map((s) => nameOf(s.owner)))}` : ""}.`,
    seasonLabel(r.season, r, true).includes("Since") && seasons.includes(r.season) ? `${r.season} counts from the trade on.` : "",
    seasons.some((yr) => r.windows[String(yr)]?.end === r.today) ? "The current season counts through today." : "",
  ];
  const quietNote = quiet.length ? `Nothing was earned in ${andList(quiet.map(String))}, so ${quiet.length === 1 ? "it is" : "they are"} left out.` : "";
  const anyInferred = allRows.some((row) => row.inferred);
  const anyUnpriced = allRows.some((row) => row.unpriced?.length);
  const cell = (v: number | undefined, un: boolean, inferred?: boolean) => (
    un ? <span className="text-[11px] font-medium text-muted-foreground">No stats</span>
      : !v ? <Dash />
      : <span className={`${inferred ? "italic text-muted-foreground" : ""} ${v < 0 ? "text-destructive" : ""}`}>{fmtDollarTenths(v)}</span>
  );
  const rowNotes = (row: Row) => (
    <>
      {row.note ? <span className="block text-[11px] font-normal text-muted-foreground">{row.note}</span> : null}
      {mode === "team" && row.lines && Object.entries(row.lines).map(([yr, l]) => <span key={yr} className="block text-[11px] font-normal text-muted-foreground"><span className="tabular-nums">{yr}</span>: {activeLineText(l)}</span>)}
    </>
  );
  /** A season's figure on the phone list: the season muted, its value in the text color. */
  const seasonCell = (yr: number, v: ReactNode) => <span key={yr}><span className="text-muted-foreground">{seasonLabel(yr, r, false)}</span> {v}</span>;

  // How The Numbers are worked out: under the phone's list, behind the desktop card's "i".
  const numbersNote = [
    `Dollars are this league's auction dollars, ${r.budgetText}, from ${pricedWith}. A season is split by days on the roster.`,
    "A dash means nothing was earned that season.",
    anyInferred ? "Italic figures are a best guess: a pick's player read from the draft order, or a hold the imported moves do not show." : "",
    anyUnpriced ? "A season marked No stats has no stats we could match." : "",
  ].filter(Boolean).join(" ");
  const logNote = mode === "team" && r.teamLog && Object.keys(r.teamLog).length > 0
    ? `Team Log seasons: ${Object.entries(r.teamLog).map(([yr, t]) => `${yr} (${t.source === "native" ? "lineups set here" : t.verified ? "verified against Yahoo's weekly totals" : t.matched ? `checked against Yahoo's weekly totals, ${t.matched}` : "from Yahoo's daily rosters"})`).join("; ")}.`
    : null;
  /** The desktop's Numbers: a block per side, in the side rail while the seasons fit it. */
  const inRail = !compact && seasons.length <= RAIL_SEASONS;
  const numbers = () => {
    const colW = inRail ? 58 : 76, edge = inRail ? "2" : "5";
    const num = `${edge === "2" ? "last:pr-2" : "last:pr-5"} whitespace-nowrap px-1.5 text-right`;
    const first = `${edge === "2" ? "pl-2" : "pl-5"} pr-2 text-left`;
    const partial = seasons.map((yr) => seasonLabel(yr, r, true)).filter((l) => l.includes("("));
    return (
      <Card>
        <CardHead title="The Numbers" info={<><p>{VALUE_MODE_LABEL[mode]}, by season.{partial.length ? ` ${andList(partial)}.` : ""}</p><p>{numbersNote}</p>{logNote && <p>{logNote}</p>}</>} />
        {ordered.map((s, i) => (
          <div key={s.owner} className="overflow-x-auto">
            <FrameBand><span className={`inline-block h-2.5 w-2.5 rounded-sm bg-current ${sideCls(i, compact)}`} aria-hidden="true" />{names[i]}</FrameBand>
            <table className="w-full border-collapse text-[13px] tabular-nums">
              <thead><tr className={`text-[12px] [&>th]:border-b [&>th]:py-2 [&>th]:font-semibold ${FRAME_TH[inRail ? "open" : "navy"]}`}>
                <th className={first}>Player</th>
                {seasons.map((yr) => <th key={yr} className={num} style={{ width: colW, minWidth: colW }}>{yr}</th>)}
                <th className={num} style={{ width: colW, minWidth: colW }}>Total</th>
              </tr></thead>
              <tbody className="[&>tr>td]:border-b [&>tr>td]:border-border/70 [&>tr>td]:py-2">
                {s.rows.map((row) => (
                  <tr key={row.id} className="align-top">
                    <td className={`${first} font-semibold`}>
                      <span className={row.kind === "player" ? "whitespace-nowrap" : undefined}><span className="mr-1.5 inline-flex align-[1px]"><Dot sw={swatchOf(row)} compact={compact} inferred={row.inferred} /></span>{row.kind === "player" && playerIds.get(row.ref ?? "") ? <span className="text-primary"><PlayerName id={playerIds.get(row.ref!)!} name={rowLabel(row)} noTouchTarget /></span> : rowLabel(row)}</span>
                      {rowNotes(row)}
                    </td>
                    {seasons.map((yr) => <td key={yr} className={num}>{pendingPick(row) ? "" : cell(row.bySeason[String(yr)], !!row.unpriced?.includes(yr), row.inferred)}</td>)}
                    <td className={`${num} font-bold ${row.inferred ? "italic" : ""}`}>{rowTotal(row)}</td>
                  </tr>
                ))}
                <tr className="bg-muted/30 font-bold">
                  <td className={first}>Side Total</td>
                  {seasons.map((yr) => <td key={yr} className={num}>{cell(s.bySeason[String(yr)], false)}</td>)}
                  <td className={num}>{fmtDollarTenths(s.total)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        ))}
      </Card>
    );
  };

  const charts = (
    <>
      <Section compact={compact} title={compact ? `Running Total, ${mon(r.at)} ${r.season} to Today` : "Running Total"} sub="Dollars each side has earned since the trade, added up day by day. The shaded bands are regular seasons; flat stretches are offseasons and injured time.">
        <Body compact={compact}>
          <ChartBox compact={compact}>{(W) => <RunningChart r={r} sides={ordered} names={names} compact={compact} W={W} />}</ChartBox>
          {compact && <div className={LEGEND}>
            {ordered.map((s, i) => <span key={s.owner} className="inline-flex items-center gap-1.5"><span className={`inline-block h-[3px] w-3.5 rounded-sm bg-current ${sideCls(i, compact)}`} aria-hidden="true" />{names[i]} <b className="font-bold tabular-nums text-foreground">{fmtDollarTenths(s.total)}</b></span>)}
          </div>}
          {r.markers.length > 0 && onOpenTrade && (
            <div className="mt-3 border-t border-border/70 pt-3">
              {compact ? <>
                <h3 className="font-display text-[18px] leading-none">Later Trades</h3>
                <p className="mt-1 text-[12px] text-muted-foreground">The dashed lines: these players moved again. Open a trade for its own report.</p>
              </> : <h3 className="flex items-center gap-2 text-[13px] font-semibold text-secondary dark:text-foreground">Later Trades<InfoPop><p>The dashed lines: these players moved again. Open a trade for its own report.</p></InfoPop></h3>}
              <ul className="mt-1 divide-y divide-border/70">
                {r.markers.map((m) => (
                  <li key={m.tradeId}>
                    <button type="button" onClick={() => onOpenTrade(m.tradeId, mode)} className="flex w-full items-center justify-between gap-3 py-1.5 text-left text-[13px] hover:text-primary">
                      <span><span className="font-semibold">{m.label}</span><span className="text-muted-foreground"> · {fmtDate(m.at)}</span></span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Body>
      </Section>

      {/* Too early to call: one partial season says nothing a running total does not. */}
      {!r.early && (
        <Section compact={compact} title="Season by Season" sub={compact ? [...seasonSub.slice(0, 2), quietNote, ...seasonSub.slice(2)].filter(Boolean).join(" ") : seasonSub.filter(Boolean).join(" ")}>
          <Body compact={compact}>
            <ChartBox compact={compact}>{(W) => <BarsChart r={r} seasons={seasons} sides={ordered} names={names} swatchOf={swatchOf} labelOf={rowLabel} compact={compact} W={W} />}</ChartBox>
            <div className="mt-2 space-y-1 text-[11px] text-muted-foreground">
              {ordered.map((s, i) => (
                <div key={s.owner} className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
                  <span className={`font-bold ${sideCls(i, compact)} ${compact ? "w-full" : ""}`}>{names[i]}</span>
                  {s.rows.filter((row) => !pendingPick(row)).map((row) => <span key={row.id} className="inline-flex items-center gap-1.5"><Dot sw={swatchOf(row)} compact={compact} inferred={row.inferred} />{rowLabel(row)}{row.inferred ? " (best guess)" : ""}</span>)}
                </div>
              ))}
              {!compact && quietNote && <p>{quietNote}</p>}
            </div>
          </Body>
        </Section>
      )}

      {holders.length > 0 && (
        <Section compact={compact} title="Who Held Them, and When" sub={`Each player's teams since the trade. Diamonds mark trades.${mode === "team" ? " Faded time does not count for the team that traded for him." : ""}`}>
          <Body compact={compact}>
            <ChartBox compact={compact}>{(W) => <HoldersChart r={r} rows={holders} sideOwners={sideOwners} clsOf={otherCls} labelOf={holderLabel} counts={mode === "team" ? stintCounts : undefined} compact={compact} W={W} />}</ChartBox>
            {(compact || others.length > 0 || holderTeams.some(([o, name]) => name !== nameOf(o))) && <div className={LEGEND}>
              {holderTeams.map(([o, name]) => {
                const si = sideOwners.indexOf(o);
                // A side reads as the deal names it, so its color matches the charts above.
                return <span key={o} className="inline-flex items-center gap-1.5"><span className={`inline-block h-2.5 w-2.5 rounded-sm bg-current ${si >= 0 ? sideCls(si, compact) : otherCls(o)}`} aria-hidden="true" />{si >= 0 ? teamThenNow(name, nameOf(o)) : name}</span>;
              })}
            </div>}
          </Body>
        </Section>
      )}

      {flipped.map(({ side, t }) => {
        const team = side.nameThen ?? side.name;
        // A drafted pick's tree is about the player it became.
        const drafted = t.node.kind === "draft" ? assets.get(t.asset)?.became?.name ?? null : null;
        const who = t.asset.startsWith("k:") ? (drafted ? shortName(drafted) : "the Pick") : shortName(t.label);
        const title = `What ${team} Did with ${who}`;
        // The tree is While on Their Roster's own story; Wherever They Played does not follow the return.
        if (mode === "total") return (
          <Section key={`${side.id}${t.asset}`} compact={compact} title={title}>
            <Body compact={compact}><p className="text-[13px] text-muted-foreground">When {team} traded {who === "the Pick" ? "the pick" : who} on, what came back counts in While on Their Roster only. <button type="button" onClick={() => setMode("team")} className="font-semibold text-primary hover:underline">Show It</button></p></Body>
          </Section>
        );
        const tot = r.total.find((x) => x.owner === side.id)?.rows.find((x) => x.asset === t.asset)?.total;
        const own = r.team.find((x) => x.owner === side.id)?.rows.filter((x) => x.asset === t.asset);
        const ownHold = own?.find((x) => x.kind !== "return")?.total;
        const ret = own?.filter((x) => x.kind === "return").reduce((n, x) => n + x.total, 0) ?? 0;
        const isPlayer = !t.asset.startsWith("k:") || !!drafted;
        return (
          <Section key={`${side.id}${t.asset}`} compact={compact} title={title} sub="How While on Their Roster follows a player: when his team traded him on, it is credited with what came back.">
            <Body compact={compact}>
              <div className="max-w-[680px]"><Tree node={t.node} /></div>
              {isPlayer && tot != null && ownHold != null && <p className="mt-2 max-w-[78ch] text-[12px] text-muted-foreground">{who} earned {fmtDollarTenths(tot)} after {drafted ? "the draft" : "the trade"}, wherever he played. Of that, {fmtDollarTenths(ownHold)} came while {team} held him; what came back for him adds {fmtDollarTenths(ret)}.</p>}
            </Body>
          </Section>
        );
      })}
    </>
  );

  /** The desktop's head: the deal and how far it leans (TradeReportHead). */
  const head = () => (
    <div className="mt-3">
      <LeagueFrameProvider value="navy">
        <TradeReportHead
          tradeId={r.id} date={r.date} sides={r.sides.map((s) => ({ id: s.id, name: s.nameThen ?? s.name }))}
          deal={deal} flogo={(id) => look(id).logo} lines={lines}
          standing={tradeStanding(lines, r.early?.text ?? null, !noPicks && r.sides.some((s) => s.assets?.some((a) => a.status === "pending")))}
          pace={(o) => (r.early && !noPicks ? r.early.pace[mode]?.[o] ?? null : null)}
          mode={mode} onMode={setMode} list={list} onTrade={onOpenTrade}
          notes={[
            `Dollars are this league's auction dollars, ${r.budgetText}, from ${pricedWith}.`,
            ...(mode === "team" && r.accuracy ? [r.accuracy.kind === "exact" ? "Counted from each day's real lineups: bench, injured and minors days count nothing." : `Partly estimated${r.accuracy.reasons.length ? `: ${r.accuracy.reasons.join("; ")}` : ""}.`] : []),
          ]}>
          {noPicks && <p className="mt-2 text-[12px] text-muted-foreground">Draft picks are left out, as on the list: only the players count. <button type="button" onClick={() => setNoPicks(false)} className="font-semibold text-primary hover:underline">Count the Picks</button></p>}
        </TradeReportHead>
      </LeagueFrameProvider>
    </div>
  );

  // The sections are League History's own cards: framed on the desktop (Navy Bar in the main column,
  // Open Sheet in the rail), bands running edge to edge on the phone, where
  // only the title keeps the page's edge (brand pass, Oct 14 2026).
  return (
    <div className="pb-10">
      {!compact ? head() : <>
      <div className={pad}>
        <div className="pt-3 text-[13px] font-bold text-primary">{r.league.name}</div>
        <h1 className="mt-1 font-display text-[26px] leading-none sm:text-[30px]">{title}</h1>
      </div>

      <div className="mt-3 border-t border-border">
        <ValueCounted value={mode} onChange={setMode} compact>
          {noPicks && (
            <p className="mt-2 border-t border-border/70 pt-2 text-[12px] text-muted-foreground">Draft picks are left out, as on the list: only the players count. <button type="button" onClick={() => setNoPicks(false)} className="font-semibold text-primary hover:underline">Count the Picks</button></p>
          )}
          {mode === "team" && r.accuracy && (
            <div className="mt-2 border-t border-border/70 pt-2 text-[12px]">
              <AccuracyTag kind={r.accuracy.kind} />
              <span className="ml-2 text-muted-foreground">{r.accuracy.kind === "exact" ? "Counted from each day's real lineups: bench, injured and minors days count nothing." : "Partly estimated:"}</span>
              {r.accuracy.reasons.length > 0 && <ul className="mt-1 list-disc pl-5 text-muted-foreground">{r.accuracy.reasons.map((x) => <li key={x}>{x}.</li>)}</ul>}
            </div>
          )}
        </ValueCounted>
      </div>

      {/* The deal, in the list's grey strip. */}
      <div className="bg-muted/40 px-3 py-3"><MoveCard m={deal} compact look={look} /></div>
      </>}

      {compact ? charts : (
        <div className={inRail ? "grid gap-x-6 xl:grid-cols-[minmax(0,1fr)_360px] xl:items-start" : ""}>
          <LeagueFrameProvider value="navy"><div className="min-w-0">{charts}{!inRail && numbers()}</div></LeagueFrameProvider>
          {inRail && <LeagueFrameProvider value="open"><div className="min-w-0">{numbers()}</div></LeagueFrameProvider>}
        </div>
      )}
      {compact && (
        // The phone: a list, each asset with its total and its seasons under it, so nothing scrolls sideways.
        <Box compact title="The Numbers" sub={`${VALUE_MODE_LABEL[mode]}, by season.`}>
          <Body compact={compact}>
            {ordered.map((s, i) => (
              <div key={s.owner} className={i ? "mt-4" : ""}>
                <div className="flex items-baseline justify-between gap-3 border-b-2 border-border pb-1">
                  <span className={`font-display text-[18px] leading-none ${sideCls(i, compact)}`}>{names[i]}</span>
                  <span className="text-[13px] font-extrabold tabular-nums">{fmtDollarTenths(s.total)}</span>
                </div>
                {s.rows.map((row) => (
                  <div key={row.id} className="border-b border-border/70 py-1.5">
                    <div className="flex items-baseline justify-between gap-3 text-[13px]">
                      <span className="min-w-0 font-semibold"><span className="mr-1.5 inline-flex align-[1px]"><Dot sw={swatchOf(row)} compact={compact} inferred={row.inferred} /></span>{rowLabel(row)}</span>
                      <span className={`shrink-0 font-bold tabular-nums ${row.inferred ? "italic" : ""}`}>{rowTotal(row)}</span>
                    </div>
                    {!pendingPick(row) && (
                      <div className="mt-0.5 flex flex-wrap gap-x-2.5 text-[12px] tabular-nums">
                        {seasons.map((yr) => seasonCell(yr, cell(row.bySeason[String(yr)], !!row.unpriced?.includes(yr), row.inferred)))}
                      </div>
                    )}
                    {rowNotes(row)}
                  </div>
                ))}
                <div className="flex flex-wrap gap-x-2.5 pt-1 text-[12px] font-semibold tabular-nums">
                  <span>Side Total</span>
                  {seasons.map((yr) => seasonCell(yr, cell(s.bySeason[String(yr)], false)))}
                </div>
              </div>
            ))}
          </Body>
          <Body compact className="pt-0">
            <p className="max-w-[90ch] text-[12px] text-muted-foreground">{numbersNote}</p>
            {logNote && <p className="mt-1 text-[12px] text-muted-foreground">{logNote}</p>}
          </Body>
        </Box>
      )}
    </div>
  );
}
