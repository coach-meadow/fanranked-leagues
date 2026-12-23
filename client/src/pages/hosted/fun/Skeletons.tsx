/**
 * Placeholders shaped like the league screens (speed pass, Sep 26 2026). Each
 * one takes the rows, heights and paddings of the view it stands in for, so
 * the real content lands where the gray bars were and nothing below it jumps.
 * They replace "Loading." lines inside the tabs; the tab chunks' own Suspense
 * fallbacks live in the league shell.
 *
 * Every placeholder is aria-hidden with one screen-reader line, so a reader
 * hears "Loading" once, not forty bars.
 */
import type { CSSProperties, ReactNode } from "react";
import { OnLattice } from "@/components/DiamondLattice";
import { PLACE_COLUMN, PODIUM_COLUMNS, PODIUM_PHONE_HEAD, placeRows, placeSize, podiumGridPad, podiumNameBox, podiumNameLine, type PodiumPlace } from "./podiumGeometry";

const bar = "animate-pulse rounded bg-muted";

/** A gray bar. `w` is any CSS width ("60%", 120); `h` is its height in pixels. */
export function Bar({ w = "100%", h = 12, className = "", style }: { w?: number | string; h?: number; className?: string; style?: CSSProperties }) {
  return <span aria-hidden className={`block ${bar} ${className}`} style={{ width: w, height: h, ...style }} />;
}

function Frame({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="sr-only">{label}</span>
      <div aria-hidden>{children}</div>
    </div>
  );
}

/** Widths that vary row to row so the placeholder reads as names, not a grid of equal bars. */
const NAME_W = ["62%", "48%", "71%", "55%", "66%", "44%", "58%", "69%", "51%", "63%"];
const nameW = (i: number) => NAME_W[i % NAME_W.length];

/** The standings grid: a header rule, then one row a team at the grid's row height (measured: 36px, 46px for the
 *  phone's banded rows under a 44px two-line head). */
export function StandingsSkeleton({ pad = "px-4", rows = 10, rowH = 36, headH = 22, cols = 3 }: { pad?: string; rows?: number; rowH?: number; headH?: number; cols?: number }) {
  return (
    <Frame label="Loading the standings.">
      <div className={`flex items-center border-b-2 border-border ${pad}`} style={{ height: headH }}><Bar w={120} h={10} /></div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={`flex items-center gap-2 border-b border-border/70 ${pad} ${i % 2 === 1 ? "bg-card" : ""}`} style={{ height: rowH }}>
          <Bar w={12} h={10} />
          <Bar w={nameW(i)} h={11} className="flex-1" style={{ maxWidth: nameW(i) }} />
          <span className="ml-auto flex gap-2">{Array.from({ length: cols }, (_, k) => <Bar key={k} w={34} h={10} />)}</span>
        </div>
      ))}
    </Frame>
  );
}

/** The season podium (PastSeasonHome PastPodium) while its season loads, or while the League tab decides which season it
 *  shows: 2nd, 1st and 3rd on the podium's own grid (./podiumGeometry) and lattice, so the podium lands where the shapes
 *  were.
 *  `head` adds the phone League tab's head row (the title and the season picker) and its See full season line; the
 *  desktop card draws its own CardHead. */
export function PodiumSkeleton({ desktop = false, head = false }: { desktop?: boolean; head?: boolean }) {
  const place = (p: PodiumPlace) => {
    const z = placeSize(desktop, p);
    const line = podiumNameLine(desktop);
    return (
      <div key={p} className={PLACE_COLUMN} style={{ gridTemplateRows: placeRows(desktop, p) }}>
        <Bar w={Math.round(z.num * 0.5)} h={Math.round(z.num * 0.8)} />
        <Bar w={z.av} h={z.av} className="rounded-full" />
        <span className="flex w-full items-center justify-center" style={{ height: podiumNameBox(desktop) }}><Bar w="80%" h={line - 8} /></span>
        <Bar w="55%" h={10} />
        <Bar w="45%" h={10} />
      </div>
    );
  };
  return (
    <Frame label="Loading the season's podium.">
      {head && (
        <>
          <div className={PODIUM_PHONE_HEAD}><Bar w={130} h={26} /><Bar w={96} h={32} /></div>
          <div className="flex h-[18px] items-center justify-end px-4"><Bar w={92} h={10} /></div>
        </>
      )}
      <OnLattice>
        <div className={`grid items-end ${podiumGridPad(desktop)}`} style={{ gridTemplateColumns: PODIUM_COLUMNS }}>
          {place(2)}{place(1)}{place(3)}
        </div>
      </OnLattice>
    </Frame>
  );
}

/** Matchup cards: the two teams stacked, the score on the right, one card per matchup (measured: 170px with the
 *  category chips). */
export function MatchupCardsSkeleton({ pad = "px-4", count = 5, chips = false }: { pad?: string; count?: number; chips?: boolean }) {
  const team = (i: number) => (
    <div className="flex items-center gap-2.5">
      <Bar w={28} h={28} className="shrink-0 rounded-full" />
      <div className="flex min-w-0 flex-1 flex-col gap-1"><Bar w={nameW(i)} h={13} /><Bar w={64} h={9} /></div>
    </div>
  );
  return (
    <Frame label="Loading the matchups." className={`${pad} flex flex-col gap-3 py-3`}>
      <div className="flex flex-col gap-3">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="rounded-lg border border-border bg-background p-3" style={{ height: chips ? 170 : 90 }}>
            <div className="grid items-start gap-3" style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
              <div className="flex min-w-0 flex-col gap-2">{team(i)}{team(i + 3)}</div>
              <div className="flex flex-col items-end gap-1.5 pt-0.5"><Bar w={56} h={26} /><Bar w={48} h={12} /></div>
            </div>
            {chips && <div className="mt-3 flex gap-1.5 border-t border-border/70 pt-2.5">{Array.from({ length: 6 }, (_, k) => <Bar key={k} w={36} h={18} />)}</div>}
          </div>
        ))}
      </div>
    </Frame>
  );
}

/** The desktop week ledger: one 46px line a matchup, two names meeting two numbers in the middle. */
export function LedgerSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <Frame label="Loading the matchups.">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={`grid min-h-[46px] items-center gap-3 border-b border-border/70 px-6 py-2 ${i % 2 === 1 ? "bg-card" : ""}`} style={{ gridTemplateColumns: "minmax(0,1fr) 44px 12px 44px minmax(0,1fr)" }}>
          <Bar w={nameW(i)} h={13} className="justify-self-end" /><Bar w={32} h={22} className="justify-self-end" /><span /><Bar w={32} h={22} /><Bar w={nameW(i + 4)} h={13} />
        </div>
      ))}
    </Frame>
  );
}

/**
 * The matchup detail: the score head, the category bands and the box score.
 * Heights follow MatchupDetail's ScoreHead and CatBands.
 */
export function MatchupDetailSkeleton({ pad = "px-4", cats = 10 }: { pad?: string; cats?: number }) {
  return (
    <Frame label="Loading the matchup.">
      <div className={`${pad} flex items-center justify-between gap-4 py-4`}>
        <div className="flex min-w-0 flex-1 items-center gap-2.5"><Bar w={40} h={40} className="shrink-0 rounded-full" /><div className="flex flex-1 flex-col gap-1.5"><Bar w="70%" h={14} /><Bar w={70} h={10} /></div></div>
        <Bar w={90} h={34} />
        <div className="flex min-w-0 flex-1 items-center justify-end gap-2.5"><div className="flex flex-1 flex-col items-end gap-1.5"><Bar w="70%" h={14} /><Bar w={70} h={10} /></div><Bar w={40} h={40} className="shrink-0 rounded-full" /></div>
      </div>
      <div className={`${pad} flex flex-col gap-1.5 pb-3`}>
        {Array.from({ length: cats }, (_, i) => (
          <div key={i} className="grid h-[26px] items-center gap-2" style={{ gridTemplateColumns: "minmax(0,1fr) 44px minmax(0,1fr)" }}>
            <Bar w={`${30 + ((i * 17) % 50)}%`} h={10} className="justify-self-end" /><Bar w={28} h={10} className="justify-self-center" /><Bar w={`${25 + ((i * 23) % 55)}%`} h={10} />
          </div>
        ))}
      </div>
    </Frame>
  );
}

/**
 * The team day: the totals strip, the buttons row, then the hitters and the
 * pitchers as slot rows. Heights measured on the sample dynasty league: phone totals 122, buttons 62, section head 58, row 58; desktop totals
 * 123, buttons 50, title 34, table head 27, row 47.
 */
export function RosterSkeleton({ compact = false, hitters = 16, pitchers = 10 }: { compact?: boolean; hitters?: number; pitchers?: number }) {
  const m = compact
    ? { pad: "px-4", totals: 122, buttons: 62, head: 58, thead: 0, row: 58 }
    : { pad: "px-6", totals: 123, buttons: 50, head: 34, thead: 27, row: 47 };
  const section = (title: string, n: number, offset: number) => (
    <div className={compact ? "" : "px-6 pb-2"}>
      <div className={`flex items-center justify-between ${compact ? "border-b-2 border-border bg-background px-4" : ""}`} style={{ height: m.head }}><Bar w={title === "Hitters" ? 70 : 76} h={16} /><Bar w={110} h={10} /></div>
      {m.thead > 0 && <div className="flex items-center border-b border-border/70 bg-card px-2" style={{ height: m.thead }}><Bar w="100%" h={9} /></div>}
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className={`flex items-center gap-2.5 border-b border-border/60 ${compact ? "px-4" : "px-2"} ${i % 2 === 1 ? "bg-card" : ""}`} style={{ height: m.row }}>
          <Bar w={26} h={11} className="shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col gap-1"><Bar w={nameW(i + offset)} h={12} /><Bar w={compact ? "40%" : 90} h={9} /></div>
          {!compact && <span className="flex gap-2">{Array.from({ length: 8 }, (_, k) => <Bar key={k} w={30} h={10} />)}</span>}
        </div>
      ))}
    </div>
  );
  return (
    <Frame label="Loading the roster.">
      <div className={`${m.pad} flex items-center gap-3 border-b border-border/60`} style={{ height: m.totals }}>{Array.from({ length: compact ? 5 : 9 }, (_, k) => <Bar key={k} w={compact ? "18%" : 64} h={36} />)}</div>
      <div className={`${m.pad} flex items-center`} style={{ height: m.buttons }}><Bar w={150} h={32} className="rounded-md" /></div>
      {section("Hitters", hitters, 0)}
      {section("Pitchers", pitchers, 5)}
    </Frame>
  );
}

/** The players board rows under the board's own header: phone rows (name block, then the stat line) or desktop's
 *  46px table rows. */
export function BoardSkeleton({ compact = false, rows = 20 }: { compact?: boolean; rows?: number }) {
  if (compact) {
    return (
      <Frame label="Loading the player pool.">
        {Array.from({ length: rows }, (_, i) => (
          // The Players tab's phone row: 8px padding, a 40px top line, a 4px gap and the 16px stat line.
          <div key={i} className={`flex flex-col gap-1 border-b border-border/60 px-4 py-2 ${i % 2 ? "bg-secondary/[0.04]" : "bg-background"}`}>
            <div className="flex min-h-10 items-center gap-2">
              <Bar w={18} h={18} className="shrink-0" />
              <Bar w={44} h={40} className="shrink-0 rounded-lg" />
              <div className="flex min-w-0 flex-1 flex-col gap-1"><Bar w={nameW(i)} h={15} /><Bar w="70%" h={12} /></div>
              <Bar w={32} h={32} />
            </div>
            <div className="flex h-4 items-center"><Bar w="100%" h={12} /></div>
          </div>
        ))}
      </Frame>
    );
  }
  return (
    <Frame label="Loading the player pool.">
      {/* The desktop Players table: 52px rows, star and Add, the 230px name block, the next game, then the numbers. */}
      <div className="flex h-[58px] items-end gap-3 border-b border-border px-4 pb-2.5">
        <Bar w={84} h={10} className="shrink-0" /><Bar w={230} h={10} className="shrink-0" />
        <span className="flex flex-1 justify-end gap-3">{Array.from({ length: 12 }, (_, k) => <Bar key={k} w={34} h={10} />)}</span>
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-[52px] items-center gap-3 border-b border-border/50 px-4">
          <Bar w={18} h={18} className="shrink-0" />
          <Bar w={56} h={32} className="shrink-0 rounded-lg" />
          <div className="flex w-[230px] shrink-0 flex-col gap-1.5"><Bar w={nameW(i)} h={13} /><Bar w="55%" h={10} /></div>
          <div className="flex w-[70px] shrink-0 flex-col gap-1.5"><Bar w={44} h={11} /><Bar w={52} h={9} /></div>
          <span className="flex flex-1 justify-end gap-3">{Array.from({ length: 12 }, (_, k) => <Bar key={k} w={34} h={11} />)}</span>
        </div>
      ))}
    </Frame>
  );
}

/** A league home card body: a short list of lines at the card's row height. */
export function CardRowsSkeleton({ pad = "px-4", rows = 4, rowH = 44, label = "Loading." }: { pad?: string; rows?: number; rowH?: number; label?: string }) {
  return (
    <Frame label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={`flex items-center gap-2.5 border-b border-border/60 ${pad}`} style={{ height: rowH }}>
          <Bar w={nameW(i)} h={12} className="flex-1" style={{ maxWidth: nameW(i) }} />
          <Bar w={48} h={10} className="ml-auto" />
        </div>
      ))}
    </Frame>
  );
}
