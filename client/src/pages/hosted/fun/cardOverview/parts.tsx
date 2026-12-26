/**
 * The Overview's drawn pieces: the tile, the section head,
 * the Statcast bar, the Latest list and its tags, the table cells and the shading. Layout only: every figure and word
 * arrives worked out from shared/hosted/cardOverview.ts and cardOverviewInSeason.ts.
 */
import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import type { PercentileBand } from "@shared/playerStatsCard";
import { SOURCE_LINK_REL } from "@shared/rankings/sourceCredit";
import { LATEST_TAGS, latestDate, type LatestItem, type OverviewTile, type StatcastBar } from "@shared/hosted/cardOverview";
import type { Shade } from "@shared/hosted/cardOverviewInSeason";

export const SHADE_CLASS: Record<PercentileBand | Shade, string> = {
  g1: "bg-[#E6F2DD] dark:bg-green-500/[0.12]",
  g2: "bg-[#CDE7BA] dark:bg-green-500/[0.22]",
  g3: "bg-[#ABD68E] dark:bg-green-500/[0.34]",
  r1: "bg-[#FCE6E6] dark:bg-red-500/[0.12]",
  r2: "bg-[#F7CDCD] dark:bg-red-500/[0.22]",
  r3: "bg-[#F1ABAB] dark:bg-red-500/[0.34]",
};
/** A league category's column head: the green underline. */
export const LEAGUE_HEAD = "shadow-[inset_0_-3px_0_hsl(var(--primary))] text-foreground";
const TONE_TEXT = { good: "text-primary", bad: "text-destructive" } as const;
const TONE_TILE = { good: "bg-[#F2F8EE] dark:bg-green-500/[0.10]", bad: "bg-[#FDF2F2] dark:bg-red-500/[0.10]" } as const;

/** A section that throws shows one quiet line in its own place; the rest of the card keeps working. */
export function Safe({ children }: { children: ReactNode }) {
  return <ErrorBoundary fallback={<div className="text-[12px] text-muted-foreground" data-testid="overview-section-error">This view did not load.</div>}>{children}</ErrorBoundary>;
}

/** A section head: the title in the display face, a note or link at the right. */
export function Head({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <h3 className="m-0 font-display text-[21px] font-normal leading-none tracking-[0.4px]">{title}</h3>
      {right && <span className="text-right text-[11.5px] text-muted-foreground">{right}</span>}
    </div>
  );
}

/** The link-styled button that opens another tab ("All News", "Full Game Log"); nothing when the card has no such tab. */
export function LinkTo({ label, on }: { label: string; on: (() => void) | null }) {
  return on ? <button type="button" onClick={on} className="font-semibold text-foreground underline-offset-2 hover:text-primary hover:underline">{label}</button> : null;
}

/** One tile: the label, the value in the display face, the line under it. */
export function Tile({ t, big = 24, bandClass, tinted = false, testId }: { t: OverviewTile; big?: number; bandClass?: string; /** The tile's ground takes its tone (Form, a split). */ tinted?: boolean; testId?: string }) {
  const bg = bandClass ?? (tinted && t.tone ? TONE_TILE[t.tone] : "bg-muted");
  return (
    <div className={`flex min-w-0 flex-col gap-0.5 rounded-xl px-3.5 py-3 ${bg}`} data-testid={testId}>
      <div className="text-[11.5px] font-semibold text-muted-foreground">{t.label}</div>
      <div className={`font-display leading-[1.05] ${t.tone ? TONE_TEXT[t.tone] : "text-foreground"}`} style={{ fontSize: big }}>{t.value}</div>
      {t.sub && <div className="text-[11.5px] leading-[1.35] text-muted-foreground">{t.sub}</div>}
    </div>
  );
}

/** A read's own state inside its section: a quiet loading line, or a quiet failure line (the card keeps working). */
export function Pending({ q, what }: { q: Pick<UseQueryResult, "isLoading" | "isError">; what: string }) {
  if (q.isLoading) return <div className="text-[12px] text-muted-foreground">Loading {what}.</div>;
  if (q.isError) return <div className="text-[12px] text-muted-foreground">{capFirst(what)} did not load.</div>;
  return null;
}
const capFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** One Statcast bar: the stat, his value, the bar to his percentile, the percentile. */
export function PctBar({ b }: { b: StatcastBar }) {
  const fill = b.tone === "good" ? "bg-primary" : b.tone === "bad" ? "bg-[#D64545]" : "bg-[#8A93A6]";
  const text = b.tone ? TONE_TEXT[b.tone] : "text-muted-foreground";
  return (
    <div className="grid grid-cols-[110px_56px_minmax(0,1fr)_44px] items-center gap-2.5 text-[12.5px]">
      <span className="text-muted-foreground">{b.label}</span>
      <span className="text-right font-bold tabular-nums">{b.value}</span>
      <div className="relative h-2 rounded bg-border/70"><div className={`absolute inset-y-0 left-0 rounded ${fill}`} style={{ width: `${Math.max(0, Math.min(100, b.pct))}%` }} /></div>
      <span className={`text-right font-bold ${text}`}>{b.pct}th</span>
    </div>
  );
}

const TAG_CLASS: Record<LatestItem["kind"], string> = {
  game: "bg-[#EAF0FB] text-[#1D4ED8] dark:bg-blue-500/15 dark:text-blue-300",
  article: "bg-[color:var(--brand-wash)] text-[color:var(--brand-ink)] dark:bg-green-500/15 dark:text-green-300",
  rank: "bg-[#F3ECFB] text-[#6D28D9] dark:bg-violet-500/15 dark:text-violet-300",
  move: "bg-[#FCE6E6] text-[#B42318] dark:bg-red-500/15 dark:text-red-300",
};
const OUT = /^https?:\/\//;

/** The Latest list: date, the line (a ranking move opens with its board's name, linked to the board's own page), the tag. */
export function LatestList({ items }: { items: readonly LatestItem[] }) {
  if (!items.length) return <div className="text-[12px] text-muted-foreground">Nothing new on him yet.</div>;
  return (
    <div>
      {items.map((it, i) => (
        <div key={`${it.kind}-${it.date}-${i}`} className="flex items-baseline gap-2.5 border-b border-border/70 py-1.5" data-testid="overview-latest-item">
          <span className="w-[46px] flex-none text-[11.5px] text-muted-foreground">{latestDate(it.date)}</span>
          <span className="flex-1 text-[12.5px] leading-[1.4]">
            {it.source && <>{it.source.url ? <a href={it.source.url} target="_blank" rel={SOURCE_LINK_REL} className="font-semibold hover:text-primary hover:underline">{it.source.name}</a> : <b>{it.source.name}</b>}{" "}</>}
            {it.href ? <a href={it.href} {...(OUT.test(it.href) ? { target: "_blank", rel: "noopener noreferrer" } : {})} className="hover:text-primary hover:underline">{it.title}</a> : it.title}
          </span>
          <span className={`inline-block whitespace-nowrap rounded-full px-[7px] py-0.5 text-[10.5px] font-bold ${TAG_CLASS[it.kind]}`}>{LATEST_TAGS[it.kind]}</span>
        </div>
      ))}
    </div>
  );
}

/** The table's cell classes: 12.5px, tabular, right aligned, a hairline under each row. */
export const TH = "whitespace-nowrap border-b border-border px-2 py-[7px] text-right text-[11.5px] font-semibold text-muted-foreground";
export const TD = "whitespace-nowrap border-b border-border/60 px-2 py-[7px] text-right";
export const TABLE = "w-full border-separate border-spacing-0 text-[12.5px] tabular-nums";
