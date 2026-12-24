/**
 * What the desktop hosted card's tabs share: a section under the League tab's navy rule, the
 * strip of figures, the one table, a percentile bar and a dated row. Layout only: every figure and word comes in.
 */
import type { CSSProperties, ReactNode } from "react";
import { ordinal } from "@shared/hosted/ordinal";
import type { PercentileBand } from "@shared/playerStatsCard";
import type { PlayerFeedKind } from "@shared/news/playerFeed";
import type { Shade } from "@shared/hosted/cardOverviewInSeason";
import { TeamBadge } from "@/components/ui/team-badge";
import { FOCUS } from "../AppShell";
import { Card, CardHead } from "../DesktopShell";
import { MY_ROW } from "../leagueFrame";
import { evenStatWidth } from "../leagueStats";

export const NAVY_TEXT = "text-secondary dark:text-foreground";
export const MUTED_LINE = "px-1 py-3 text-[13px] text-muted-foreground";
/** A line between rows: lighter than the border, as the picture draws it. */
const HAIR = "border-border/70";

/** Two sections side by side, and a column of sections. */
export const TWO_COL = "grid items-start gap-x-7 gap-y-5 lg:grid-cols-2 [&>*]:min-w-0";
export const COLUMN = "grid min-w-0 content-start gap-5";

export function Sec({ title, info, right, children, testId }: { title: string; info?: ReactNode; right?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <Card className="!mb-0 min-w-0">
      <CardHead title={<span className="text-[21px]">{title}</span>} info={info} right={right && <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-muted-foreground">{right}</span>} />
      <div data-testid={testId}>{children}</div>
    </Card>
  );
}

/** A link in a head or a row that opens something: another tab, a page. */
export const LINK = `font-semibold text-primary hover:underline ${FOCUS}`;

export interface Figure { label: string; value: string; sub?: string | null; tone?: "good" | "bad" | "pos" | "neg" | null }
const FIGURE_TONE = { good: "text-primary", pos: "text-primary", bad: "text-destructive", neg: "text-destructive" } as const;

/** One bordered strip of figures, a line between them. */
export function Figures({ items, small = false, testId }: { items: readonly Figure[]; /** The category strips: a lower strip of many. */ small?: boolean; testId?: string }) {
  if (!items.length) return null;
  return (
    <div className="grid overflow-hidden rounded-lg border border-border" style={{ gridTemplateColumns: `repeat(${items.length},minmax(0,1fr))` }} data-testid={testId}>
      {items.map((t, i) => (
        <div key={t.label} className={`min-w-0 ${small ? "px-3 py-[9px]" : "px-3.5 py-[11px]"} ${i ? "border-l border-border" : ""}`}>
          <div className="text-[12px] font-semibold leading-snug text-muted-foreground">{t.label}</div>
          <div className={`my-[3px] font-display leading-none ${small ? "text-[26px]" : "text-[28px]"} ${t.tone ? FIGURE_TONE[t.tone] : NAVY_TEXT}`}>{t.value}</div>
          {t.sub && <div className="text-[12px] leading-[1.35] text-muted-foreground">{t.sub}</div>}
        </div>
      ))}
    </div>
  );
}

export interface TableCol { key: string; label: string; /** Px, or a percent; a column with none is a stat column and takes the table's one stat width. */ w?: number | string; right?: boolean; title?: string; /** One of the league's categories: its head reads in full ink. */ mark?: boolean }
export type TableCell = ReactNode | { v: ReactNode; cls?: string };
export interface TableRow { key: string; cells: Record<string, TableCell>; /** "me": the tinted row (his season, the total). */ tone?: "me" | "frank" | "quiet"; /** A band that names the rows under it. */ band?: string; testId?: string }
const isCell = (c: TableCell): c is { v: ReactNode; cls?: string } => typeof c === "object" && c !== null && "v" in c;
const cellOf = (c: TableCell) => (isCell(c) ? c : { v: c, cls: "" });

/** The card's one table: muted heads with no fill, every other row faint, every stat column one width. */
export function CardTable({ cols, rows, label, testId }: { cols: readonly TableCol[]; rows: readonly TableRow[]; label: string; testId?: string }) {
  const stats = cols.filter((c) => c.w == null);
  const stat = stats.length ? evenStatWidth(stats.map((c) => c.label), rows.map((r) => stats.map((c) => { const v = cellOf(r.cells[c.key]).v; return typeof v === "string" || typeof v === "number" ? String(v) : null; })), { headPx: 12, pad: 13 }) : 0;
  const min = cols.reduce((a, c) => a + (c.w == null ? stat : typeof c.w === "number" ? c.w : 0), 0);
  let stripe = 0;
  return (
    <div className="overflow-x-auto" role="region" aria-label={label} tabIndex={0}>
      <table className="w-full table-fixed border-separate border-spacing-0 text-[13px] tabular-nums" style={{ minWidth: min || undefined }} data-testid={testId}>
        <colgroup>{cols.map((c) => <col key={c.key} style={c.w != null ? { width: c.w } : undefined} />)}</colgroup>
        <thead>
          <tr>{cols.map((c, i) => <th key={c.key} scope="col" title={c.title} className={`whitespace-nowrap border-b border-border py-2 text-[12px] font-semibold ${c.mark ? NAVY_TEXT : "text-muted-foreground"} ${edge(i, cols.length)} ${right(c) ? "text-right" : "text-left"}`}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            if (r.band) { stripe = 0; return <tr key={r.key}><th scope="colgroup" colSpan={cols.length} className="border-b border-border bg-muted/60 px-1 py-[6px] text-left text-[12px] font-semibold text-secondary dark:text-foreground">{r.band}</th></tr>; }
            const faint = !r.tone && stripe++ % 2 === 1;
            const look = r.tone === "me" ? MY_ROW : r.tone === "frank" ? "text-primary" : r.tone === "quiet" ? "text-muted-foreground" : faint ? "bg-[#F8FAFC] dark:bg-white/[0.03]" : "";
            return (
              <tr key={r.key} className={look} data-testid={r.testId}>
                {cols.map((c, i) => { const x = cellOf(r.cells[c.key]); return <td key={c.key} className={`${typeof c.w === "string" ? "" : "whitespace-nowrap"} border-b ${HAIR} py-[7px] ${edge(i, cols.length)} ${right(c) ? "text-right" : "text-left"} ${x.cls ?? ""}`}>{x.v ?? "-"}</td>; })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
const right = (c: TableCol) => c.right ?? c.w == null;
const edge = (i: number, n: number) => `${i === 0 ? "pl-1" : "pl-1.5"} ${i === n - 1 ? "pr-1" : "pr-1.5"}`;

/** A cell shaded by his pace or his MLB percentile: a light green or red behind dark text. */
export const SHADE: Record<Shade | PercentileBand, string> = {
  g1: "bg-[#E3F0DA] dark:bg-green-500/[0.14]", g2: "bg-[#C9E3B8] dark:bg-green-500/[0.26]", g3: "bg-[#B4D89D] dark:bg-green-500/[0.36]",
  r1: "bg-[#FBE4E1] dark:bg-red-500/[0.14]", r2: "bg-[#F5C9C4] dark:bg-red-500/[0.26]", r3: "bg-[#EFB0A9] dark:bg-red-500/[0.36]",
};

/** One stat, his value, the bar to his MLB percentile and the percentile; no bar where he has none. */
export function PercentRow({ label, value, pct, cols = "96px 52px minmax(0,1fr) 40px" }: { label: string; value: string; pct: number | null | undefined; cols?: string }) {
  const good = pct != null && pct >= 50;
  return (
    <div className={`grid items-center gap-2.5 border-b ${HAIR} px-1 py-[7px] text-[13px] tabular-nums last:border-b-0`} style={{ gridTemplateColumns: cols }}>
      <span className="whitespace-nowrap">{label}</span>
      <b className="text-right font-semibold">{value}</b>
      {pct == null ? <span /> : <span className="h-2 overflow-hidden rounded bg-border/70"><i className={`block h-full rounded ${good ? "bg-primary" : "bg-secondary dark:bg-[#7F95BD]"}`} style={{ width: `${Math.max(1, Math.min(100, pct))}%` }} /></span>}
      <span className={`text-right ${good ? "font-semibold text-primary" : "text-muted-foreground"}`}>{pct == null ? "-" : ordinal(Math.round(pct))}</span>
    </div>
  );
}

/** A label and its value a line. */
export function FactList({ items }: { items: readonly { label: string; value: ReactNode }[] }) {
  return (
    <dl className="m-0 grid grid-cols-[minmax(0,1fr)_minmax(min-content,auto)] gap-x-3.5 gap-y-[5px] px-1 py-[9px] text-[12.5px]">
      {items.map((x) => <div key={x.label} className="contents"><dt className="text-muted-foreground">{x.label}</dt><dd className="m-0 text-right font-semibold tabular-nums">{x.value}</dd></div>)}
    </dl>
  );
}

/** One dated line. */
export function Line({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`flex items-baseline gap-2.5 border-b ${HAIR} px-1 py-[7px] text-[13px] last:border-b-0 ${className}`}>{children}</div>;
}

/** What a news item is, as a plain colored word; the same colors are its dots on the date line. */
export const KIND_TONE: Record<PlayerFeedKind, { text: string; fill: string }> = {
  rank: { text: "text-[#5C6B85] dark:text-[#A9B8D2]", fill: "fill-[#5C6B85] dark:fill-[#A9B8D2]" },
  article: { text: "text-primary", fill: "fill-primary" },
  game: { text: NAVY_TEXT, fill: "fill-secondary dark:fill-[#DDE6F5]" },
  move: { text: "text-destructive", fill: "fill-destructive" },
  staff: { text: "text-[#B54708] dark:text-[#F2A366]", fill: "fill-[#B54708] dark:fill-[#F2A366]" },
};
export const KindWord = ({ kind, children }: { kind: PlayerFeedKind; children: ReactNode }) => <span className={`whitespace-nowrap text-[12px] font-semibold ${KIND_TONE[kind].text}`}>{children}</span>;

/** "@ WSH", the club as its badge. */
export function Opp({ home, team }: { home: boolean; team: string | null | undefined }) {
  return <span className="inline-flex items-center gap-1.5">{home ? "v" : "@"} {team ? <TeamBadge team={team} className="!font-sans !text-[11px]" /> : "-"}</span>;
}

/** Chart text, 11px and up. */
export const AXIS: CSSProperties = { fontSize: 11, fontVariantNumeric: "tabular-nums" };

/** The line in a table's "i" where some heads are the league's categories. */
export const MARK_NOTE = "A darker column head is one of this league's categories.";
