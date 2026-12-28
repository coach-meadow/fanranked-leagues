/**
 * The desktop League tab's Draft Picks card: a row per team in the
 * order they pick, a column per round, every pick by its number (1.03) and, on a traded one, the short name of the team it
 * came from. No values. In a league whose keepers cost a round, a pick a keeper will use carries its
 * Keeper tag. The Front Office and the dynasty tab keep PicksBoard. The rows are shared/hosted/pickBoard.ts picksHeld.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { franchiseAbbr } from "@shared/hosted/franchiseColors";
import { boardWithOwners, pickKeyOf, pickOwnerOpen } from "@shared/hosted/pickOwners";
import { boardRounds, boardsWithPicks, noPicksNote, orderNote, PICKS_HELD_KEY, picksHeld, pickIsKept, type PickCell, type SeasonBoard } from "@shared/hosted/pickBoard";
import { PENDING_CONDITIONS_TITLE, pendingConditionRest } from "@shared/hosted/pickConditions";
import type { PicksKeeperPayload } from "@shared/hosted/keeperBoards";
import { ordinal } from "@shared/hosted/ordinal";
import { KeeperTag } from "@/components/leagues/picks/PickChipGrid";
import { CardHead } from "./DesktopShell";
import { CardRowsSkeleton } from "./Skeletons";
import { FOCUS, LoadError } from "./AppShell";
import { useCommishMode } from "./CommishMode";
import { PickOwnerEditor } from "./lazyParts";
import type { OpenPick } from "./PickOwnerEditor";
import { FRAME_CELL, FRAME_TH, MY_ROW, useFramePad, useLeagueFrame } from "./leagueFrame";
import { PickSettleButtons, usePickSettle } from "./PicksBoard";
import { CardBand, TeamMark } from "./leagueTeamParts";

interface Team { id: string; name: string; abbrev?: string | null; logoUrl?: string | null }

export function LeaguePicksGrid({ leagueId, franchises, myFranchiseId, isCommissioner = false, roundValues = false, onTeam }: { leagueId: string; franchises: Team[]; myFranchiseId: string | null; isCommissioner?: boolean; /** A league whose keepers cost a round marks the picks a keeper will use. */ roundValues?: boolean; onTeam?: (fid: string) => void }) {
  const { data, error, refetch } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/picks/values`], staleTime: 5 * 60_000 });
  const kq = useQuery<PicksKeeperPayload>({ queryKey: [`/api/hosted/leagues/${leagueId}/keeper-outlook?view=picks`], enabled: roundValues, staleTime: 5 * 60_000 });
  const conds = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/picks/conditions`], staleTime: 60_000 });
  const settle = usePickSettle(leagueId);
  const mode = useCommishMode();
  const [open, setOpen] = useState<OpenPick | null>(null);
  const [season, setSeason] = useState<number | null>(null);
  const frame = useLeagueFrame() ?? "navy";
  const pad = useFramePad();
  if (!data) return <><CardHead title="Draft Picks" />{error ? <LoadError error={error} retry={() => void refetch()} pad={pad} /> : <CardRowsSkeleton pad={pad} label="Loading the draft picks" />}</>;
  const boards: SeasonBoard[] = boardsWithPicks(data.boards ?? []);
  const saved = boards.find((b) => b.season === season) ?? boards[0];
  // Commissioner Mode: the grid as it will stand once the changes are saved.
  const board = saved && mode.on ? boardWithOwners(saved, mode.picks) : saved;
  if (!board) return <><CardHead title="Draft Picks" /><p className={`${pad} py-3 text-[13px] text-muted-foreground`}>{noPicksNote(data.futurePicks)}</p></>;

  const teams: Team[] = data.franchises?.length ? data.franchises : franchises;
  const team = (id: string) => teams.find((f) => f.id === id);
  const fname = (id: string) => team(id)?.name ?? "A team";
  const logo = (id: string) => franchises.find((f) => f.id === id)?.logoUrl ?? null;
  const keep = kq.data?.available ? kq.data : null;
  const marks = keep && keep.season === board.season ? keep.marks : [];
  // Every round while picks are being given out: a late one may be the pick that changes hands.
  const rounds = mode.on ? board.rounds : boardRounds(board, marks.map((m) => m.round));
  const rows = picksHeld(board, teams.map((f) => f.id), rounds);
  const pending: any[] = (conds.data?.items ?? []).filter((c: any) => !c.resolved);
  const tight = frame === "open";
  const cellX = tight ? "px-1.5" : "px-2.5";
  const roundX = (i: number) => (i === rounds - 1 ? `${FRAME_CELL[frame].last} ${cellX.replace("px", "pl")}` : cellX);
  // In a card the team's name stays in view while a long draft's rounds scroll under it, on a solid ground of its own.
  const stick = tight ? "" : "sticky left-0 z-[1] bg-background";
  const over = (tint: string) => !tight && <span aria-hidden className={`absolute inset-0 ${tint}`} />;

  const pick = (c: PickCell) => {
    const t = team(c.originalId);
    const kept = !c.used && pickIsKept(marks, c);
    const title = `${board.season} ${ordinal(c.round)} round, ${c.traded ? `from ${fname(c.originalId)}` : "own pick"}${c.used ? ", used" : ""}`;
    const inner = <>
      {kept && <span className="text-muted-foreground"><KeeperTag /></span>}
      {c.traded && <span className="text-[12px] font-normal text-muted-foreground">{t ? franchiseAbbr(t.name, t.abbrev) : "Traded"}</span>}
      <b className="font-semibold">{c.label}</b>
    </>;
    const id = { season: board.season, round: c.round, original: c.originalId };
    if (mode.on && pickOwnerOpen(c)) return (
      <button key={`${c.round}.${c.slot}`} type="button" title={title} aria-label={`${title}, ${c.label}. Change its owner`} onClick={() => setOpen({ season: board.season, cell: c })}
        className={`my-0.5 ml-auto flex min-h-9 items-center justify-end gap-1.5 rounded-md border px-2 text-secondary dark:text-foreground ${tight ? "min-w-[56px]" : "min-w-[84px]"} ${mode.picks.some((x) => pickKeyOf(x) === pickKeyOf(id)) ? "border-2 border-primary bg-primary/10" : "border-border bg-background hover:border-secondary"} ${FOCUS}`}>{inner}</button>
    );
    return <span key={`${c.round}.${c.slot}`} title={title} className={`flex items-center justify-end gap-1.5 leading-[19px] ${c.used ? "text-muted-foreground line-through" : ""}`}>{inner}</span>;
  };
  const th = `whitespace-nowrap border-b py-2 text-[12px] font-bold ${FRAME_TH[frame]}`;
  return (
    <div data-testid="league-picks-grid">
      <CardHead title="Draft Picks"
        info={<>
          <span>{PICKS_HELD_KEY}</span>
          <span>{orderNote(board.orderSource, data.basis, board.orderFrom)}{data.source === "draft_position" ? " No standings yet, so team slots stand in for the order." : ""} The commissioner can flip the order under Settings &gt; Offseason &gt; Projected Draft Order.</span>
        </>}
        right={boards.length > 1
          ? <select value={board.season} onChange={(e) => setSeason(Number(e.target.value))} aria-label="Season" className="h-8 rounded-md border border-border bg-background px-2 text-[13px] font-semibold text-foreground">{boards.map((b) => <option key={b.season} value={b.season}>{b.season}</option>)}</select>
          : <span className="text-[12px] tabular-nums text-muted-foreground">{board.season}</span>} />
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-[13px]">
          <thead>
            <tr>
              <th scope="col" className={`${stick} ${th} ${FRAME_CELL[frame].first} ${cellX.replace("px", "pr")} text-left ${tight ? "" : "!bg-background"}`}>{over("bg-muted/60")}<span className="relative">Team</span></th>
              {Array.from({ length: rounds }, (_, i) => (
                <th key={i} scope="col" style={{ width: `${70 / rounds}%` }} className={`${th} ${roundX(i)} text-right`}>{ordinal(i + 1)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const mine = r.franchiseId === myFranchiseId;
              const td = "border-b border-border/70 py-1.5";
              return (
                <tr key={r.franchiseId} className={mine ? MY_ROW : i % 2 ? "bg-card" : ""}>
                  <td className={`${stick} ${td} ${FRAME_CELL[frame].first} ${cellX.replace("px", "pr")}`}>
                    {over(mine ? "bg-primary/10" : i % 2 ? "bg-card" : "")}
                    <span className="relative block min-w-[120px]"><TeamMark id={r.franchiseId} name={fname(r.franchiseId)} logo={logo(r.franchiseId)} size={tight ? 22 : 26} onTeam={onTeam} /></span>
                  </td>
                  {r.rounds.map((list, k) => <td key={k} className={`${td} ${roundX(k)} whitespace-nowrap text-right tabular-nums`}>{list.length ? list.map(pick) : <span className="text-muted-foreground" aria-label="no pick">-</span>}</td>)}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rounds < board.rounds && <p className={`${pad} py-2.5 text-[12px] text-muted-foreground`}><b className="font-semibold text-foreground">Rounds {rounds + 1} to {board.rounds}</b>: every team holds its own pick.</p>}
      {mode.on && <PickOwnerEditor leagueId={leagueId} teams={teams} boards={boards} open={open} onClose={() => setOpen(null)} compact={false} />}
      {pending.length > 0 && <>
        <CardBand label={PENDING_CONDITIONS_TITLE} />
        {pending.map((c, i) => (
          <div key={`${c.pickId}:${c.index}:${i}`} className={`flex flex-wrap items-center justify-between gap-2 border-b border-border/70 ${pad} py-2 text-[13px] last:border-b-0`}>
            <span><span className="font-semibold">{c.pick}</span>{pendingConditionRest(c, fname)}</span>
            {isCommissioner && <PickSettleButtons c={c} settle={settle} />}
          </div>
        ))}
      </>}
    </div>
  );
}
