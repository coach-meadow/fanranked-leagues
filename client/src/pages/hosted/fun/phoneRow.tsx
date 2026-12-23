/**
 * The phone player row and its pieces, shared by the league Players tab and the live draft room's phone list. One tight row per player: star, a 44 by 40
 * action button, the name on one line over team, positions, marks and the next game, the rank and a big
 * value at the right, then the stat line on the column band's grid. The chips are the 32px pills of the
 * Players tab's control strip.
 */
import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
// AppShell's HIT (a 6px invisible hit area around small controls), repeated here so this file carries no
// AppShell import (AppShell reads the Supabase env at load, which the node tests do not have).
const HIT = "relative before:absolute before:-inset-1.5 before:content-['']";

// One scrolling row under the Hitters / Pitchers toggle carries the search
// toggle, the scope, and the position and team pickers as 32px chips, so the
// list starts two rows down instead of three and the scope words never truncate.
export const chipCls = (active: boolean) => `${HIT} inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-3 text-[12px] font-semibold ${active ? "border-secondary bg-secondary text-secondary-foreground" : "border-border bg-background text-foreground"}`;

export function Chip({ active = false, onClick, label, children }: { active?: boolean; onClick: () => void; label: string; children?: ReactNode }) {
  return <button type="button" aria-pressed={active} aria-label={label} onClick={onClick} className={chipCls(active)}>{children ?? label}</button>;
}

/** A chip with the platform's own select menu over it: the chip shows the choice, the transparent select takes the tap. */
export function ChipSelect({ label, value, options, onChange, allLabel = "All", bare = false }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; /** The empty choice; null leaves it out (a select with no "all"). */ allLabel?: string | null; /** Show only the choice, not "Label: choice". */ bare?: boolean }) {
  const chosen = options.find((o) => o.value === value);
  const active = allLabel == null ? true : value !== "";
  return (
    <span className="relative inline-flex shrink-0">
      <span className={chipCls(active)} aria-hidden>{bare ? "" : `${label}: `}{chosen?.label ?? allLabel ?? ""}<ChevronDown className="h-3.5 w-3.5" /></span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className="absolute inset-0 h-full w-full cursor-pointer opacity-0">
        {allLabel != null && <option value="">{allLabel}</option>}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </span>
  );
}

/**
 * The column band's layout for `n` cells: past eleven the band and every stat line wrap into two rows, so
 * nothing scrolls sideways. The lead cell is 50px; every cell after it gets an equal share.
 */
export function phoneBand(n: number) {
  const wrap = n > 11;
  const per = wrap ? Math.ceil(n / 2) : n;
  const chunks = <T,>(xs: T[]): T[][] => (wrap ? [xs.slice(0, per), xs.slice(per)] : [xs]);
  const gridFor = (k: number) => {
    const m = (wrap ? (k === 0 ? per : n - per) : n);
    return { gridTemplateColumns: k === 0 ? `50px repeat(${Math.max(1, m - 1)}, minmax(0, 1fr))` : `repeat(${m}, minmax(0, 1fr))` };
  };
  return { wrap, chunks, gridFor };
}

/** The sticky column band over the rows; each label sorts. */
export function PhoneBandHeader({ cols, sortKey, sortArrow, onSort }: { cols: { label: string; key: string }[]; sortKey: string | null | undefined; sortArrow: ReactNode; onSort: (key: string) => void }) {
  const band = phoneBand(cols.length);
  return (
    <div className="sticky top-0 z-10 border-y border-border/70 bg-muted px-4">
      {band.chunks(cols).map((part, k) => (
        <div key={k} className="grid h-[30px] items-center text-[10.5px] font-bold text-muted-foreground" style={band.gridFor(k)}>
          {part.map(({ label, key }) => (
            <button key={key} type="button" data-no-touch-target="" onClick={() => onSort(key)} className={`h-[30px] text-center ${sortKey === key ? "text-foreground" : ""}`}>
              {label}{sortKey === key ? <span className="text-[10px]"> {sortArrow}</span> : null}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

/** One player: the top line (star, action, name block, right cluster) and the stat line on the band's grid. */
export function PhonePlayerRow({ zebra, dim = false, highlight = false, star, action, name, meta, right, cells, cellLabels, onOpen, testId, metaOneLine = false }: {
  zebra: boolean; dim?: boolean; highlight?: boolean;
  /** The draft room: team, positions, tags and series stay on one line so every row is the same height. */
  metaOneLine?: boolean;
  star: ReactNode; action: ReactNode; name: ReactNode; meta: ReactNode; right: ReactNode;
  /** The stat line, lead cell first; null leaves the line out. */
  cells: ReactNode[] | null;
  /** Labels over this row's own stat line, for a list that mixes hitters and pitchers (no shared band header). */
  cellLabels?: string[];
  /** Tapping the row's empty space opens the player (the draft room's card). */
  onOpen?: () => void; testId?: string;
}) {
  const band = cells ? phoneBand(cells.length) : null;
  return (
    <div className={`flex flex-col gap-1 border-b border-border/60 px-4 py-2 ${highlight ? "bg-primary/5" : zebra ? "bg-secondary/[0.04]" : "bg-background"} ${dim ? "opacity-50" : ""}`} onClick={onOpen} data-testid={testId}>
      <div className="flex min-h-10 items-center gap-2">
        {star}
        {action}
        <div className={`flex ${metaOneLine ? "min-w-0 " : ""}flex-1 flex-col gap-[3px]`}>
          <div className="whitespace-nowrap text-[15px] font-semibold leading-[18px] text-primary">{name}</div>
          <div className={metaOneLine ? "flex h-4 flex-nowrap items-center gap-x-[5px] overflow-hidden text-[12px] leading-4 text-muted-foreground" : "flex flex-wrap items-center gap-x-[5px] gap-y-0.5 text-[12px] leading-4 text-muted-foreground"}>{meta}</div>
        </div>
        {right}
      </div>
      {band && cells && cellLabels && band.chunks(cellLabels).map((part, k) => (
        <div key={`l${k}`} className="grid h-3.5 items-center text-[10px] font-semibold leading-3 text-muted-foreground" style={band.gridFor(k)}>
          {part.map((v, j) => <span key={j} className="whitespace-nowrap text-center">{v}</span>)}
        </div>
      ))}
      {band && cells && band.chunks(cells).map((part, k) => (
        <div key={k} className="grid h-4 items-center text-[12.5px] leading-4 tabular-nums text-foreground" style={band.gridFor(k)}>
          {part.map((v, j) => <span key={j} className="whitespace-nowrap text-center">{v}</span>)}
        </div>
      ))}
    </div>
  );
}

/** The phone's four-number list (league look Round 2): each row is the name block, then one narrow cell a number. */
const fourGrid = (nameW: number, n: number) => ({ gridTemplateColumns: `minmax(${nameW}px, 1fr) repeat(${n}, 48px)` });

/** The header over a four-number list: the name's head, then a sorting button per number, the sorted one banded. */
export function PhoneFourHead({ label, cols, nameW, sortKey, sortArrow, onSort }: { label: string; cols: { key: string; label: string; sortKey: string | null }[]; nameW: number; sortKey: string | null | undefined; sortArrow: ReactNode; onSort: (key: string) => void }) {
  return (
    <div className="sticky top-0 z-10 grid h-[34px] w-max min-w-full items-center border-y border-border/70 bg-background text-[11.5px] font-bold text-muted-foreground" style={fourGrid(nameW, cols.length)}>
      <span className="pl-3">{label}</span>
      {cols.map((c) => (c.sortKey
        ? <button key={c.key} type="button" data-no-touch-target="" onClick={() => onSort(c.sortKey as string)} className={`h-full whitespace-nowrap pr-1.5 text-right ${sortKey === c.sortKey ? "bg-secondary/[0.06] text-foreground" : ""}`}>{c.label}{sortKey === c.sortKey ? <span className="text-[9px]"> {sortArrow}</span> : null}</button>
        : <span key={c.key} className="whitespace-nowrap pr-1.5 text-right">{c.label}</span>))}
    </div>
  );
}

/** One player on a four-number list: the name on one line over its sub line, then his numbers. */
export function PhoneFourRow({ nameW, action, name, sub, cells, tint = false }: { nameW: number; action: ReactNode; name: ReactNode; sub: ReactNode; cells: { key: string; on: boolean; value: ReactNode }[]; tint?: boolean }) {
  return (
    <div className={`grid min-h-[54px] w-max min-w-full items-stretch border-b border-border/60 text-[14px] tabular-nums ${tint ? "bg-primary/[0.08]" : "bg-background"}`} style={fourGrid(nameW, cells.length)}>
      <div className="flex items-center gap-1.5 py-1.5 pl-3 pr-1">
        {action}
        <div className="flex flex-col gap-0.5">
          <div className="whitespace-nowrap font-semibold leading-[18px] text-primary">{name}</div>
          <div className="flex flex-wrap items-center gap-x-[5px] text-[11.5px] leading-4 text-muted-foreground">{sub}</div>
        </div>
      </div>
      {cells.map((c) => <div key={c.key} className={`flex items-center justify-end whitespace-nowrap pr-1.5 ${c.on ? "bg-secondary/[0.06] font-semibold" : ""}`}>{c.value}</div>)}
    </div>
  );
}
