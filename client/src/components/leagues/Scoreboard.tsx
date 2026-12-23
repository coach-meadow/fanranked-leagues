/**
 * "The Scoreboard" layout, first built for the Best Ball room page (RoomPage) and shared
 * with the Grand Prize page: a two-column grid with a full-bleed navy band for the hero, a white card
 * hanging off the band on the right (under the band on a phone), its stats row, and the cards below with display
 * headings. One home for these pieces, so the pages that use them look the same.
 */
import type { ReactNode } from "react";
import { DiamondLattice } from "@/components/DiamondLattice";

/** The display face for the layout's headings: Bebas, navy (white in dark mode). */
export const SCOREBOARD_DISPLAY = "font-display font-normal leading-none text-secondary dark:text-foreground";

/** The band's type: the small meta line, the title (60px, 88px from md), the pitch, and the stats row's `<dl>`. */
export const SCOREBOARD_META = "text-[13px] text-white/80";
export const SCOREBOARD_TITLE = "break-words font-display text-[60px] font-normal leading-[0.9] tracking-[0.5px] text-white md:text-[88px]";
export const SCOREBOARD_PITCH = "mt-4 max-w-[520px] text-pretty text-[15px] leading-relaxed text-white/85 md:text-[17px]";
export const SCOREBOARD_STATS = "mt-8 grid grid-cols-4 gap-x-4 gap-y-5 sm:flex sm:gap-x-12";
/** The grey note at the foot of the card. */
export const SCOREBOARD_NOTE = "mt-4 rounded-[10px] bg-card px-3.5 py-3 text-[13px] leading-relaxed text-foreground/85";
/** The card's heading and a section heading below the band. */
export const SCOREBOARD_CARD_HEAD = `${SCOREBOARD_DISPLAY} text-[30px]`;
export const SCOREBOARD_SECTION_HEAD = `${SCOREBOARD_DISPLAY} text-[32px]`;

/** The page's grid: the band and the card in the first row, the content below; one column on a phone. */
export function ScoreboardGrid({ children }: { children: ReactNode }) {
  return <div className="container mx-auto grid max-w-6xl grid-rows-[auto_1fr] gap-x-12 px-4 lg:grid-cols-[minmax(0,1fr)_380px]">{children}</div>;
}

/**
 * The band: the hero's navy background reaches the window's edges (a full-bleed shadow clipped to its height).
 * `lattice` draws the faint diamond lattice over the navy, edge to edge.
 */
export function ScoreboardBand({ children, testId, lattice = false }: { children: ReactNode; testId?: string; lattice?: boolean }) {
  return (
    <section className={`${lattice ? "relative " : ""}min-w-0 bg-secondary pb-24 pt-10 text-white [box-shadow:0_0_0_100vmax_hsl(var(--secondary))] [clip-path:inset(0_-100vmax)] lg:col-start-1 lg:row-start-1 lg:pb-14 lg:pt-16`} data-testid={testId}>
      {lattice ? <><DiamondLattice onNavy bleed /><div className="relative">{children}</div></> : children}
    </section>
  );
}

/** One number in the band's stats row (a `<dl>`): the value big, its label under it; `accent` in green. */
export function ScoreboardStat({ value, label, accent = false }: { value: string; label: string; accent?: boolean }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="mt-1 text-[12px] text-white/70 md:text-[13px]">{label}</dt>
      <dd className={`font-display text-[32px] leading-none md:text-[44px] ${accent ? "text-[#8CCB6B]" : "text-white"}`}>{value}</dd>
    </div>
  );
}

/** The white card hanging off the band: beside it from lg, overlapping its foot on a phone. */
export function ScoreboardAside({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <aside className="relative z-10 -mt-16 self-start lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-16" data-testid={testId}>
      <div className="rounded-[16px] bg-background p-5 text-foreground shadow-[0_2px_4px_rgba(16,24,40,0.06),0_20px_48px_rgba(16,24,40,0.18)] md:p-7 dark:border dark:border-border">
        {children}
      </div>
    </aside>
  );
}

/** The content under the band and the card, across both columns. */
export function ScoreboardBody({ children }: { children: ReactNode }) {
  return <div className="min-w-0 pt-12 lg:col-span-2 lg:row-start-3">{children}</div>;
}

/** A card below the band: a bordered panel with a display heading. */
export function ScoreboardCard({ title, testId, children }: { title: string; testId?: string; children: ReactNode }) {
  return (
    <section className="rounded-[14px] border border-border bg-background p-6" data-testid={testId}>
      <h3 className={`${SCOREBOARD_DISPLAY} text-[26px]`}>{title}</h3>
      {children}
    </section>
  );
}

/** A card of rule lines: each a bold lead and its text. */
export function RuleCard({ title, lines, testId }: { title: string; lines: readonly { lead: string; text?: string | null }[]; testId?: string }) {
  return (
    <ScoreboardCard title={title} testId={testId}>
      <ul className="mt-4 grid gap-3.5 text-[14px] leading-relaxed text-foreground/85">
        {lines.map((l) => <li key={l.lead}><b className="text-foreground">{l.lead}</b>{l.text ? ` ${l.text}` : ""}</li>)}
      </ul>
    </ScoreboardCard>
  );
}

/** One step of a dated list: a small date block (`top` over `big`) and its title and detail. `now` marks the current step. */
export interface ScoreboardDate { key: string; top: string; big: string; title: string; detail: string; now?: boolean }

/** A card of dated steps (the room's Key Dates). */
export function KeyDatesCard({ title, dates, testId }: { title: string; dates: readonly ScoreboardDate[]; testId?: string }) {
  return (
    <ScoreboardCard title={title} testId={testId}>
      <ol className="mt-4 grid gap-3.5">
        {dates.map((d) => (
          <li key={d.key} className="flex gap-3.5">
            <div className={`w-[52px] shrink-0 rounded-lg py-1.5 text-center ${d.now ? "bg-primary/10 text-primary" : "bg-muted text-secondary dark:text-foreground"}`}>
              <div className={`text-[11px] font-bold ${d.now ? "" : "text-muted-foreground"}`}>{d.top}</div>
              <div className="font-display text-[20px] leading-none">{d.big}</div>
            </div>
            <div className="text-[14px] leading-relaxed text-foreground/85"><b className="text-foreground">{d.title}.</b> {d.detail}</div>
          </li>
        ))}
      </ol>
    </ScoreboardCard>
  );
}
