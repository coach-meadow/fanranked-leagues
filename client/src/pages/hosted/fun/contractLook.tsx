/**
 * The pieces the contract leagues' desktop cards share, over the league pages' frames (./leagueFrame):
 * the season picker, a sorted table's state, a bar split in colors, and a player's one-line and two-line cells.
 */
import { useMemo, useState, type ReactNode } from "react";
import { TeamBadge } from "@/components/ui/team-badge";
import type { DeskSort } from "./DesktopShell";
import { FOCUS } from "./AppShell";
import { PlayerName } from "./PlayerCard";

/** Salaries navy, open room and raises green, dead money red: one set of fills on every bar here. */
export const FILL_SALARY = "bg-[#1C3155] dark:bg-[#5B7BAA]";
export const FILL_ROOM = "bg-[#8DB777]";
export const FILL_DEAD = "bg-[#C9463D]";
/** Green above zero, red below. */
export const POS = "font-semibold text-success";
export const NEG = "font-semibold text-destructive";
export const toneCls = (n: number | null | undefined) => (n == null || n === 0 ? "" : n < 0 ? NEG : POS);

/** `n` as a percent of `of`, kept between 0 and 100: a bar's width, never a printed number. */
export const pctOf = (n: number, of: number) => (of > 0 ? Math.min(100, Math.max(0, (n / of) * 100)) : 0);

/** A bar in parts, left to right. */
export function SplitBar({ parts, h = 14, className = "", label }: { parts: { pct: number; fill: string }[]; h?: number; className?: string; label?: string }) {
  return (
    <span role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} className={`flex overflow-hidden rounded-[3px] bg-[#E3E8EE] dark:bg-muted ${className}`} style={{ height: h }}>
      {parts.map((p, i) => <i key={i} className={`block h-full shrink-0 ${p.fill}`} style={{ width: `${p.pct}%` }} />)}
    </span>
  );
}

/** Underlined text tabs under an Open Sheet's head: the seasons of a rail card. */
export function TextPicks({ items, active, onChange, label }: { items: { key: string; label: string }[]; active: string; onChange: (k: string) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-x-4 pb-1.5 pt-2">
      {items.map((t) => (
        <button key={t.key} type="button" aria-pressed={t.key === active} data-no-touch-target onClick={() => onChange(t.key)}
          className={`border-b-2 pb-0.5 text-[12.5px] font-semibold ${FOCUS} ${t.key === active ? "border-primary text-secondary dark:text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{t.label}</button>
      ))}
    </div>
  );
}

/** Rows sorted by the column picked in a DeskTable: text from A first, numbers from the biggest, blanks last. */
export function useSorted<T>(rows: readonly T[], by: Record<string, (r: T) => number | string | null | undefined>, start: DeskSort): { rows: T[]; sort: DeskSort; onSort: (key: string) => void } {
  const [sort, setSort] = useState<DeskSort>(start);
  const sorted = useMemo(() => {
    const get = by[sort.key];
    if (!get) return [...rows];
    const sign = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const x = get(a), y = get(b);
      if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1;
      return sign * (typeof x === "string" || typeof y === "string" ? String(x).localeCompare(String(y)) : x - y);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `by` is a literal of pure getters, new on every render
  }, [rows, sort]);
  const onSort = (key: string) => setSort((s) => {
    if (s.key === key) return { key, dir: s.dir === "asc" ? "desc" : "asc" };
    const first = rows.map((r) => by[key]?.(r)).find((v) => v != null);
    return { key, dir: typeof first === "string" ? "asc" : "desc" };
  });
  return { rows: sorted, sort, onSort };
}

const NAME = "whitespace-nowrap font-semibold text-primary";

/** A player on one line: his name, his club and what follows it (positions). */
export function PlayerLine({ id, name, club, extra, className = "" }: { id: string; name: string; club?: string | null; extra?: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap ${className}`}>
      <PlayerName id={id} name={name} noTouchTarget className={NAME} />
      {club && <TeamBadge team={club} />}
      {extra && <span className="text-[11.5px] font-normal text-muted-foreground">{extra}</span>}
    </span>
  );
}

/** A player on two lines: his name over his club and details. */
export function PlayerTwo({ id, name, club, extra }: { id: string; name: string; club?: string | null; extra?: ReactNode }) {
  return (
    <span className="block">
      <PlayerName id={id} name={name} noTouchTarget className={NAME} />
      <span className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-[11.5px] font-normal text-muted-foreground">{club && <TeamBadge team={club} />}{extra && <span>{extra}</span>}</span>
    </span>
  );
}

/** The green text button that opens, closes or leads somewhere, inside a card's body. */
export function TextButton({ children, onClick, expanded, className = "" }: { children: ReactNode; onClick: () => void; expanded?: boolean; className?: string }) {
  return <button type="button" data-no-touch-target aria-expanded={expanded} onClick={onClick} className={`whitespace-nowrap text-[12.5px] font-semibold text-primary hover:underline ${FOCUS} ${className}`}>{children}</button>;
}

/** A row's outlined action, with its rule as a hint. */
export function RowButton({ children, onClick, disabled, title, label, className = "" }: { children: ReactNode; onClick: () => void; disabled?: boolean; title?: string; label?: string; className?: string }) {
  return (
    <button type="button" data-no-touch-target onClick={onClick} disabled={disabled} title={title} aria-label={label}
      className={`inline-flex h-[30px] items-center justify-center whitespace-nowrap rounded-md border border-border bg-background px-2.5 text-[12px] font-bold hover:bg-card disabled:opacity-45 ${FOCUS} ${className}`}>{children}</button>
  );
}
