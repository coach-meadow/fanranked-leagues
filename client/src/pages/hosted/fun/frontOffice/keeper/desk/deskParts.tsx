/**
 * The parts the keeper Front Office's desktop pages share under the navy frame (../../../leagueFrame): the Front Office
 * card's head with the views in it, the light bar under it, a team's picture and name, a table drawn from the views' own
 * columns, and the colors and measured width of the charts. What the frame itself draws (Card, CardHead, DeskTable,
 * Segmented, the "i") stays the league page's own.
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { evenStatWidth } from "../../../leagueStats";
import { MY_ROW } from "../../../leagueFrame";
import { Avatar, FOCUS } from "../../../AppShell";
import { DeskTable, type DeskRow } from "../../../DesktopShell";
import { teamInitials } from "@shared/hosted/membersRows";
import type { KfoPlayer } from "@shared/hosted/foKeeperTypes";
import { sortRows, Sub, type SortState } from "../../foParts";
import { KPn } from "../../kdParts";
import { groupsOf, kfoMarks, playerLineFor, type GCol, type KfoProps } from "../kfoProps";

/** What every desktop view is handed: the Front Office's props and each team's picture. */
export interface DeskProps extends KfoProps { logoOf: (franchiseId: string) => string | null }

/** The charts' colors, as fills and strokes an svg takes in both themes. */
export const INK = {
  green: "fill-[color:var(--brand-ink)] dark:fill-primary", navy: "fill-secondary dark:fill-[#8FA3C4]", slate: "fill-[#4B6187] dark:fill-[#8FA3C4]", grey: "fill-[#A9B5C6] dark:fill-[#55647D]",
  greenLine: "stroke-[color:var(--brand-ink)] dark:stroke-primary", navyLine: "stroke-secondary dark:stroke-[#8FA3C4]", greyLine: "stroke-[#8793A5]",
  text: "fill-foreground font-semibold", mute: "fill-muted-foreground", grid: "stroke-border",
} as const;
/** The same colors for a block of the page. */
export const BG = { green: "bg-[color:var(--brand-ink)] dark:bg-primary", grey: "bg-[#B8C3D4] dark:bg-[#55647D]", greyDeep: "bg-[#8793A5]", mine: "bg-primary/10" } as const;

/** The light bar under the head: a second title, or a view's controls. */
export function DeskBar({ title, tinted, children, testId }: { title?: ReactNode; /** On the pale ground of a table's head. */ tinted?: boolean; children?: ReactNode; testId?: string }) {
  return (
    <div className={cn("flex min-h-[50px] flex-wrap items-center gap-x-3.5 gap-y-2 border-b border-border px-5 py-2", tinted && "bg-muted/60")} data-testid={testId}>
      {title && <h4 className="m-0 mr-auto font-display text-[19px] font-normal leading-none text-secondary dark:text-foreground">{title}</h4>}
      {children}
    </div>
  );
}

/** The line that closes a card: a total, or a button that shows the rest. */
export function DeskFoot({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border/70 px-5 py-2.5 text-[12px] text-muted-foreground [&_button]:text-foreground">{children}</div>;
}

/** A team's picture beside its name, which is a button; `sub` is a line under it. */
export function TeamCell({ fo, id, name, sub, size = 28, open, onClick, testId }: { fo: DeskProps; id: string; name: string; sub?: ReactNode; size?: number; /** The button opens and closes the team's roster. */ open?: boolean; onClick: () => void; testId?: string }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5 whitespace-normal">
      <Avatar text={teamInitials(name)} src={fo.logoOf(id)} size={size} teamId={id} />
      <span className="min-w-0">
        <button type="button" data-no-touch-target="" aria-expanded={open} onClick={onClick} data-testid={testId} className={`block text-left font-semibold leading-tight text-primary [overflow-wrap:anywhere] hover:underline ${FOCUS}`}>{name}</button>
        {sub && <span className="mt-0.5 block text-[12px] font-normal leading-tight text-muted-foreground [overflow-wrap:anywhere]">{sub}</span>}
      </span>
    </span>
  );
}

/** A player's name over his club, positions and age. */
export function PlayerCell({ fo, p, off }: { fo: DeskProps; p: KfoPlayer; off?: boolean }) {
  return <><KPn id={p.playerId} name={p.name} off={off} marks={kfoMarks(p)} /><Sub team={p.mlbTeam}>{playerLineFor(fo, p)}</Sub></>;
}

/** A team's name as an owner: "Harbor Hawks' Picks". */
export const ownerOf = (name: string) => (/s$/i.test(name) ? `${name}'` : `${name}'s`);

/** The place in a list, in the display face. */
export const Place = ({ n }: { n: ReactNode }) => <span className="font-display text-[20px] leading-none text-primary">{n}</span>;

export const KeptWord = ({ p }: { p: KfoPlayer }) => <span className={p.kept ? "text-[color:var(--brand-ink)] dark:text-primary" : "text-muted-foreground"}>{p.status}</span>;

/**
 * A table of the frame (DeskTable) from the views' own columns (../../kdParts Col): sorted by the column pressed, the
 * reader's rows green, a line of the total at its foot. Every column that is not left-aligned is a number and takes one
 * width, sized to the widest header; `loose` names a column whose cells hold a sentence, which sizes
 * itself, and `grow` the one that takes the room left (a bar).
 */
export function DeskGrid<R>({ cols, rows, rowKey, sort, onSort, limit, mine, rowCls, after, loose = [], grow, least = 0, tight, className }: {
  cols: readonly GCol<R>[]; rows: readonly R[]; rowKey: (r: R) => string; sort?: SortState<string>; onSort?: (k: string) => void; limit?: number;
  mine?: (r: R) => boolean; /** A row's own look, in place of `mine`. */ rowCls?: (r: R, i: number) => string; after?: (r: R) => ReactNode; loose?: readonly string[]; grow?: string; /** The least a stat column measures, in px. */ least?: number; tight?: boolean; className?: string;
}) {
  const by = sort ? cols.find((c) => c.k === sort.key && c.sv) : undefined;
  const ordered = by?.sv && sort ? sortRows(rows, by.sv, sort.dir) : [...rows];
  const shown = limit ? ordered.slice(0, limit) : ordered;
  const evened = (c: GCol<R>) => !c.l && !loose.includes(c.k);
  const stat = Math.max(least, evenStatWidth(cols.filter(evened).map((c) => `${String(c.label)}${c.sv && sort ? " ▼" : ""}`), [], { headPx: 12, pad: tight ? 14 : 20 }));
  const drawn: DeskRow[] = shown.map((r, i) => ({ key: rowKey(r), cells: Object.fromEntries(cols.map((c) => [c.k, c.cell(r, i)])), className: rowCls ? rowCls(r, i) : mine?.(r) ? MY_ROW : "", after: after?.(r) ?? undefined }));
  const groups = groupsOf(cols);
  return (
    <div className={cn("[&_td]:py-[7px]", tight && "[&_td:not(:first-child):not(:last-child)]:px-[7px] [&_th:not(:first-child):not(:last-child)]:px-[7px]", className)}>
      <DeskTable cols={cols.map((c) => ({ key: c.k, label: String(c.label), align: c.l ? "l" as const : "r" as const, sep: c.sep, noSort: !c.sv, ...(evened(c) ? { width: `${stat}px` } : c.k === grow ? { width: "100%" } : {}) }))}
        rows={drawn} groups={groups.some((g) => g.label) ? groups.map((g) => ({ label: String(g.label ?? ""), span: g.span })) : undefined}
        sort={sort ? { key: sort.key, dir: sort.dir === -1 ? "desc" : "asc" } : undefined} onSort={onSort} />
    </div>
  );
}

/** The menu that marks one team on a chart, or picks the team in view. */
export function TeamSelect({ teams, value, onPick, label, showLabel = false }: { teams: readonly { franchiseId: string; name: string }[]; value: string; onPick: (id: string) => void; label: string; showLabel?: boolean }) {
  return (
    <label className="inline-flex items-center gap-2 text-[12px]">{showLabel && <span>{label}</span>}
      <select value={value} onChange={(e) => onPick(e.target.value)} aria-label={label} className={`h-8 max-w-[210px] rounded-md border border-border bg-background px-2 text-[13px] font-semibold text-foreground ${FOCUS}`}>
        {teams.map((t) => <option key={t.franchiseId} value={t.franchiseId}>{t.name}</option>)}
      </select>
    </label>
  );
}
