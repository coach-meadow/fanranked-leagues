/**
 * One cell of a cell view on the desktop Team tab.
 * The server sends the number (shared/hosted/teamViewCells.ts); this only prints it the way its column's kind says.
 * A missing value is a muted dash.
 */
import { fmtAge } from "@shared/baseball/playerAge";
import { absoluteRankTintClass } from "@/lib/tier-colors";
import { fmtInt, fmtStat } from "./numbers";
import { isRateCat } from "./rosterRow";
import { GOOD_TEXT, BAD_TEXT, GOOD_BG, BAD_BG } from "./tones";
import type { CellValue } from "@shared/hosted/teamViewCells";
import { STATCAST_FORMAT } from "@shared/hosted/teamViewStatcast";
import { ordinal } from "@shared/hosted/ordinal";
import type { ViewCellKind } from "./teamViews";
import { shapedCell } from "./TeamViewShapes";
import { plainViewCell } from "./TeamViewCellPlain";

/** A true minus sign, a plus on a gain, no sign on a zero. */
export function signed(v: number, digits: number): string {
  const a = Math.abs(v).toFixed(digits);
  return Number(a) === 0 ? a : `${v > 0 ? "+" : "−"}${a}`;
}

/** Under a quarter of a standard deviation reads as even: plain ink, not green or red. */
const zTone = (z: number) => (Math.abs(z) < 0.25 ? "text-foreground" : z >= 0 ? GOOD_TEXT : BAD_TEXT);

const Dash = () => <span className="text-muted-foreground/60">-</span>;

/**
 * The 44px diverging bar: green right of the center tick for a gain, red left for a loss, full at three. It gives up
 * as much as 12px in a tight column (beside the views strip at 1440), and steps aside under 72px of cell (its 32px
 * floor, the 6px gap and the 34px number), so a nine-category league's ten columns read as numbers rather than push
 * the table and the totals strip into a sideways scroll.
 */
function ZBar({ z }: { z: number }) {
  const half = `${Math.min(1, Math.abs(z) / 3) * 50}%`;
  return (
    <span className="relative hidden h-2 w-11 min-w-[32px] shrink rounded-[2px] bg-[#E6EAF0] @[72px]:block dark:bg-[hsl(215_22%_18%)]" aria-hidden>
      <span className="absolute -bottom-0.5 -top-0.5 left-1/2 border-l border-[#7D8A9C] dark:border-[#8f9bb0]" />
      <i className={`absolute inset-y-0 rounded-[2px] ${z >= 0 ? GOOD_BG : BAD_BG}`} style={z >= 0 ? { left: "50%", width: half } : { right: "50%", width: half }} />
    </span>
  );
}

/** A rate without its leading zero, else to the tenth or hundredth. */
export function statcastText(key: string, v: number): string {
  const f = STATCAST_FORMAT[key] ?? "tenth";
  if (f === "rate") return v >= 1 ? v.toFixed(3) : v.toFixed(3).replace(/^0/, "");
  return v.toFixed(f === "hundredth" ? 2 : 1);
}

/**
 * The 52px percentile bar under a Statcast value: green good, red poor, gray near the middle, dashed 50th tick. It
 * gives up a few pixels in a tight column rather than push the table into a sideways scroll.
 */
function PctBar({ p }: { p: number }) {
  const tone = pctNeutral(p) ? "bg-[#7D8A9C] dark:bg-[#8f9bb0]" : p >= 50 ? GOOD_BG : BAD_BG;
  return (
    <span className="relative block h-1 w-[52px] max-w-full rounded-[2px] bg-[#E6EAF0] dark:bg-[hsl(215_22%_18%)]" aria-hidden>
      <span className="absolute -bottom-0.5 -top-0.5 left-1/2 border-l border-dashed border-[#7D8A9C] dark:border-[#8f9bb0]" />
      <i className={`absolute inset-y-0 left-0 rounded-[2px] ${tone}`} style={{ width: `${Math.max(4, p)}%` }} />
    </span>
  );
}

/** Near the 50th reads gray, as on the bar; above it green, below it red. */
const pctNeutral = (p: number) => Math.abs(p - 50) < 8;

/** The percentile beside a value: small, tabular, in the bar's own colors. */
function PctBeside({ p }: { p: number }) {
  const tone = pctNeutral(p) ? "text-[#7D8A9C] dark:text-[#8f9bb0]" : p >= 50 ? GOOD_TEXT : BAD_TEXT;
  return <span className={`text-[10px] font-semibold tabular-nums ${tone}`} aria-label={`${ordinal(p)} percentile`}>{Math.round(p)}</span>;
}

/**
 * A Statcast cell `{ v, p }` (Values) or `{ p }` (Percentiles): the number, and his percentile bar under it. With
 * `pct` (Values + Percentile), a value also shows its percentile small beside it, leading so the values stay aligned.
 */
function StatcastCell({ cat, cell, pct = false, tuned = false }: { cat: string; cell: { v?: unknown; p?: unknown }; pct?: boolean; tuned?: boolean }) {
  const p = typeof cell.p === "number" && Number.isFinite(cell.p) ? cell.p : null;
  const v = typeof cell.v === "number" && Number.isFinite(cell.v) ? cell.v : null;
  const text = "v" in cell ? (v == null ? null : statcastText(cat, v)) : p == null ? null : ordinal(p);
  if (text == null) return <Dash />;
  // My Team's framed table shades the cell itself, so the bar steps aside and the percentile reads in words under the value.
  if (tuned) return <span className="flex flex-col leading-tight"><span>{text}</span>{pct && "v" in cell && p != null && <span className="mt-0.5 text-[11.5px] text-muted-foreground">{ordinal(Math.round(p))}</span>}</span>;
  return (
    <span className="flex w-full flex-col items-end gap-[3px]">
      {pct && "v" in cell && p != null ? <span className="flex items-baseline gap-1"><PctBeside p={p} /><span>{text}</span></span> : <span>{text}</span>}
      {p != null && <PctBar p={p} />}
    </span>
  );
}

const flatOr = (v: number, tone: string) => (v === 0 ? "font-normal text-muted-foreground" : tone);

/** A dollars cell's text: whole dollars, or to `digits` places. Exported for the phone's band. */
export function fmtViewDollars(value: number, digits?: number): string {
  return `${value < 0 ? "−" : ""}$${digits == null ? Math.abs(Math.round(value)) : Math.abs(value).toFixed(digits)}`;
}

/**
 * `total`:
 * `pct`: Statcast's Values + Percentile (statcastShowsPct), each value with its percentile beside it. `tuned`: My Team's
 * framed table (RosterTable), whose cells carry the shading and no text under 11px.
 */
export function TeamViewCell({ kind, cat, value, digits, total = false, pct = false, tuned = false }: { kind: ViewCellKind; cat: string; value: CellValue | undefined; digits?: number; total?: boolean; pct?: boolean; tuned?: boolean }) {
  // The Navy Bar table prints the value views as plain numbers.
  const plain = tuned ? plainViewCell(kind, cat, value) : undefined;
  if (plain !== undefined) return <>{plain}</>;
  // Wave B: text, Trends, Schedule and rating cells draw in TeamViewShapes.tsx.
  const shaped = shapedCell(kind, value, digits, tuned);
  if (shaped !== undefined) return <>{shaped}</>;
  // Wave C: a Statcast cell is its value (or percentile) over its bar.
  if (kind === "statcast") return value && typeof value === "object" && !Array.isArray(value) ? <StatcastCell cat={cat} cell={value as { v?: unknown; p?: unknown }} pct={pct} tuned={tuned} /> : <Dash />;
  if (typeof value !== "number" || !Number.isFinite(value)) return <Dash />;
  switch (kind) {
    case "count": return <>{Number.isInteger(value) ? fmtInt(value) : String(value)}</>;
    case "age": return <>{fmtAge(value)}</>;
    // A category's value as the Stats view prints it: rates to their places, innings in thirds.
    case "stat": return <>{fmtStat(cat, value)}</>;
    // Per Game: a rate as the Stats view prints it, everything else to two places.
    case "perGame": return <>{isRateCat(cat) ? fmtStat(cat, value) : value.toFixed(2)}</>;
    // The cell is the bar's query container: the bar reads the column's width, not the screen's.
    case "z": return (
      <span className="@container block w-full">
        <span className="flex w-full min-w-0 items-center justify-end gap-1.5">
          <ZBar z={value} />
          <em className={`min-w-[34px] text-right not-italic ${zTone(value)}`}>{signed(value, 2)}</em>
        </span>
      </span>
    );
    case "zTotal": return <b className={value >= 0 ? GOOD_TEXT : BAD_TEXT}>{signed(value, 2)}</b>;
    case "pointsMargin": return <b className={value >= 0 ? GOOD_TEXT : BAD_TEXT}>{signed(value, 1)}</b>;
    case "rank": return <span className={`inline-block min-w-9 rounded px-[5px] py-0.5 text-right font-bold ${absoluteRankTintClass(value)}`}>{fmtInt(value)}</span>;
    // Board: places moved on the staff board, up green and down red; no move is a plain 0.
    case "move": return <b className={flatOr(value, value > 0 ? GOOD_TEXT : BAD_TEXT)}>{signed(value, 0)}</b>;
    // Board: $ Earned in whole dollars (or to `digits`), green from $20, red below zero.
    case "dollars": return <b className={total ? "" : value >= 20 ? GOOD_TEXT : value < 0 ? BAD_TEXT : "text-foreground"}>{fmtViewDollars(value, digits)}</b>;
    // Ownership: Yahoo and Fantrax report whole percents, ESPN, the average and Started to the tenth.
    case "shareWhole": return <>{`${Math.round(value)}%`}</>;
    case "share": return <>{`${value.toFixed(1)}%`}</>;
    // Ownership: a move under half a point reads as flat.
    case "shareMove": return <b className={Math.abs(value) < 0.5 ? "font-bold text-muted-foreground" : value > 0 ? GOOD_TEXT : BAD_TEXT}>{signed(value, 1)}</b>;
    default: return <Dash />;
  }
}
