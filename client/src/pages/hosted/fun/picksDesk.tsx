/**
 * What the framed desktop pick boards share: the read, the season and name switches, the conditions still waiting on a result, one light green that
 * fades as the picks get later, and the board of named squares. Pick values are not shown on any of them.
 */
import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { franchiseAbbr } from "@shared/hosted/franchiseColors";
import { boardsWithPicks, noPicksNote, orderNote, pickNumber, type OrderBasis, type PickCell, type SeasonBoard } from "@shared/hosted/pickBoard";
import { PENDING_CONDITIONS_TITLE, pendingConditionRest } from "@shared/hosted/pickConditions";
import { Segmented } from "./leagueFrame";
import { oneWayShade } from "./leagueStats";
import { FOCUS } from "./AppShell";
import { PickSettleButtons, usePickNames, usePickSettle } from "./PicksBoard";

export interface PickTeam { id: string; name: string; abbrev?: string | null; draftPosition?: number | null; manager?: string | null }
interface PicksRead { franchises?: PickTeam[]; picks?: { used?: boolean }[]; boards?: SeasonBoard[]; basis?: OrderBasis | null; futurePicks?: boolean | null; source?: string | null }
type Condition = Parameters<typeof pendingConditionRest>[0] & { pickId: string; index: number; pick: string; resolved?: boolean };

/** One league's pick boards. `line` is what to say in place of a board; `standIn` draws one where none is on file. */
export function usePicksDesk(leagueId: string, fallback: readonly PickTeam[], standIn?: () => SeasonBoard | null) {
  const { data, isLoading, error } = useQuery<PicksRead>({ queryKey: [`/api/hosted/leagues/${leagueId}/picks/values`], staleTime: 5 * 60_000 });
  const conds = useQuery<{ items?: Condition[] }>({ queryKey: [`/api/hosted/leagues/${leagueId}/picks/conditions`], staleTime: 60_000 });
  const settle = usePickSettle(leagueId);
  const [names, setNames] = usePickNames(leagueId);
  const [season, setSeason] = useState<number | null>(null);
  const live = useMemo(() => ((data?.picks ?? []).some((p) => !p.used) ? boardsWithPicks(data?.boards ?? []) : []), [data]);
  const own = data && !live.length ? standIn?.() ?? null : null;
  const boards = own ? [own] : live;
  const board = boards.find((b) => b.season === season) ?? boards[0] ?? null;
  const frs: readonly PickTeam[] = data?.franchises?.length ? data.franchises : fallback;
  const byId = new Map(frs.map((x) => [x.id, x] as const));
  const nameOf = (id: string) => { const x = byId.get(id); return (names === "manager" && x?.manager) || x?.name || "A team"; };
  const abbr = (id: string) => { const x = byId.get(id); return x ? franchiseAbbr(x.name, x.abbrev) : "TEAM"; };
  const line = error ? "The draft picks did not load. Reload the page to try again." : isLoading || !data ? "Loading the draft picks." : !board ? noPicksNote(data.futurePicks) : null;
  return {
    line, board, boards, setSeason, names, setNames, frs, byId, nameOf, abbr, settle,
    /** The board is `standIn`'s, not one on file. */
    stoodIn: !!own, teams: Math.max(1, board?.order.length || frs.length),
    order: board && !own ? `${orderNote(board.orderSource, data?.basis, board.orderFrom)}${data?.source === "draft_position" ? " No standings yet, so team slots stand in for the order." : ""} The commissioner can flip the order under Settings, Offseason, Projected Draft Order.` : null,
    pending: (conds.data?.items ?? []).filter((c) => !c.resolved),
  };
}
export type PicksDeskState = ReturnType<typeof usePicksDesk>;

/** Team names or managers, where the league has managers, and the season, where it has more than one. */
export function PickSwitches({ d }: { d: PicksDeskState }) {
  return (<>
    {d.frs.some((x) => x.manager) && <Segmented label="Names" items={[{ key: "team" as const, label: "Team Names" }, { key: "manager" as const, label: "Managers" }]} active={d.names} onChange={d.setNames} />}
    {d.boards.length > 1 && (d.boards.length <= 4
      ? <Segmented label="Season" items={d.boards.map((b) => ({ key: String(b.season), label: String(b.season) }))} active={String(d.board!.season)} onChange={(k: string) => d.setSeason(Number(k))} />
      : <select value={d.board!.season} onChange={(e) => d.setSeason(Number(e.target.value))} aria-label="Season" className={`h-8 rounded-md border border-border bg-background px-2 text-[13px] font-semibold text-foreground ${FOCUS}`}>{d.boards.map((b) => <option key={b.season} value={b.season}>{b.season}</option>)}</select>)}
  </>);
}

/** The conditions on traded picks still waiting on a result, and the commissioner's say on each. */
export function PendingPicks({ d, isCommissioner }: { d: PicksDeskState; isCommissioner: boolean }) {
  if (!d.pending.length) return null;
  return (
    <div className="border-b border-border px-5 py-2.5 text-[12.5px]">
      <b className="font-semibold text-secondary dark:text-foreground">{PENDING_CONDITIONS_TITLE}</b>
      {d.pending.map((c, i) => <div key={`${c.pickId}:${c.index}:${i}`} className="flex flex-wrap items-center justify-between gap-2 py-1"><span><b className="font-semibold">{c.pick}</b>{pendingConditionRest(c, d.nameOf)}</span>{isCommissioner && <PickSettleButtons c={c} settle={d.settle} />}</div>)}
    </div>
  );
}

/** The green behind a pick: fullest on the first one, fading to almost none on the last one drawn. */
export const pickShade = (c: PickCell, teams: number, rounds: number, deepest = 0.46): string | undefined => oneWayShade(1 - (pickNumber(c, teams) - 1) / Math.max(1, rounds * teams), deepest);

/** The board: a row a round, each square the team that holds the pick. A traded pick has a navy edge, mine a green one. */
export function PickSquares({ d, rounds, me, head = (slot) => slot, under }: { d: PicksDeskState; rounds: number; me: string | null; head?: (slot: number) => ReactNode; /** More lines in a square. */ under?: (c: PickCell) => ReactNode }) {
  const { board, teams, nameOf, abbr } = d, crowded = teams > 14;
  const at = new Map(board!.cells.map((c) => [`${c.round}.${c.slot}`, c] as const));
  const slots = Array.from({ length: teams }, (_, i) => i + 1);
  const square = (c: PickCell) => {
    const mine = c.ownerId === me, shade = pickShade(c, teams, rounds);
    return (
      <div key={c.label} data-testid="fo-pick" title={[`${nameOf(c.ownerId)}, ${c.label}`, `pick ${pickNumber(c, teams)}`, c.used && "used"].filter(Boolean).join(", ")} style={{ backgroundImage: shade && `linear-gradient(${shade},${shade})` }}
        className={cn("flex min-h-[46px] flex-col items-center justify-center rounded-[5px] bg-background px-1 py-0.5 text-center text-[12px] font-semibold leading-[1.2]", c.traded ? "border-2 border-secondary dark:border-[#8FA3C4]" : mine ? "border border-primary" : "border border-border", mine && "font-bold text-[#24560E] shadow-[inset_0_0_0_1px_hsl(var(--primary))] dark:text-[#A5D98A]", c.used && "line-through")}>
        <span className="[overflow-wrap:anywhere]">{crowded ? abbr(c.ownerId) : nameOf(c.ownerId)}</span>
        {c.traded && <span className="text-[11px] font-normal text-foreground/75">from {abbr(c.originalId)}</span>}
        {under?.(c)}
      </div>
    );
  };
  return (
    <div className="overflow-x-auto px-5 py-3.5"><div className="grid gap-1.5" style={{ gridTemplateColumns: `36px repeat(${teams},minmax(${crowded ? 58 : 82}px,1fr))` }}>
      <span />{slots.map((s) => <span key={s} className="text-center text-[12px] text-muted-foreground">{head(s)}</span>)}
      {Array.from({ length: rounds }, (_, i) => i + 1).map((r) => (
        <div key={r} className="contents">
          <span className="self-center font-display text-[20px] leading-none text-primary">R{r}</span>
          {slots.map((s) => { const c = at.get(`${r}.${s}`); return c ? square(c) : <span key={s} className="min-h-[46px] rounded-[5px] border border-dashed border-border" aria-label="No pick" />; })}
        </div>
      ))}
    </div></div>
  );
}
