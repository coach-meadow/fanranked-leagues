/**
 * The desktop player table every format shares: the dynasty
 * roster row as a table. A row is the two-line player cell (name over the
 * team badge and positions, no avatar), the game cell (the lineup mark, v or
 * @, the badge, then the time, the inning and score, or Final), a run of stat
 * columns under a group label ("2026 regular season"), and an actions cell.
 * Names never truncate: the player column measures the longest name in its
 * font, the stat columns are fixed, and a card narrower than the columns
 * scrolls the table sideways (the roster table's rule, PlayoffDraft.tsx).
 */
import { useMemo, type ReactNode } from "react";
import { textMeasurer } from "@/lib/textWidth";
import { TeamBadge } from "@/components/ui/team-badge";
import { PlayerName } from "./PlayerCard";
import { GameLine } from "./LineupMark";
import { isRateCat } from "./rosterRow";

export interface PlayerTableRow {
  key: string;
  id: string;
  name: string;
  team?: string | null;
  positions?: string;
  /** After the positions on the second line: an IL square, "used Sep 3", a saved star. */
  extra?: ReactNode;
  /** Something after the name on its line. */
  nameExtra?: ReactNode;
  /** A game the GameLine understands; undefined hides the game column's content for this row. */
  game?: any;
  /** The lineup mark beside the matchup (batting spot, P, red X). */
  mark?: ReactNode;
  /** The stat cells, already formatted, in the table's column order. */
  stats: string[];
  /** Cells for the `before` columns (between the game and the stats) and the `after` columns (after the stats). */
  before?: ReactNode[];
  after?: ReactNode[];
  actions?: ReactNode;
  dim?: boolean;
  tone?: "primary" | "foreground" | "muted";
  className?: string;
}

export interface PlayerTableCol { label: string; width?: number; align?: "left" | "right" }

export function useNameColW(names: string[], px = 13, min = 176): number {
  const key = names.join("|");
  return useMemo(() => {
    const text = textMeasurer();
    const measure = (t: string) => text(t, "600", px);
    let w = 0;
    for (const n of names) w = Math.max(w, measure(n));
    return Math.max(min, Math.ceil(w) + 24);
  }, [key, px, min]);
}

/** The two-line player cell (the roster's): name on top, team badge and positions under it. No avatar. */
export function PlayerLine({ id, name, team, positions, extra, nameExtra, tone = "primary" }: { id?: string; name: string; team?: string | null; positions?: string; extra?: ReactNode; nameExtra?: ReactNode; tone?: "primary" | "foreground" | "muted" }) {
  const cls = tone === "muted" ? "text-muted-foreground" : tone === "foreground" ? "text-foreground" : "text-primary";
  return (
    <div className="min-w-0">
      <div className={`flex items-center gap-1 whitespace-nowrap font-semibold leading-[19.5px] ${cls}`}>{id ? <PlayerName id={id} name={name} /> : name}{nameExtra}</div>
      <div className="flex items-center gap-1.5 whitespace-nowrap text-[11px] leading-[16.5px] text-muted-foreground">{team && <TeamBadge team={team} />}{positions && <span>{positions}</span>}{extra}</div>
    </div>
  );
}

export function PlayerTable({ label, cols, group, rows, before = [], after = [], hasActions, actionsWidth = 110, gameLabel = "Game", footer, compact = false }: {
  /** The player column's header: "Hitter", "Pitcher", "Player". */
  label: string;
  /** Stat column labels; the first is the lead cell (H/AB or IP). */
  cols: string[];
  /** The group label over the stat columns, "2026 regular season". */
  group?: string;
  rows: PlayerTableRow[];
  before?: PlayerTableCol[];
  after?: PlayerTableCol[];
  hasActions?: boolean;
  actionsWidth?: number;
  gameLabel?: string;
  footer?: ReactNode;
  compact?: boolean;
}) {
  const nameW = useNameColW(rows.map((r) => r.name), compact ? 12.5 : 13, compact ? 148 : 160);
  const gameW = compact ? 100 : 112;
  const statW = (c: string, i: number) => (i === 0 ? 60 : isRateCat(c) ? 42 : 36);
  const beforeW = before.reduce((a, c) => a + (c.width ?? 90), 0);
  const afterW = after.reduce((a, c) => a + (c.width ?? 90), 0);
  const minW = nameW + gameW + beforeW + cols.reduce((a, c, i) => a + statW(c, i), 0) + afterW + (hasActions ? actionsWidth : 0) + 16;
  const th = (t: string, align: "left" | "right", extra = "", key?: string) => <th key={key ?? t} className={`whitespace-nowrap border-b border-border bg-card px-2 py-2 text-[11px] font-bold text-muted-foreground ${align === "right" ? "text-right" : "text-left"} ${extra}`}>{t}</th>;
  const showGroup = !!group && cols.length > 0;
  return (
    <div className="overflow-x-auto">
      <table className={`w-full table-fixed border-collapse ${compact ? "text-[12.5px]" : "text-[13px]"}`} style={{ minWidth: minW }}>
        <colgroup>
          <col style={{ width: nameW }} /><col style={{ width: gameW }} />
          {before.map((c, i) => <col key={`b${i}`} style={{ width: c.width ?? 90 }} />)}
          {cols.map((c, i) => <col key={`s${i}`} style={{ width: statW(c, i) }} />)}
          {after.map((c, i) => <col key={`a${i}`} style={{ width: c.width ?? 90 }} />)}
          {hasActions && <col style={{ width: actionsWidth }} />}
        </colgroup>
        <thead>
          {showGroup && (
            <tr>
              <th colSpan={2 + before.length} className="border-b border-border/70 bg-background" />
              <th colSpan={cols.length} className="border-b border-border/70 border-l border-border/70 bg-background px-2 py-1.5 text-center text-[11px] font-bold text-muted-foreground">{group}</th>
              {(after.length > 0 || hasActions) && <th colSpan={after.length + (hasActions ? 1 : 0)} className="border-b border-border/70 border-l border-border/70 bg-background" />}
            </tr>
          )}
          <tr>
            {th(label, "left", "pl-3", "name")}{th(gameLabel, "right", "border-l border-border/70", "game")}
            {before.map((c, i) => th(c.label, c.align ?? "left", "", `b${i}`))}
            {cols.map((c, i) => th(c, "right", i === 0 ? "border-l border-border/70" : "", `s${i}`))}
            {after.map((c, i) => th(c.label, c.align ?? "left", i === 0 ? "border-l border-border/70" : "", `a${i}`))}
            {hasActions && th("", "right", "", "act")}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.key} className={`h-[46px] border-b border-border/70 ${i % 2 ? "bg-card" : "bg-background"} ${r.dim ? "opacity-45" : ""} ${r.className ?? ""}`}>
              <td className="overflow-hidden whitespace-nowrap py-[5px] pl-3 pr-2"><PlayerLine id={r.id} name={r.name} team={r.team} positions={r.positions} extra={r.extra} nameExtra={r.nameExtra} tone={r.tone} /></td>
              <td className="whitespace-nowrap border-l border-border/70 px-2 py-[5px] text-[11px] text-muted-foreground">
                {r.game !== undefined && <div className="flex justify-end"><GameLine g={r.game} stacked mark={<span className="inline-flex w-4 shrink-0 justify-center">{r.mark}</span>} /></div>}
              </td>
              {before.map((c, k) => <td key={`b${k}`} className={`whitespace-nowrap px-2 py-[5px] ${c.align === "right" ? "text-right tabular-nums" : ""}`}>{r.before?.[k] ?? ""}</td>)}
              {r.stats.map((v, k) => <td key={`s${k}`} className={`whitespace-nowrap px-1.5 py-[5px] text-right tabular-nums ${k === 0 ? "border-l border-border/70" : ""}`}>{v}</td>)}
              {after.map((c, k) => <td key={`a${k}`} className={`whitespace-nowrap px-2 py-[5px] ${k === 0 ? "border-l border-border/70" : ""} ${c.align === "right" ? "text-right tabular-nums" : ""}`}>{r.after?.[k] ?? ""}</td>)}
              {hasActions && <td className="whitespace-nowrap px-2 py-[5px] text-right"><div className="flex items-center justify-end gap-1.5">{r.actions}</div></td>}
            </tr>
          ))}
        </tbody>
      </table>
      {footer && <div className="px-6 py-2.5 text-[11px] text-muted-foreground">{footer}</div>}
    </div>
  );
}
