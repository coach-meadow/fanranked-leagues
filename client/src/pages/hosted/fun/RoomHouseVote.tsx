/**
 * House teams by vote: on a public room's League tab, its members see the vote
 * to fill the empty seats with house teams that Frank drafts. Ask, say yes, withdraw a yes; once every member says
 * yes the seats become house teams and the draft is set. Display only: the server
 * (server/hosted/publicRooms.ts) decides who may vote, what passes and why a vote can't start.
 */
import type { ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { isPublicRoom, houseVoteSeatsText, type HouseVoteView } from "@shared/hosted/publicRooms";
import { invalidateLeague } from "./leagueKeys";
import { SmallButton } from "./AppShell";
import { CardHead } from "./DesktopShell";

export function RoomHouseVote({ leagueId, settings, hasTeam, compact = false }: { leagueId: string; settings: any; hasTeam: boolean; compact?: boolean }) {
  const url = `/api/hosted/leagues/${leagueId}/room/house-teams`;
  const on = hasTeam && isPublicRoom(settings);
  const q = useQuery<HouseVoteView>({ queryKey: [url], enabled: on, staleTime: 15_000 });
  const qc = useQueryClient();
  const { toast } = useToast();
  if (!on || !q.data) return null;
  const v = q.data;
  const act = async (step: "ask" | "yes" | "withdraw") => {
    try {
      const res = await apiRequest("POST", `${url}/${step}`, {});
      const next: HouseVoteView = await res.json();
      qc.setQueryData([url], next);
      // A vote that passed named the house teams and set the draft: the whole league page reads new data.
      if (next.houseTeams.length) await invalidateLeague(qc, leagueId);
    } catch (e) { toast({ title: "That did not go through", description: errMsg(e), variant: "destructive" }); }
  };

  let body: ReactNode = null;
  if (v.houseTeams.length) {
    body = (
      <>
        <div>Every member said yes, so {v.houseTeams.length === 1 ? "this seat is a house team" : "these seats are house teams"} that the computer drafts. House teams can't win the room.</div>
        <ul className="mt-1.5 flex flex-wrap gap-1.5">
          {v.houseTeams.map((t) => <li key={t.id} className="rounded-full border border-border px-2.5 py-0.5 text-[12px] font-semibold">{t.name}</li>)}
        </ul>
      </>
    );
  } else if (v.vote && !v.problem) {
    body = (
      <>
        <div><span className="font-semibold">{v.vote.askedBy ?? "A member"}</span> asked to fill {houseVoteSeatsText(v.openSeats)} with house teams that the computer drafts.</div>
        <div className="mt-0.5 text-muted-foreground"><span className="font-semibold text-foreground tabular-nums">{v.vote.yes} of {v.vote.of}</span> members said yes. It passes once every member does, and a join or leave ends the vote. House teams can't win.</div>
        <div className="mt-2">{v.vote.mine
          ? <SmallButton size="xs" variant="outline" onClick={() => act("withdraw")}>Withdraw My Yes</SmallButton>
          : <SmallButton size="xs" onClick={() => act("yes")}>Say Yes</SmallButton>}</div>
      </>
    );
  } else if (!v.problem) {
    body = (
      <>
        <div className="text-muted-foreground">This room has {v.openSeats === 1 ? "1 empty seat" : `${v.openSeats} empty seats`}. If every member says yes, {v.openSeats === 1 ? "it becomes a house team" : "they become house teams"} that the computer drafts, and the draft is set for the next day. House teams can't win, and a join or leave ends the vote.</div>
        <div className="mt-2"><SmallButton size="xs" variant="outline" onClick={() => act("ask")}>Ask to Fill {houseVoteSeatsText(v.openSeats)}</SmallButton></div>
      </>
    );
  }
  if (!body) return null;
  const pad = compact ? "px-4" : "px-6";
  const inner = <div className={`${pad} py-3 text-[13px]`}>{body}</div>;
  if (compact) {
    return (
      <div className="border-b border-border">
        <div className={`${pad} pt-3 font-display text-[18px] leading-none tracking-wide`}>House Teams</div>
        {inner}
      </div>
    );
  }
  return <div className="mb-4 overflow-hidden rounded-[9px] border border-border bg-background"><CardHead title="House Teams" />{inner}</div>;
}
