/**
 * The phone's Draft Picks screen: a row per team in the order they pick, a column per round, each cell the
 * picks the team holds by number (1.03), with the short name of the team a traded pick came from. No values anywhere.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { franchiseAbbr } from "@shared/hosted/franchiseColors";
import { ordinal } from "@shared/hosted/ordinal";
import type { PicksKeeperPayload } from "@shared/hosted/keeperBoards";
import { boardWithOwners, pickKeyOf, pickOwnerOpen } from "@shared/hosted/pickOwners";
import { boardRounds, boardsWithPicks, noPicksNote, orderNote, PICKS_HELD_KEY, picksHeld, pickIsKept, type SeasonBoard } from "@shared/hosted/pickBoard";
import { PENDING_CONDITIONS_TITLE, pendingConditionRest } from "@shared/hosted/pickConditions";
import { KeeperTag } from "@/components/leagues/picks/PickChipGrid";
import { Card, CardHead } from "../DesktopShell";
import { CardBand } from "../leagueTeamParts";
import { PickSettleButtons, usePickSettle } from "../PicksBoard";
import { CardRowsSkeleton } from "../Skeletons";
import { FOCUS, LoadError } from "../AppShell";
import { useCommishMode } from "../CommishMode";
import { PickOwnerEditor } from "../lazyParts";
import type { OpenPick } from "../PickOwnerEditor";
import { teamInitials } from "../teamInitials";
import { PhoneTeamTable } from "./PhoneTeamTable";

interface Team { id: string; name: string; abbrev?: string | null; logoUrl?: string | null }

/** The season's picks and the teams they name: the Draft Picks and Draft screens share the read. */
export function usePickBoards(leagueId: string, franchises: Team[]) {
  const q = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/picks/values`], staleTime: 5 * 60_000 });
  const teams: Team[] = q.data?.franchises?.length ? q.data.franchises : franchises;
  const team = (id: string) => teams.find((f) => f.id === id);
  const name = (id: string) => team(id)?.name ?? "A team";
  return { q, teams, boards: boardsWithPicks(q.data?.boards ?? []) as SeasonBoard[], name, abbr: (id: string) => franchiseAbbr(name(id), team(id)?.abbrev), logo: (id: string) => franchises.find((f) => f.id === id)?.logoUrl ?? null };
}

export function PhoneDraftPicks({ leagueId, franchises, myFranchiseId, isCommissioner, roundValues, onTeam }: { leagueId: string; franchises: Team[]; myFranchiseId: string | null; isCommissioner: boolean; /** A league whose keepers cost a round marks the picks a keeper will use. */ roundValues: boolean; onTeam: (id: string) => void }) {
  const { q, teams, boards, name, abbr, logo } = usePickBoards(leagueId, franchises);
  const kq = useQuery<PicksKeeperPayload>({ queryKey: [`/api/hosted/leagues/${leagueId}/keeper-outlook?view=picks`], enabled: roundValues, staleTime: 5 * 60_000 });
  const conds = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/picks/conditions`], staleTime: 60_000 });
  const settle = usePickSettle(leagueId);
  const [season, setSeason] = useState<number | null>(null);
  const mode = useCommishMode();
  const [open, setOpen] = useState<OpenPick | null>(null);
  const saved = boards.find((b) => b.season === season) ?? boards[0];
  // Commissioner Mode: the grid as it will stand once the changes are saved.
  const board = saved && mode.on ? boardWithOwners(saved, mode.picks) : saved;
  if (!q.data) return <Card><CardHead title="Draft Picks" />{q.error ? <LoadError error={q.error} retry={() => void q.refetch()} pad="px-0" /> : <CardRowsSkeleton pad="px-0" label="Loading the draft picks" />}</Card>;
  if (!board) return <Card><CardHead title="Draft Picks" /><p className="py-3 text-[13px] text-muted-foreground">{noPicksNote(q.data.futurePicks)}</p></Card>;
  const marks = kq.data?.available && kq.data.season === board.season ? kq.data.marks : [];
  // Every round while picks are being given out: a late one may be the pick that changes hands.
  const rounds = mode.on ? board.rounds : boardRounds(board, marks.map((m) => m.round));
  const pending: any[] = (conds.data?.items ?? []).filter((c: any) => !c.resolved);
  const width = 52;
  return (
    <Card>
      <CardHead title="Draft Picks"
        info={<><span>{PICKS_HELD_KEY}</span><span>{orderNote(board.orderSource, q.data.basis, board.orderFrom)}</span></>}
        right={boards.length > 1
          ? <select value={board.season} onChange={(e) => setSeason(Number(e.target.value))} aria-label="Season" className="h-8 rounded-md border border-border bg-background px-2 text-[13px] font-semibold">{boards.map((b) => <option key={b.season} value={b.season}>{b.season}</option>)}</select>
          : <span className="text-[12px] tabular-nums text-muted-foreground">{board.season}</span>} />
      {/* A long draft scrolls sideways past four rounds; the team column keeps its room. */}
      <div className="overflow-x-auto"><div style={{ minWidth: 104 + rounds * width }}>
        <PhoneTeamTable places={false} size={26} width={width} onTeam={onTeam} cols={Array.from({ length: rounds }, (_, i) => ordinal(i + 1))}
          rows={picksHeld(board, teams.map((t) => t.id), rounds).map((r) => ({
            id: r.franchiseId, name: abbr(r.franchiseId), initials: teamInitials(name(r.franchiseId)), logo: logo(r.franchiseId), mine: r.franchiseId === myFranchiseId,
            cells: r.rounds.map((list) => (list.length ? list.map((c) => {
              const inner = <>
                <b className={`font-semibold ${c.used ? "text-muted-foreground line-through" : ""}`}>{c.label}</b>
                {!c.used && pickIsKept(marks, c) && <span className="block text-muted-foreground"><KeeperTag /></span>}
                {c.traded && <span className="block text-[12px] font-normal leading-tight text-muted-foreground" title={`From ${name(c.originalId)}`}>{abbr(c.originalId)}</span>}
              </>;
              if (!mode.on || !pickOwnerOpen(c)) return <span key={c.label} className="block leading-[19px]">{inner}</span>;
              const changed = mode.picks.some((x) => pickKeyOf(x) === pickKeyOf({ season: board.season, round: c.round, original: c.originalId }));
              return (
                <button key={c.label} type="button" data-no-touch-target="" aria-label={`${board.season} ${ordinal(c.round)} round pick ${c.label}, change its owner`} onClick={() => setOpen({ season: board.season, cell: c })}
                  className={`my-0.5 ml-auto block min-h-10 w-[46px] rounded-md border px-0.5 text-center leading-tight text-secondary dark:text-foreground ${changed ? "border-2 border-primary bg-primary/10" : "border-border bg-background"} ${FOCUS}`}>{inner}</button>
              );
            }) : <span className="text-muted-foreground" aria-label="No pick">-</span>)),
          }))} />
      </div></div>
      {rounds < board.rounds && <p className="py-2.5 text-[12px] text-muted-foreground"><b className="font-semibold text-foreground">Rounds {rounds + 1} to {board.rounds}</b>: every team holds its own pick.</p>}
      {mode.on && <PickOwnerEditor leagueId={leagueId} teams={teams} boards={boards} open={open} onClose={() => setOpen(null)} compact />}
      {pending.length > 0 && <>
        <CardBand label={PENDING_CONDITIONS_TITLE} />
        {pending.map((c, i) => (
          <div key={`${c.pickId}:${c.index}:${i}`} className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 py-2 text-[13px]">
            <span><span className="font-semibold">{c.pick}</span>{pendingConditionRest(c, name)}</span>
            {isCommissioner && <PickSettleButtons c={c} settle={settle} />}
          </div>
        ))}
      </>}
    </Card>
  );
}
