/**
 * The wave B cells of the desktop Team tab: text, a Trends metric with its change, the Recent Form sparkline, a
 * Schedule day and a Matchup Rating. The server sends every number, its change and its color
 * (shared/hosted/teamViewTrends.ts, teamViewSchedule.ts, teamViewSplits.ts); this only draws them.
 */
import type { ReactNode } from "react";
import type { CellValue } from "@shared/hosted/teamViewCells";
import type { FormSpark, FormTone, TrendCell } from "@shared/hosted/teamViewTrends";
import type { SchedDay, SchedGame } from "@shared/hosted/teamViewSchedule";
import type { ViewCellKind } from "./teamViews";
import { fmtPts } from "./numbers";

const Dash = () => <span className="text-muted-foreground/60">-</span>;

/** A true minus sign, a plus on a gain, no sign on a zero; ".012" for three places. */
function signedTo(v: number, digits: number): string {
  const a = Math.abs(v).toFixed(digits);
  const body = digits === 3 && Math.abs(v) < 1 ? a.replace(/^0/, "") : a;
  return Number(a) === 0 ? body : `${v > 0 ? "+" : "−"}${body}`;
}
/** ".276" under one, "1.012" over. */
const avg3 = (v: number) => (v >= 1 ? v.toFixed(3) : v.toFixed(3).replace(/^0/, ""));
const fixed = (v: number, digits: number) => (digits === 3 ? avg3(v) : v.toFixed(digits));

const TREND_TONE = { up: "text-[#2E7D32] dark:text-[#5cb85f]", down: "text-[#C62828] dark:text-[#e0605c]", flat: "text-muted-foreground" } as const;

const FILL: Record<FormTone, string> = { good: "fill-[#2E7D32] dark:fill-[#5cb85f]", bad: "fill-[#C62828] dark:fill-[#e0605c]", even: "fill-[#7D8A9C] dark:fill-[#8f9bb0]" };
const EVEN_STROKE = "stroke-[#7D8A9C] dark:stroke-[#8f9bb0]";

/** Recent Form, 112 by 30: the rolling OPS line, Game Score bars or relief outing squares. */
export function FormSparkline({ s, w = 112, h = 30 }: { s: FormSpark; w?: number; h?: number }) {
  if (s.kind === "ops") {
    const pts = s.pts;
    if (pts.length < 2) return <Dash />;
    const lo = 0.3, hi = 1.5;
    const y = (v: number) => h - 3 - ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (h - 6);
    const x = (i: number) => 2 + (i * (w - 6)) / (pts.length - 1);
    const end = pts[pts.length - 1].v;
    return (
      <svg className="mx-auto block" width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Rolling 7-game OPS, last ${pts.length} games, now ${avg3(end)}${s.base != null ? ` against ${avg3(s.base)} for the season` : ""}`}>
        <title>{`Rolling 7-game OPS: ${pts.map((p) => `${p.d} ${avg3(p.v)}`).join(", ")}`}</title>
        {s.base != null && <line x1={0} x2={w} y1={y(s.base)} y2={y(s.base)} className={EVEN_STROKE} strokeDasharray="3 2" strokeWidth={1} />}
        <polyline fill="none" className="stroke-[#1C3554] dark:stroke-[hsl(210_15%_92%)]" strokeWidth={1.5} strokeLinejoin="round" points={pts.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ")} />
        <circle cx={x(pts.length - 1)} cy={y(end)} r={3} className={FILL[s.tone]} />
      </svg>
    );
  }
  if (s.kind === "gs") {
    const pts = s.pts;
    const bw = Math.min(10, (w - 4) / pts.length - 2);
    const y = (v: number) => h - 2 - (Math.max(2, Math.min(100, v)) / 100) * (h - 4);
    return (
      <svg className="mx-auto block" width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Game scores, last ${pts.length} starts`}>
        <title>{`Game scores: ${pts.map((p) => `${p.d} ${p.v}`).join(", ")}`}</title>
        <line x1={0} x2={w} y1={y(50)} y2={y(50)} className={EVEN_STROKE} strokeDasharray="3 2" />
        {pts.map((p, i) => { const yy = y(p.v); return <rect key={i} x={(2 + i * (bw + 2)).toFixed(1)} y={yy.toFixed(1)} width={bw.toFixed(1)} height={(h - 2 - yy).toFixed(1)} rx={1.5} className={FILL[p.t]} />; })}
      </svg>
    );
  }
  const pts = s.pts;
  const sz = Math.min(8, (w - 4) / pts.length - 1);
  return (
    <svg className="mx-auto block" width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Last ${pts.length} relief outings`}>
      <title>{`Outings (earned runs, save): ${pts.map((p) => `${p.d} ${p.v} ER${p.sv ? " SV" : ""}`).join(", ")}`}</title>
      {pts.map((p, i) => <rect key={i} x={(2 + i * (sz + 1)).toFixed(1)} y={((h - sz) / 2).toFixed(1)} width={sz.toFixed(1)} height={sz.toFixed(1)} rx={1.5} className={FILL[p.t]} fillOpacity={p.t === "bad" || p.sv ? 1 : 0.45} />)}
    </svg>
  );
}

/** A 1-to-10 rating's tint: strong green from 7, light green from 6, strong red under 3.5, light red under 4.5, else gray. */
export function ratingTint(r: number | null | undefined): string {
  if (r == null) return "";
  if (r >= 7) return "bg-[#2E7D32]/30 dark:bg-[#5cb85f]/30";
  if (r >= 6) return "bg-[#2E7D32]/[0.14] dark:bg-[#5cb85f]/[0.14]";
  if (r < 3.5) return "bg-[#C62828]/[0.26] dark:bg-[#e0605c]/[0.26]";
  if (r < 4.5) return "bg-[#C62828]/[0.12] dark:bg-[#e0605c]/[0.12]";
  return "bg-[#7D8A9C]/10 dark:bg-[#8f9bb0]/10";
}

const SCH = "block w-full rounded-[5px] px-0.5 py-[3px] text-center text-[11.5px] leading-[1.2]";
const SCH_SMALL = "block text-[10px] font-normal text-muted-foreground";
/** The framed table's small line (nothing under 11px) and its own mark for a pitcher's start: green text, no outline. */
const TUNED_SMALL = "mt-0.5 block text-[11px] font-normal text-muted-foreground";
const START = "font-bold shadow-[inset_0_0_0_1.5px_#1C3554] dark:shadow-[inset_0_0_0_1.5px_hsl(210_15%_92%)]";

function SchedGameCell({ g, tuned = false }: { g: SchedGame; tuned?: boolean }) {
  const start = tuned ? "font-bold text-primary" : START, small = tuned ? TUNED_SMALL : SCH_SMALL;
  const where = `${g.home ? "vs " : "@ "}${g.opp}`;
  // Matchup Ratings: the rated games carry `r` (null when Frank has no rating); a starter's off days carry none.
  if ("r" in g && (g.r != null || !tuned)) {
    return (
      <span className={`${SCH} ${g.starts ? start : ""} ${ratingTint(g.r)}`}>
        <b>{g.r != null ? g.r.toFixed(1) : "-"}</b>
        <small className={small}>{where}</small>
      </span>
    );
  }
  if (g.dim) return <span className={`${SCH} text-muted-foreground`}>{where}</span>;
  if ("starts" in g) return <span className={`${SCH} ${g.starts ? start : ""}`}>{where}{g.starts && <small className={tuned ? "mt-0.5 block text-[11px]" : small}>{tuned ? "Starts" : "Start"}</small>}</span>;
  // A long name wraps under the opponent rather than running into the next day (never cut short); the hand stays with it where there is room.
  return <span className={SCH}>{where}<small className={`${small} whitespace-normal`}>{g.sp ? `${tuned ? g.sp.replace(" ", "\u00a0") : g.sp}${g.hand ? `${tuned ? " " : "\u00a0"}${g.hand}` : ""}` : "TBD"}</small></span>;
}

/** A Schedule day: its games stacked, or "Off" / "IL" muted; the Total row's count of starters playing. */
function SchedDayCell({ d, tuned }: { d: SchedDay | number; tuned?: boolean }) {
  if (typeof d === "number") return <>{d}</>;
  if (!Array.isArray(d)) return <span className="text-muted-foreground/60">{d}</span>;
  return <span className="flex flex-col items-center gap-0.5">{d.map((g, i) => <SchedGameCell key={i} g={g} tuned={tuned} />)}</span>;
}

/** A Trends metric: the window's value over its change from the season, the change green, red or muted. */
function TrendCellView({ c, digits, tuned }: { c: TrendCell; digits: number; tuned?: boolean }) {
  return (
    <span className="flex flex-col items-end leading-[1.2]">
      <span>{fixed(c.v, digits)}</span>
      {c.d != null && <small className={`${tuned ? "text-[11.5px]" : "text-[10.5px] font-semibold"} ${TREND_TONE[c.t ?? "flat"]}`}>{signedTo(c.d, digits)}</small>}
    </span>
  );
}

/**
 * The wave B kinds, or undefined for a kind this file does not draw (TeamViewCell then prints the number). A missing
 * value is a dash.
 */
export function shapedCell(kind: ViewCellKind, value: CellValue | undefined, digits = 1, tuned = false): ReactNode | undefined {
  const isNum = typeof value === "number" && Number.isFinite(value);
  switch (kind) {
    case "text": return value == null || value === "" ? <Dash /> : <>{String(value)}</>;
    case "avg3": return isNum ? <>{avg3(value as number)}</> : <Dash />;
    case "pct1": return isNum ? <>{(value as number).toFixed(1)}</> : <Dash />;
    case "pts": return isNum ? <b>{fmtPts(value as number)}</b> : <Dash />;
    case "rating": return isNum ? <b className={`inline-block min-w-[38px] rounded px-[5px] py-0.5 text-right ${ratingTint(value as number)}`}>{(value as number).toFixed(1)}</b> : <Dash />;
    case "trend": return value && typeof value === "object" && !Array.isArray(value) ? <TrendCellView c={value as unknown as TrendCell} digits={digits} tuned={tuned} /> : <Dash />;
    case "spark": return value && typeof value === "object" && !Array.isArray(value) ? <FormSparkline s={value as unknown as FormSpark} /> : <Dash />;
    case "sched": return value == null ? <Dash /> : <SchedDayCell d={value as unknown as SchedDay | number} tuned={tuned} />;
    default: return undefined;
  }
}
