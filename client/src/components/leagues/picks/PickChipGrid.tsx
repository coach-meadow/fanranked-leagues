/**
 * The draft picks Board's chip grid: round by round, picks 1 to N in row one,
 * each chip the team holding the pick in a soft wash of its color (franchiseSoftColors), the pick number under the
 * holder's short name, a small tag naming where a traded pick came from and a green ring on yours; the color key under
 * it. One component for every board that draws it: The board is
 * shared/hosted/pickBoard.ts's SeasonBoard; the caller names, colors and abbreviates the teams.
 */
import { Fragment, type CSSProperties, type ReactNode } from "react";
import { franchiseSoftColors } from "@shared/hosted/franchiseColors";
import type { PickCell, SeasonBoard } from "@shared/hosted/pickBoard";

export interface PickChipGridProps {
  board: SeasonBoard;
  /** Rounds drawn in full (boardRounds). */
  rounds: number;
  /** Picks per round (the board's order, or the league's team count). */
  teams: number;
  myId: string | null;
  /** A team's color (franchiseColors), short name (franchiseAbbr) and the name a chip's title and the key print. */
  color: (id: string) => string;
  abbr: (id: string) => string;
  cellName: (id: string) => string;
  /** The color key's teams, in their order. */
  keyTeams: readonly { id: string }[];
  /** A pick's Round Value line, where a league's keepers cost a round. */
  roundValue?: (round: number) => string | null;
  /** Whether a team's keepers will use the pick (its Keeper tag). */
  kept?: (c: PickCell) => boolean;
}

/** The Keeper tag on a pick a team's keepers will use, in the cell's own text color. */
/** A pick chip's look: the holder's soft wash (franchiseSoftColors), its light edge, and the green ring on yours. The one
 *  copy, shared with Draft Setup's Picks Board. */
export function pickChipStyle(hex: string, mine: boolean): CSSProperties {
  const sc = franchiseSoftColors(hex);
  const rings = [mine ? "0 0 0 2px hsl(var(--background)), 0 0 0 4px hsl(var(--primary))" : null, `inset 0 0 0 1px ${sc.line}`].filter(Boolean).join(", ");
  return { background: sc.bg, color: sc.fg, boxShadow: rings };
}

/** The color key under a picks board: each team's short name on its wash, its name, and You on yours. */
export function PickTeamKey({ teams, color, abbr, name, myId }: { teams: readonly { id: string }[]; color: (id: string) => string; abbr: (id: string) => string; name: (id: string) => string; myId: string | null }) {
  return (
    <div className="mt-3.5 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-border/70 pt-3 text-[11.5px] sm:grid-cols-3 lg:grid-cols-5" data-testid="picks-chip-key">
      {teams.map((f) => (
        <span key={f.id} className="flex min-w-0 items-center gap-1.5">
          <span className="inline-flex h-5 min-w-[28px] shrink-0 items-center justify-center rounded px-1 text-[10.5px] font-extrabold" style={pickChipStyle(color(f.id), false)}>{abbr(f.id)}</span>
          <span className="min-w-0 [overflow-wrap:anywhere]">{name(f.id)}</span>
          {f.id === myId && <b className="text-[11px] text-primary">You</b>}
        </span>
      ))}
    </div>
  );
}

export function KeeperTag() {
  return <span className="rounded-[3px] border border-current px-1 text-[9.5px] font-bold leading-[13px]" data-testid="pick-keeper-tag">Keeper</span>;
}

export function PickChipGrid({ board, rounds, teams, myId, color, abbr, cellName, keyTeams, roundValue, kept }: PickChipGridProps) {
  const cellsOf = (r: number) => board.cells.filter((c) => c.round === r);
  /** One pick on the Board: the holder's short name on a soft wash of its color, the pick number under it, the Round
   *  Value and Keeper tag where the league's keepers cost a round, a tag with the original team on a traded pick and a
   *  green ring on yours. Screen readers and the hover title get the names in full. */
  const boardChip = (c: PickCell | undefined, r: number, s: number): ReactNode => {
    const no = `${r}.${String(s).padStart(2, "0")}`;
    if (!c) return <span key={s} className="flex h-[38px] items-center justify-center rounded-md border border-dashed border-border text-[9px] font-semibold tabular-nums text-muted-foreground">{no}</span>;
    const mine = c.ownerId === myId, keeper = kept?.(c) ?? false;
    const rv = roundValue?.(c.round) ?? null;
    const who = `${cellName(c.ownerId)}${c.traded ? `, from ${cellName(c.originalId)}` : ", own pick"}`;
    const title = [`${no}: ${who}`, c.used ? "used" : null, rv, keeper ? "a keeper's pick" : null].filter(Boolean).join(" · ");
    return (
      <span key={s} title={title} data-testid="pick-chip" data-mine={mine ? "true" : undefined} data-keeper={keeper ? "true" : undefined}
        className={`relative flex min-h-[38px] flex-col items-center justify-center gap-[3px] rounded-md px-0.5 py-1 text-center leading-none ${c.used ? "opacity-50" : ""}`}
        style={pickChipStyle(color(c.ownerId), mine)}>
        <span className="sr-only">{who}{c.used ? ", used" : ""}</span>
        <span aria-hidden="true" className={`text-[13px] font-extrabold ${c.used ? "line-through" : ""}`}>{abbr(c.ownerId)}</span>
        <span aria-hidden="true" className="text-[9px] font-semibold tabular-nums opacity-[0.85]">{no}</span>
        {rv && <span className="text-[9px] font-semibold tabular-nums" data-testid="pick-round-value">{rv}</span>}
        {keeper && !c.used && <KeeperTag />}
        {c.traded && <span aria-hidden="true" className="absolute -right-[3px] -top-[5px] rounded-[3px] bg-background px-[3px] py-px text-[8.5px] font-extrabold text-foreground shadow-[0_0_0_1px_hsl(var(--border))]">{abbr(c.originalId)}</span>}
      </span>
    );
  };

  return (<>
    <div className="grid items-center gap-[5px]" style={{ gridTemplateColumns: `40px repeat(${teams}, minmax(0, 1fr))` }} data-testid="picks-chip-grid">
      <span className="pb-0.5 text-[10px] font-bold text-muted-foreground">Round</span>
      {Array.from({ length: teams }, (_, i) => <span key={i} className="pb-0.5 text-center text-[10px] font-bold text-muted-foreground">Pick {i + 1}</span>)}
      {Array.from({ length: rounds }, (_, i) => i + 1).map((r) => {
        const cells = cellsOf(r);
        return (
          <Fragment key={r}>
            <span className="font-display text-[18px] leading-none text-secondary dark:text-foreground">R{r}</span>
            {Array.from({ length: teams }, (_, s) => boardChip(cells.find((x) => x.slot === s + 1), r, s + 1))}
          </Fragment>
        );
      })}
    </div>
    <PickTeamKey teams={keyTeams} color={color} abbr={abbr} name={cellName} myId={myId} />
  </>);
}
